import * as dotenv from 'dotenv';
dotenv.config();

import * as fs from 'fs';
import * as path from 'path';
import { pool } from '../src/db';
import { embed } from '../src/embedder';
import type { Creator } from '../src/types';

// ---------------------------------------------------------------------------
// Build the text we embed for each creator:
// bio + all content_style_tags joined together gives both voice and category
// ---------------------------------------------------------------------------
function buildEmbedText(creator: Creator): string {
  const tags = creator.content_style_tags.join(', ');
  return `${creator.bio} [${tags}]`;
}

// ---------------------------------------------------------------------------
// Upsert one creator row (idempotent re-runs)
// ---------------------------------------------------------------------------
async function upsertCreator(creator: Creator, embedding: number[]): Promise<void> {
  const vectorLiteral = `[${embedding.join(',')}]`;
  await pool.query(
    `INSERT INTO creators
       (username, bio, content_style_tags, projected_score, metrics, embedding)
     VALUES ($1, $2, $3::jsonb, $4, $5::jsonb, $6::vector)
     ON CONFLICT (username)
     DO UPDATE SET
       bio               = EXCLUDED.bio,
       content_style_tags = EXCLUDED.content_style_tags,
       projected_score   = EXCLUDED.projected_score,
       metrics           = EXCLUDED.metrics,
       embedding         = EXCLUDED.embedding`,
    [
      creator.username,
      creator.bio,
      JSON.stringify(creator.content_style_tags),
      creator.projected_score,
      JSON.stringify(creator.metrics),
      vectorLiteral,
    ]
  );
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main(): Promise<void> {
  const creatorsPath = path.resolve(__dirname, '../creators.json');
  const creators: Creator[] = JSON.parse(fs.readFileSync(creatorsPath, 'utf-8'));
  console.log(`Loaded ${creators.length} creators from creators.json`);
  console.log('Embedding with Xenova/bge-base-en-v1.5 (fully local — no API key needed)\n');

  for (let i = 0; i < creators.length; i++) {
    const creator = creators[i];
    const text = buildEmbedText(creator);
    const embedding = await embed(text);
    await upsertCreator(creator, embedding);
    process.stdout.write(`\r  Upserted ${i + 1} / ${creators.length}`);
  }

  console.log('\n\nIngest complete.');
  await pool.end();
}

main().catch(err => {
  console.error('Ingest failed:', err);
  process.exit(1);
});
