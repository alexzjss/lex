-- Índice descartável: tudo aqui é reconstruível a partir do Git (npm run reindex).
CREATE TABLE notes (
  path TEXT PRIMARY KEY,
  sha TEXT NOT NULL,
  title TEXT NOT NULL,
  tags TEXT NOT NULL,                  -- array JSON
  updated TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  embedded INTEGER NOT NULL DEFAULT 0  -- 0 = falta gerar os vetores
);

CREATE TABLE chunks (
  rid INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,             -- mesmo id do vetor no Vectorize
  path TEXT NOT NULL,
  ord INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX chunks_path ON chunks(path);

CREATE VIRTUAL TABLE chunks_fts USING fts5(
  title, text, tokenize = "unicode61 remove_diacritics 2"
);

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
