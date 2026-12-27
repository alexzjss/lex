import { BrainError } from "./errors";
import { type Client, isAdmin } from "./auth";

/** Normaliza e valida um path de nota. Recusa em vez de "consertar". */
export function notePath(input: string): string {
  const path = input.normalize("NFC");
  const ok =
    path.length <= 200 &&
    path.endsWith(".md") &&
    !/[\\\p{C}?#%]/u.test(path) &&
    path.split("/").every((s) => s !== "" && s === s.trim() && !s.startsWith("."));
  if (!ok)
    throw new BrainError(
      "invalid",
      `Path inválido: "${input.slice(0, 200)}". Use um caminho relativo terminado em .md, sem "..", sem barra inicial e sem pastas ocultas. Ex.: projetos/proxio/estado.md`,
    );
  return path;
}

/** O playbook orienta todos os agentes, então só admin o altera. */
export const isPlaybook = (path: string): boolean => /^(contexto|skills)\//i.test(path);

export function assertCanChange(client: Client, path: string): void {
  if (isPlaybook(path) && !isAdmin(client))
    throw new BrainError(
      "forbidden",
      `"${path}" faz parte do playbook, que só um cliente admin altera. Se a mudança faz sentido, registre a proposta com capture e avise o Alex.`,
    );
}

const SECRETS: [string, RegExp][] = [
  ["chave privada", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["token do GitHub", /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ["chave de API (sk-)", /\bsk-[A-Za-z0-9_-]{24,}/],
  ["chave da AWS", /\b(AKIA|ASIA)[A-Z0-9]{16}\b/],
  ["chave do Google", /\bAIza[A-Za-z0-9_-]{35}/],
  ["token do Slack", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["JWT", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["token do Cérebro", /\bcrb_[A-Za-z0-9_-]{40,}/],
];

/** Barreira contra os formatos conhecidos. Não substitui o cuidado de quem escreve. */
export function assertNoSecrets(text: string): void {
  const hit = SECRETS.find(([, re]) => re.test(text));
  if (hit)
    throw new BrainError(
      "secret",
      `Nada foi gravado: o conteúdo parece conter um segredo (${hit[0]}). Remova o valor e tente de novo; anote só onde ele está guardado.`,
    );
}
