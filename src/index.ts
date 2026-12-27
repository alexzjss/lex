import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticate, isAdmin } from "./auth";
import { Brain } from "./brain";
import type { Env } from "./env";
import { messageOf } from "./errors";
import { GitHub } from "./github";
import { Index } from "./index-store";
import { createServer } from "./server";

const REINDEX_PER_CALL = 5;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => Response.json(body, { status, headers });

export async function handle(request: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);
  if (pathname === "/health" && request.method === "GET") return json(200, { ok: true });
  if (pathname !== "/mcp" && pathname !== "/admin/reindex") return json(404, { error: "Não encontrado." });

  let client;
  try {
    client = await authenticate(request.headers.get("authorization"), env.CLIENTS);
  } catch (e) {
    // Sem o conteúdo no log: a mensagem do JSON.parse pode citar um pedaço do segredo.
    console.error("CLIENTS ausente ou malformado", e instanceof Error ? e.name : "erro");
    return json(500, { error: "Servidor mal configurado: o segredo CLIENTS está ausente ou malformado. Veja o SETUP.md." });
  }
  if (!client) return json(401, { error: "Token ausente ou inválido. Envie o header Authorization: Bearer <token>." }, { "www-authenticate": "Bearer" });
  if (request.method !== "POST") return json(405, { error: "Use POST." }, { allow: "POST" });

  const gh = new GitHub(env, fetcher);
  const index = new Index(env, gh);

  if (pathname === "/admin/reindex") {
    if (!isAdmin(client)) return json(403, { error: "Só um cliente admin pode reindexar." });
    try {
      if (searchParams.get("reset") === "1") await index.reset();
      return json(200, { pending: await index.sync(REINDEX_PER_CALL) });
    } catch (e) {
      console.error("reindex falhou", messageOf(e));
      return json(502, { error: messageOf(e) });
    }
  }

  // Sem estado: um servidor MCP por requisição.
  const server = createServer(new Brain(gh, index, client), client);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export default { fetch: (request, env) => handle(request, env) } satisfies ExportedHandler<Env>;
