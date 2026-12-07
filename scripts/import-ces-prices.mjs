// Refresh CES product prices and purchase references from the checked ledger.
import {readFileSync, writeFileSync} from 'node:fs';
const ledger = JSON.parse(readFileSync(new URL('../outputs/CES2027-방문활동-20261207/입장상품과할인.json', import.meta.url), 'utf8'));
if (ledger.currency !== 'USD' || !ledger.public_prices.length || !ledger.as_of) throw new Error('가격 원장의 통화·판매 기간·확인일을 점검하십시오.');
const tiers = ledger.public_prices.map((r) => {
  if (!r.through || ![r.standard,r.premium].every((p) => Number.isFinite(p) && p >= 0)) throw new Error('판매 기간별 패스 가격을 확인하십시오.');
  return {from:r.start ?? null, until:r.through, standard:r.standard, premium:r.premium};
});
const standard = ledger.discount_evidence.find((r) => r.name === '국제 대표단 Standard Pass');
const premium = ledger.discount_evidence.find((r) => r.name === '국제 대표단 Premium Pass 할인');
if (standard?.amount?.type !== 'published_registration_fee' || premium?.amount?.unit !== 'percent' ||
    !Number.isFinite(premium.amount.value) || premium.amount.value < 0 || premium.amount.value > 100)
  throw new Error('대표단 등록 경로의 적용 금액을 확인하십시오.');
if (!Number.isInteger(ledger.premium_from_distinct_tracks) || ledger.premium_from_distinct_tracks < 1)
  throw new Error('유료 트랙의 Premium 전환 기준을 확인하십시오.');
const facts = {premiumFromTracks:ledger.premium_from_distinct_tracks, checked:ledger.as_of.slice(0,10), tiers,
  delegation:{standardFree:standard.amount.value === 0, premiumDiscountRate:premium.amount.value/100},
  purchase:ledger.purchase_url, passSource:ledger.public_prices.at(-1).source, trackSource:ledger.track_source,
  trackRule:ledger.track_rule, eligibility:ledger.eligibility, delegationSource:premium.sources[0]};
for (const link of [facts.purchase, facts.passSource, facts.trackSource, facts.delegationSource]) {
  const u = new URL(link); if (u.protocol !== 'https:' || u.username || u.password) throw new Error('공식 구매 안내 주소를 확인하십시오.');
}
writeFileSync(new URL('../src/events/ces2027/passFacts.ts',import.meta.url),
  '// CES 입장 상품 원장에서 생성합니다.\nexport const passFacts = '+JSON.stringify(facts,null,2)+';\n');
