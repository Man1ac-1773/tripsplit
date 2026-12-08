// Pre-filled demo trip modelled on the problem statement's Rajasthan scenario.
// Every visitor who clicks "Try the demo" gets their own disposable copy.

import { nanoid } from 'nanoid';
import { splitEqual } from '../shared/money.js';
import type { Category, Share, TravelMode } from '../shared/types.js';
import { createTripStatements } from './routes/trips.js';
import type { Statement } from './db.js';

const IST_OFFSET_MIN = 330;
const DAY_MS = 86_400_000;

export function buildDemo(now: Date, adminTokenHash: string): { tripId: string; adminId: string; statements: Statement[] } {
  // Day 1 is four days ago (IST), so the demo is on Day 5 of a 6-day trip.
  const istToday = new Date(now.getTime() + IST_OFFSET_MIN * 60_000);
  const day1 = Date.UTC(istToday.getUTCFullYear(), istToday.getUTCMonth(), istToday.getUTCDate()) - 4 * DAY_MS;
  const at = (day: number, hour: number, minute = 0) =>
    new Date(day1 + (day - 1) * DAY_MS + (hour * 60 + minute - IST_OFFSET_MIN) * 60_000).toISOString();
  const dateOf = (day: number) => new Date(day1 + (day - 1) * DAY_MS).toISOString().slice(0, 10);

  const tripId = nanoid();
  const ids = { aman: nanoid(), riya: nanoid(), karan: nanoid(), neha: nanoid() };
  const statements = createTripStatements(
    tripId,
    {
      name: 'Rajasthan Trip',
      origin: 'Delhi',
      destination: 'Udaipur',
      startDate: dateOf(1),
      endDate: dateOf(6),
      currency: 'INR',
      budget: 4_000_000,
    },
    { id: ids.aman, name: 'Aman', tokenHash: adminTokenHash, joinedAt: at(-3, 20) },
    true,
  );

  const member = (id: string, name: string, joinedAt: string): Statement => ({
    text: `INSERT INTO members (id, trip_id, name, role, joined_at) VALUES ($1, $2, $3, 'member', $4)`,
    params: [id, tripId, name, joinedAt],
  });
  statements.push(
    member(ids.riya, 'Riya', at(-3, 21)),
    member(ids.karan, 'Karan', at(-2, 9, 15)),
    member(ids.neha, 'Neha', at(4, 10)), // late joiner: Day 4, 10:00
  );

  // Replace the default two stops with the full route (Ajmer was inserted on Day 3).
  statements.push({ text: 'DELETE FROM stops WHERE trip_id = $1', params: [tripId] });
  const stops: [string, number, string | null, string | null, TravelMode | null, string, number, number][] = [
    ['Delhi', 1, null, at(1, 6), 'train', 'Shatabdi from New Delhi station, coach C4', 28.6139, 77.209],
    ['Jaipur', 2, at(1, 10, 30), at(3, 9), 'car', 'Hotel near Hawa Mahal. Amber Fort on Day 2.', 26.9124, 75.7873],
    ['Ajmer', 2.5, at(3, 11), at(3, 16), 'car', 'Added on Day 3. Quick stop at Ajmer Sharif Dargah.', 26.4499, 74.6399],
    ['Pushkar', 3, at(3, 17), at(5, 7), 'bus', 'Lake-side guesthouse. Sunset at Savitri temple.', 26.4897, 74.5511],
    ['Udaipur', 4, at(5, 13), at(6, 18), null, 'City Palace and a boat ride on Lake Pichola.', 24.5854, 73.7125],
  ];
  for (const [name, position, arriveAt, departAt, mode, notes, lat, lng] of stops) {
    statements.push({
      text: `INSERT INTO stops (id, trip_id, name, position, arrive_at, depart_at, notes, mode_to_next, lat, lng)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      params: [nanoid(), tripId, name, position, arriveAt, departAt, notes, mode, lat, lng],
    });
  }

  const { aman, riya, karan, neha } = ids;
  const expense = (
    title: string,
    amount: number,
    category: Category,
    spentAt: string,
    paidBy: string,
    shares: Share[],
    splitType: 'equal' | 'exact' = 'equal',
    isFixed = false,
  ): Statement => ({
    text: `INSERT INTO expenses (id, trip_id, title, amount, category, spent_at, paid_by, split_type, shares, is_fixed, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $7)`,
    params: [
      nanoid(),
      tripId,
      title,
      amount,
      category,
      spentAt,
      paidBy,
      splitType,
      JSON.stringify(shares.map((s) => ({ m: s.memberId, a: s.amount }))),
      isFixed,
    ],
  });
  const trio = [aman, riya, karan];
  const all = [aman, riya, karan, neha];
  statements.push(
    expense('Jaipur hotel booking (2 nights)', 900_000, 'stay', at(1, 12), aman, splitEqual(900_000, trio), 'equal', true),
    expense('Train tickets Delhi → Jaipur', 285_000, 'transport', at(1, 6), aman, splitEqual(285_000, trio), 'equal', true),
    expense('Dinner at Chokhi Dhani', 240_000, 'food', at(2, 20), riya, splitEqual(240_000, trio)),
    expense('Chai and kachori', 10_000, 'food', at(2, 8), karan, splitEqual(10_000, trio)),
    expense('Cab Jaipur → Ajmer → Pushkar', 350_000, 'transport', at(3, 9), karan, splitEqual(350_000, trio)),
    expense('Scooter rental', 120_000, 'transport', at(4, 13), karan, splitEqual(120_000, all)),
    expense(
      'Lake-side lunch',
      100_000,
      'food',
      at(4, 14),
      neha,
      [
        { memberId: aman, amount: 30_000 },
        { memberId: riya, amount: 25_000 },
        { memberId: karan, amount: 25_000 },
        { memberId: neha, amount: 20_000 },
      ],
      'exact',
    ),
    expense('Bandhani dupattas', 100_000, 'shopping', at(4, 17), riya, splitEqual(100_000, [riya, neha])),
    expense('Bus Pushkar → Udaipur', 220_000, 'transport', at(5, 7), aman, splitEqual(220_000, all), 'equal', true),
    expense('Boat ride on Lake Pichola', 160_000, 'activities', at(5, 17), neha, splitEqual(160_000, all)),
  );
  statements.push({
    text: `INSERT INTO activity (trip_id, member_id, text) VALUES ($1, $2, 'Neha joined the trip'), ($1, $3, 'Karan added stop Ajmer')`,
    params: [tripId, neha, karan],
  });
  return { tripId, adminId: aman, statements };
}
