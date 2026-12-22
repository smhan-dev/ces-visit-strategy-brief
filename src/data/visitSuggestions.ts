import { cesChoices } from '../events/ces2027/choices.js';
import { profileVocabulary } from '../headless/profile.js';
import { menus } from './profileMenus.js';

type Sector = keyof typeof profileVocabulary.sectors;
type Item = keyof typeof profileVocabulary.items;
type Role = keyof typeof menus.roles;
type Product = keyof typeof cesChoices.targets;
type Topic = keyof typeof cesChoices.topics;
type Category = keyof typeof cesChoices.exhibitorCategories;

type Proposal = {
  sectors: string[];
  items: string[];
  roles: string[];
  products: string[];
  topics: string[];
  categories: string[];
  markets: string[];
  reasons: Record<string, string>;
};

type Rule = {
  match: RegExp;
  sectors?: readonly Sector[];
  items?: readonly Item[];
  products?: readonly Product[];
  topics?: readonly Topic[];
  categories?: readonly Category[];
};

const rules: readonly Rule[] = [
  {
    match: /물류\s*로봇|창고\s*로봇|(?:자율\s*이동|피킹|운반|이송)\s*로봇|\b(?:warehouse|picking|material.handling|autonomous mobile) robots?\b|\bamrs?\b/iu,
    sectors: ['S03', 'S09'], items: ['P041'], products: ['physical-ai', 'logistics'],
    topics: ['Robotics'], categories: ['1|253'],
  },
  {
    match: /물류\s*센터|물류\s*자동화|\bwarehouse (?:automation|operations)\b|\bfulfillment centers?\b/iu,
    sectors: ['S09'], products: ['logistics'], categories: ['1|253'],
  },
  {
    match: /(?:창고|물류|재고)\s*(?:관리|관제)|\bwarehouse management\b|\bwms\b/iu,
    sectors: ['S09'], items: ['P156'], products: ['logistics'], categories: ['1|253'],
  },
  {
    match: /로봇\s*(?:제어|관제|운영\s*소프트웨어)|창고\s*관제\s*소프트웨어|\brobot (?:control|orchestration|fleet management)\b/iu,
    sectors: ['S03'], items: ['P049'], products: ['physical-ai'], topics: ['Robotics'],
  },
  {
    match: /협동\s*로봇|산업용\s*로봇|\b(?:cobots?|industrial robots?)\b/iu,
    sectors: ['S03'], items: ['P039'], products: ['physical-ai'], topics: ['Robotics'],
  },
  {
    match: /로봇|휴머노이드|\b(?:robots?|robotics|humanoids?)\b/iu,
    sectors: ['S03'], products: ['physical-ai'], topics: ['Robotics'],
  },
  {
    match: /차량용\s*(?:인지\s*)?센서|\b(?:automotive|vehicle) sensors?\b/iu,
    sectors: ['S04'], items: ['P028'], products: ['vehicle-sensor'],
    topics: ['Vehicle Tech & Advanced Mobility', 'IoT/Sensors'],
  },
  {
    match: /차량\s*(?:관제|운행\s*관리)|텔레매틱스|\b(?:vehicle|truck) fleet management\b|\btelematics\b/iu,
    sectors: ['S04'], items: ['P065'], products: ['fleet'], topics: ['Vehicle Tech & Advanced Mobility'],
  },
  {
    match: /자율\s*주행(?:차|\s*자동차|\s*차량)|차량\s*소프트웨어|소프트웨어\s*정의\s*차량|\b(?:self.driving|autonomous) (?:cars?|vehicles?)\b|\b(?:vehicle software|sdv)\b/iu,
    sectors: ['S04'], products: ['vehicle-software'], topics: ['Vehicle Tech & Advanced Mobility'],
  },
  {
    match: /모빌리티|\b(?:automotive|mobility)\b/iu,
    sectors: ['S04'], topics: ['Vehicle Tech & Advanced Mobility'],
  },
  {
    match: /이차\s*전지|2차\s*전지|리튬\s*이온\s*전지|배터리|\b(?:battery|batteries|li.ion cells?)\b/iu,
    sectors: ['S05'], items: ['P078'], products: ['battery'], topics: ['Energy Future'],
  },
  {
    match: /배터리\s*(?:관리\s*시스템|데이터\s*분석)|\bbattery (?:management|analytics)\b/iu,
    sectors: ['S05'], items: ['P085'], products: ['battery-data'], topics: ['Energy Future'],
  },
  {
    match: /전기차\s*충전(?:기|\s*장치)|\b(?:ev|electric vehicle) charg(?:ers?|ing)\b/iu,
    sectors: ['S04'], items: ['P061'], products: ['charging'], topics: ['Energy Future'],
  },
  {
    match: /반도체|\bsemiconductors?\b|\b(?:fpgas?|asic|npus?)\b/iu,
    sectors: ['S01'], products: ['computing'], topics: ['Computing'],
  },
  {
    match: /반도체\s*설계|\b(?:semiconductor|chip) design\b|\bfabless\b/iu,
    sectors: ['S01'], items: ['P018'], products: ['computing'], topics: ['Computing'],
  },
  {
    match: /ai\s*반도체|\bai (?:chips?|semiconductors?)\b|\bnpu\b/iu,
    sectors: ['S01'], items: ['P005'], products: ['computing'], topics: ['Computing'],
  },
  {
    match: /엣지\s*ai|온디바이스\s*ai|\b(?:edge|on.device) ai\b/iu,
    sectors: ['S01'], items: ['P013'], products: ['edge-ai'], topics: ['Artificial Intelligence'],
  },
  {
    match: /기업용\s*소프트웨어|\b(?:saas|software as a service|enterprise software)\b/iu,
    sectors: ['S11'], topics: ['Enterprise'],
  },
  {
    match: /업무\s*(?:관리|자동화)|\b(?:workflow (?:automation|management)|business process automation)\b/iu,
    sectors: ['S11'], items: ['P192'], topics: ['Enterprise'],
  },
  {
    match: /의료\s*기기|의료용\s*장비|헬스케어|\b(?:medical devices?|healthcare|medtech)\b/iu,
    sectors: ['S06'], products: ['health'], topics: ['Health'],
  },
  {
    match: /진단용\s*(?:의료기기|장비)|체외\s*진단\s*기기|\b(?:diagnostic devices?|in vitro diagnostic devices?)\b/iu,
    sectors: ['S06'], items: ['P095'], products: ['health'], topics: ['Health'],
  },
  {
    match: /웨어러블|\bwearables?\b/iu,
    sectors: ['S06'], items: ['P096'], products: ['wearable'], topics: ['Wearables'],
  },
  {
    match: /식품\s*(?:분석기|검사기|분석\s*기기|검사\s*장비)|\bfood (?:analy[sz]ers?|inspection (?:machines?|equipment))\b/iu,
    sectors: ['S08'], items: ['P133'], products: ['food-analysis'], topics: ['Food Tech'],
  },
  {
    match: /식품\s*(?:품질\s*)?검사|\bfood (?:inspection|quality testing)\b/iu,
    sectors: ['S08'], products: ['food-analysis'], topics: ['Food Tech'],
  },
  {
    match: /식품\s*(?:기술|제조)|푸드테크|\bfood (?:tech|technology|manufacturing)\b/iu,
    sectors: ['S08'], topics: ['Food Tech'],
  },
  {
    match: /(?:여행|숙박)\s*예약\s*(?:플랫폼|서비스)|관광\s*서비스|\b(?:travel|hotel) booking (?:platform|service)\b/iu,
    sectors: ['S09'], items: ['P160'], categories: ['1|223'],
  },
  {
    match: /스마트\s*홈|\bsmart home\b/iu,
    sectors: ['S07'], products: ['smart-home'], topics: ['Smart Home & Appliances'],
  },
  {
    match: /사이버\s*보안|\bcybersecurity\b/iu,
    sectors: ['S11'], topics: ['Cybersecurity'],
  },
  {
    match: /투자\s*유치|벤처\s*캐피털|\b(?:venture capital|fundraising)\b/iu,
    topics: ['Investment & Venture Capital'],
  },
];

