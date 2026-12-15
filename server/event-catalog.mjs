import { readLedger, registration } from '../scripts/current-ces-directory.mjs';
import { invalid } from './database.mjs';
import { createHash } from 'node:crypto';

export const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const goals = {
  explore: '제품 탐색',
  compare: '동종 비교',
  integrate: '기술 통합',
  validate: '시험·검증',
  distribute: '유통',
  buy: '구매·도입',
  'co-develop': '공동 개발',
  license: '사용권',
  contract: '생산 위탁 고객',
};

// A claim's scope survives changes to array order, display labels, and source wording.
const roleScope = (claim) => hash([
  claim.goal,
  Boolean(claim.supportingRole),
  ...['products', 'relatedProducts', 'markets', 'standards', 'uses', 'profileItems', 'occurrenceIds']
    .map((field) => [...(claim[field] ?? [])].sort()),
]);

export async function catalog() {
  const { cesVersion } = await import('../dist/assets/js/events/ces2027/request.js');
  const { cesChoices } = await import('../dist/assets/js/events/ces2027/choices.js');
  const { companies, reviewedProducts } = await import('../dist/assets/js/events/ces2027/companyFacts.js');
  const { programRows } = await import('../dist/assets/js/events/ces2027/programFacts.js');
  const { productFor } = await import('../dist/assets/js/events/ces2027/program.js');
  const { visitFacts } = await import('../dist/assets/js/events/ces2027/visitFacts.js');
  const { passFacts } = await import('../dist/assets/js/events/ces2027/passFacts.js');
  const prices = readLedger('pass_prices');
  const rows = [];
  const visits = new Map(visitFacts.map((v) => [v.id, v]));
  const registrations = new Map(companies.map((c) => [c.id, c]));
  const programs = new Map(programRows.map((r) => [r.id, r]));
  const label = (key) => cesChoices.targets[key]?.label ?? key;
  const add = (target, data, example) => rows.push({ key: hash(target), target, ...data, example });
  for (const tier of passFacts.tiers) {
    const raw = prices.public_prices.find((p) => p.through === tier.until);
    for (const field of ['standard', 'premium']) {
      add(
        { kind: 'price', id: tier.until, field },
        {
          category: '입장료',
          from: tier.from,
          name: field === 'standard' ? 'Standard' : 'Premium',
          detail: (tier.from ?? '판매 시작') + ' ~ ' + tier.until + ' · 1인 USD',
          before: String(tier[field]),
          source: raw.source,
          section: raw.section ?? '판매 종료일 ' + tier.until,
          checked: raw.checked?.slice(0, 10) ?? '개별 확인일 미기재',
        },
        field === 'standard'
          ? {
              registrationDate: tier.until,
              primary: { goal: 'validate', products: ['vehicle-sensor'] },
              visitDays: [{ date: '2027-01-09' }],
            }
          : { registrationDate: tier.from ?? tier.until, primary: { goal: 'trends', topics: ['Food Tech'] } },
      );
    }
  }
  for (const company of companies) {
    const id = company.id;
    const product = reviewedProducts[id]?.[0];
    const example = {
      primary: product ? { goal: 'explore', products: [product] } :
        company.directoryOnly ? { goal: 'trends', categories: company.categories.slice(0, 1) } :
        { goal: 'trends', topics: ['Robotics'] },
    };
    // Directory-only booths have no product row to edit in the evidence ledger.
    if (!company.directoryOnly) add(
      { kind: 'company', id, field: 'product_or_role' },
      {
        category: '기업',
        name: company.name,
        detail: company.locations.join(' · ') || '위치 미확인',
        before: company.product.text,
        source: company.product.source,
        section: company.product.section,
        checked: company.product.checked ?? company.checked,
      },
      example,
    );
    for (const [index, claim] of (company.reviewedCapabilities ?? []).entries()) {
      const detail = [
        goals[claim.goal],
        claim.supportingRole ? '간접 지원' : '직접 근거',
        claim.products.map(label).join(', '),
        '시장 ' + (claim.markets?.join(', ') || '미지정'),
        ...(claim.standards ?? []),
        ...(claim.uses ?? []),
        ...(claim.profileItems ?? []),
        ...(claim.occurrenceIds ?? []),
      ].join(' · ');
      add(
        { kind: 'role', id, index, field: 'reviewed_capabilities' },
        {
          category: '거래 역할',
          roleScope: roleScope(claim),
          name: company.name,
          detail,
          before: claim.evidence.text,
          source: claim.evidence.source,
          section: claim.evidence.section,
          checked: claim.evidence.checked,
        },
        {
          primary: {
            goal: claim.goal,
            products: claim.products,
            markets: claim.markets,
            requiredUse: claim.uses?.[0],
            standard: claim.standards?.[0],
          },
        },
      );
    }
    const visit = visits.get(id);
    for (const place of visit?.places ?? []) {
      if (!place.zone) continue;
      add(
        { kind: 'booth', id, field: 'status', location: place.number, map: place.map, area: place.site },
        {
          category: '부스',
          name: company.name,
          detail: place.site,
          before: place.number,
          source: place.map ?? company.directory,
          section: '공식 도면 · ' + place.number,
          checked: company.checked,
        },
        example,
      );
    }
  }
  for (const row of programRows) {
    const time = row.date + ' ' + row.start + '–' + row.end;
    const track = row.access === '유료 트랙' && !productFor(row) ? ' · 판매 상품 연결 미확인' : '';
    if (row.access === '유료 트랙') {
      add(
        { kind: 'track', id: row.id, field: 'track_product' },
        {
          category: '트랙 연결',
          name: row.title,
          detail: time + ' · ' + row.track + track,
          before: productFor(row) ? (row.trackProduct ?? row.track) : '연결 미확인',
          source: row.trackEvidence?.source ?? row.sources[0],
          section: row.trackEvidence?.section ?? '공식 회차 트랙과 판매명 대조',
          checked: row.trackEvidence?.checked ?? row.checked,
        },
        {
          primary: { goal: 'activities' },
          targets: [{ kind: 'session', priority: 'must', refId: row.id }],
          visitDays: [{ date: row.date }],
        },
      );
    }
    add(
      { kind: 'session', id: row.id, field: 'location' },
      {
        category: '행사',
        name: row.title,
        detail: time + ' · ' + row.access + track + (row.locationHold ? ' · 장소 보류' : ''),
        before: row.location ?? '장소 미공개',
        source: row.sources[0],
        section: '회차 상세 · 장소',
        checked: row.checked,
      },
      {
        primary: { goal: 'activities' },
        targets: [{ kind: 'session', priority: 'must', refId: row.id }],
        visitDays: [{ date: row.date }],
      },
    );
  }
  function reflects(proposal) {
    const { target, action, after, source, section, checked } = proposal;
    const proofMatches = (value) =>
      value?.source === source && value.section === section && value.checked === checked;
    if (target.kind === 'role') {
      const claims = registrations.get(target.id)?.reviewedCapabilities;
      // An omitted collection or a missing registration does not establish withdrawal.
      if (!proposal.roleScope || !claims || registrations.get(target.id)?.directoryOnly) return false;
      const matches = claims.filter((c) => roleScope(c) === proposal.roleScope);
      return action === 'withdraw'
        ? matches.length === 0
        : matches.length === 1 && matches[0].evidence.text === after && proofMatches(matches[0].evidence);
    }
    if (target.kind === 'booth') {
      const atPlace = (p) => p.number === target.location && p.map === target.map && p.site === target.area;
      const places = visits.get(target.id)?.places.filter(atPlace) ?? [];
      // Removing the only verified booth also removes a directory-only candidate.
      // Require both an active registration and an explicit hold in the map ledger.
      if (!registration(target.id)) return false;
      if (visits.has(target.id)) {
        if (places.length !== 1 || places[0].zone !== null) return false;
      } else if (readLedger('company_evidence_2027').companies.some(r => r.exhibitor_id === target.id)) {
        return false;
      }
      const mapped = readLedger('mapped_booths').assignments.filter(
        (p) => p.exhibitor_id === target.id && atPlace({ number: p.location, map: p.map_url, site: p.map_area }),
      );
      return mapped.length === 1 && mapped[0].status === '재확인 보류';
    }
    if (target.kind === 'session') {
      const session = programs.get(target.id);
      return session?.location === after && Boolean(session.locationHold) &&
        session.checked === checked && session.sources.includes(source);
    }
    if (target.kind === 'track' && action === 'withdraw') {
      return programs.get(target.id)?.trackProduct === null;
    }
    const key = hash(target);
    const material = rows.filter((r) => r.key === key);
    if (material.length !== 1 || !proofMatches(material[0])) return false;
    return target.kind === 'price'
      ? Number(material[0].before) === Number(after) && material[0].from === (proposal.from ?? null)
      : material[0].before === after;
  }
  return { version: cesVersion, rows, trackNames: passFacts.trackNames, reflects };
}

