import assert from 'node:assert/strict';
import { it } from 'node:test';
import { comparePassPlans } from '../src/engine/passPlans.js';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import { PRICING } from '../src/data/pricing.js';
import { SAMPLE_DATASET } from '../src/data/sample.js';
import { PLAN_CONFIG } from '../src/config.js';

it('공통 비교는 행사 설정을 하나라도 빠뜨리면 계산하지 않으며 빈 명부는 그대로 사용합니다', () => {
  const config = { ...PLAN_CONFIG };
  const dataset = { ...SAMPLE_DATASET, activities: [], tracks: [] };
  const pricing = { ...PRICING, tiers: [] };
  const options = { config, dataset, pricing };
  for (const missing of ['config', 'dataset', 'pricing']) {
    assert.throws(() => comparePassPlans(EXAMPLE_HANBIT, [], { ...options, [missing]: undefined }));
  }
  let total = -1;
  comparePassPlans(EXAMPLE_HANBIT, (activities) => { total = activities.length; return []; }, options);
  assert.equal(total, 0);
});
