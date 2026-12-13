import type { CompanyCatalog, CompanyRequest } from '../engine/companyMatch.js';
import type { MovementLeg, VisitTiming } from './schedule.js';

export interface EventPass {
  id: string;
  name: string;
  // Inclusive local sale dates. A null amount denotes an explicitly unconfirmed price.
  sales: readonly { from: string; through: string; amount: number | null; sourceId: string }[];
}

export interface VisitActivity {
  id: string;
  name: string;
  date: string;
  companyIds: readonly string[]; // edition-local registration IDs with verified activity links
  placeId: string | null;
  timing: VisitTiming | null;
  admission: 'open' | readonly string[]; // any listed pass admits its holder; [] means no verified product
  approvalRequired: boolean;
  sourceId: string;
}

export interface EventCatalog {
  companies: CompanyCatalog; // owns edition and dataset version
  dates: readonly string[];
  timezone: string;
  currency: string;
  sources: readonly { id: string; url: string; section: string; asOf: string }[];
  places: readonly { id: string; name: string; sourceId: string }[];
  activities: readonly VisitActivity[];
  passes: readonly EventPass[];
  // One verified end-to-end duration per direction/date. source references the source ledger.
  legs: readonly (MovementLeg & { date: string })[];
}

export interface EventRequest {
  editionId: string;
  version: string;
  date: string;
  registrationDate: string;
  window: { start: number; end: number }; // minutes on the event's local date
  company: Omit<CompanyRequest, 'edition'>;
  targets: readonly { id: string; priority: 'must' | 'nice' }[];
  excludedActivityIds?: readonly string[];
  approvedActivityIds?: readonly string[];
  deniedActivityIds?: readonly string[];
  /** Use a direct company match as the primary requirement, even with other targets. */
  requireCompanyVisit?: boolean;
  heldPassIds: readonly string[];
  budget: { amount: number; currency: string } | null; // absolute cap on additional admission spend
}

/** One optional, source-backed checkout quote for this customer, in the edition's currency. */
export interface EventOffer {
  id: string;
  name: string;
  passIds: readonly string[]; // newly acquired entitlements
  amount: number | null;
  sourceId: string;
}
export interface EventRules {
  additionalOffers?(catalog: EventCatalog, request: EventRequest): readonly EventOffer[];
}
