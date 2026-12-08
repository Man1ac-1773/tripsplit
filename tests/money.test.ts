import { describe, expect, it } from 'vitest';
import {
  computeBalances,
  defaultParticipants,
  formatAmount,
  isActiveAt,
  parseAmount,
  settle,
  splitEqual,
  toDecimalString,
  validateExactShares,
} from '../shared/money.js';

const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);

describe('parseAmount', () => {
  it('parses decimals into minor units without float error', () => {
    expect(parseAmount('0.1', 2)).toBe(10);
    expect(parseAmount('1,234.56', 2)).toBe(123456);
    expect(parseAmount('19.99', 2)).toBe(1999);
    expect(parseAmount('500', 0)).toBe(500);
  });
  it('rejects invalid or over-precise input', () => {
    for (const bad of ['', 'abc', '-5', '1.234', '1e5', '1.2.3']) expect(parseAmount(bad, 2)).toBeNull();
    expect(parseAmount('1.5', 0)).toBeNull();
  });
  it('round-trips through toDecimalString', () => {
    for (const n of [1, 10, 99, 100, 123456, 100000000]) expect(parseAmount(toDecimalString(n, 2), 2)).toBe(n);
  });
});

describe('formatAmount', () => {
  it('formats INR with Indian grouping', () => {
    expect(formatAmount(12345600, 'INR')).toBe('₹1,23,456');
    expect(formatAmount(150, 'INR')).toBe('₹1.50');
  });
});

describe('splitEqual', () => {
  it('splits exactly and distributes the remainder deterministically', () => {
    const shares = splitEqual(1000, ['a', 'b', 'c']);
    expect(shares.map((s) => s.amount)).toEqual([334, 333, 333]);
    expect(sum(shares)).toBe(1000);
  });
  it('always sums to the total', () => {
    for (let total = 1; total < 500; total += 7) {
      for (let n = 1; n <= 9; n++) {
        const ids = Array.from({ length: n }, (_, i) => `m${i}`);
        expect(sum(splitEqual(total, ids))).toBe(total);
      }
    }
  });
  it('rejects empty, duplicate and non-positive input', () => {
    expect(() => splitEqual(100, [])).toThrow();
    expect(() => splitEqual(100, ['a', 'a'])).toThrow();
    expect(() => splitEqual(0, ['a'])).toThrow();
    expect(() => splitEqual(1.5, ['a'])).toThrow();
  });
});

describe('validateExactShares', () => {
  it('accepts shares that add up', () => {
    expect(validateExactShares(100, [{ memberId: 'a', amount: 60 }, { memberId: 'b', amount: 40 }])).toBeNull();
  });
  it('rejects mismatched, negative, duplicate and empty shares', () => {
    expect(validateExactShares(100, [{ memberId: 'a', amount: 60 }])).toMatch(/add up/);
    expect(validateExactShares(100, [{ memberId: 'a', amount: 110 }, { memberId: 'b', amount: -10 }])).toBeTruthy();
    expect(validateExactShares(100, [{ memberId: 'a', amount: 50 }, { memberId: 'a', amount: 50 }])).toMatch(/Duplicate/);
    expect(validateExactShares(100, [])).toBeTruthy();
  });
});

describe('late joiners and early leavers', () => {
  const neha = { joinedAt: '2026-12-04T04:30:00.000Z', leftAt: null };
  const leaver = { joinedAt: '2026-12-01T00:00:00.000Z', leftAt: '2026-12-03T12:00:00.000Z' };
  it('excludes members before they joined', () => {
    expect(isActiveAt(neha, '2026-12-02T10:00:00.000Z')).toBe(false);
    expect(isActiveAt(neha, '2026-12-04T04:30:00.000Z')).toBe(true);
  });
  it('excludes members after they left', () => {
    expect(isActiveAt(leaver, '2026-12-03T11:59:00.000Z')).toBe(true);
    expect(isActiveAt(leaver, '2026-12-03T12:00:00.000Z')).toBe(false);
  });
  it('picks default participants by expense time', () => {
    const members = [
      { id: 'a', joinedAt: '2026-12-01T00:00:00.000Z', leftAt: null },
      { id: 'n', ...neha },
    ];
    expect(defaultParticipants(members, '2026-12-02T00:00:00.000Z').map((m) => m.id)).toEqual(['a']);
    expect(defaultParticipants(members, '2026-12-05T00:00:00.000Z').map((m) => m.id)).toEqual(['a', 'n']);
  });
});

