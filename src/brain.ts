import { type Client } from "./auth";
import { BrainError, messageOf } from "./errors";
import { conflict, type GitHub } from "./github";
import { assertCanChange, assertNoSecrets, isPlaybook, notePath } from "./guard";
import type { Index } from "./index-store";
import { cleanTags, compose, split, titleFrom } from "./note";
import { localDate, slugify } from "./text";

const SYNC_PER_CALL = 5;
const MAX_CHARS = 200_000;
const PLAYBOOK = ["contexto/forma-de-trabalho.md", "contexto/projetos.md"];

export interface WriteResult {
  path: string;
  version: string;
  commit: string;
  warnings: string[];
}

/** As operações do cérebro, sem nada de MCP ou HTTP. */
export class Brain {
  constructor(
    private readonly gh: GitHub,
    private readonly index: Index,
    private readonly client: Client,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async syncWarnings(): Promise<string[]> {
    try {
      const pending = await this.index.sync(SYNC_PER_CALL);
      return pending ? [`Índice em atualização: faltam ${pending} notas. O resultado pode estar incompleto; repita a chamada.`] : [];
    } catch (e) {
      console.warn("sync falhou", messageOf(e));
      return ["Não foi possível conferir o Git agora; o resultado pode estar desatualizado."];
    }
  }

  async search(query: string, limit: number, tags: unknown, includeArchived: boolean) {
    const warnings = await this.syncWarnings();
    const { hits, degraded } = await this.index.search(query, { limit, tags: cleanTags(tags).tags, includeArchived });
    if (degraded) warnings.push("Busca por significado indisponível: só palavra-chave. Tente também sinônimos.");
    if (!hits.length) warnings.push("Nada encontrado. Tente outros termos; se continuar vazio, diga que o cérebro não tem essa informação.");
    return { results: hits, degraded, warnings };
  }

  async list(prefix: string) {
    const warnings = await this.syncWarnings();
    const { total, notes } = await this.index.list(prefix, 200);
    if (total > notes.length) warnings.push(`Mostrando ${notes.length} de ${total}; use um prefix mais específico.`);
    return { total, notes, warnings };
  }

  private async mustRead(path: string) {
    const file = await this.gh.read(path);
    if (!file) throw new BrainError("not_found", `Não existe nota em "${path}". Confira com list_notes ou search_brain.`);
    return file;
  }

  async read(input: string) {
    const path = notePath(input);
    const file = await this.mustRead(path);
    return { path, version: file.sha, content: file.text };
  }

  /** Lê direto do Git: o playbook funciona mesmo com o índice fora do ar. */
  async context(topic?: string) {
    if (!topic?.trim()) {
      const files = await Promise.all(PLAYBOOK.map((p) => this.read(p)));
      return { notes: files };
    }
    const wanted = slugify(topic);
    const available = (await this.gh.notes(await this.gh.head())).map((n) => n.path).filter(isPlaybook);
    const name = (p: string) => slugify(p.replace(/\/SKILL\.md$/i, "").split("/").at(-1)?.replace(/\.md$/, "") ?? "");
    const hit = available.find((p) => name(p) === wanted) ?? available.find((p) => name(p).includes(wanted));
    if (!hit)
      throw new BrainError("not_found", `O playbook não tem "${topic}". Disponíveis: ${available.map(name).join(", ") || "nenhum"}. Para o resto das notas, use search_brain.`);
    return { notes: [await this.read(hit)] };
  }

  private message = (tool: string, path: string) => `brain(${this.client.id}): ${tool} ${path}`;

  private check(text: string): void {
    if (text.length > MAX_CHARS) throw new BrainError("invalid", `Conteúdo grande demais (máximo ${MAX_CHARS} caracteres). Divida em notas menores.`);
    assertNoSecrets(text);
  }

  /** Commit e indexação. Depois do commit nada pode virar erro: a nota já está salva. */
  private async save(tool: string, path: string, text: string, sha: string | undefined, warnings: string[]): Promise<WriteResult> {
    this.check(text);
    const out = await this.gh.put(path, text, this.message(tool, path), sha);
    const indexed = await this.index.put(path, out.sha, text).catch((e: unknown) => {
      console.error("indexação falhou", path, messageOf(e));
      return ["A nota foi salva no Git, mas ainda não entrou no índice; a próxima busca corrige isso."];
    });
    return { path, version: out.sha, commit: out.commit, warnings: [...new Set([...warnings, ...indexed])] };
  }

  /** Cria `<pasta>/<data>-<slug>.md`, numerando se o nome já existir. */
  private async create(tool: string, folder: string, title: string, body: string, fields: Record<string, unknown>, warnings: string[]) {
    const now = this.now();
    const note = compose(body, { source: this.client.id, now, fields: { ...fields, title } });
    const base = `${folder}/${localDate(now)}-${slugify(title)}`;
    for (let n = 1; ; n++) {
      try {
        return await this.save(tool, n === 1 ? `${base}.md` : `${base}-${n}.md`, note.text, undefined, [...warnings, ...note.warnings]);
      } catch (e) {
        if (!(e instanceof BrainError && e.code === "exists") || n === 10) throw e;
      }
    }
  }

  async capture(title: string, content: string, rawTags: unknown): Promise<WriteResult> {
    const tags = cleanTags(rawTags);
    const warnings = tags.ok ? [] : ["tags inválidas foram ignoradas; use uma lista de textos."];
    const finalTitle = title.trim() || titleFrom(split(content).body);
    return this.create("capture", "inbox", finalTitle, content, rawTags === undefined ? {} : { tags: tags.tags }, warnings);
  }

  async logDecision(d: { title: string; context: string; decision: string; consequences: string }): Promise<WriteResult> {
    const body = `# ${d.title}\n\n## Contexto\n\n${d.context.trim()}\n\n## Decisão\n\n${d.decision.trim()}\n\n## Consequências\n\n${d.consequences.trim()}\n`;
    return this.create("log_decision", "decisoes", d.title, body, { tags: ["decisao"] }, []);
  }

  async write(input: string, content: string, expected?: string): Promise<WriteResult> {
    const path = notePath(input);
    assertCanChange(this.client, path);
    const current = await this.gh.read(path);
    if (current && !expected)
      throw new BrainError("conflict", `"${path}" já existe. Nada foi gravado. Leia com read_note e passe a version em expected_version, ou use edit_note para mudar só um trecho.`);
    if (expected && current?.sha !== expected) throw conflict(path, current?.sha);
    const note = compose(content, { path, source: this.client.id, now: this.now(), previous: current?.text });
    return this.save("write_note", path, note.text, current?.sha, note.warnings);
  }

  async edit(input: string, oldText: string, newText: string): Promise<WriteResult> {
    const path = notePath(input);
    assertCanChange(this.client, path);
    const current = await this.mustRead(path);
    const count = oldText ? current.text.split(oldText).length - 1 : 0;
    if (count !== 1)
      throw new BrainError(
        "invalid",
        count === 0
          ? `old_text não foi encontrado em "${path}". Nada mudou. Chame read_note e copie o trecho exato.`
          : `old_text aparece ${count} vezes em "${path}". Nada mudou. Inclua mais texto ao redor para identificar um único trecho.`,
      );
    const at = current.text.indexOf(oldText);
    const edited = current.text.slice(0, at) + newText + current.text.slice(at + oldText.length);
    // Só a data muda no frontmatter; o resto do arquivo fica byte a byte como estava.
    const text = edited.replace(/^(---\n(?:(?!---).*\n)*?updated: ).*/, (_, head: string) => head + this.now().toISOString());
    return this.save("edit_note", path, text, current.sha, []);
  }

  async move(fromInput: string, toInput: string): Promise<WriteResult> {
    const from = notePath(fromInput);
    const to = notePath(toInput);
    assertCanChange(this.client, from);
    assertCanChange(this.client, to);
    const out = await this.gh.move(from, to, this.message("move_note", `${from} -> ${to}`));
    const warnings = await this.syncWarnings();
    return { path: to, version: out.sha, commit: out.commit, warnings };
  }
}
