-- Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- Creators table with 768-dimensional embedding (Xenova/bge-base-en-v1.5, fully local)
CREATE TABLE IF NOT EXISTS creators (
  username          TEXT PRIMARY KEY,
  bio               TEXT NOT NULL,
  content_style_tags JSONB NOT NULL DEFAULT '[]',
  projected_score   NUMERIC NOT NULL,
  metrics           JSONB NOT NULL DEFAULT '{}',
  embedding         vector(768)
);

-- IVFFlat index for fast approximate cosine-similarity search
-- probes will be set at query time for precision tuning
CREATE INDEX IF NOT EXISTS creators_embedding_idx
  ON creators
  USING ivfflat (embedding vector_cosine_ops)
  WITH (lists = 10);
