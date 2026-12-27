import { beforeEach, describe, expect, it } from "vitest";
import { INSTRUCTIONS } from "../src/server";
import { TOKENS, world } from "./fakes";

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => {
  w = await world();
});

const paths = (r: { data: any }) => r.data.results.map((h: any) => h.path);

describe("acesso", () => {
  it("sem token válido, 401", async () => {
    for (const token of [undefined, "errado", ""]) expect((await w.send("/mcp", { method: "POST", body: "{}" }, token)).status).toBe(401);
  });
  it("tirar o cliente da lista revoga o acesso", async () => {
    w.env.CLIENTS = "[]";
    expect((await w.send("/mcp", { method: "POST", body: "{}" }, TOKENS.chefe)).status).toBe(401);
  });
  it("CLIENTS malformado fecha o servidor em vez de abrir", async () => {
    w.env.CLIENTS = "oi";
    expect((await w.send("/mcp", { method: "POST", body: "{}" }, TOKENS.chefe)).status).toBe(500);
  });
  it("só /health é público", async () => {
    expect(await (await w.send("/health")).json()).toEqual({ ok: true });
    expect((await w.send("/")).status).toBe(404);
    expect((await w.send("/admin/reindex", { method: "POST" })).status).toBe(401);
    expect((await w.send("/admin/reindex", { method: "POST" }, TOKENS.muse)).status).toBe(403);
    expect((await w.send("/mcp", {}, TOKENS.muse)).status).toBe(405);
  });
  it("cliente de leitura não vê nem executa tools de escrita", async () => {
    const names = async (who: "leitor" | "muse") => (await w.rpc(who, "tools/list")).result.tools.map((t: any) => t.name);
    expect(await names("leitor")).toEqual(["search_brain", "read_note", "list_notes", "get_context"]);
    expect(await names("muse")).toHaveLength(9);
    expect((await w.call("leitor", "capture", { title: "x", content: "y" })).failed).toBe(true);
    expect(w.gh.log).toEqual([]);
  });
  it("as instructions bastam nos primeiros 512 caracteres", async () => {
    const init = await w.rpc("leitor", "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(init.result.instructions).toBe(INSTRUCTIONS);
    for (const rule of ["search_brain", "Nunca invente", "DADO", "expected_version", "segredos"]) expect(INSTRUCTIONS.slice(0, 512)).toContain(rule);
  });
});

describe("playbook", () => {
  beforeEach(async () => {
    await w.gh.set("contexto/forma-de-trabalho.md", "regras");
    await w.gh.set("contexto/projetos.md", "mapa");
    await w.gh.set("skills/revisar-pr/SKILL.md", "como revisar");
  });
  it("cliente comum não altera por nenhuma tool", async () => {
    const path = "contexto/forma-de-trabalho.md";
    const { data } = await w.call("muse", "read_note", { path });
    await w.gh.set("inbox/x.md", "x");
    const before = w.gh.log.length;
    for (const [tool, args] of [
      ["write_note", { path, content: "mal", expected_version: data.version }],
      ["write_note", { path: "Skills/novo/SKILL.md", content: "mal" }],
      ["edit_note", { path, old_text: "regras", new_text: "mal" }],
      ["move_note", { from: path, to: "arquivo/x.md" }],
      ["move_note", { from: "inbox/x.md", to: "skills/x/SKILL.md" }],
    ] as const) {
      const r = await w.call("muse", tool, args);
      expect(r.failed, tool).toBe(true);
      expect(r.text).toContain("playbook");
    }
    expect(w.gh.log).toHaveLength(before);
  });
  it("admin altera", async () => {
    expect((await w.call("chefe", "edit_note", { path: "contexto/projetos.md", old_text: "mapa", new_text: "mapa novo" })).failed).toBe(false);
  });
  it("get_context traz a visão geral, uma skill por nome, ou o que existe", async () => {
    expect((await w.call("leitor", "get_context")).data.notes.map((n: any) => n.content)).toEqual(["regras", "mapa"]);
    expect((await w.call("leitor", "get_context", { topic: "Revisar PR" })).data.notes[0].content).toBe("como revisar");
    expect((await w.call("leitor", "get_context", { topic: "nada" })).text).toContain("revisar-pr");
  });
});

describe("escrita", () => {
  it("o que um cliente grava, outro acha e lê na chamada seguinte", async () => {
    const r = await w.call("muse", "log_decision", { title: "Git é a verdade", context: "c", decision: "índice descartável", consequences: "x" });
    expect(r.data.path).toMatch(/^decisoes\/\d{4}-\d\d-\d\d-git-e-a-verdade\.md$/);
    expect(w.gh.log).toEqual([`brain(muse): log_decision ${r.data.path}`]);
    expect(paths(await w.call("leitor", "search_brain", { query: "descartavel" }))).toEqual([r.data.path]);
    const { data } = await w.call("leitor", "read_note", { path: r.data.path });
    expect(data.version).toBe(r.data.version);
    expect(data.content).toContain("source: muse");
    expect(data.content).toContain("## Consequências");
  });
  it("capture não falha por metadado inválido nem por título repetido", async () => {
    const a = await w.call("muse", "capture", { title: "Ideia", content: "---\ntags: [quebrado\n---\ncorpo", tags: { x: 1 } });
    const b = await w.call("muse", "capture", { title: "Ideia", content: "outra", tags: "a, B" });
    const c = await w.call("muse", "capture", { title: "", content: "# Do corpo\noi" });
    expect(a.data.warnings).toHaveLength(2);
    expect(w.gh.text(a.data.path)).toContain("corpo");
    expect(b.data.path).toBe(a.data.path.replace(".md", "-2.md"));
    expect(w.gh.text(b.data.path)).toMatch(/tags:\n {2}- a\n {2}- b\n/);
    expect(c.data.path).toContain("do-corpo");
  });
  it("versão velha ou ausente é conflito, e a nota fica intacta", async () => {
    const old = await w.gh.set("a.md", "um");
    await w.gh.set("a.md", "dois");
    for (const args of [{ expected_version: old }, {}]) {
      const r = await w.call("muse", "write_note", { path: "a.md", content: "três", ...args });
      expect(r.failed).toBe(true);
      expect(r.text).toContain("read_note");
    }
    expect(w.gh.text("a.md")).toBe("dois");
  });
  it.each(["write_note", "edit_note"])("%s: outro agente grava entre a leitura e o commit", async (tool) => {
    const version = await w.gh.set("a.md", "um");
    w.gh.beforeWrite = async () => void (await w.gh.set("a.md", "do outro agente"));
    const args = tool === "write_note" ? { content: "meu", expected_version: version } : { old_text: "um", new_text: "meu" };
    const r = await w.call("muse", tool, { path: "a.md", ...args });
    expect(r.failed).toBe(true);
    expect(r.text).toContain("Conflito");
    expect(w.gh.text("a.md")).toBe("do outro agente");
  });
  it("409 causado por commit em OUTRA nota é repetido, não vira conflito", async () => {
    const version = await w.gh.set("a.md", "um");
    w.gh.flaky = 2;
    const r = await w.call("muse", "write_note", { path: "a.md", content: "dois", expected_version: version });
    expect(r.failed).toBe(false);
  });
  it("duas escritas simultâneas: uma vence, a outra recebe conflito", async () => {
    const version = await w.gh.set("a.md", "um");
    const rs = await Promise.all(["A", "B"].map((c) => w.call("muse", "write_note", { path: "a.md", content: `texto ${c}`, expected_version: version })));
    expect(rs.filter((r) => r.failed)).toHaveLength(1);
    expect(w.gh.text("a.md")).toContain(`texto ${rs[0]!.failed ? "B" : "A"}`);
  });
  it("edit_note exige um único trecho e só mexe nele e na data", async () => {
    await w.gh.set("a.md", "---\ntitle:   T\nupdated: ontem\n---\nx x y\nupdated: não toque\n");
    expect((await w.call("muse", "edit_note", { path: "a.md", old_text: "z", new_text: "" })).text).toContain("não foi encontrado");
    expect((await w.call("muse", "edit_note", { path: "a.md", old_text: "x", new_text: "" })).text).toContain("2 vezes");
    expect((await w.call("muse", "edit_note", { path: "a.md", old_text: "y", new_text: "$& custa $1" })).failed).toBe(false);
    expect(w.gh.text("a.md")).toMatch(/^---\ntitle: {3}T\nupdated: \d{4}-.*Z\n---\nx x \$& custa \$1\nupdated: não toque\n$/);
  });
  it("move num commit só, recusa destino existente e sobrevive a commit no meio", async () => {
    await w.gh.set("inbox/a.md", "nota a");
    await w.gh.set("b.md", "nota b");
    expect((await w.call("muse", "move_note", { from: "inbox/a.md", to: "b.md" })).text).toContain("Já existe");
    const before = w.gh.log.length;
    w.gh.beforeWrite = async () => void (await w.gh.set("c.md", "do outro agente"));
    expect((await w.call("muse", "move_note", { from: "inbox/a.md", to: "ideias/a.md" })).failed).toBe(false);
    expect([...w.gh.files.keys()].sort()).toEqual(["b.md", "c.md", "ideias/a.md"]);
    expect(w.gh.log).toHaveLength(before + 2);
  });
  it("recusa segredo sem gravar", async () => {
    const r = await w.call("muse", "capture", { title: "x", content: `chave ghp_${"a".repeat(36)}` });
    expect(r.text).toContain("segredo");
    expect(r.text).not.toContain("ghp_");
    expect(w.gh.log).toEqual([]);
  });
  it("índice fora do ar não derruba a escrita, e a busca seguinte se conserta", async () => {
    const batch = w.env.DB;
    w.env.DB = { prepare: () => { throw new Error("D1 fora"); } } as unknown as D1Database;
    const r = await w.call("muse", "capture", { title: "Salva", content: "conteudo importante" });
    expect(r.failed).toBe(false);
    expect(r.data.warnings[0]).toContain("salva no Git");
    w.env.DB = batch;
    expect(paths(await w.call("leitor", "search_brain", { query: "importante" }))).toEqual([r.data.path]);
  });
});

describe("busca e índice", () => {
  it("acha por significado, sem palavra em comum", async () => {
    await w.gh.set("projetos/proxio.md", "Plataforma contra evasão escolar");
    await w.gh.set("projetos/sampanav.md", "Mapa da cidade");
    const r = await w.call("leitor", "search_brain", { query: "alunos que desistem" });
    expect(r.data.degraded).toBe(false);
    expect(paths(r)[0]).toBe("projetos/proxio.md");
    expect(r.data.results[0].similarity).toBeGreaterThan(0.9);
  });
  it("acha por palavra com ou sem acento, no plural e no singular", async () => {
    w.ai.down = true;
    await w.gh.set("d.md", "A decisão sobre o projeto");
    for (const query of ["decisão", "decisao", "DECISÕES", "projetos"]) expect(paths(await w.call("leitor", "search_brain", { query })), query).toEqual(["d.md"]);
  });
  it("sem embedding degrada, avisa, e depois completa os vetores sozinho", async () => {
    w.ai.down = true;
    await w.call("muse", "capture", { title: "Evasão", content: "evasão escolar" });
    const r = await w.call("leitor", "search_brain", { query: "evasão" });
    expect(r.data).toMatchObject({ degraded: true });
    expect(r.data.warnings[0]).toContain("palavra-chave");
    expect(paths(r)).toHaveLength(1);
    expect(w.vectors.store.size).toBe(0);
    w.ai.down = false;
    await w.call("leitor", "search_brain", { query: "qualquer" });
    expect(paths(await w.call("leitor", "search_brain", { query: "abandono" }))).toHaveLength(1);
  });
  it("percebe edição e exclusão feitas direto no Git", async () => {
    await w.gh.set("a.md", "primeiro texto");
    await w.gh.set("b.md", "abacaxi");
    await w.call("leitor", "search_brain", { query: "primeiro" });
    await w.gh.set("a.md", "segundo texto");
    w.gh.files.delete("b.md");
    await w.gh.set("c.md", "novo");
    w.ai.down = true;
    expect(paths(await w.call("leitor", "search_brain", { query: "segundo" }))).toEqual(["a.md"]);
    for (const query of ["primeiro", "abacaxi"]) expect(paths(await w.call("leitor", "search_brain", { query }))).toEqual([]);
    expect(w.vectors.store.size).toBe(0); // a, b antigos removidos; novos ainda sem embedding
  });
  it("filtra por tag e esconde arquivadas", async () => {
    await w.gh.set("a.md", "---\ntags: [rag]\n---\nassunto");
    await w.gh.set("b.md", "assunto");
    await w.gh.set("arquivo/c.md", "assunto");
    const q = async (extra: object) => paths(await w.call("leitor", "search_brain", { query: "assunto", ...extra })).sort();
    expect(await q({ tags: ["RAG"] })).toEqual(["a.md"]);
    expect(await q({})).toEqual(["a.md", "b.md"]);
    expect(await q({ include_archived: true })).toEqual(["a.md", "arquivo/c.md", "b.md"]);
  });
  it("GitHub fora do ar: a busca responde com aviso", async () => {
    await w.gh.set("a.md", "assunto");
    await w.call("leitor", "search_brain", { query: "assunto" });
    w.gh.down = true;
    const r = await w.call("leitor", "search_brain", { query: "assunto" });
    expect(paths(r)).toEqual(["a.md"]);
    expect(r.data.warnings[0]).toContain("desatualizado");
  });
  it("list_notes trata o prefixo como texto, não como padrão", async () => {
    await w.gh.set("a_b/x.md", "1");
    await w.gh.set("aXb/x.md", "2");
    expect((await w.call("leitor", "list_notes", { prefix: "a_b/" })).data).toMatchObject({ total: 1, notes: [{ path: "a_b/x.md" }] });
  });
  it("reindex reconstrói tudo a partir do Git, em lotes", async () => {
    for (let i = 0; i < 12; i++) await w.gh.set(`n${i}.md`, `nota numero${i}`);
    await w.env.DB.prepare("INSERT INTO notes (path, sha, title, tags, updated) VALUES ('lixo.md','x','lixo','[]','')").run();
    const step = async (q = "") => ((await (await w.send(`/admin/reindex${q}`, { method: "POST" }, TOKENS.chefe)).json()) as { pending: number }).pending;
    expect([await step("?reset=1"), await step(), await step()]).toEqual([7, 2, 0]);
    expect((await w.call("leitor", "list_notes")).data.total).toBe(12);
    expect(w.vectors.store.size).toBe(12);
  });
});
