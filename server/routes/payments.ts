// Settlement payment routes.

import { nanoid } from 'nanoid';
import { formatAmount } from '../../shared/money.js';
import { type Db } from '../db.js';
import * as v from '../validate.js';
import { HttpError } from '../validate.js';
import {
  type ApiRequest,
  type ApiResponse,
  type Actor,
  LIMITS,
  bump,
  log,
  loadMembers,
  memberName,
} from '../core.js';

// ---------------------------------------------------------------- payments

export async function addPayment(db: Db, req: ApiRequest, actor: Actor): Promise<ApiResponse> {
  const b = v.object(req.body);
  const fromId = v.id(b.fromId, 'From');
  const toId = v.id(b.toId, 'To');
  const amt = v.amount(b.amount);
  if (fromId === toId) throw v.badRequest('Choose two different people');
  if (actor.role !== 'admin' && actor.memberId !== fromId && actor.memberId !== toId) {
    throw new HttpError(403, 'You can only record payments you made or received');
  }
  const members = await loadMembers(db, actor.tripId);
  const from = members.find((m) => m.id === fromId);
  const to = members.find((m) => m.id === toId);
  if (!from || !to) throw v.badRequest('Both people must be on this trip');
  const count = await db.query('SELECT count(*)::int AS n FROM payments WHERE trip_id = $1', [actor.tripId]);
  if (Number(count[0]?.n) >= LIMITS.payments) throw new HttpError(409, 'This trip has reached its payment limit');
  const id = nanoid();
  await db.tx([
    {
      text: 'INSERT INTO payments (id, trip_id, from_id, to_id, amount, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
      params: [id, actor.tripId, fromId, toId, amt, actor.memberId],
    },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${from.name} paid ${to.name} ${formatAmount(amt, actor.currency)}`),
  ]);
  return { status: 201, body: { paymentId: id } };
}

export async function deletePayment(db: Db, actor: Actor, paymentId: string): Promise<ApiResponse> {
  const rows = await db.query('SELECT from_id, to_id FROM payments WHERE id = $1 AND trip_id = $2', [paymentId, actor.tripId]);
  const r = rows[0];
  if (!r) throw new HttpError(404, 'Payment not found');
  if (actor.role !== 'admin' && actor.memberId !== r.from_id && actor.memberId !== r.to_id) {
    throw new HttpError(403, 'Only people involved in this payment, or an admin, can undo it');
  }
  await db.tx([
    { text: 'DELETE FROM payments WHERE id = $1', params: [paymentId] },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${await memberName(db, actor.memberId)} undid a recorded payment`),
  ]);
  return { status: 200, body: { ok: true } };
}
