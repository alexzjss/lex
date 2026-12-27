export type ErrorCode =
  | "not_found"
  | "conflict"
  | "exists"
  | "invalid"
  | "forbidden"
  | "secret"
  | "upstream";

/** Erro esperado. A mensagem é lida por um LLM, então diz o que fazer a seguir. */
export class BrainError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
