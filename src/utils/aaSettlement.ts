import type { ExpenseDoc } from '../types';

export interface MemberBalance {
  memberId: string;
  paidCents: number;
  owedCents: number;
  netCents: number;
}

export interface SettlementTransfer {
  fromMemberId: string;
  toMemberId: string;
  amountCents: number;
}

export interface AaSettlementResult {
  totalCents: number;
  balances: MemberBalance[];
  transfers: SettlementTransfer[];
}

export function formatYuan(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  return `${sign}¥${(abs / 100).toFixed(2)}`;
}

export function parseYuanToCents(input: string): number {
  const cleaned = input.trim().replace(/[¥,\s]/g, '');
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
}

/**
 * Pure integer-cent AA bill splitter with deterministic remainder allocation
 * and greedy minimal-transfer settlement solver.
 */
export function computeAaSettlement(expenses: ExpenseDoc[]): AaSettlementResult {
  const paidMap = new Map<string, number>();
  const owedMap = new Map<string, number>();
  let totalCents = 0;

  for (const exp of expenses) {
    const amount = Math.round(Number(exp.amountCents) || 0);
    if (amount <= 0) continue;
    totalCents += amount;

    paidMap.set(exp.payerMemberId, (paidMap.get(exp.payerMemberId) ?? 0) + amount);

    const entries = Object.entries(exp.splitWeights || {})
      .filter(([, w]) => Number(w) > 0)
      .sort(([a], [b]) => a.localeCompare(b));

    if (entries.length === 0) {
      owedMap.set(exp.payerMemberId, (owedMap.get(exp.payerMemberId) ?? 0) + amount);
      continue;
    }

    const totalWeight = entries.reduce((sum, [, w]) => sum + Math.round(Number(w)), 0);
    if (totalWeight <= 0) {
      owedMap.set(exp.payerMemberId, (owedMap.get(exp.payerMemberId) ?? 0) + amount);
      continue;
    }

    let allocated = 0;
    const shares = entries.map(([uid, w]) => {
      const weight = Math.round(Number(w));
      const base = Math.floor((amount * weight) / totalWeight);
      allocated += base;
      return { uid, share: base };
    });

    let remainder = amount - allocated;
    for (let i = 0; i < shares.length && remainder > 0; i += 1) {
      shares[i].share += 1;
      remainder -= 1;
    }

    for (const s of shares) {
      owedMap.set(s.uid, (owedMap.get(s.uid) ?? 0) + s.share);
    }
  }

  const allUids = Array.from(new Set([...paidMap.keys(), ...owedMap.keys()])).sort((a, b) =>
    a.localeCompare(b)
  );

  const balances: MemberBalance[] = allUids.map((uid) => {
    const paidCents = paidMap.get(uid) ?? 0;
    const owedCents = owedMap.get(uid) ?? 0;
    return { memberId: uid, paidCents, owedCents, netCents: paidCents - owedCents };
  });

  const debtors = balances
    .filter((b) => b.netCents < 0)
    .map((b) => ({ uid: b.memberId, amount: -b.netCents }))
    .sort((a, b) => b.amount - a.amount || a.uid.localeCompare(b.uid));

  const creditors = balances
    .filter((b) => b.netCents > 0)
    .map((b) => ({ uid: b.memberId, amount: b.netCents }))
    .sort((a, b) => b.amount - a.amount || a.uid.localeCompare(b.uid));

  const transfers: SettlementTransfer[] = [];
  let di = 0;
  let ci = 0;
  while (di < debtors.length && ci < creditors.length) {
    const pay = Math.min(debtors[di].amount, creditors[ci].amount);
    if (pay > 0) {
      transfers.push({
        fromMemberId: debtors[di].uid,
        toMemberId: creditors[ci].uid,
        amountCents: pay,
      });
    }
    debtors[di].amount -= pay;
    creditors[ci].amount -= pay;
    if (debtors[di].amount === 0) di += 1;
    if (creditors[ci].amount === 0) ci += 1;
  }

  return { totalCents, balances, transfers };
}
