import * as dotenv from 'dotenv';
dotenv.config();

import * as fs from 'fs';
import * as path from 'path';
import { searchCreators } from '../src/searchCreators';
import type { BrandProfile } from '../src/types';

const submissionQuery = 'Affordable home decor for small apartments';

const brandSmartHome: BrandProfile = {
  id: 'brand_smart_home',
  industries: ['Home', 'Tools & Hardware'],
  target_audience: {
    gender: 'FEMALE',
    age_ranges: ['25-34', '35-44'],
  },
  gmv: 50000,
};

async function main(): Promise<void> {
  const results = await searchCreators(submissionQuery, brandSmartHome);

  const outputPath = path.resolve(__dirname, '../output/submission_affordable_home_decor.json');
  fs.writeFileSync(outputPath, JSON.stringify(results, null, 2), 'utf-8');

  console.log(`Query: ${submissionQuery}`);
  console.log(`Brand profile: ${brandSmartHome.id}`);
  console.log(`Results written: output/submission_affordable_home_decor.json`);
  console.log(`Result count: ${results.length}`);
}

main().catch(err => {
  console.error('Submission generation failed:', err);
  process.exit(1);
});
