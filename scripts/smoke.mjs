// Prova o deploy de ponta a ponta: GitHub, D1, Vectorize e Workers AI de verdade.
// Cria uma nota de teste e a arquiva no fim (3 commits no repo de notas).
// Uso: CEREBRO_URL=https://... CEREBRO_TOKEN=<token write ou admin> npm run smoke
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const { CEREBRO_URL, CEREBRO_TOKEN } = process.env;
if (!CEREBRO_URL || !CEREBRO_TOKEN) {
  console.error("Defina CEREBRO_URL (ex.: https://cerebro.seu-usuario.workers.dev) e CEREBRO_TOKEN (token write ou admin).");
  process.exit(1);
}
const url = new URL("/mcp", CEREBRO_URL);
let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok   " : "FALHA"} ${name}${detail ? ` (${detail})` : ""}`);
};

check("sem token, 401", (await fetch(url, { method: "POST", body: "{}" })).status === 401);

const mcp = new Client({ name: "smoke", version: "1" });
await mcp.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${CEREBRO_TOKEN}` } } }));
const call = async (name, args = {}) => {
  const r = await mcp.callTool({ name, arguments: args });
  const text = r.content[0].text;
  return r.isError ? { error: text } : JSON.parse(text);
};
const must = async (name, args) => {
  const r = await call(name, args);
  if (r.error) {
    console.error(`FALHA ${name}: ${r.error}`);
    process.exit(1);
  }
  return r;
};

const id = Date.now().toString(36);
const note = await must("capture", { title: `Teste ${id}`, content: "Programa de combate à evasão escolar.", tags: ["smoke"] });
check("capture grava com commit", Boolean(note.commit), note.path);
check("read_note devolve a mesma versão", (await must("read_note", { path: note.path })).version === note.version);

const race = await Promise.all(
  ["A", "B"].map((x) => call("write_note", { path: note.path, content: `Combate à evasão escolar, versão ${x}.`, expected_version: note.version })),
);
const lost = race.filter((r) => r.error);
check("escrita simultânea: uma vence, a outra recebe conflito", lost.length === 1 && lost[0].error.startsWith("Conflito"), lost.map((r) => r.error.slice(0, 60)).join(" | ") || "as duas gravaram");

const find = async (query) => {
  const r = await must("search_brain", { query, tags: ["smoke"], limit: 30 });
  return { ...r, found: r.results.some((h) => h.path === note.path) };
};
check("busca por palavra, sem acento", (await find("evasao")).found);
let meaning;
const since = Date.now();
// O Vectorize publica vetores novos com atraso, que pode passar de um minuto.
console.log("...  esperando os vetores serem publicados (até 5 minutos)");
do {
  meaning = await find("estudantes que abandonam os estudos");
  if (meaning.found) break;
  await new Promise((r) => setTimeout(r, 10_000));
} while (Date.now() - since < 300_000);
const waited = `${Math.round((Date.now() - since) / 1000)} s`;
check("busca por significado", meaning.found && !meaning.degraded, meaning.degraded ? "degradada: veja o Workers AI/Vectorize" : waited);

const times = [];
for (let i = 0; i < 20; i++) {
  const t = performance.now();
  await must("search_brain", { query: `projeto ${i}` });
  times.push(performance.now() - t);
}
times.sort((a, b) => a - b);
check("p95 da busca abaixo de 2 s", times[18] < 2000, `${Math.round(times[18])} ms em 20 buscas`);

await must("move_note", { from: note.path, to: `arquivo/smoke-${id}.md` });
check("move_note arquiva", Boolean((await call("read_note", { path: note.path })).error));
console.log(failures ? `\n${failures} falha(s). Logs: npx wrangler tail` : "\nTudo certo.");
process.exit(failures ? 1 : 0);
