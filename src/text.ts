export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const fold = (s: string): string =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export const slugify = (s: string): string =>
  fold(s)
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-+|-+$/g, "") || "nota";

/** Data (YYYY-MM-DD) no fuso do Alex: à noite em São Paulo já é amanhã em UTC. */
export const localDate = (d: Date): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);

export function b64encode(s: string): string {
  let bin = "";
  const bytes = new TextEncoder().encode(s);
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}

export const b64decode = (s: string): string =>
  new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

export const CHUNK_SIZE = 1200;
export const CHUNK_OVERLAP = 150;
export const MAX_CHUNKS = 50;

/** Corta em ~1.200 caracteres, preferindo título, parágrafo, linha e espaço, nessa ordem. */
export function chunk(body: string): { chunks: string[]; truncated: boolean } {
  const text = body.trim();
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    if (chunks.length === MAX_CHUNKS) return { chunks, truncated: true };
    let end = Math.min(start + CHUNK_SIZE, text.length);
    if (end < text.length) {
      const window = text.slice(start, end);
      for (const sep of ["\n#", "\n\n", "\n", " "]) {
        const at = window.lastIndexOf(sep);
        if (at >= CHUNK_SIZE / 2) {
          end = start + at;
          break;
        }
      }
    }
    const piece = text.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= text.length) break;
    // Num título novo não há sobreposição: a seção anterior acabou ali.
    start = text.startsWith("\n#", end) ? end + 1 : end - CHUNK_OVERLAP;
  }
  return { chunks, truncated: false };
}

const STOPWORDS = new Set(
  ("a o as os um uma uns umas de do da dos das em no na nos nas por pelo pela para pra com sem sobre e ou que " +
    "qual quais quem quando onde como se me meu minha nos eu ele ela eles elas isso esse essa este esta foi " +
    "ser sao era tem ter ha ao aos mais mas ja nao").split(" "),
);

/**
 * Consulta FTS5. O SQLite não tem radicalização em português; cada palavra longa também
 * busca pelo prefixo, para "decisões" achar "decisão" e "projetos" achar "projeto".
 */
export function ftsQuery(query: string): string | null {
  const words = [...new Set(fold(query).match(/[\p{L}\p{N}]+/gu) ?? [])];
  const useful = words.filter((w) => !STOPWORDS.has(w));
  const terms = (useful.length ? useful : words).slice(0, 24).flatMap((w) => {
    const exact = `"${w}"`;
    return w.length >= 6 ? [exact, `"${w.slice(0, Math.max(5, w.length - 3))}"*`] : [exact];
  });
  return terms.length ? terms.join(" OR ") : null;
}

/** Reciprocal rank fusion: soma 1/(60+posição) de cada lista. */
export function rrf(lists: string[][]): Map<string, number> {
  const score = new Map<string, number>();
  for (const list of lists)
    list.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (61 + i)));
  return new Map([...score].sort((a, b) => b[1] - a[1]));
}
