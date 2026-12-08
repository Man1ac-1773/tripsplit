// Member routes: add, update (roles, join/leave times), remove, personal links.

import { nanoid } from 'nanoid';
import { JOINED_NOW } from './trips.js';
import { type Db } from '../db.js';
import * as v from '../validate.js';
import { HttpError } from '../validate.js';
import {
  type ApiRequest,
  type ApiResponse,
  type Actor,
  hashToken,
  newToken,
  LIMITS,
  bump,
  log,
  setClause,
  requireAdmin,
  requireOpen,
  loadMembers,
  memberName,
} from '../core.js';

// ---------------------------------------------------------------- members

export async function addMember(db: Db, req: ApiRequest, actor: Actor): Promise<ApiResponse> {
  requireAdmin(actor);
  requireOpen(actor);
  const b = v.object(req.body);
  const name = v.text(b.name, 'Name', { max: 40 });
  const joinedAt = b.joinedAt == null || b.joinedAt === '' ? null : v.timestamp(b.joinedAt, 'Joined at');
  const members = await loadMembers(db, actor.tripId);
  if (members.length >= LIMITS.members) throw new HttpError(409, 'This trip has reached its member limit');
  if (members.some((m) => m.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `"${name}" is already on this trip`);
  const id = nanoid();
  await db.tx([
    {
      text: `INSERT INTO members (id, trip_id, name, role, joined_at) VALUES ($1, $2, $3, 'member', COALESCE($4::timestamptz, ${JOINED_NOW}))`,
      params: [id, actor.tripId, name, joinedAt],
    },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${await memberName(db, actor.memberId)} added ${name}`),
  ]);
  return { status: 201, body: { memberId: id } };
}

export async function updateMember(db: Db, req: ApiRequest, actor: Actor, memberId: string): Promise<ApiResponse> {
  requireOpen(actor);
  const b = v.object(req.body);
  const isSelf = memberId === actor.memberId;
  const isAdmin = actor.role === 'admin';
  const fields = {
    name: v.maybe(b, 'name', (x) => v.text(x, 'Name', { max: 40 })),
    role: v.maybe(b, 'role', (x) => v.oneOf(x, ['admin', 'member'] as const, 'Role')),
    joined_at: v.maybe(b, 'joinedAt', (x) => v.timestamp(x, 'Joined at')),
    left_at: v.maybe(b, 'leftAt', (x) => v.nullableTimestamp(x, 'Left at')),
  };
  // Members may rename themselves or mark themselves as having left; everything else is admin-only.
  const selfAllowed = fields.role === undefined && fields.joined_at === undefined;
  if (!isAdmin && !(isSelf && selfAllowed)) throw new HttpError(403, 'Only a trip admin can change other members');
  const members = await loadMembers(db, actor.tripId);
  const target = members.find((m) => m.id === memberId);
  if (!target) throw new HttpError(404, 'Member not found');
  if (fields.name && members.some((m) => m.id !== memberId && m.name.toLowerCase() === fields.name!.toLowerCase())) {
    throw new HttpError(409, `"${fields.name}" is already on this trip`);
  }
  const joined = fields.joined_at ?? target.joinedAt;
  const left = fields.left_at === undefined ? target.leftAt : fields.left_at;
  if (left && Date.parse(left) <= Date.parse(joined)) throw v.badRequest('Leave time must be after join time');
  const admins = members.filter((m) => m.role === 'admin' && !m.leftAt);
  const losesAdmin = target.role === 'admin' && (fields.role === 'member' || (fields.left_at && !target.leftAt));
  if (losesAdmin && admins.length <= 1) throw new HttpError(409, 'A trip needs at least one active admin. Make someone else admin first.');
  const set = setClause(fields, 3);
  if (!set.sql) throw v.badRequest('Nothing to update');
  const who = await memberName(db, actor.memberId);
  const msg =
    fields.left_at !== undefined
      ? fields.left_at
        ? `${who} marked ${target.name} as left`
        : `${who} marked ${target.name} as back on the trip`
      : fields.role
        ? `${who} made ${target.name} ${fields.role === 'admin' ? 'an admin' : 'a member'}`
        : `${who} updated ${target.name}`;
  await db.tx([
    { text: `UPDATE members SET ${set.sql} WHERE id = $1 AND trip_id = $2`, params: [memberId, actor.tripId, ...set.params] },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, msg),
  ]);
  return { status: 200, body: { ok: true } };
}

export async function removeMember(db: Db, actor: Actor, memberId: string): Promise<ApiResponse> {
  requireAdmin(actor);
  if (memberId === actor.memberId) throw new HttpError(409, 'You cannot remove yourself');
  const target = await db.query('SELECT name FROM members WHERE id = $1 AND trip_id = $2', [memberId, actor.tripId]);
  if (!target[0]) throw new HttpError(404, 'Member not found');
  const used = await db.query(
    `SELECT 1 FROM expenses WHERE trip_id = $1 AND (paid_by = $2 OR shares @> jsonb_build_array(jsonb_build_object('m', $2::text)))
     UNION ALL SELECT 1 FROM payments WHERE trip_id = $1 AND (from_id = $2 OR to_id = $2) LIMIT 1`,
    [actor.tripId, memberId],
  );
  if (used.length) throw new HttpError(409, 'This person is part of expenses. Mark them as left instead of removing them.');
  const name = String(target[0].name);
  const [rows] = await db.tx([
    { text: 'DELETE FROM members WHERE id = $1 AND trip_id = $2 RETURNING id', params: [memberId, actor.tripId] },
    bump(actor.tripId),
    log(actor.tripId, actor.memberId, `${await memberName(db, actor.memberId)} removed ${name}`),
  ]);
  if (!rows.length) throw new HttpError(404, 'Member not found');
  return { status: 200, body: { ok: true } };
}

/** Issue a fresh personal login link for a member (replaces any previous one). */
export async function issueLink(db: Db, actor: Actor, memberId: string): Promise<ApiResponse> {
  if (memberId !== actor.memberId) requireAdmin(actor);
  const target = await db.query('SELECT 1 FROM members WHERE id = $1 AND trip_id = $2', [memberId, actor.tripId]);
  if (!target[0]) throw new HttpError(404, 'Member not found');
  const token = newToken();
  const [rows] = await db.tx([
    { text: 'UPDATE members SET token_hash = $3 WHERE id = $1 AND trip_id = $2 RETURNING id', params: [memberId, actor.tripId, hashToken(token)] },
    bump(actor.tripId),
  ]);
  if (!rows.length) throw new HttpError(404, 'Member not found');
  return { status: 200, body: { token } };
}
