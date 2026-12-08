// Deterministic money logic. No floating point is used for amounts: every value
// is an integer count of the currency's minor unit.

import type { Expense, Member, Payment, Share, Transfer } from './types.js';

/** Number of decimal places used by a currency (INR → 2, JPY → 0). */
export function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/**
 * Parse a user-entered decimal string ("1,234.50") into minor units without
 * floating-point error. Returns null for invalid or over-precise input.
 */
export function parseAmount(input: string, digits: number): number | null {
  const s = input.replace(/[,\s]/g, '');
  const re = digits > 0 ? new RegExp(`^(\\d{1,12})(?:\\.(\\d{0,${digits}}))?$`) : /^(\d{1,12})$/;
  const m = re.exec(s);
  if (!m) return null;
  const whole = Number(m[1]);
  const frac = (m[2] ?? '').padEnd(digits, '0');
  const value = whole * 10 ** digits + (digits > 0 ? Number(frac) : 0);
  return Number.isSafeInteger(value) ? value : null;
}

/** Format minor units for display, e.g. 123450 INR → "₹1,234.50". */
export function formatAmount(minor: number, currency: string): string {
  const digits = currencyDigits(currency);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: minor % 10 ** digits === 0 ? 0 : digits,
    maximumFractionDigits: digits,
  }).format(minor / 10 ** digits);
}

/** Minor units → plain decimal string for form inputs ("1234.5"). */
export function toDecimalString(minor: number, digits: number): string {
  if (digits === 0) return String(minor);
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 10 ** digits);
  const frac = String(abs % 10 ** digits).padStart(digits, '0').replace(/0+$/, '');
  return sign + whole + (frac ? '.' + frac : '');
}

/**
 * Split `total` equally among `memberIds` (in the given order). Leftover minor
 * units from rounding go one each to the first members, so the shares always
 * sum exactly to the total.
 */
export function splitEqual(total: number, memberIds: readonly string[]): Share[] {
  if (!Number.isSafeInteger(total) || total <= 0) throw new Error('Amount must be a positive integer');
  if (memberIds.length === 0) throw new Error('Select at least one person to split with');
  if (new Set(memberIds).size !== memberIds.length) throw new Error('Duplicate participants');
  const n = memberIds.length;
  const base = Math.floor(total / n);
  const remainder = total - base * n;
  return memberIds.map((memberId, i) => ({ memberId, amount: base + (i < remainder ? 1 : 0) }));
}

/** Validate exact shares: non-negative integers, unique members, summing to total. */
export function validateExactShares(total: number, shares: readonly Share[]): string | null {
  if (!Number.isSafeInteger(total) || total <= 0) return 'Amount must be positive';
  if (shares.length === 0) return 'Add at least one person to the split';
  const seen = new Set<string>();
  let sum = 0;
  for (const s of shares) {
    if (!Number.isSafeInteger(s.amount) || s.amount < 0) return 'Shares must be zero or more';
    if (seen.has(s.memberId)) return 'Duplicate participants';
    seen.add(s.memberId);
    sum += s.amount;
  }
  if (sum !== total) return `Shares add up to ${sum}, expected ${total}`;
  if (shares.every((s) => s.amount === 0)) return 'At least one share must be above zero';
  return null;
}

/**
 * Was the member part of the trip at instant `at`?
 * Active from their join time (inclusive) until their leave time (exclusive).
 */
export function isActiveAt(member: Pick<Member, 'joinedAt' | 'leftAt'>, at: string): boolean {
  const t = Date.parse(at);
  if (Date.parse(member.joinedAt) > t) return false;
  if (member.leftAt && Date.parse(member.leftAt) <= t) return false;
  return true;
}

/** Members who are charged by default for an expense dated `at`. */
export function defaultParticipants<M extends Pick<Member, 'id' | 'joinedAt' | 'leftAt'>>(
  members: readonly M[],
  at: string,
): M[] {
  return members.filter((m) => isActiveAt(m, at));
}

export interface Balance {
  memberId: string;
  paid: number; // total paid for group expenses
  consumed: number; // total of their shares
  sent: number; // settlement payments made
  received: number; // settlement payments received
  net: number; // > 0: is owed money, < 0: owes money
}

