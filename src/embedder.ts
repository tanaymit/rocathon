/**
 * Local embedding utility using @xenova/transformers.
 *
 * Model: Xenova/bge-base-en-v1.5
 *   - 768 dimensions
 *   - MTEB score comparable to OpenAI text-embedding-3-small
 *   - Runs fully locally — no API key, no network calls after first download
 *   - First run downloads ~130 MB to ~/.cache/huggingface; subsequent runs
 *     are instant (cached on disk).
 */

// Dynamic import avoids CJS/ESM interop issues at module load time
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _embedder: any = null;

const MODEL_NAME = 'Xenova/bge-base-en-v1.5';
export const EMBEDDING_DIM = 768;

async function getEmbedder(): Promise<any> {
  if (_embedder) return _embedder;

  // Use dynamic import so the ESM package loads correctly in a CJS context
  const { pipeline } = await import('@xenova/transformers');
  console.log(`[embedder] Loading model ${MODEL_NAME} (first run: ~130 MB download)...`);
  _embedder = await pipeline('feature-extraction', MODEL_NAME, {
    quantized: false, // float32 — full precision, better accuracy
  });
  console.log('[embedder] Model ready.');
  return _embedder;
}

/**
 * Embed a single string.
 * Returns a normalised 768-dimensional float vector.
 */
export async function embed(text: string): Promise<number[]> {
  const embedder = await getEmbedder();
  const output = await embedder(text, { pooling: 'mean', normalize: true });
  return Array.from(output.data as Float32Array);
}
