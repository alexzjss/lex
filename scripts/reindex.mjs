// Apaga o índice e o reconstrói do Git, em lotes que cabem no plano grátis.
// Uso: CEREBRO_URL=https://... CEREBRO_TOKEN=<token admin> npm run reindex
const { CEREBRO_URL, CEREBRO_TOKEN } = process.env;
if (!CEREBRO_URL || !CEREBRO_TOKEN) {
  console.error("Defina CEREBRO_URL (ex.: https://cerebro.seu-usuario.workers.dev) e CEREBRO_TOKEN (token admin).");
  process.exit(1);
}
let last = Infinity;
for (let reset = "?reset=1"; ; reset = "") {
  const res = await fetch(new URL(`/admin/reindex${reset}`, CEREBRO_URL), {
    method: "POST",
    headers: { authorization: `Bearer ${CEREBRO_TOKEN}` },
  });
  if (!res.ok) {
    console.error(`Falhou (HTTP ${res.status}): ${await res.text()}`);
    process.exit(1);
  }
  const { pending } = await res.json();
  console.log(pending ? `Faltam ${pending} notas...` : "Índice reconstruído.");
  if (!pending) break;
  if (pending >= last) {
    console.error("A reindexação não está avançando. Veja os logs com: npx wrangler tail");
    process.exit(1);
  }
  last = pending;
}