/**
 * Net position of every member. Paying for your own share nets out naturally:
 * a payer's own share appears in both `paid` and `consumed`.
 */
export function computeBalances(
  memberIds: readonly string[],
  expenses: readonly Pick<Expense, 'amount' | 'paidBy' | 'shares'>[],
  payments: readonly Pick<Payment, 'fromId' | 'toId' | 'amount'>[] = [],
): Balance[] {
  const map = new Map<string, Balance>();
  const get = (id: string) => {
    let b = map.get(id);
    if (!b) {
      b = { memberId: id, paid: 0, consumed: 0, sent: 0, received: 0, net: 0 };
      map.set(id, b);
    }
    return b;
  };
  memberIds.forEach(get);
  for (const e of expenses) {
    get(e.paidBy).paid += e.amount;
    for (const s of e.shares) get(s.memberId).consumed += s.amount;
  }
  for (const p of payments) {
    get(p.fromId).sent += p.amount;
    get(p.toId).received += p.amount;
  }
  for (const b of map.values()) b.net = b.paid - b.consumed + b.sent - b.received;
  return [...map.values()];
}

/** Two-pointer greedy settlement within one group; yields at most n-1 transfers. */
function greedySettle(entries: { id: string; net: number }[]): Transfer[] {
  const byAmount = (a: { id: string; amt: number }, b: { id: string; amt: number }) =>
    b.amt - a.amt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const creditors = entries.filter((e) => e.net > 0).map((e) => ({ id: e.id, amt: e.net })).sort(byAmount);
  const debtors = entries.filter((e) => e.net < 0).map((e) => ({ id: e.id, amt: -e.net })).sort(byAmount);
  const out: Transfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i].amt, creditors[j].amt);
    out.push({ from: debtors[i].id, to: creditors[j].id, amount });
    debtors[i].amt -= amount;
    creditors[j].amt -= amount;
    if (debtors[i].amt === 0) i++;
    if (creditors[j].amt === 0) j++;
  }
  return out;
}

/** Largest group size for which the exact (optimal) subset search is used. */
export const EXACT_SETTLE_LIMIT = 16;

/**
 * Minimal settlement plan. The number of transfers needed is
 * (people with non-zero balance) − (max number of disjoint zero-sum groups).
 * For up to EXACT_SETTLE_LIMIT people we find that maximum with a subset DP,
 * which also collapses circular debts (A→B→C→A); larger groups fall back to
 * the greedy algorithm (still at most n−1 transfers).
 */
export function settle(balances: readonly { memberId: string; net: number }[]): Transfer[] {
  const entries = balances
    .filter((b) => b.net !== 0)
    .map((b) => ({ id: b.memberId, net: b.net }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const total = entries.reduce((s, e) => s + e.net, 0);
  if (total !== 0) throw new Error('Balances do not sum to zero');
  const n = entries.length;
  if (n === 0) return [];
  if (n > EXACT_SETTLE_LIMIT) return greedySettle(entries);

  const size = 1 << n;
  const sum = new Float64Array(size);
  const dp = new Int8Array(size);
  const last = new Int8Array(size);
  for (let mask = 1; mask < size; mask++) {
    const low = 31 - Math.clz32(mask & -mask);
    sum[mask] = sum[mask & (mask - 1)] + entries[low].net;
    let best = -1;
    let bestI = -1;
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i) && dp[mask ^ (1 << i)] > best) {
        best = dp[mask ^ (1 << i)];
        bestI = i;
      }
    }
    dp[mask] = best + (sum[mask] === 0 ? 1 : 0);
    last[mask] = bestI;
  }

  // Reconstruct the insertion order; prefix sums hit zero at group boundaries.
  const order: number[] = [];
  for (let mask = size - 1; mask; mask ^= 1 << last[mask]) order.push(last[mask]);
  order.reverse();
  const out: Transfer[] = [];
  let group: { id: string; net: number }[] = [];
  let running = 0;
  for (const idx of order) {
    group.push(entries[idx]);
    running += entries[idx].net;
    if (running === 0) {
      out.push(...greedySettle(group));
      group = [];
    }
  }
  return out;
}
