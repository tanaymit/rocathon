import * as dotenv from 'dotenv';
dotenv.config();

import { pool } from './db';
import { embed } from './embedder';
import type { BrandProfile, Creator, Industry, RankedCreator } from './types';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const CANDIDATE_LIMIT  = 50;   // vector retrieval pool size
const RETURN_LIMIT     = 10;   // final results returned

interface WeightConfig {
  semantic: number;
  projected: number;
  gmv: number;
  industry: number;
  demo: number;
  intent: number;
  engagement: number;
  views: number;
}

// Base weights before dynamic per-query calibration.
const BASE_WEIGHTS: WeightConfig = {
  semantic: 0.36,
  projected: 0.20,
  gmv: 0.16,
  industry: 0.12,
  demo: 0.04,
  intent: 0.07,
  engagement: 0.03,
  views: 0.02,
};

const INDUSTRY_KEYWORDS: Record<Industry, string[]> = {
  Health: ['health', 'wellness', 'fitness', 'nutrition', 'selfcare'],
  'Food & Beverage': ['food', 'recipe', 'kitchen', 'drink', 'cooking'],
  Beauty: ['beauty', 'skincare', 'makeup', 'cosmetics', 'hair'],
  Fashion: ['fashion', 'outfit', 'style', 'clothing', 'wardrobe'],
  "Fashion (Men's)": ['menswear', 'men', 'grooming', 'streetwear', 'tailoring'],
  'Toys & Hobbies': ['toy', 'kids', 'hobby', 'game', 'collectible'],
  Home: ['home', 'interior', 'decor', 'organizer', 'apartment', 'minimalist'],
  'Baby & Maternity': ['baby', 'maternity', 'newborn', 'parenting', 'toddler'],
  'Phones & Electronics': ['phone', 'electronics', 'gadget', 'tech', 'smart'],
  'Sports & Outdoors': ['sports', 'outdoor', 'hike', 'camping', 'workout'],
  'Tools & Hardware': ['tools', 'hardware', 'diy', 'repair', 'cleaning', 'plumbing', 'electrical'],
  Pet: ['pet', 'dog', 'cat', 'animal', 'puppy'],
  Books: ['book', 'reading', 'author', 'novel', 'literature'],
  'Computer & Office Equipment': ['office', 'computer', 'desk', 'productivity', 'remote'],
};

// Penalty multiplier applied to any creator with zero 30-day GMV
// (satisfies the hard constraint: high vibe / zero GMV < good vibe / high GMV)
const ZERO_GMV_PENALTY = 0.70;

// Off-topic creators are down-weighted to reduce cross-category false positives
const INDUSTRY_MISMATCH_PENALTY = 0.90;
const TOPICAL_MISMATCH_PENALTY = 0.82;
const LOW_SEMANTIC_THRESHOLD = 0.66;
const LOW_INTENT_THRESHOLD = 0.25;
const FULL_INDUSTRY_COVERAGE_BONUS = 1.03;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------


/**
 * Normalize projected_score (60–100) to 0–1.
 * Score of 60 → 0.0, score of 100 → 1.0.
 */
function normalizeProjected(score: number): number {
  return Math.max(0, Math.min(1, (score - 60) / 40));
}

/**
 * Log-scale GMV normalizer.
 * Avoids one mega-creator monopolizing the signal; handles zero cleanly.
 */
function normalizeGmv(gmv: number, maxGmv: number): number {
  if (maxGmv <= 0) return 0;
  return Math.log1p(gmv) / Math.log1p(maxGmv);
}