describe('computeBalances', () => {
  it('nets paid against consumed and counts settlement payments', () => {
    const expenses = [{ amount: 300, paidBy: 'a', shares: splitEqual(300, ['a', 'b', 'c']) }];
    const b = computeBalances(['a', 'b', 'c'], expenses);
    expect(b.map((x) => x.net)).toEqual([200, -100, -100]);
    const after = computeBalances(['a', 'b', 'c'], expenses, [{ fromId: 'b', toId: 'a', amount: 100 }]);
    expect(after.map((x) => x.net)).toEqual([100, 0, -100]);
    expect(after.reduce((s, x) => s + x.net, 0)).toBe(0);
  });
});

describe('settle', () => {
  const apply = (nets: Record<string, number>, transfers: { from: string; to: string; amount: number }[]) => {
    const out = { ...nets };
    for (const t of transfers) {
      out[t.from] += t.amount;
      out[t.to] -= t.amount;
      expect(t.amount).toBeGreaterThan(0);
    }
    return out;
  };
  const toBalances = (nets: Record<string, number>) => Object.entries(nets).map(([memberId, net]) => ({ memberId, net }));

  it('returns nothing when everyone is settled', () => {
    expect(settle(toBalances({ a: 0, b: 0 }))).toEqual([]);
  });
  it('clears every balance', () => {
    const nets = { a: 500, b: -200, c: -300 };
    const t = settle(toBalances(nets));
    expect(Object.values(apply(nets, t)).every((x) => x === 0)).toBe(true);
    expect(t).toHaveLength(2);
  });
  it('finds the minimum number of transfers using zero-sum groups', () => {
    // Three independent zero-sum pairs: one transfer each.
    const nets = { a: 7, b: -7, c: 5, d: -5, e: 3, f: -3 };
    const t = settle(toBalances(nets));
    expect(t).toHaveLength(3);
    expect(Object.values(apply(nets, t)).every((x) => x === 0)).toBe(true);
  });
  it('beats greedy on a tricky case', () => {
    // Largest-first greedy needs 4 transfers; optimal groups {5,-5} and {6,-4,-2} need 3.
    const nets = { a: 6, b: 5, c: -5, d: -4, e: -2 };
    const t = settle(toBalances(nets));
    expect(t).toHaveLength(3);
    expect(Object.values(apply(nets, t)).every((x) => x === 0)).toBe(true);
  });
  it('is deterministic and never exceeds n-1 transfers on random input', () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let round = 0; round < 200; round++) {
      const n = 2 + Math.floor(rand() * 10);
      const nets: Record<string, number> = {};
      let total = 0;
      for (let i = 0; i < n - 1; i++) {
        const v = Math.floor(rand() * 2000) - 1000;
        nets[`m${i}`] = v;
        total += v;
      }
      nets[`m${n - 1}`] = -total;
      const t = settle(toBalances(nets));
      expect(t.length).toBeLessThanOrEqual(Math.max(0, Object.values(nets).filter((x) => x !== 0).length - 1));
      expect(Object.values(apply(nets, t)).every((x) => x === 0)).toBe(true);
      expect(settle(toBalances(nets))).toEqual(t);
    }
  });
  it('handles large groups with the greedy fallback', () => {
    const nets: Record<string, number> = {};
    for (let i = 0; i < 30; i++) nets[`m${i}`] = i % 2 ? 100 + i : -(100 + i - 1);
    const total = Object.values(nets).reduce((s, x) => s + x, 0);
    nets.m0 -= total;
    const t = settle(toBalances(nets));
    expect(Object.values(apply(nets, t)).every((x) => x === 0)).toBe(true);
    expect(t.length).toBeLessThanOrEqual(29);
  });
  it('rejects balances that do not sum to zero', () => {
    expect(() => settle([{ memberId: 'a', net: 1 }])).toThrow();
  });
});
