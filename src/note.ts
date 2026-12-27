import { parse, stringify } from "yaml";
import { localDate } from "./text";

export type Frontmatter = Record<string, unknown> & {
  title: string;
  tags: string[];
  created: string;
  updated: string;
  source: string;
  status: "ativo" | "arquivado";
  sensitivity: "normal" | "interno";
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Separa frontmatter e corpo. YAML inválido fica no corpo: nada se perde. */
export function split(raw: string): { data: Record<string, unknown>; body: string; valid: boolean } {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const m = text.match(/^---\n([\s\S]*?)\n?---(?:\n|$)/);
  if (!m) return { data: {}, body: text, valid: true };
  try {
    const data: unknown = parse(m[1] ?? "") ?? {};
    if (isRecord(data)) return { data, body: text.slice(m[0].length), valid: true };
  } catch {
    // cai no retorno abaixo
  }
  return { data: {}, body: text, valid: false };
}

export function cleanTags(input: unknown): { tags: string[]; ok: boolean } {
  if (input === undefined || input === null) return { tags: [], ok: true };
  const list = typeof input === "string" ? input.split(",") : Array.isArray(input) ? input : null;
  if (!list) return { tags: [], ok: false };
  const strings = list.filter((t): t is string | number => typeof t === "string" || typeof t === "number");
  const tags = strings.map((t) => String(t).trim().replace(/^#/, "").toLowerCase()).filter(Boolean);
  return { tags: [...new Set(tags)].slice(0, 20), ok: strings.length === list.length };
}

const text = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, 200) : undefined;

export function titleFrom(body: string, path?: string): string {
  const heading = body.match(/^#{1,6} +(.+)$/m)?.[1];
  const line = body.split("\n").find((l) => l.trim());
  const file = path?.split("/").at(-1)?.replace(/\.md$/, "");
  return text(heading) ?? file ?? text(line)?.slice(0, 80) ?? "Sem título";
}

/** Lê os metadados com defaults, para o índice. Nunca falha. */
export function describe(raw: string, path: string): { fm: Frontmatter; body: string; warnings: string[] } {
  const { data, body, valid } = split(raw);
  return complete(data, body, valid, { path });
}

interface Defaults {
  path?: string;
  source?: string;
  now?: Date;
}

function complete(data: Record<string, unknown>, body: string, valid: boolean, d: Defaults) {
  const warnings: string[] = [];
  if (!valid) warnings.push("Frontmatter YAML inválido: mantido no corpo da nota e substituído por valores padrão.");
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
    const v = data[key];
    if (allowed.includes(v as T)) return v as T;
    if (v !== undefined && v !== null) warnings.push(`${key} inválido; usado "${fallback}".`);
    return fallback;
  };
  const tags = cleanTags(data.tags);
  if (!tags.ok) warnings.push("tags inválidas foram ignoradas; use uma lista de textos.");
  const fm: Frontmatter = {
    ...data,
    title: text(data.title) ?? titleFrom(body, d.path),
    tags: tags.tags,
    created: text(data.created) ?? (d.now ? localDate(d.now) : ""),
    updated: d.now ? d.now.toISOString() : (text(data.updated) ?? ""),
    source: text(data.source) ?? d.source ?? "manual",
    status: pick("status", ["ativo", "arquivado"], "ativo"),
    sensitivity: pick("sensitivity", ["normal", "interno"], "normal"),
  };
  return { fm, body, warnings };
}

/**
 * Monta o arquivo final. Campos ausentes vêm de `previous` (a versão que está sendo
 * sobrescrita), para uma reescrita sem frontmatter não apagar tags e data de criação.
 */
export function compose(
  raw: string,
  opts: { path?: string; source: string; now: Date; previous?: string; fields?: Record<string, unknown> },
): { text: string; fm: Frontmatter; warnings: string[] } {
  const { data, body, valid } = split(raw);
  const previous = opts.previous === undefined ? {} : split(opts.previous).data;
  const merged = { ...previous, ...data, ...opts.fields };
  const { fm, warnings } = complete(merged, body, valid, opts);
  return { text: `---\n${stringify(fm)}---\n\n${body.trim()}\n`, fm, warnings };
}
