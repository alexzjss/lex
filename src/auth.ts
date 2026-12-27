import { z } from "zod";
import { sha256Hex } from "./text";

const Clients = z.array(
  z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    scopes: z.array(z.enum(["read", "write", "admin"])).min(1),
    token_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
);

export type Client = z.infer<typeof Clients>[number];

/** Devolve o cliente dono do token, ou null. Lança se CLIENTS estiver malformado. */
export async function authenticate(header: string | null, clientsJson: string): Promise<Client | null> {
  const clients = Clients.parse(JSON.parse(clientsJson));
  // "Bearer" é opcional porque alguns clientes mandam só a chave.
  const token = header?.match(/^(?:Bearer +)?(\S+)$/i)?.[1];
  if (!token) return null;
  const hash = await sha256Hex(token);
  return clients.find((c) => c.token_sha256 === hash) ?? null;
}

/** admin inclui write; write inclui read. */
export const canWrite = (c: Client): boolean => c.scopes.includes("write") || isAdmin(c);
export const isAdmin = (c: Client): boolean => c.scopes.includes("admin");
