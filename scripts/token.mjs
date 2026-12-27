// Cria (ou troca) o token de um cliente. Só o hash fica em clients.local.json.
// Uso: npm run token -- <cliente> <read|write|admin>     |  npm run token -- --revoke <cliente>
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const FILE = "clients.local.json";
const SCOPES = { read: ["read"], write: ["read", "write"], admin: ["read", "write", "admin"] };
const [first, second] = process.argv.slice(2);
const revoke = first === "--revoke";
const id = revoke ? second : first;

if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id ?? "") || (!revoke && !SCOPES[second])) {
  console.error("Uso: npm run token -- <cliente> <read|write|admin>\n     npm run token -- --revoke <cliente>\nO cliente usa só letras minúsculas, números e hífen. Ex.: claude-code");
  process.exit(1);
}

const clients = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : [];
const others = clients.filter((c) => c.id !== id);
if (revoke) {
  if (others.length === clients.length) {
    console.error(`Cliente "${id}" não existe em ${FILE}.`);
    process.exit(1);
  }
  writeFileSync(FILE, JSON.stringify(others));
  console.log(`"${id}" removido.`);
} else {
  const token = `crb_${randomBytes(32).toString("base64url")}`;
  others.push({ id, scopes: SCOPES[second], token_sha256: createHash("sha256").update(token).digest("hex") });
  writeFileSync(FILE, JSON.stringify(others));
  console.log(`Token de "${id}" (${second}). Copie agora, ele não aparece de novo:\n\n${token}\n`);
}
console.log(`Para valer, envie a lista ao servidor:\n\nnpx wrangler secret put CLIENTS < ${FILE}`);
