export interface Env {
  DB: D1Database;
  AI: Ai;
  VECTORS: VectorizeIndex;
  GITHUB_REPO: string;
  GITHUB_BRANCH: string;
  /** Segredo: token fine-grained só com Contents (read/write) no repo de notas. */
  GITHUB_TOKEN: string;
  /** Segredo: JSON gerado por `npm run token`. Guarda só hashes. */
  CLIENTS: string;
  /** Só para testes locais. */
  GITHUB_API?: string;
}
