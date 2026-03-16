import * as dotenv from 'dotenv';
dotenv.config();

import * as fs from 'fs';
import * as path from 'path';
import { searchCreators } from '../src/searchCreators';
import type { BrandProfile } from '../src/types';

// ---------------------------------------------------------------------------
// The required brand profile from the spec
// ---------------------------------------------------------------------------
const brandSmartHome: BrandProfile = {
  id: 'brand_smart_home',
  industries: ['Home', 'Tools & Hardware'],
  target_audience: {
    gender: 'FEMALE',
    age_ranges: ['25-34', '35-44'],
  },
  gmv: 50000,
};

// ---------------------------------------------------------------------------
// Queries to run (the spec requires the first one)
// ---------------------------------------------------------------------------
const queries = [
  'home organizer who reviews smart home gadgets and cleaning tools',
  'mom blogger who shows home improvement and DIY projects',
  'interior design creator focused on minimalist smart home setups',
];

async function main(): Promise<void> {
  for (const query of queries) {
    console.log(`\n${'='.repeat(70)}`);
    console.log(`Query: "${query}"`);
    console.log(`Brand: ${brandSmartHome.id}`);
    console.log('='.repeat(70));

    const results = await searchCreators(query, brandSmartHome);

    console.log(`\nTop ${results.length} results:\n`);
    results.forEach((creator, idx) => {
      console.log(
        `  ${idx + 1}. @${creator.username.padEnd(30)} ` +
        `final=${creator.scores.final_score.toFixed(4)}  ` +
        `sem=${creator.scores.semantic_score.toFixed(4)}  ` +
        `proj=${creator.scores.projected_score}  ` +
        `gmv=$${creator.metrics.total_gmv_30d.toLocaleString()}`
      );
    });
  }

  // ---------------------------------------------------------------------------
  // Write the required output JSON for the first (spec) query
  // ---------------------------------------------------------------------------
  console.log('\n\nGenerating output.json for spec query...');
  const specResults = await searchCreators(queries[0], brandSmartHome);

  const outputPath = path.resolve(__dirname, '../output/brand_smart_home.json');
  fs.writeFileSync(outputPath, JSON.stringify(specResults, null, 2), 'utf-8');
  console.log(`\nOutput written to: output/brand_smart_home.json`);
  console.log(`Total results: ${specResults.length}`);
}

main().catch(err => {
  console.error('Demo failed:', err);
  process.exit(1);
});
