// Expense routes: equal/exact splits and the late-joiner/early-leaver rule.

import { nanoid } from 'nanoid';
import { formatAmount, isActiveAt, splitEqual, validateExactShares } from '../../shared/money.js';
import {
  CATEGORIES,
  type Member,
  type Role,
  type Share,
} from '../../shared/types.js';
import { type Db } from '../db.js';
import * as v from '../validate.js';
import { HttpError } from '../validate.js';
import {
  type ApiRequest,
  type ApiResponse,
  type Row,
  type Actor,
  LIMITS,
  bump,
  log,
  withLog,
  requireOpen,
  loadMembers,
  memberName,
} from '../core.js';

// ---------------------------------------------------------------- expenses

export interface ExpenseInput {
  title: string;
  amount: number;
  category: string;
  spentAt: string;
  paidBy: string;
  splitType: 'equal' | 'exact';
  shares: Share[];
  isFixed: boolean;
}

/**
 * Validates an expense and computes its shares. Enforces the late-joiner /
 * early-leaver rule: only an admin may charge someone who was not on the trip
 * at the expense's date and time.
 */
export function parseExpense(body: unknown, members: Member[], actorRole: Role): ExpenseInput {
  const b = v.object(body);
  const title = v.text(b.title, 'Title', { max: 80 });
  const amount = v.amount(b.amount);
  const category = v.oneOf(b.category, CATEGORIES, 'Category');
  const spentAt = v.timestamp(b.spentAt, 'Date');
  const paidBy = v.id(b.paidBy, 'Paid by');
  const splitType = v.oneOf(b.splitType, ['equal', 'exact'] as const, 'Split type');
  const isFixed = b.isFixed === undefined ? false : v.bool(b.isFixed, 'Fixed cost');
  const byId = new Map(members.map((m) => [m.id, m]));
  if (!byId.has(paidBy)) throw v.badRequest('The payer is not on this trip');

  let shares: Share[];
  if (splitType === 'equal') {
    const chosen = new Set(v.ids(b.participants, 'Participants'));
    for (const id of chosen) if (!byId.has(id)) throw v.badRequest('A selected person is not on this trip');
    if (chosen.size === 0) throw v.badRequest('Pick at least one person to split this expense with');
    // Stable order (join order) so rounding remainders are assigned deterministically.
    shares = splitEqual(amount, members.filter((m) => chosen.has(m.id)).map((m) => m.id));
  } else {
    if (!Array.isArray(b.shares) || b.shares.length > LIMITS.members) throw v.badRequest('Shares must be a list');
    shares = b.shares
      .map((s) => {
        const o = v.object(s);
        return { memberId: v.id(o.memberId, 'Member'), amount: v.integer(o.amount, 'Share', 0, v.MAX_AMOUNT) };
      })
      .filter((s) => s.amount > 0);
    for (const s of shares) if (!byId.has(s.memberId)) throw v.badRequest('A selected person is not on this trip');
    const err = validateExactShares(amount, shares);
    if (err) throw v.badRequest(err);
  }

  if (actorRole !== 'admin') {
    const outside = shares.map((s) => byId.get(s.memberId)!).filter((m) => !isActiveAt(m, spentAt));
    if (outside.length) {
      throw new HttpError(
        403,
        `${outside.map((m) => m.name).join(', ')} ${outside.length === 1 ? 'was' : 'were'} not on the trip at that time. Only an admin can include them.`,
      );
    }
  }
  return { title, amount, category, spentAt, paidBy, splitType, shares, isFixed };
}

export const sharesJson = (shares: Share[]) => JSON.stringify(shares.map((s) => ({ m: s.memberId, a: s.amount })));

export async function addExpense(db: Db, req: ApiRequest, actor: Actor): Promise<ApiResponse> {
  requireOpen(actor);
  const members = await loadMembers(db, actor.tripId);
  const e = parseExpense(req.body, members, actor.role);
  const count = await db.query('SELECT count(*)::int AS n FROM expenses WHERE trip_id = $1', [actor.tripId]);
  if (Number(count[0]?.n) >= LIMITS.expenses) throw new HttpError(409, 'This trip has reached its expense limit');
  const id = nanoid();
  const who = members.find((m) => m.id === actor.memberId)?.name ?? 'Someone';
  await db.tx([
    {
      text: `INSERT INTO expenses (id, trip_id, title, amount, category, spent_at, paid_by, split_type, shares, is_fixed, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)`,
      params: [id, actor.tripId, e.title, e.amount, e.category, e.spentAt, e.paidBy, e.splitType, sharesJson(e.shares), e.isFixed, actor.memberId],
    },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${who} added "${e.title}" (${formatAmount(e.amount, actor.currency)})`),
  ]);
  return { status: 201, body: { expenseId: id } };
}

export async function canEditExpense(db: Db, actor: Actor, expenseId: string): Promise<Row> {
  const rows = await db.query('SELECT title, created_by, paid_by, version FROM expenses WHERE id = $1 AND trip_id = $2', [expenseId, actor.tripId]);
  const r = rows[0];
  if (!r) throw new HttpError(404, 'This expense was deleted by someone else');
  if (actor.role !== 'admin' && r.created_by !== actor.memberId && r.paid_by !== actor.memberId) {
    throw new HttpError(403, 'Only the person who added or paid this expense, or an admin, can change it');
  }
  return r;
}

export async function updateExpense(db: Db, req: ApiRequest, actor: Actor, expenseId: string): Promise<ApiResponse> {
  requireOpen(actor);
  const version = v.integer(v.object(req.body).version, 'Version', 1, 1e9);
  await canEditExpense(db, actor, expenseId);
  const members = await loadMembers(db, actor.tripId);
  const e = parseExpense(req.body, members, actor.role);
  const who = members.find((m) => m.id === actor.memberId)?.name ?? 'Someone';
  const [rows] = await db.tx([
    withLog(
      {
        text: `UPDATE expenses SET title = $4, amount = $5, category = $6, spent_at = $7, paid_by = $8, split_type = $9,
                 shares = $10::jsonb, is_fixed = $11, version = version + 1
               WHERE id = $1 AND trip_id = $2 AND version = $3 RETURNING title AS label`,
        params: [expenseId, actor.tripId, version, e.title, e.amount, e.category, e.spentAt, e.paidBy, e.splitType, sharesJson(e.shares), e.isFixed],
      },
      actor,
      `${who} edited `,
    ),
    bump(actor.tripId),
  ]);
  if (!rows.length) throw new HttpError(409, 'Someone else just edited this expense. Your view has been refreshed; please review and try again.');
  return { status: 200, body: { ok: true } };
}

export async function deleteExpense(db: Db, actor: Actor, expenseId: string): Promise<ApiResponse> {
  requireOpen(actor);
  const r = await canEditExpense(db, actor, expenseId);
  await db.tx([
    { text: 'DELETE FROM expenses WHERE id = $1 AND trip_id = $2', params: [expenseId, actor.tripId] },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${await memberName(db, actor.memberId)} deleted "${String(r.title)}"`),
  ]);
  return { status: 200, body: { ok: true } };
}
