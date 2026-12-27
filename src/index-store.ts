import type { Env } from "./env";
import { messageOf } from "./errors";
import type { GitHub } from "./github";
import { describe } from "./note";
import { chunk, ftsQuery, rrf, sha256Hex } from "./text";

const MODEL = "@cf/baai/bge-m3";
const CANDIDATES = 50;
const PER_NOTE = 2;

export interface Hit {
  path: string;
  title: string;
  updated: string;
  excerpt: string;
  score: number;
  /** Cosseno com a consulta; null se o trecho só veio por palavra-chave. */
  similarity: number | null;
}

export interface NoteRow {
  path: string;
  title: string;
  tags: string[];
  updated: string;
}

type Row = { id: string; path: string; title: string; updated: string; text: string };

export class Index {
  constructor(
    private readonly env: Env,
    private readonly gh: GitHub,
  ) {}

  private async embed(texts: string[]): Promise<number[][]> {
    const out = (await this.env.AI.run(MODEL, { text: texts })) as { data?: number[][] };
    if (out.data?.length !== texts.length) throw new Error("resposta de embedding inesperada");
    return out.data;
  }

  private async dropVectors(ids: string[]): Promise<void> {
    // Um vetor órfão só ocupa espaço: a busca descarta ids que não estão no D1.
    for (let i = 0; i < ids.length; i += 500)
      await this.env.VECTORS.deleteByIds(ids.slice(i, i + 500)).catch((e: unknown) =>
        console.warn("vetores órfãos", messageOf(e)),
      );
  }

  private async idsOf(path: string): Promise<string[]> {
    const { results } = await this.env.DB.prepare("SELECT id FROM chunks WHERE path = ?").bind(path).all<{ id: string }>();
    return results.map((r) => r.id);
  }

  private clearStatements(path: string): D1PreparedStatement[] {
    const db = this.env.DB;
    return [
      db.prepare("DELETE FROM chunks_fts WHERE rowid IN (SELECT rid FROM chunks WHERE path = ?)").bind(path),
      db.prepare("DELETE FROM chunks WHERE path = ?").bind(path),
      db.prepare("DELETE FROM notes WHERE path = ?").bind(path),
    ];
  }

  async remove(path: string): Promise<void> {
    const ids = await this.idsOf(path);
    await this.env.DB.batch(this.clearStatements(path));
    await this.dropVectors(ids);
  }

