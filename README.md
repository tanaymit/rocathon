# RoC Hackathon - Hybrid Creator Search Engine

TypeScript + PostgreSQL/pgvector hybrid retrieval and dynamic re-ranking for creator discovery.

The system combines semantic retrieval with commerce and audience signals, then adapts weights per query intent to reduce false positives on hidden tests.

## Challenge Fit

- TypeScript (Node.js): yes
- Vector DB approach: yes (pgvector cosine retrieval)
- Retrieval stage: top-50 semantic candidates
- Re-ranking stage: dynamic weighted hybrid score
- Hard constraint enforced: zero-GMV creators are penalized
- Required API implemented: `searchCreators(query, brandProfile)` in `src/searchCreators.ts`

## Architecture

```
Query
  -> Local embedding model (Xenova/bge-base-en-v1.5, 768d)
  -> pgvector cosine retrieval (Top 50)
  -> Dynamic hybrid re-ranking
  -> Top 10 RankedCreator[]
```

## Scoring (Dynamic)

Base signals used by re-ranking:

- semantic similarity
- projected score (normalized)
- GMV (log normalized)
- brand-industry overlap
- demographic fit
- lexical query intent match
- engagement rate quality signal
- average views quality signal

Dynamic behavior:

- Per-query intent detection from industry keyword maps
- Weight calibration based on query specificity and brand-industry alignment
- Weight normalization to keep total influence stable

Guardrails:

- Zero GMV penalty (`x0.70`)
- Industry mismatch penalty
- Stronger topical mismatch penalty for low semantic + low intent combinations
- Small bonus for full brand-industry coverage

## Prerequisites

- Node.js 18+
- npm
- One of:
  - Docker Desktop (recommended local setup)
  - Hosted PostgreSQL with pgvector (for example Supabase)

No OpenAI key is required. Embeddings are fully local via `@xenova/transformers`.

## Quick Start (Evaluator-Friendly)

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

For local Docker Postgres, default values are already suitable:

```env
PGHOST=localhost
PGPORT=5432
PGUSER=roc
PGPASSWORD=roc
PGDATABASE=roc
# DB_SSL=false
```

### 3. Start database (Docker path)

```bash
npm run db:up
```

This runs `db/init.sql` automatically and creates:

- `vector` extension
- `creators` table (`vector(768)`)
- IVFFlat cosine index

### 4. Ingest dataset

```bash
npm run ingest
```

This reads `creators.json`, builds embeddings for `bio + tags`, and upserts rows into Postgres.

Note: first run downloads the local model once (cached afterward).

### 5. Run demo / generate submission output

```bash
npm run demo
```

Writes output to `output/brand_smart_home.json`.

### 6. Generate the exact JSON required by the submission form

```bash
npm run submit:json
```

This generates:

- `output/submission_affordable_home_decor.json`

Using exactly:

- Query: `"Affordable home decor for small apartments"`
- Brand profile: `brand_smart_home`

## Hosted DB Alternative (No Docker)

If Docker is unavailable:

1. Provision Postgres with pgvector.
2. Run `db/init.sql` manually.
3. Set in `.env`:

```env
DATABASE_URL=postgresql://...
DB_SSL=true
```

Then run:

```bash
npm run ingest
npm run demo
```

## Project Structure

```
creators.json
docker-compose.yml
db/init.sql
src/types.ts
src/embedder.ts
src/db.ts
src/searchCreators.ts
scripts/ingest.ts
scripts/demo.ts
output/brand_smart_home.json
```

## Useful Commands

```bash
npm run build     # type-check
npm run ingest    # embed + load creators
npm run demo      # run retrieval + ranking demo
npm run submit:json # generate required submission JSON file
npm run db:up     # start docker postgres
npm run db:down   # stop docker postgres
```

## Submission Checklist (Matches Portal Form)

Fill the form with:

1. Full Name
2. Email Address
3. Git repo link
4. Loom link (optional but recommended)

Upload this file:

- `output/submission_affordable_home_decor.json`

Expected format:

- `RankedCreator[]`
- exactly 10 objects
- each object includes:
  - `username`
  - `scores.semantic_score`
  - `scores.projected_score`
  - `scores.final_score`

This repository's generated output includes full metrics as additional context.

