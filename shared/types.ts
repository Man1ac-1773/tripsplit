// Shared domain types and constants used by both the API and the web client.
// All money values are integers in the currency's minor unit (e.g. paise for INR).

export const TRAVEL_MODES = ['car', 'bus', 'train', 'flight', 'bike', 'walk'] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number];

export const MODE_LABELS: Record<TravelMode, string> = {
  car: 'Car / cab',
  bus: 'Bus',
  train: 'Train',
  flight: 'Flight',
  bike: 'Bike / two-wheeler',
  walk: 'Walking',
};

export const CATEGORIES = ['stay', 'food', 'transport', 'activities', 'shopping', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  stay: 'Stay',
  food: 'Food',
  transport: 'Transport',
  activities: 'Activities',
  shopping: 'Shopping',
  other: 'Other',
};

export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'THB', 'JPY', 'AUD', 'CAD'] as const;
export type Currency = (typeof CURRENCIES)[number];

export type Role = 'admin' | 'member';
export type SplitType = 'equal' | 'exact';
export type TripStatus = 'active' | 'closed';

export interface Trip {
  id: string;
  name: string;
  origin: string;
  destination: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  currency: Currency;
  status: TripStatus;
  budget: number | null; // minor units
  joinCode: string;
  version: number;
  createdAt: string;
  closedAt: string | null;
}

export interface Member {
  id: string;
  name: string;
  role: Role;
  joinedAt: string; // ISO timestamp
  leftAt: string | null; // ISO timestamp
  hasDevice: boolean; // whether someone holds a login token for this member
}

export interface Stop {
  id: string;
  name: string;
  position: number; // fractional ordering key; sort ascending
  arriveAt: string | null; // ISO timestamp
  departAt: string | null; // ISO timestamp
  notes: string;
  modeToNext: TravelMode | null; // mode for the leg from this stop to the next one
  lat: number | null; // looked up from the name on the server; null if unknown
  lng: number | null;
  version: number;
}

export interface Share {
  memberId: string;
  amount: number; // minor units
}

export interface Expense {
  id: string;
  title: string;
  amount: number; // minor units
  category: Category;
  spentAt: string; // ISO timestamp
  paidBy: string; // member id
  splitType: SplitType;
  shares: Share[];
  isFixed: boolean; // pre-booked / known-in-advance cost
  createdBy: string;
  createdAt: string;
  version: number;
}

export interface Payment {
  id: string;
  fromId: string; // member who paid back
  toId: string; // member who received
  amount: number;
  paidAt: string;
  createdBy: string;
}

export interface Activity {
  id: number;
  memberId: string | null;
  text: string;
  at: string;
}

export interface TripSnapshot {
  trip: Trip;
  me: { memberId: string; role: Role };
  members: Member[];
  stops: Stop[];
  expenses: Expense[];
  payments: Payment[];
  activity: Activity[];
}

export interface Transfer {
  from: string;
  to: string;
  amount: number;
}
