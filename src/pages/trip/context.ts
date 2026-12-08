import { createContext, useContext } from 'react';
import type { Member, TripSnapshot } from '../../../shared/types';

export interface TripCtx {
  snap: TripSnapshot;
  isAdmin: boolean;
  closed: boolean;
  memberById: Map<string, Member>;
  name: (id: string) => string;
  money: (minor: number) => string;
  digits: number;
  /** Authenticated mutation followed by a refresh. Throws ApiError. */
  act: <T = unknown>(method: string, path: string, body?: unknown) => Promise<T>;
  /** Authenticated read under this trip (no refresh). Throws ApiError. */
  get: <T = unknown>(path: string) => Promise<T>;
}

export const TripContext = createContext<TripCtx | null>(null);

export function useTripCtx(): TripCtx {
  const ctx = useContext(TripContext);
  if (!ctx) throw new Error('useTripCtx outside TripContext');
  return ctx;
}
