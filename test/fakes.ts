import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env as testEnv } from "cloudflare:workers";
import type { Env } from "../src/env";
import { handle } from "../src/index";
import { b64decode, b64encode, sha256Hex } from "../src/text";

const reply = (status: number, body: unknown) => Response.json(body, { status });

const blobSha = async (text: string) => (await sha256Hex(`blob ${text}`)).slice(0, 40);

/** GitHub em memória, com as mesmas recusas do real (409/422) para SHA velho e branch em movimento. */
export class FakeGitHub {
  files = new Map<string, string>(); // path -> sha
  blobs = new Map<string, string>();
  commits = new Map<string, { files: Map<string, string>; message: string; parent: string }>();
  trees = new Map<string, Map<string, string>>();
  head = "c0";
  log: string[] = [];
  down = false;
  /** Roda uma vez, logo antes da próxima escrita: simula outro agente chegando no meio. */
  beforeWrite: (() => Promise<void>) | null = null;
  /** Recusa os próximos N PUTs com 409, como quando outro commit chega no mesmo instante. */
  flaky = 0;

  constructor() {
    this.commits.set("c0", { files: new Map(), message: "init", parent: "" });
  }

  async set(path: string, text: string, message = "manual"): Promise<string> {
    return this.store(path, text, await blobSha(text), message);
  }

  private store(path: string, text: string, sha: string, message: string): string {
    this.blobs.set(sha, text);
    this.files.set(path, sha);
    this.commit(message);
    return sha;
  }

  private commit(message: string) {
    const id = `c${this.commits.size}`;
    this.commits.set(id, { files: new Map(this.files), message, parent: this.head });
    this.head = id;
    this.log.push(message);
  }

  text = (path: string) => this.blobs.get(this.files.get(path) ?? "");

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (this.down) return reply(503, { message: "down" });
    const url = new URL(String(input));
    const path = decodeURIComponent(url.pathname.replace("/repos/a/notas/", ""));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};

    if (method !== "GET" && this.beforeWrite) {
      const hook = this.beforeWrite;
      this.beforeWrite = null;
      await hook();
    }
    if (path === "git/ref/heads/main") return reply(200, { object: { sha: this.head } });
    if (method === "GET" && path.startsWith("git/trees/")) {
      const files = this.commits.get(path.slice(10))?.files ?? new Map<string, string>();
      return reply(200, { truncated: false, tree: [...files].map(([p, sha]) => ({ path: p, sha, type: "blob" })) });
    }
    if (method === "GET" && path.startsWith("git/blobs/")) return reply(200, { content: b64encode(this.blobs.get(path.slice(10)) ?? "") });
    if (method === "POST" && path === "git/trees") {
      const files = new Map(this.commits.get(body.base_tree)?.files);
      for (const e of body.tree) e.sha ? files.set(e.path, e.sha) : files.delete(e.path);
      const sha = `t${this.trees.size}`;
      this.trees.set(sha, files);
      return reply(201, { sha });
    }
    if (method === "POST" && path === "git/commits") {
      const id = `c${this.commits.size}`;
      this.commits.set(id, { files: this.trees.get(body.tree) ?? new Map(), message: body.message, parent: body.parents[0] });
      return reply(201, { sha: id });
    }
    if (method === "PATCH" && path === "git/refs/heads/main") {
      const c = this.commits.get(body.sha);
      if (!c || c.parent !== this.head) return reply(422, { message: "Update is not a fast forward" });
      this.head = body.sha;
      this.files = new Map(c.files);
      this.log.push(c.message);
      return reply(200, {});
    }
    if (path.startsWith("contents/")) {
      const file = path.slice(9);
      const text = method === "PUT" ? b64decode(body.content) : "";
      const newSha = await blobSha(text); // antes da conferência: conferir e gravar é atômico
      const sha = this.files.get(file);
      if (method === "GET") return sha ? reply(200, { sha, encoding: "base64", content: b64encode(this.blobs.get(sha) ?? "") }) : reply(404, {});
      if (this.flaky > 0) {
        this.flaky--;
        return reply(409, { message: "is at x but expected y" });
      }
      if (sha && !body.sha) return reply(422, { message: "\"sha\" wasn't supplied." });
      if (sha !== body.sha) return reply(409, { message: "does not match" });
      const next = this.store(file, text, newSha, body.message);
      return reply(200, { content: { sha: next }, commit: { sha: this.head } });
    }
    return reply(500, { message: `rota não simulada: ${method} ${path}` });
  };
}

