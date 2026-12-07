import type { Pricing } from '../engine/types.js';
import { passFacts } from '../events/ces2027/passFacts.js';
import { PASS_SOURCES } from './sources.js';

export const PRICING: Pricing = {
  currency: 'USD', tiers: passFacts.tiers, delegation: passFacts.delegation, sources: PASS_SOURCES,
};