export function proposedChange(row, body, version) {
  const text = (key, max) => {
    const s = body[key];
    if (typeof s !== 'string' || !s.trim() || s.length > max)
      invalid(key, '변경 내용과 근거를 모두 입력하십시오.');
    return s.trim();
  };
  const url = text('source', 500);
  if (!URL.canParse(url)) invalid('source', '공개 HTTPS 원문 주소를 확인하십시오.');
  const parsed = new URL(url);
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    [...parsed.searchParams.keys()].some(
      (k) => !['exhid', 'hallID', 'level', 'date', 'ces', 'deluxe'].includes(k),
    )
  )
    invalid('source', '공개 원문 주소만 입력하십시오. 인증값과 추적 매개변수는 제거하십시오.');
  const checked = text('checked', 10);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(checked) ||
    !Number.isFinite(Date.parse(checked)) ||
    new Date(checked).toISOString().slice(0, 10) !== checked ||
    checked > today
  )
    invalid('checked', '원문 확인일을 확인하십시오.');
  const { target, before, name, detail, category } = row;
  const action = body.action;
  if (
    !['edit', 'withdraw'].includes(action) ||
    (action === 'withdraw' && !['role', 'booth', 'track'].includes(target.kind)) ||
    (target.kind === 'booth' && action !== 'withdraw')
  )
    invalid('action');
  const after = action === 'withdraw' ? '근거 철회' : text('after', 700);
  if (
    target.kind === 'price' &&
    (!/^(0|[1-9]\d{0,5})(\.\d{1,2})?$/.test(after) || Number(after) === Number(before))
  )
    invalid('after', '변경된 달러 금액을 소수점 두 자리 이내로 입력하십시오.');
  if (
    target.kind === 'track' &&
    (action === 'withdraw'
      ? before === '연결 미확인'
      : !readLedger('pass_prices').tracks.some((t) => t.name === after))
  )
    invalid('after', '검토된 판매 상품을 선택하십시오.');
  if (after === before) invalid('after', '기존 값과 변경 값이 같습니다.');
  return {
    target,
    version,
    action,
    before,
    after,
    name,
    detail,
    category,
    previousEvidence: { source: row.source, section: row.section, checked: row.checked },
    ...(row.roleScope ? { roleScope: row.roleScope } : {}),
    source: parsed.href,
    checked,
    section: text('section', 220),
    reason: text('reason', 500),
  };
}
