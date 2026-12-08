import { useMemo } from 'react';
import { computeBalances, settle } from '../../../shared/money';
import type { TripSnapshot } from '../../../shared/types';

export function useBalances(snap: TripSnapshot) {
  return useMemo(() => {
    const balances = computeBalances(
      snap.members.map((m) => m.id),
      snap.expenses,
      snap.payments,
    );
    return { balances, plan: settle(balances) };
  }, [snap]);
}
