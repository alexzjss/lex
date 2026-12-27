import { describe, expect, it } from "vitest";
import { notePath } from "../src/guard";
import { compose, describe as read } from "../src/note";
import { b64decode, b64encode, chunk, ftsQuery, localDate, MAX_CHUNKS, rrf, slugify } from "../src/text";

describe("paths", () => {
  it.each(["a.md", "projetos/próxio/estado atual.md", "skills/x/SKILL.md"])("aceita %s", (p) => expect(notePath(p)).toBe(p));
  it.each(["../a.md", "a/../b.md", "/a.md", "a.txt", "a//b.md", ".github/x.md", "a\\b.md", "a/.md", "", "a%2e.md", "a\n.md", "a?ref=x.md"])(
    "recusa %j",
    (p) => expect(() => notePath(p)).toThrow(/Path inválido/),
  );
});

describe("chunking", () => {
  it("não perde texto e respeita o tamanho", () => {
    const words = Array.from({ length: 900 }, (_, i) => `palavra${i}`);
    const { chunks, truncated } = chunk(words.join(" "));
    expect(truncated).toBe(false);
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(1200);
    const all = chunks.join(" ");
    for (const w of words) expect(all).toContain(w);
  });
  it("trechos vizinhos se sobrepõem, para uma frase cortada continuar achável", () => {
    const { chunks } = chunk(Array.from({ length: 400 }, (_, i) => `p${i}`).join(" "));
    expect(chunks[1]).toContain(chunks[0]!.slice(-100));
  });
  it("prefere cortar num título", () => {
    const { chunks } = chunk(`${"a ".repeat(450)}\n## Segunda\n${"b ".repeat(450)}`);
    expect(chunks[1]).toMatch(/^## Segunda/);
  });
  it("limita notas gigantes e avisa", () => {
    const r = chunk("x ".repeat(100_000));
    expect(r.chunks).toHaveLength(MAX_CHUNKS);
    expect(r.truncated).toBe(true);
  });
  it("nota vazia não gera trecho", () => expect(chunk("  \n ").chunks).toEqual([]));
});

describe("busca", () => {
  it("RRF põe na frente o que aparece nas duas listas", () => {
    expect([...rrf([["a", "b"], ["c", "b"]]).keys()][0]).toBe("b");
  });
  it("neutraliza a sintaxe do FTS5", () => {
    expect(ftsQuery('foo" OR NEAR(x) -bar*')).toBe('"foo" OR "or" OR "near" OR "x" OR "bar"');
    expect(ftsQuery("!!!")).toBeNull();
  });
  it("tira palavras vazias, mas não se só houver elas", () => {
    expect(ftsQuery("o que é a nota")).toBe('"nota"');
    expect(ftsQuery("o que")).toBe('"o" OR "que"');
  });
});

describe("notas", () => {
  const now = new Date("2026-12-27T01:30:00Z");
  it("a data é a de São Paulo, não a UTC", () => expect(localDate(now)).toBe("2026-12-26"));
  it("slug e base64 aguentam acento", () => {
    expect(slugify("Decisão: Próxio & ação!")).toBe("decisao-proxio-acao");
    expect(b64decode(b64encode("ação 🧠"))).toBe("ação 🧠");
  });
  it("YAML inválido não perde conteúdo", () => {
    const raw = "---\ntitle: [quebrado\n---\n\ncorpo";
    const { fm, body, warnings } = read(raw, "x/minha-nota.md");
    expect(body).toBe(raw);
    expect(fm.title).toBe("minha-nota");
    expect(warnings).toHaveLength(1);
  });
  it("sobrescrever sem frontmatter preserva criação, tags e campos desconhecidos", () => {
    const previous = "---\ntitle: T\ntags: [x]\ncreated: 2025-01-01\naliases: [y]\n---\n\nvelho\n";
    const { fm, text } = compose("novo", { path: "a.md", source: "muse", now, previous });
    expect(fm).toMatchObject({ title: "T", tags: ["x"], created: "2025-01-01", aliases: ["y"], updated: now.toISOString() });
    expect(text).toMatch(/---\n\nnovo\n$/);
  });
  it("valores inválidos viram padrão, com aviso", () => {
    const { fm, warnings } = compose("---\nstatus: talvez\ntags: 3\n---\noi", { path: "a.md", source: "muse", now });
    expect(fm).toMatchObject({ status: "ativo", tags: [], source: "muse", sensitivity: "normal" });
    expect(warnings).toHaveLength(2);
  });
});