const markets: Readonly<Record<string, RegExp>> = {
  미국: /미국|(?<![a-z])(?:united states|u\.?s\.?a?\.?)(?![a-z])/iu,
  캐나다: /캐나다|\bcanada\b/iu,
  멕시코: /멕시코|\bmexico\b/iu,
  브라질: /브라질|\bbrazil\b/iu,
  독일: /독일|\bgermany\b/iu,
  영국: /영국|\b(?:united kingdom|uk)\b/iu,
  프랑스: /프랑스|\bfrance\b/iu,
  스페인: /스페인|\bspain\b/iu,
  이탈리아: /이탈리아|\bitaly\b/iu,
  한국: /한국|대한민국|\b(?:south korea|republic of korea)\b/iu,
  일본: /일본|\bjapan\b/iu,
  중국: /중국|\bchina\b/iu,
  인도: /인도(?!네시아|하다|하여|를?\s*받)|\bindia\b/iu,
  베트남: /베트남|\bvietnam\b/iu,
  싱가포르: /싱가포르|\bsingapore\b/iu,
  인도네시아: /인도네시아|\bindonesia\b/iu,
  아랍에미리트: /아랍에미리트|\b(?:united arab emirates|uae)\b/iu,
  사우디아라비아: /사우디아라비아|\bsaudi arabia\b/iu,
  남아프리카공화국: /남아프리카공화국|\bsouth africa\b/iu,
  호주: /호주|\baustralia\b/iu,
  뉴질랜드: /뉴질랜드|\bnew zealand\b/iu,
  북미: /북미|\bnorth america\b/iu,
  중남미: /중남미|\blatin america\b/iu,
  유럽: /유럽|\beurope\b/iu,
  아시아: /(?<![가-힣])아시아|\basia\b/iu,
  중동: /중동|\bmiddle east\b/iu,
  아프리카: /(?<![가-힣])아프리카|\bafrica\b/iu,
  오세아니아: /오세아니아|\boceania\b/iu,
};