  /** Reindexa uma nota. O texto entra numa transação; os vetores podem falhar e ser refeitos depois. */
  async put(path: string, sha: string, raw: string): Promise<string[]> {
    const db = this.env.DB;
    const { fm, body, warnings } = describe(raw, path);
    const { chunks, truncated } = chunk(body || fm.title);
    if (truncated) warnings.push("Nota longa demais: só o começo (cerca de 50 mil caracteres) entrou na busca. Divida em notas menores.");
    const prefix = `${(await sha256Hex(path)).slice(0, 16)}-${sha.slice(0, 16)}`;
    const old = await this.idsOf(path);
    const ids = chunks.map((_, ord) => `${prefix}-${ord}`);
    await db.batch([
      ...this.clearStatements(path),
      db
        .prepare("INSERT INTO notes (path, sha, title, tags, updated, archived) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(path, sha, fm.title, JSON.stringify(fm.tags), fm.updated, fm.status === "arquivado" || path.startsWith("arquivo/") ? 1 : 0),
      ...chunks.map((text, ord) =>
        db.prepare("INSERT INTO chunks (id, path, ord, text) VALUES (?, ?, ?, ?)").bind(ids[ord], path, ord, text),
      ),
      db
        .prepare("INSERT INTO chunks_fts (rowid, title, text) SELECT rid, ?, text FROM chunks WHERE path = ?")
        .bind(`${fm.title} ${fm.tags.join(" ")}`, path),
    ]);
    const keep = new Set(ids);
    await this.dropVectors(old.filter((id) => !keep.has(id)));
    try {
      await this.embedNote(path);
    } catch (e) {
      console.warn("embedding falhou", path, messageOf(e));
      warnings.push("A nota já é achada por palavra-chave; a busca por significado será completada depois.");
    }
    return warnings;
  }

  private async embedNote(path: string): Promise<void> {
    const { results } = await this.env.DB.prepare(
      "SELECT c.id, c.text, n.title, n.sha FROM chunks c JOIN notes n ON n.path = c.path WHERE c.path = ? ORDER BY c.ord",
    )
      .bind(path)
      .all<{ id: string; text: string; title: string; sha: string }>();
    const first = results[0];
    if (!first) return;
    const vectors = await this.embed(results.map((r) => `${r.title}\n${r.text}`));
    await this.env.VECTORS.upsert(results.map((r, i) => ({ id: r.id, values: vectors[i] ?? [] })));
    await this.env.DB.prepare("UPDATE notes SET embedded = 1 WHERE path = ? AND sha = ?").bind(path, first.sha).run();
  }

  private async healEmbeddings(limit: number): Promise<void> {
    const { results } = await this.env.DB.prepare("SELECT path FROM notes WHERE embedded = 0 LIMIT ?").bind(limit).all<{ path: string }>();
    for (const { path } of results) await this.embedNote(path);
  }

  /**
   * Alinha o índice ao último commit, comparando os SHAs. Cobre edições feitas direto no
   * GitHub/Obsidian e indexações que falharam. Devolve quantas notas ainda faltam.
   */
  async sync(limit: number): Promise<number> {
    const db = this.env.DB;
    const head = await this.gh.head();
    const seen = await db.prepare("SELECT value FROM meta WHERE key = 'commit'").first<string>("value");
    if (seen === head) return 0;
    const [tree, { results }] = await Promise.all([
      this.gh.notes(head),
      db.prepare("SELECT path, sha FROM notes").all<{ path: string; sha: string }>(),
    ]);
    const indexed = new Map(results.map((r) => [r.path, r.sha]));
    const live = new Set(tree.map((e) => e.path));
    const gone = results.filter((r) => !live.has(r.path));
    const changed = tree.filter((e) => indexed.get(e.path) !== e.sha);
    for (const { path } of gone.slice(0, limit)) await this.remove(path);
    for (const { path, sha } of changed.slice(0, limit)) await this.put(path, sha, await this.gh.blob(sha));
    const pending = Math.max(0, gone.length - limit) + Math.max(0, changed.length - limit);
    if (pending === 0)
      await db
        .prepare("INSERT INTO meta (key, value) VALUES ('commit', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(head)
        .run();
    return pending;
  }

  async reset(): Promise<void> {
    const { results } = await this.env.DB.prepare("SELECT id FROM chunks").all<{ id: string }>();
    await this.dropVectors(results.map((r) => r.id));
    await this.env.DB.batch(["chunks_fts", "chunks", "notes", "meta"].map((t) => this.env.DB.prepare(`DELETE FROM ${t}`)));
  }

  async search(query: string, opts: { limit: number; tags: string[]; includeArchived: boolean }): Promise<{ hits: Hit[]; degraded: boolean }> {
    const db = this.env.DB;
    const filter = `(?2 = 1 OR n.archived = 0) AND (?3 = '[]' OR EXISTS (
      SELECT 1 FROM json_each(n.tags) WHERE value IN (SELECT value FROM json_each(?3))))`;
    const select = `SELECT c.id, c.path, c.text, n.title, n.updated`;
    const params = [opts.includeArchived ? 1 : 0, JSON.stringify(opts.tags)] as const;

    const keyword = async (): Promise<Row[]> => {
      const match = ftsQuery(query);
      if (!match) return [];
      const { results } = await db
        .prepare(
          `${select} FROM chunks_fts f JOIN chunks c ON c.rid = f.rowid JOIN notes n ON n.path = c.path
           WHERE chunks_fts MATCH ?1 AND ${filter} ORDER BY bm25(chunks_fts, 3.0, 1.0) LIMIT ${CANDIDATES}`,
        )
        .bind(match, ...params)
        .all<Row>();
      return results;
    };

    const similarity = new Map<string, number>();
    const semantic = async (): Promise<Row[]> => {
      const [vector] = await this.embed([query]);
      const { matches } = await this.env.VECTORS.query(vector ?? [], { topK: CANDIDATES });
      for (const m of matches) similarity.set(m.id, m.score);
      const { results } = await db
        .prepare(
          `${select} FROM json_each(?1) j JOIN chunks c ON c.id = j.value JOIN notes n ON n.path = c.path
           WHERE ${filter} ORDER BY j.key`,
        )
        .bind(JSON.stringify(matches.map((m) => m.id)), ...params)
        .all<Row>();
      return results;
    };

    const [byWord, byMeaning] = await Promise.all([
      keyword(),
      semantic().catch((e: unknown) => {
        console.warn("busca só por palavra-chave", messageOf(e));
        return null;
      }),
    ]);
    if (byMeaning) await this.healEmbeddings(2).catch((e: unknown) => console.warn("embedding pendente", messageOf(e)));

    const rows = new Map([...byWord, ...(byMeaning ?? [])].map((r) => [r.id, r]));
    const perNote = new Map<string, number>();
    const hits: Hit[] = [];
    for (const [id, score] of rrf([byWord.map((r) => r.id), (byMeaning ?? []).map((r) => r.id)])) {
      const r = rows.get(id);
      const used = r ? (perNote.get(r.path) ?? 0) : PER_NOTE;
      if (!r || used >= PER_NOTE) continue;
      perNote.set(r.path, used + 1);
      hits.push({ path: r.path, title: r.title, updated: r.updated, excerpt: r.text, score: round(score), similarity: roundOrNull(similarity.get(id)) });
      if (hits.length === opts.limit) break;
    }
    return { hits, degraded: byMeaning === null };
  }

  async list(prefix: string, limit: number): Promise<{ total: number; notes: NoteRow[] }> {
    const where = "substr(path, 1, length(?1)) = ?1";
    const [rows, count] = await Promise.all([
      this.env.DB.prepare(`SELECT path, title, tags, updated FROM notes WHERE ${where} ORDER BY path LIMIT ?2`)
        .bind(prefix, limit)
        .all<Omit<NoteRow, "tags"> & { tags: string }>(),
      this.env.DB.prepare(`SELECT count(*) AS n FROM notes WHERE ${where}`).bind(prefix).first<number>("n"),
    ]);
    return { total: count ?? 0, notes: rows.results.map((r) => ({ ...r, tags: JSON.parse(r.tags) as string[] })) };
  }
}

const round = (n: number) => Math.round(n * 1e4) / 1e4;
const roundOrNull = (n: number | undefined) => (n === undefined ? null : round(n));
