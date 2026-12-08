// Small, dependency-free input validators. Every value that reaches SQL or the
// money logic passes through one of these first.

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const badRequest = (message: string) => new HttpError(400, message);

type Obj = Record<string, unknown>;

export function object(v: unknown): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw badRequest('Expected a JSON object');
  return v as Obj;
}

// Control characters (except tab/newline) are stripped from free text.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export function text(v: unknown, field: string, opts: { min?: number; max?: number; multiline?: boolean } = {}): string {
  const { min = 1, max = 80, multiline = false } = opts;
  if (typeof v !== 'string') throw badRequest(`${field} must be text`);
  let s = v.replace(CONTROL, '').trim();
  if (!multiline) s = s.replace(/\s+/g, ' ');
  if (s.length < min) throw badRequest(min === 1 ? `${field} is required` : `${field} is too short`);
  if (s.length > max) throw badRequest(`${field} must be at most ${max} characters`);
  return s;
}

export function optionalText(v: unknown, field: string, max: number): string {
  if (v === undefined || v === null || v === '') return '';
  return text(v, field, { min: 0, max, multiline: true });
}

export function oneOf<T extends string>(v: unknown, allowed: readonly T[], field: string): T {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
    throw badRequest(`${field} must be one of: ${allowed.join(', ')}`);
  }
  return v as T;
}

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

export function id(v: unknown, field: string): string {
  if (typeof v !== 'string' || !ID_RE.test(v)) throw badRequest(`${field} is invalid`);
  return v;
}

export function ids(v: unknown, field: string, max = 200): string[] {
  if (!Array.isArray(v) || v.length > max) throw badRequest(`${field} must be a list`);
  return v.map((x) => id(x, field));
}

export function integer(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) {
    throw badRequest(`${field} must be a whole number between ${min} and ${max}`);
  }
  return v;
}

/** Largest accepted money value, in minor units (≈ 1 trillion major units). */
export const MAX_AMOUNT = 100_000_000_000_000;

export function amount(v: unknown, field = 'Amount'): number {
  return integer(v, field, 1, MAX_AMOUNT);
}

export function finite(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e12) throw badRequest(`${field} is invalid`);
  return v;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True when a leading YYYY-MM-DD names a real day (JS would roll 30 Feb over to March). */
function realDay(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (!m) return true;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(Date.UTC(y, mo - 1, d));
  return day.getUTCFullYear() === y && day.getUTCMonth() === mo - 1 && day.getUTCDate() === d;
}

/** Calendar date "YYYY-MM-DD". */
export function date(v: unknown, field: string): string {
  if (typeof v !== 'string' || !DATE_RE.test(v) || !realDay(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) {
    throw badRequest(`${field} must be a date (YYYY-MM-DD)`);
  }
  return v;
}

/** ISO-8601 timestamp, normalised to UTC. */
export function timestamp(v: unknown, field: string): string {
  if (typeof v !== 'string' || v.length > 40) throw badRequest(`${field} must be a date and time`);
  const t = Date.parse(v);
  if (Number.isNaN(t) || !realDay(v) || t < Date.UTC(1990, 0, 1) || t > Date.UTC(2200, 0, 1)) {
    throw badRequest(`${field} must be a valid date and time`);
  }
  return new Date(t).toISOString();
}

export function nullableTimestamp(v: unknown, field: string): string | null {
  return v === null || v === '' ? null : timestamp(v, field);
}

export function bool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') throw badRequest(`${field} must be true or false`);
  return v;
}

/** Calls `fn` only when the key is present, so PATCH bodies can be partial. */
export function maybe<T>(body: Obj, key: string, fn: (v: unknown) => T): T | undefined {
  return Object.prototype.hasOwnProperty.call(body, key) ? fn(body[key]) : undefined;
}
