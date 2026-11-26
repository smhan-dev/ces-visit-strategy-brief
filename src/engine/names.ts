/** 기업명 비교용 정규화(대소문자·공백·전각 차이 무시) */
export const normName = (s: string): string => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

/** 관심 기업명 입력을 정리한다(쉼표·줄바꿈 구분, 최대 5개, 각 60자). */
export function parseInterestCompanies(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,\n]/)) {
    const t = part.trim().replace(/\s+/g, ' ');
    if (t && t.length <= 60 && !out.some((x) => normName(x) === normName(t))) out.push(t);
    if (out.length >= 5) break;
  }
  return out;
}
