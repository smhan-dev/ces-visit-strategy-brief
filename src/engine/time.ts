export function isValidHHMM(s: string): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec(s);
  if (!m) return false;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  return h >= 0 && h <= 23 && mm >= 0 && mm <= 59;
}

export function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function toHHMM(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function rangeText(start: number, end: number): string {
  return `${toHHMM(start)}–${toHHMM(end)}`;
}

type TimeWindow = { start: number; end: number };

/** Subtract ordered reservations from one calendar window. */
export function freeTimeWindows(start: number, end: number, blocked: readonly TimeWindow[] = []): TimeWindow[] {
  const windows: TimeWindow[] = [];
  let cursor = start;
  for (const time of blocked) {
    if (time.end <= cursor) continue;
    if (time.start >= end) break;
    if (cursor < time.start) windows.push({ start: cursor, end: time.start });
    cursor = time.end;
  }
  if (cursor < end) windows.push({ start: cursor, end });
  return windows;
}

export function overlappingTime(blocked: readonly TimeWindow[] | undefined, start: number, end: number) {
  return blocked?.find(time => start < time.end && time.start < end);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(s: string): boolean {
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
