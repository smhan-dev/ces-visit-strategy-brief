// 테스트 전용: 한글 글꼴이 없는 CI·샌드박스에서 한글 자리 폭을 실제와 비슷하게 만드는 대용 글꼴.
// 한글 음절·자모·CJK 문장부호를 모두 같은 네모(전각 폭)로 그린다. 글자 모양·타이포그래피 판단에는 쓸 수 없고,
// 줄바꿈·가로 넘침·높이 같은 배치 측정만 실제에 가깝게 한다. 앱 빌드에는 들어가지 않는다.
//
// 사용: e2e가 /assets/fonts.css 응답 끝에 @font-face를 덧붙이고, 같은 출처의 가짜 주소로 이 글꼴을 내려준다
// (CSP font-src 'self'를 그대로 지킨다).

const RANGES = [
  [0x3000, 0x303f], // CJK 기호·문장부호
  [0x3131, 0x318e], // 호환 자모
  [0xac00, 0xd7a3], // 한글 음절 11,172자
];
export const PROXY_UNICODE_RANGE = 'U+3000-303F, U+3131-318E, U+AC00-D7A3';

function be(size) {
  const b = Buffer.alloc(size);
  let o = 0;
  const w = {
    u8: (v) => (b.writeUInt8(v, o), (o += 1), w),
    u16: (v) => (b.writeUInt16BE(v & 0xffff, o), (o += 2), w),
    i16: (v) => (b.writeInt16BE(v, o), (o += 2), w),
    u32: (v) => (b.writeUInt32BE(v >>> 0, o), (o += 4), w),
    bytes: (buf) => (buf.copy(b, o), (o += buf.length), w),
    buf: b,
  };
  return w;
}

const pad4 = (buf) => (buf.length % 4 ? Buffer.concat([buf, Buffer.alloc(4 - (buf.length % 4))]) : buf);
function checksum(buf) {
  const p = pad4(buf);
  let s = 0;
  for (let i = 0; i < p.length; i += 4) s = (s + p.readUInt32BE(i)) >>> 0;
  return s;
}