function normalizeRange(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

function normalizeWeights(weights: WeightConfig): WeightConfig {
  const sum =
    weights.semantic +
    weights.projected +
    weights.gmv +
    weights.industry +
    weights.demo +
    weights.intent +
    weights.engagement +
    weights.views;

  if (sum <= 0) return BASE_WEIGHTS;

  return {
    semantic: weights.semantic / sum,
    projected: weights.projected / sum,
    gmv: weights.gmv / sum,
    industry: weights.industry / sum,
    demo: weights.demo / sum,
    intent: weights.intent / sum,
    engagement: weights.engagement / sum,
    views: weights.views / sum,
  };
}

function clampNonNegative(value: number): number {
  return Math.max(0, value);
}

/**
 * Brand industry overlap: fraction of brand's required industries
 * that the creator covers.
 */
function industryMatchScore(creatorTags: Industry[], brandIndustries: Industry[]): number {
  if (brandIndustries.length === 0) return 1;
  const tagSet = new Set(creatorTags);
  const matches = brandIndustries.filter(i => tagSet.has(i)).length;
  return matches / brandIndustries.length;
}

/**
 * Demographic match:
 * - 0.6 weight: gender match (1 = match, 0 = mismatch)
 * - 0.4 weight: age range overlap ratio
 */
function demoMatchScore(creator: Creator, brand: BrandProfile): number {
  const genderMatch = creator.metrics.demographics.major_gender === brand.target_audience.gender ? 1 : 0;

  const brandAges   = new Set(brand.target_audience.age_ranges);
  const creatorAges = creator.metrics.demographics.age_ranges;
  const ageOverlap  = creatorAges.length === 0
    ? 0
    : creatorAges.filter(a => brandAges.has(a)).length / creatorAges.length;

  return 0.6 * genderMatch + 0.4 * ageOverlap;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(token => token.length > 2);
}

/**
 * Lightweight lexical intent fit.
 * Measures overlap between query tokens and creator profile text tokens.
 */
function intentMatchScore(query: string, creator: Creator): number {
  const queryTokens = new Set(tokenize(query));
  if (queryTokens.size === 0) return 0;

  const profileText = `${creator.bio} ${creator.content_style_tags.join(' ')}`;
  const profileTokens = new Set(tokenize(profileText));

  let overlap = 0;
  for (const token of queryTokens) {
    if (profileTokens.has(token)) overlap += 1;
  }

  return overlap / queryTokens.size;
}

function queryIndustryScore(queryTokens: Set<string>, industry: Industry): number {
  const keywords = INDUSTRY_KEYWORDS[industry];
  const matches = keywords.filter(keyword => queryTokens.has(keyword)).length;
  return matches / keywords.length;
}

function deriveDynamicWeights(query: string, brandProfile: BrandProfile): WeightConfig {
  const queryTokens = new Set(tokenize(query));
  const dynamic = { ...BASE_WEIGHTS };

  if (queryTokens.size === 0) {
    return BASE_WEIGHTS;
  }

  const industryScores = Object.keys(INDUSTRY_KEYWORDS).map(industry => ({
    industry: industry as Industry,
    score: queryIndustryScore(queryTokens, industry as Industry),
  }));

  let strongestIndustry: Industry = 'Home';
  let strongestIndustryScore = -1;
  for (const item of industryScores) {
    if (item.score > strongestIndustryScore) {
      strongestIndustry = item.industry;
      strongestIndustryScore = item.score;
    }
  }

  const brandScores = brandProfile.industries.map(industry => queryIndustryScore(queryTokens, industry));
  const brandIntentStrength =
    brandScores.length === 0 ? 0 : brandScores.reduce((acc, score) => acc + score, 0) / brandScores.length;

  const strongestIsBrandIndustry = brandProfile.industries.includes(strongestIndustry);

  if (brandIntentStrength >= 0.18) {
    dynamic.semantic += 0.02;
    dynamic.industry += 0.03;
    dynamic.intent += 0.02;
    dynamic.projected -= 0.04;
    dynamic.gmv -= 0.03;
  } else if (strongestIndustryScore >= 0.22 && !strongestIsBrandIndustry) {
    // Query looks category-specific but outside the brand profile,
    // so prefer relevance over pure commerce.
    dynamic.semantic += 0.04;
    dynamic.intent += 0.03;
    dynamic.projected -= 0.04;
    dynamic.gmv -= 0.03;
  } else if (strongestIndustryScore < 0.12) {
    // Very broad query: lean slightly more on business quality signals.
    dynamic.projected += 0.02;
    dynamic.gmv += 0.02;
    dynamic.semantic -= 0.02;
    dynamic.intent -= 0.01;
    dynamic.industry -= 0.01;
  }

  // Short queries are often sparse; favor semantic + intent matching.
  if (queryTokens.size <= 4) {
    dynamic.semantic += 0.01;
    dynamic.intent += 0.01;
    dynamic.projected -= 0.01;
    dynamic.gmv -= 0.01;
  }

  return normalizeWeights({
    semantic: clampNonNegative(dynamic.semantic),
    projected: clampNonNegative(dynamic.projected),
    gmv: clampNonNegative(dynamic.gmv),
    industry: clampNonNegative(dynamic.industry),
    demo: clampNonNegative(dynamic.demo),
    intent: clampNonNegative(dynamic.intent),
    engagement: clampNonNegative(dynamic.engagement),
    views: clampNonNegative(dynamic.views),
  });
}

// ---------------------------------------------------------------------------
// Row type returned by pgvector query
// ---------------------------------------------------------------------------
interface CreatorRow {
  username:           string;
  bio:                string;
  content_style_tags: Industry[];
  projected_score:    number;
  metrics:            Creator['metrics'];
  semantic_score:     number;   // cosine similarity from pgvector (0–1)
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Search and rank creators for a given natural-language query and brand profile.
 *
 * Pipeline:
 *  1. Embed the query (Xenova/bge-base-en-v1.5, 768d)
 *  2. Retrieve top-50 by cosine similarity from pgvector
 *  3. Dynamically calibrate weights from query intent and apply hybrid re-ranking
 *  4. Enforce zero-GMV penalty (hard constraint)
 *  5. Return top-10 RankedCreator[] sorted by final_score desc
 */
export async function searchCreators(
  query: string,
  brandProfile: BrandProfile
): Promise<RankedCreator[]> {
  // ── Step 1: Embed the query ────────────────────────────────────────────────
  const queryEmbedding = await embed(query);
  const vectorLiteral  = `[${queryEmbedding.join(',')}]`;

  // ── Step 2: Vector retrieval — top CANDIDATE_LIMIT by cosine similarity ───
  // ivfflat.probes=10 trades a small amount of speed for recall accuracy
  const client = await pool.connect();
  let rows: CreatorRow[];
  try {
    await client.query('SET ivfflat.probes = 10');
    const result = await client.query<CreatorRow>(
      `SELECT
         username,
         bio,
         content_style_tags,
         projected_score,
         metrics,
         1 - (embedding <=> $1::vector) AS semantic_score
       FROM creators
       ORDER BY embedding <=> $1::vector
       LIMIT $2`,
      [vectorLiteral, CANDIDATE_LIMIT]
    );
    rows = result.rows;
  } finally {
    client.release();
  }

  if (rows.length === 0) return [];

  // ── Step 3: Compute normalisation baseline (max GMV in the candidate set) ─
  const maxGmv = Math.max(...rows.map(r => r.metrics.total_gmv_30d));
  const minViews = Math.min(...rows.map(r => r.metrics.avg_views_30d));
  const maxViews = Math.max(...rows.map(r => r.metrics.avg_views_30d));
  const minEngagement = Math.min(...rows.map(r => r.metrics.engagement_rate));
  const maxEngagement = Math.max(...rows.map(r => r.metrics.engagement_rate));
  const dynamicWeights = deriveDynamicWeights(query, brandProfile);

  // ── Step 4: Hybrid re-ranking ──────────────────────────────────────────────
  const ranked: RankedCreator[] = rows.map(row => {
    const creator: Creator = {
      username:           row.username,
      bio:                row.bio,
      content_style_tags: row.content_style_tags,
      projected_score:    Number(row.projected_score),
      metrics:            row.metrics,
    };

    const semanticScore  = row.semantic_score;                                 // 0–1
    const projectedNorm  = normalizeProjected(Number(row.projected_score));    // 0–1
    const gmvNorm        = normalizeGmv(row.metrics.total_gmv_30d, maxGmv);   // 0–1
    const industryScore  = industryMatchScore(row.content_style_tags, brandProfile.industries); // 0–1
    const demoScore      = demoMatchScore(creator, brandProfile);              // 0–1
    const intentScore    = intentMatchScore(query, creator);                   // 0–1
    const viewsNorm      = normalizeRange(row.metrics.avg_views_30d, minViews, maxViews); // 0–1
    const engageNorm     = normalizeRange(row.metrics.engagement_rate, minEngagement, maxEngagement); // 0–1

    let finalScore =
      dynamicWeights.semantic * semanticScore +
      dynamicWeights.projected * projectedNorm +
      dynamicWeights.gmv * gmvNorm +
      dynamicWeights.industry * industryScore +
      dynamicWeights.demo * demoScore +
      dynamicWeights.intent * intentScore +
      dynamicWeights.engagement * engageNorm +
      dynamicWeights.views * viewsNorm;

    // Reward creators that fully cover the brand's industry focus.
    if (industryScore === 1) {
      finalScore *= FULL_INDUSTRY_COVERAGE_BONUS;
    }

    // Soft topical gate:
    // 1) always apply a small penalty for brand-industry mismatch
    // 2) apply stronger penalty when both semantic and intent are weak
    if (industryScore === 0) {
      finalScore *= INDUSTRY_MISMATCH_PENALTY;
    }
    if (
      industryScore === 0 &&
      semanticScore < LOW_SEMANTIC_THRESHOLD &&
      intentScore < LOW_INTENT_THRESHOLD
    ) {
      finalScore *= TOPICAL_MISMATCH_PENALTY;
    }

    // Hard constraint: zero GMV must rank meaningfully lower
    if (row.metrics.total_gmv_30d === 0) {
      finalScore *= ZERO_GMV_PENALTY;
    }

    return {
      ...creator,
      scores: {
        semantic_score:  Math.round(semanticScore  * 10000) / 10000,
        projected_score: Number(row.projected_score),
        final_score:     Math.round(finalScore     * 10000) / 10000,
      },
    };
  });

  // ── Step 5: Sort and return top results ───────────────────────────────────
  return ranked
    .sort((a, b) => b.scores.final_score - a.scores.final_score)
    .slice(0, RETURN_LIMIT);
}
