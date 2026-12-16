import { it } from 'node:test';
import assert from 'node:assert/strict';
import { suggestVisit } from '../src/data/visitSuggestions.js';
import { menus } from '../src/data/profileMenus.js';
import { cesChoices } from '../src/events/ces2027/choices.js';
import { profileVocabulary } from '../src/headless/profile.js';

it('물류센터의 자율 이동 로봇과 관제 기술, 미국 진출 목적을 각각 제안합니다', () => {
  const result = suggestVisit(
    '물류센터 내 피킹·운반에 쓰는 자율주행 물류로봇과 관제 소프트웨어를 개발합니다. 미국 진출을 위해 경쟁제품과 휴머노이드를 살펴볼 예정입니다.',
  );
  assert.ok(result.sectors.includes('S03') && result.sectors.includes('S09'));
  assert.ok(result.items.includes('P041') && result.items.includes('P049'));
  assert.ok(result.products.includes('physical-ai') && result.products.includes('logistics'));
  assert.ok(result.topics.includes('Robotics'));
  assert.ok(result.categories.includes('1|215') && result.categories.includes('1|253'));
  assert.ok(result.roles.includes('R01') && result.roles.includes('R04'));
  assert.deepEqual(result.markets, ['미국']);
  assert.ok(!result.items.includes('P067'));
  assert.deepEqual(suggestVisit('휴머노이드 기술을 비교합니다.').items, []);
  assert.equal(result.reasons['P041'], '입력에 포함된 ‘물류로봇’ 표현을 바탕으로 제안합니다.');
});

it('영문 물류로봇, 배터리, 반도체, 기업용 SaaS에 맞는 분류를 찾습니다', () => {
  const logistics = suggestVisit('Warehouse picking robots and robot fleet management for the U.S. market.');
  assert.ok(logistics.items.includes('P041') && logistics.items.includes('P049'));
  assert.deepEqual(logistics.markets, ['미국']);
  const battery = suggestVisit('We manufacture lithium-ion batteries and evaluate battery analytics for the Japan market.');
  assert.ok(battery.items.includes('P078') && battery.items.includes('P085'));
  assert.ok(battery.products.includes('battery') && battery.products.includes('battery-data'));
  assert.ok(battery.roles.includes('R02'));
  assert.deepEqual(battery.markets, ['일본']);
  const electronics = suggestVisit('ＦＰＧＡ, semiconductor design and enterprise SaaS workflow automation.');
  assert.ok(electronics.items.includes('P018') && electronics.items.includes('P192'));
  assert.ok(electronics.sectors.includes('S01') && electronics.sectors.includes('S11'));
  assert.ok(electronics.products.includes('computing'));
  assert.ok(electronics.topics.includes('Computing') && electronics.topics.includes('Enterprise'));
});

it('의료기기와 식품 검사 장비에는 다른 품목과 CES 주제를 제안합니다', () => {
  const medicine = suggestVisit('진단용 의료기기와 웨어러블 기술을 도입하려고 합니다.');
  assert.ok(medicine.items.includes('P095') && medicine.items.includes('P096'));
  assert.ok(medicine.topics.includes('Health') && medicine.topics.includes('Wearables'));
  assert.deepEqual(medicine.roles, []);
  const food = suggestVisit('식품 검사 장비, food inspection equipment를 비교하고 독일 시장을 조사합니다.');
  assert.ok(food.items.includes('P133') && food.products.includes('food-analysis'));
  assert.ok(food.topics.includes('Food Tech') && food.categories.includes('1|236'));
  assert.deepEqual(food.markets, ['독일']);
});

it('차량 관제와 로봇 관제를 혼동하지 않습니다', () => {
  const result = suggestVisit('차량 관제 소프트웨어와 차량용 센서를 보고 싶습니다.');
  assert.ok(result.items.includes('P065') && result.items.includes('P028'));
  assert.ok(result.products.includes('fleet') && result.products.includes('vehicle-sensor'));
  assert.ok(!result.items.includes('P049'));
  assert.deepEqual(result.roles, []);
});

it('제외한 기술과 국가를 건너뛰고 같은 문장의 대안을 찾습니다', () => {
  const ko = suggestVisit('배터리는 제외하고 반도체 설계를 비교합니다. 미국 시장은 관심이 없습니다. 일본 시장 진출을 검토합니다.');
  assert.ok(!ko.products.includes('battery') && ko.products.includes('computing'));
  assert.deepEqual(ko.markets, ['일본']);
  const en = suggestVisit('Not interested in medical devices or batteries, but looking for enterprise SaaS.');
  assert.deepEqual(en.products, []);
  assert.deepEqual(en.sectors, ['S11']);
});

it('출장 장소와 제조국 언급을 목표 시장으로 확대하지 않습니다', () => {
  const route = suggestVisit('일본 제품을 비교하러 미국 출장 중이며 독일 시장 진출을 검토합니다.');
  assert.deepEqual(route.markets, ['독일']);
  assert.deepEqual(suggestVisit('미국 말고 캐나다 시장에 진출하려고 합니다.').markets, ['캐나다']);
});

it('이메일, URL, 법인명, 단순 출장과 기술 도입에는 빈 제안을 반환합니다', () => {
  const empty = suggestVisit('');
  assert.deepEqual(empty, {
    sectors: [], items: [], roles: [], products: [], topics: [], categories: [], markets: [], reasons: {},
  });
  for (const text of [
    'robotics@medicaldevices.example, https://battery.example/robots, www.saas.example',
    'American Semiconductor Robotics Inc.',
    '저희는 주식회사 배터리입니다.',
    '미국 라스베이거스 CES 출장과 항공권을 알아봅니다.',
    '기술을 도입할 수 있는지 확인하고 싶습니다.',
    'We need distributors who can sell for us.',
  ]) assert.deepEqual(suggestVisit(text), empty, text);
  assert.deepEqual(suggestVisit('여행 예약 플랫폼을 제공합니다.').categories, ['1|223']);
});

it('결과는 기존 선택지와 일치하며 모든 제안에 근거 문구가 한 건씩 있습니다', () => {
  const result = suggestVisit('업무 자동화 SaaS와 식품 분석기, 미국 시장 진출을 다룹니다.');
  const filters: [readonly string[], object][] = [
    [result.sectors, profileVocabulary.sectors], [result.items, profileVocabulary.items],
    [result.roles, menus.roles], [result.products, cesChoices.targets],
    [result.topics, cesChoices.topics], [result.categories, cesChoices.exhibitorCategories],
  ];
  for (const [values, allowed] of filters) {
    for (const value of values) assert.ok(Object.hasOwn(allowed, value), value);
  }
  const keys = [...result.sectors, ...result.items, ...result.roles, ...result.products,
    ...result.topics, ...result.categories, ...result.markets];
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(Object.keys(result.reasons).sort(), keys.sort());
  for (const reason of Object.values(result.reasons)) assert.match(reason, /제안합니다\.$/u);
});