/** advance: 1em=1000 기준 한글 한 글자 폭 */
export function hangulProxyFont(advance = 920) {
  // 1번 글리프: 속이 빈 네모(바깥 시계 방향, 안쪽 반시계 방향)
  const m = Math.round(advance * 0.08);
  const x0 = m, x1 = advance - m, y0 = -40, y1 = 760, t = 70;
  const pts = [
    [x0, y0], [x0, y1], [x1, y1], [x1, y0],
    [x0 + t, y0 + t], [x1 - t, y0 + t], [x1 - t, y1 - t], [x0 + t, y1 - t],
  ];
  const g = be(10 + 4 + 2 + 8 + 8 * 4);
  g.i16(2).i16(x0).i16(y0).i16(x1).i16(y1).u16(3).u16(7).u16(0);
  for (let i = 0; i < 8; i++) g.u8(0x01);
  let px = 0;
  for (const [x] of pts) (g.i16(x - px), (px = x));
  let py = 0;
  for (const [, y] of pts) (g.i16(y - py), (py = y));
  const glyf = pad4(g.buf);

  const loca = be(12).u32(0).u32(0).u32(glyf.length).buf;
  const head = be(54)
    .u32(0x00010000).u32(0x00010000).u32(0).u32(0x5f0f3cf5).u16(0x000b).u16(1000)
    .u32(0).u32(0).u32(0).u32(0)
    .i16(x0).i16(y0).i16(x1).i16(y1).u16(0).u16(8).i16(2).i16(1).i16(0).buf;
  const hhea = be(36)
    .u32(0x00010000).i16(880).i16(-120).i16(0).u16(advance).i16(0).i16(0).i16(x1).i16(1).i16(0).i16(0)
    .i16(0).i16(0).i16(0).i16(0).i16(0).u16(2).buf;
  const hmtx = be(8).u16(Math.round(advance / 2)).i16(0).u16(advance).i16(x0).buf;
  const maxp = be(32).u32(0x00010000).u16(2).u16(8).u16(2).u16(0).u16(0).u16(2).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).buf;
  const os2 = be(96)
    .u16(4).i16(advance).u16(400).u16(5).u16(0)
    .i16(650).i16(600).i16(0).i16(75).i16(650).i16(600).i16(0).i16(350).i16(50).i16(300)
    .i16(0)
    .bytes(Buffer.alloc(10))
    .u32(0).u32(1 << 24).u32(0).u32(0)
    .bytes(Buffer.from('NONE'))
    .u16(0x0040).u16(0x3000).u16(0xd7a3)
    .i16(880).i16(-120).i16(0).u16(880).u16(120)
    .u32(1 << 19).u32(0)
    .i16(500).i16(700).u16(0).u16(32).u16(0).buf;
  const post = be(32).u32(0x00030000).u32(0).i16(-100).i16(50).u32(0).u32(0).u32(0).u32(0).u32(0).buf;

  const names = [[1, 'HangulProxy'], [2, 'Regular'], [3, 'HangulProxy-Regular-test'], [4, 'HangulProxy Regular'], [6, 'HangulProxy-Regular']];
  const strs = names.map(([, s]) => Buffer.from(s, 'utf16le').swap16());
  const nameHdr = be(6 + 12 * names.length);
  nameHdr.u16(0).u16(names.length).u16(6 + 12 * names.length);
  let so = 0;
  names.forEach(([id], i) => {
    nameHdr.u16(3).u16(1).u16(0x409).u16(id).u16(strs[i].length).u16(so);
    so += strs[i].length;
  });
  const name = Buffer.concat([nameHdr.buf, ...strs]);

  // cmap format 4: 범위마다 glyphIdArray로 모두 1번 글리프에 연결
  const segs = [...RANGES, [0xffff, 0xffff]];
  const segCount = segs.length;
  const glyphIds = RANGES.reduce((n, [a, b]) => n + (b - a + 1), 0);
  const len = 16 + segCount * 8 + glyphIds * 2;
  const c4 = be(len);
  const es = Math.floor(Math.log2(segCount));
  const sr = 2 * 2 ** es;
  c4.u16(4).u16(len).u16(0).u16(segCount * 2).u16(sr).u16(es).u16(segCount * 2 - sr);
  for (const [, e] of segs) c4.u16(e);
  c4.u16(0);
  for (const [s] of segs) c4.u16(s);
  for (let i = 0; i < segCount; i++) c4.u16(i === segCount - 1 ? 1 : 0);
  let before = 0;
  for (let i = 0; i < segCount; i++) {
    if (i === segCount - 1) c4.u16(0);
    else {
      c4.u16(2 * (segCount - i) + 2 * before);
      before += segs[i][1] - segs[i][0] + 1;
    }
  }
  for (let i = 0; i < glyphIds; i++) c4.u16(1);
  if (len > 0xffff) throw new Error('cmap too large');
  const cmap = Buffer.concat([be(12).u16(0).u16(1).u16(3).u16(1).u32(12).buf, c4.buf]);

  const tables = { 'OS/2': os2, cmap, glyf, head, hhea, hmtx, loca, maxp, name, post };
  const tags = Object.keys(tables).sort();
  const n = tags.length;
  const es2 = Math.floor(Math.log2(n));
  const dir = be(12 + 16 * n);
  dir.u32(0x00010000).u16(n).u16(16 * 2 ** es2).u16(es2).u16(n * 16 - 16 * 2 ** es2);
  let offset = 12 + 16 * n;
  const bodies = [];
  let headOffset = 0;
  for (const tag of tags) {
    const t = tables[tag];
    dir.bytes(Buffer.from(tag)).u32(checksum(t)).u32(offset).u32(t.length);
    if (tag === 'head') headOffset = offset;
    const p = pad4(t);
    bodies.push(p);
    offset += p.length;
  }
  const font = Buffer.concat([dir.buf, ...bodies]);
  font.writeUInt32BE((0xb1b0afba - checksum(font)) >>> 0, headOffset + 8);
  return font;
}

export const PROXY_FONT_PATH = '/__test__/hangul-proxy.ttf';

/** fonts.css 끝에 붙일 규칙. 실제 한글 글꼴이 설치돼 있으면 그쪽(Pretendard Variable)이 먼저 쓰인다. */
export function proxyFontFace(path = PROXY_FONT_PATH) {
  // 기존 'Pretendard Variable' 규칙과 같은 굵기 범위로 선언해 한 묶음이 되게 한다(나중 선언이 해당 범위에서 먼저 쓰임).
  return `\n/* 테스트 전용 한글 폭 대용 글꼴 */\n@font-face { font-family: 'Pretendard Variable'; font-style: normal; font-weight: 45 920; src: url('${path}') format('truetype'); unicode-range: ${PROXY_UNICODE_RANGE}; }\n`;
}

/**
 * Playwright 컨텍스트에 대용 글꼴을 건다. fonts.css 응답에 규칙을 덧붙이고 글꼴 주소를 같은 출처에서 응답한다.
 * 하위 경로 배포에서도 동작하도록 경로 끝만 맞춘다.
 */
export async function useHangulProxy(context, advance = 920) {
  const font = hangulProxyFont(advance);
  await context.route('**/__test__/hangul-proxy.ttf', (route) => route.fulfill({ status: 200, contentType: 'font/ttf', body: font }));
  await context.route('**/assets/fonts.css', async (route) => {
    const res = await route.fetch();
    const origin = new URL(route.request().url()).origin;
    route.fulfill({ response: res, body: (await res.text()) + proxyFontFace(origin + PROXY_FONT_PATH) });
  });
}