const rolePhrases: readonly [Role, RegExp][] = [
  ['R01', /자체\s*(?:기획|개발)|개발(?:합니다|하고\s*있(?:습니다|으며|고)|\s*중입)|\b(?:we (?:design|develop|build)|we are developing|our in.house development)\b/iu],
  ['R02', /(?:생산|제조|가공)(?:합니다|하고\s*있(?:습니다|으며|고))|\bwe (?:manufacture|produce)\b/iu],
  ['R03', /(?:부품|소재)(?:을|를)?\s*(?:공급합니다|납품합니다)|\bwe supply (?:components|materials)\b/iu],
  ['R04', /(?:소프트웨어|플랫폼|saas)(?:를|을)?\s*(?:제공|개발)(?:합니다|하고\s*있(?:습니다|으며|고))|\bwe (?:provide|offer|develop|build)\b.{0,45}\b(?:software|saas|platform)\b/iu],
  ['R05', /(?:라이선스|사용권)(?:을|를)?\s*제공합니다|\bwe license our\b/iu],
  ['R06', /시스템을?\s*(?:구축|통합)(?:합니다|하고\s*있)|\bwe (?:install|integrate)\b.{0,45}\bsystems?\b/iu],
  ['R07', /(?:판매\s*대행|유통|수입)(?:합니다|하고\s*있)|\bwe (?:distribute|import|resell)\b/iu],
  ['R08', /(?:창고|시설|현장)(?:를|을)?\s*운영합니다|\bwe operate\b.{0,30}\b(?:warehouses?|facilities)\b/iu],
];

const categoryByTopic = new Map<string, string>(
  Object.entries(cesChoices.exhibitorCategories).map(([id, category]) => [category.official, id]),
);

