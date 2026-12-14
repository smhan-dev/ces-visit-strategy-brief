import { profileVocabulary } from '../headless/profile.js';
import { CES_COMPANY_CATALOG } from '../events/ces2027/companyCatalog.js';

// The catalogue decides equivalence. The UI only formats the resolved value.
export function useCode(value: string) {
  const codes = CES_COMPANY_CATALOG.useCodes;
  return codes && Object.hasOwn(codes, value) ? codes[value]! : value;
}
export function useLabel(value?: string) {
  if (!value) return '';
  const code = useCode(value);
  const names = profileVocabulary.items;
  return Object.hasOwn(names, code) ? names[code as keyof typeof names] : value;
}
