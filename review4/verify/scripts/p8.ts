// 가격 적용일: 오늘(2026-12-08 PST)보다 이른 등록 예정일을 검증이 받아들이는가
import { briefToDraft, validateAll } from '../src/engine/validate.js';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import { planCesVisit } from '../src/events/ces2027/plan.js';
import { registrationToday } from '../src/config.js';
const d = briefToDraft({ ...EXAMPLE_HANBIT, registrationDate: '2026-11-30' });
const v = validateAll(d);
console.log(JSON.stringify({ today: registrationToday(), accepted: !!v.brief, errors: v.errors.map((e) => e.message) }));
const p = planCesVisit(EXAMPLE_HANBIT);
console.log(JSON.stringify({ exampleRegistration: EXAMPLE_HANBIT.registrationDate, price: p.rec.options[0]?.pass.options.map((o) => o.id + ':' + o.spend.known), headline: p.rec.headline }));