const sectorsByItem = new Map<string, Sector[]>();
for (const [sector, families] of Object.entries(menus.bySector)) {
  for (const item of new Set(Object.values(families).flat())) {
    const previous = sectorsByItem.get(item) ?? [];
    sectorsByItem.set(item, [...previous, sector as Sector]);
  }
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const itemLabels = (Object.entries(profileVocabulary.items) as [Item, string][])
  .filter(([item]) => item !== 'P067') // A robot may also self-navigate.
  .map(([item, label]) => {
    const name = label.split(/\s+/u).map(escapeRegExp).join('\\s*');
    const ending = '(?=(?:입니다|[은는이가을를의와과도]|에서|으로|용)?(?![\\p{L}\\p{N}]))';
    return { item, compact: label.replace(/\s+/gu, '').toLowerCase(), match: new RegExp(`(?<![\\p{L}\\p{N}])${name}${ending}`, 'iu') };
  });

const fullPurpose = /시장|진출|판로|수출|현지\s*(?:판매|유통)|해외\s*(?:판매|유통)|\b(?:markets?|market.entry|expand(?:ing|s)?|expansion|export(?:ing|s)?|distribut(?:e|ion|ing)|sell(?:ing)?)\b/iu;
const travel = /출장|여행|항공권|숙소|라스베이거스|las vegas|\b(?:trip|flight|hotel|travel)\b/iu;
const negative = /(?:관심|계획|필요|의향|목적)이?\s*없|않|아니라|아니고|아닌|아닙니다|대신|제외|빼고|말고|관심\s*밖|\b(?:no|not|never|without|exclude[ds]?|excluding|except|don['’]t|doesn['’]t|isn['’]t)\b/iu;
const onlyIntent = /도입|알아보|찾고|찾으|비교|검토|벤치마킹|방문|관람|경쟁|\b(?:looking for|want to|evaluate|explore|adopt|compare|visit|competitor)\b/iu;
const businessSubject = /(?:저희|당사|자사|우리\s*회사)(?:는|에서|의)?|\b(?:we|our company|our team|our product)\b/iu;

function clauses(input: string): string[] {
  return input.normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/gu, '')
    .replace(/(?:https?:\/\/|www\.)[^\s<>"“”]+|[\p{L}\p{N}.+_%=-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}|\b[\w-]+(?:\.[\w-]+)*\.(?:com|co\.kr|org|net|io|ai|kr|jp|uk|example|dev|edu|gov)\b(?:\/[^\s<>"“”]*)?/giu, ' ')
    .replace(/\bu\.s\.(?:a\.)?(?![\p{L}\p{N}])/giu, ' USA ')
    .replace(/(?:주식회사|\(주\)|유한회사)\s*[\p{L}\p{N}_-]+/gu, ' ')
    .replace(/[\p{L}\p{N}_-]+\s*(?:주식회사|\(주\)|유한회사)/gu, ' ')
    .replace(/\b(?:[A-Z\d][\w&-]*\s+){1,6}(?:Inc\.?|LLC\b|Ltd\.?|Corporation\b|Corp\.?|Co\.,?\s+Ltd\.?)/gu, ' ')
    .replace(/(제외하고|빼고|말고|아니라|아니고|아닌|대신)\s*/gu, '$1;')
    .replace(/(제외|관심\s*없음)\s*[,，]/gu, '$1;')
    .split(/[.!?;。！？\n]+|\b(?:but|however)\b|하지만|다만/iu)
    .map(part => part.trim())
    .filter(part => !/^(?:[\p{L}\p{N}&-]+[ ,]+){1,6}(?:inc|llc|ltd|corp|corporation|limited)$/iu.test(part))
    .filter(Boolean);
}

export function suggestVisit(text: string): Proposal {
  const proposal: Proposal = {
    sectors: [], items: [], roles: [], products: [], topics: [], categories: [], markets: [], reasons: {},
  };
  function add(field: Exclude<keyof Proposal, 'reasons'>, code: string, term: string) {
    if (proposal[field].includes(code)) return;
    proposal[field].push(code);
    proposal.reasons[code] = `입력에 포함된 ‘${term}’ 표현을 바탕으로 제안합니다.`;
  }

  for (const clause of clauses(text)) {
    if (negative.test(clause)) continue;

    function addItem(item: Item, term: string) {
      add('items', item, term);
      const sectors = sectorsByItem.get(item) ?? [];
      if (sectors.length === 1) add('sectors', sectors[0]!, term);
      for (const [product, target] of Object.entries(cesChoices.targets)) {
        if ((target.relatedProfileItems as readonly string[]).includes(item)) add('products', product, term);
      }
    }

    for (const rule of rules) {
      const found = rule.match.exec(clause)?.[0];
      if (!found) continue;
      for (const sector of rule.sectors ?? []) add('sectors', sector, found);
      for (const item of rule.items ?? []) addItem(item, found);
      for (const product of rule.products ?? []) add('products', product, found);
      for (const category of rule.categories ?? []) add('categories', category, found);
      for (const topic of rule.topics ?? []) {
        add('topics', topic, found);
        const category = categoryByTopic.get(topic);
        if (category) add('categories', category, found);
      }
    }

    const compactClause = clause.replace(/\s+/gu, '').toLowerCase();
    for (const { item, compact, match } of itemLabels) {
      if (!compactClause.includes(compact)) continue;
      const found = match.exec(clause)?.[0];
      if (found) addItem(item, found);
    }

    if (fullPurpose.test(clause)) {
      for (const [market, match] of Object.entries(markets)) {
        for (const occurrence of clause.matchAll(new RegExp(match.source, match.flags + 'g'))) {
          const found = occurrence[0];
          if (found.toLowerCase() === 'us' && found !== 'US') continue;
          const before = clause.slice(0, occurrence.index);
          const after = clause.slice(occurrence.index + found.length);
          if (/^산(?:\s|$)|^\s*(?:본사|법인명|출발|제품|기업|출장|여행|전시)|^\s+(?:headquartered|trip|for ces)\b/iu.test(after) ||
              /\b(?:from|headquartered in)\s*$/iu.test(before)) continue;
          if (market === '아프리카' && /남$/u.test(before)) continue;
          // A country beside a trip may only describe the destination.
          if (travel.test(clause) && !/시장|진출|판로|수출|\b(?:market|expand|export|distribution)/iu.test(clause)) continue;
          add('markets', market, found);
          break;
        }
      }
    }

    const controls = /관제\s*소프트웨어/u.exec(clause)?.[0];
    if (controls && /로봇|\b(?:robots?|robotics)\b/iu.test(clause) && !/차량\s*관제/u.test(clause)) {
      addItem('P049', controls);
    }

    if (!onlyIntent.test(clause) || businessSubject.test(clause)) {
      for (const [role, match] of rolePhrases) {
        const found = match.exec(clause)?.[0];
        if (found) add('roles', role, found);
      }
    }
  }
  return proposal;
}
