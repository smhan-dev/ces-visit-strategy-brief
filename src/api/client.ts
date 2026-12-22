import { apiRoot, type Portal, type ApiError } from './contracts.js';
import type { Profile } from './contracts.js';

export const serverMode =
  typeof document !== 'undefined' && !!document.querySelector('meta[name="bnp-api"][content="v1"]');
export interface Access {
  profile: Profile;
  applicationId: string;
  version: number;
}
let approved: Access | null = null;
export const getApprovedProfile = () => approved?.profile ?? null;
export const getAccess = () => approved;
export function setApprovedProfile(access: Access | null) {
  approved = access;
}

export class RequestError extends Error {
  constructor(
    public status: number,
    public problem: ApiError,
  ) {
    super(problem.message);
  }
}

export async function api<T>(path: string, body?: object, key?: string): Promise<T> {
  // Preview and submission both regenerate the catalog and compare the itinerary.
  const compareLedger = body && (path === '/admin/event-changes' || path === '/admin/event-changes/preview');
  const response = await fetch(apiRoot + path, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(compareLedger ? 35000 : 15000),
  });
  if (!response.headers.get('Content-Type')?.includes('application/json')) throw new Error('API unavailable');
  const data = await response.json();
  if (!response.ok) throw new RequestError(response.status, data);
  return data;
}

export function logout(portal: Portal) {
  return api('/auth/logout', { portal });
}
export function errorText(error: unknown) {
  return error instanceof RequestError
    ? error.message
    : '서버 응답을 확인하지 못했습니다. 다시 시도하십시오.';
}
