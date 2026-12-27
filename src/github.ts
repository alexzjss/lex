import { BrainError } from "./errors";
import type { Env } from "./env";
import { b64decode, b64encode } from "./text";

export interface TreeEntry {
  path: string;
  sha: string;
}

const encodePath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

/**
 * Acesso às notas. O GitHub recusa um PUT cujo SHA não é o atual, então ele já é o
 * controle de concorrência: não existe lock em lugar nenhum.
 */
export class GitHub {
  constructor(
    private readonly env: Env,
    private readonly fetcher: typeof fetch,
  ) {}

  private async call(method: string, path: string, body?: unknown): Promise<Response> {
    const base = this.env.GITHUB_API ?? "https://api.github.com";
    const doFetch = this.fetcher;
    const res = await doFetch(`${base}/repos/${this.env.GITHUB_REPO}/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.env.GITHUB_TOKEN}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "cerebro-mcp",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 401)
      throw new BrainError("upstream", "O GitHub recusou o token do servidor. Avise o Alex: GITHUB_TOKEN precisa ser renovado.");
    if (res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0"))
      throw new BrainError("upstream", "Limite de requisições do GitHub atingido. Nada foi gravado; tente de novo em alguns minutos.");
    return res;
  }

  private async json<T>(res: Response, what: string): Promise<T> {
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200);
      throw new BrainError("upstream", `Falha no GitHub ao ${what} (HTTP ${res.status}): ${detail}`);
    }
    return res.json<T>();
  }

  /** SHA do último commit do branch. */
  async head(): Promise<string> {
    const res = await this.call("GET", `git/ref/heads/${encodePath(this.env.GITHUB_BRANCH)}`);
    return (await this.json<{ object: { sha: string } }>(res, "ler o branch")).object.sha;
  }

  /** Todas as notas .md de um commit. */
  async notes(commit: string): Promise<TreeEntry[]> {
    const res = await this.call("GET", `git/trees/${commit}?recursive=1`);
    const tree = await this.json<{ truncated: boolean; tree: { path: string; type: string; sha: string }[] }>(res, "listar as notas");
    // Uma lista cortada faria o índice apagar notas que existem.
    if (tree.truncated) throw new BrainError("upstream", "O repo de notas é grande demais para ser listado de uma vez.");
    return tree.tree
      .filter((e) => e.type === "blob" && e.path.endsWith(".md") && !/(^|\/)\./.test(e.path))
      .map(({ path, sha }) => ({ path, sha }));
  }

  async blob(sha: string): Promise<string> {
    const res = await this.call("GET", `git/blobs/${sha}`);
    return b64decode((await this.json<{ content: string }>(res, "ler a nota")).content);
  }

  async read(path: string): Promise<{ text: string; sha: string } | null> {
    const res = await this.call("GET", `contents/${encodePath(path)}?ref=${encodeURIComponent(this.env.GITHUB_BRANCH)}`);
    if (res.status === 404) return null;
    const file = await this.json<{ content?: string; encoding?: string; sha: string }>(res, "ler a nota");
    // Acima de 1 MB a API de contents não devolve o conteúdo.
    const text = file.encoding === "base64" ? b64decode(file.content ?? "") : await this.blob(file.sha);
    return { text, sha: file.sha };
  }

  /** Um commit. Sem `sha`, cria; com `sha`, só grava se ele ainda for a versão atual. */
  async put(path: string, text: string, message: string, sha?: string): Promise<{ sha: string; commit: string }> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.call("PUT", `contents/${encodePath(path)}`, {
        message,
        content: b64encode(text),
        branch: this.env.GITHUB_BRANCH,
        ...(sha ? { sha } : {}),
      });
      if (res.status !== 409 && res.status !== 422) {
        const out = await this.json<{ content: { sha: string }; commit: { sha: string } }>(res, "gravar a nota");
        return { sha: out.content.sha, commit: out.commit.sha };
      }
      // 409 também acontece quando outro commit, em outra nota, chega no mesmo instante.
      // Só é conflito de verdade se ESTA nota mudou.
      const current = await this.read(path);
      if (current?.sha !== sha) {
        if (!sha) throw new BrainError("exists", `Já existe uma nota em "${path}".`);
        throw conflict(path, current?.sha);
      }
      if (attempt === 3) await this.json(res, "gravar a nota");
      await new Promise((r) => setTimeout(r, 100 * 2 ** attempt + Math.random() * 100));
    }
  }

  /** Move num único commit (a API de contents precisaria de dois). */
  async move(from: string, to: string, message: string): Promise<{ sha: string; commit: string }> {
    for (let attempt = 0; ; attempt++) {
      const parent = await this.head();
      const entries = await this.notes(parent);
      const source = entries.find((e) => e.path === from);
      if (!source) throw new BrainError("not_found", `Não existe nota em "${from}". Confira com list_notes.`);
      if (entries.some((e) => e.path === to))
        throw new BrainError("exists", `Já existe uma nota em "${to}". Escolha outro destino ou edite a nota existente.`);
      const tree = await this.json<{ sha: string }>(
        await this.call("POST", "git/trees", {
          base_tree: parent,
          tree: [
            { path: to, mode: "100644", type: "blob", sha: source.sha },
            { path: from, mode: "100644", type: "blob", sha: null },
          ],
        }),
        "mover a nota",
      );
      const commit = await this.json<{ sha: string }>(
        await this.call("POST", "git/commits", { message, tree: tree.sha, parents: [parent] }),
        "mover a nota",
      );
      const res = await this.call("PATCH", `git/refs/heads/${encodePath(this.env.GITHUB_BRANCH)}`, { sha: commit.sha, force: false });
      if (res.ok) return { sha: source.sha, commit: commit.sha };
      // 422/409: outro commit chegou antes. Refaz tudo sobre o novo estado.
      if ((res.status !== 422 && res.status !== 409) || attempt === 3) await this.json(res, "mover a nota");
    }
  }
}

export const conflict = (path: string, current?: string): BrainError =>
  new BrainError(
    "conflict",
    current
      ? `Conflito: "${path}" mudou desde a versão que você leu (versão atual: ${current}). Nada foi gravado. Chame read_note, junte as mudanças e tente de novo com a nova version.`
      : `Conflito: "${path}" não existe mais. Nada foi gravado. Confira com list_notes; para recriar, chame write_note sem expected_version.`,
  );