/** Embedding de mentira: cada conceito é uma dimensão, então sinônimos ficam próximos. */
const CONCEPTS = [/evas|abandon|desist/i, /banco|sql|postgres/i, /mapa|navega/i];
export const embed = (t: string) => [...CONCEPTS.map((c) => (c.test(t) ? 1 : 0)), 0.01];

export class FakeVectors {
  store = new Map<string, number[]>();
  upsert = async (vs: { id: string; values: number[] }[]) => vs.forEach((v) => this.store.set(v.id, v.values));
  deleteByIds = async (ids: string[]) => ids.forEach((id) => this.store.delete(id));
  query = async (q: number[], { topK }: { topK: number }) => {
    const norm = (v: number[]) => Math.hypot(...v);
    const matches = [...this.store].map(([id, v]) => ({ id, score: v.reduce((s, x, i) => s + x * (q[i] ?? 0), 0) / (norm(v) * norm(q)) }));
    return { matches: matches.sort((a, b) => b.score - a.score).slice(0, topK) };
  };
}

export const TOKENS = { leitor: "tok-leitor", muse: "tok-muse", chefe: "tok-chefe" };

export async function world() {
  const { DB, MIGRATIONS } = testEnv as unknown as { DB: D1Database; MIGRATIONS: D1Migration[] };
  await applyD1Migrations(DB, MIGRATIONS);
  await DB.batch(["chunks_fts", "chunks", "notes", "meta"].map((t) => DB.prepare(`DELETE FROM ${t}`)));
  const gh = new FakeGitHub();
  const vectors = new FakeVectors();
  const ai = {
    down: false,
    run: async (_: string, { text }: { text: string[] }) => {
      if (ai.down) throw new Error("cota esgotada");
      return { data: text.map(embed) };
    },
  };
  const client = async (id: keyof typeof TOKENS, scopes: string[]) => ({ id, scopes, token_sha256: await sha256Hex(TOKENS[id]) });
  const env = {
    DB,
    AI: ai,
    VECTORS: vectors,
    GITHUB_REPO: "a/notas",
    GITHUB_BRANCH: "main",
    GITHUB_TOKEN: "x",
    CLIENTS: JSON.stringify([
      await client("leitor", ["read"]),
      await client("muse", ["read", "write"]),
      await client("chefe", ["read", "write", "admin"]),
    ]),
  } as unknown as Env;

  const send = (path: string, init: RequestInit = {}, token?: string) =>
    handle(
      new Request(`https://cerebro.test${path}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      }),
      env,
      gh.fetch as typeof fetch,
    );
  const rpc = async (who: keyof typeof TOKENS, method: string, params: unknown = {}) => {
    const res = await send("/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }, TOKENS[who]);
    return (await res.json()) as { result: any; error?: any };
  };
  /** Chama uma tool pela porta da frente: HTTP + auth + MCP. */
  const call = async (who: keyof typeof TOKENS, name: string, args: Record<string, unknown> = {}) => {
    const { result, error } = await rpc(who, "tools/call", { name, arguments: args });
    const text: string = result?.content?.[0]?.text ?? JSON.stringify(error);
    const failed = Boolean(error || result?.isError);
    return { failed, text, data: failed ? null : JSON.parse(text) };
  };
  return { gh, vectors, ai, env, send, rpc, call };
}
