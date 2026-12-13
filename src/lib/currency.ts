import type { Transaction } from './types';

/** Convert a transaction amount to SGD using its currency and exchange rate. */
export function transactionValueInSGD(tx: Transaction): number {
  return toSGD(tx.value, tx.currencyCode, tx.exchangeRate ?? 1);
}

/** Convert an amount to SGD using the stored exchange rate (foreign units per 1 SGD). */
export function toSGD(value: number, currencyCode: string, exchangeRate = 1): number {
  if (currencyCode === 'SGD') return value;
  if (exchangeRate > 0) return value / exchangeRate;
  return value;
}

/** Format SGD amounts compactly, e.g. 28.3k or 1.2m */
export function formatCompactSGD(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';

  if (abs >= 1_000_000) {
    const n = abs / 1_000_000;
    return `${sign}${Number.isInteger(n) ? n.toFixed(0) : n.toFixed(1)}m`;
  }
  if (abs >= 1_000) {
    const n = abs / 1_000;
    return `${sign}${Number.isInteger(n) ? n.toFixed(0) : n.toFixed(1)}k`;
  }
  return `${sign}${Math.round(abs)}`;
}

/** Always offered when entering a transaction, even before any entry uses them. */
export const COMMON_CURRENCIES = ['SGD', 'JPY', 'MYR'];

/**
 * Rough starting rates (units per 1 SGD) for a currency with no history yet.
 * They are only a prefill; the field stays editable.
 */
const FALLBACK_RATES: Record<string, number> = { JPY: 100, MYR: 3.3 };

/** The common currencies plus any already used, SGD first. */
export function currencyOptionsFor(transactions: Transaction[]): string[] {
  const codes = new Set(COMMON_CURRENCIES);
  transactions.forEach((transaction) => {
    if (transaction.currencyCode) codes.add(transaction.currencyCode);
  });
  return [...codes].sort((a, b) => {
    if (a === 'SGD') return -1;
    if (b === 'SGD') return 1;
    return a.localeCompare(b);
  });
}

/**
 * Exchange rate to prefill for a currency: the rate on its most recent entry,
 * which tracks the real rate better than any fixed default.
 */
export function suggestedExchangeRate(currencyCode: string, transactions: Transaction[]): string {
  if (currencyCode === 'SGD') return '1';

  let latest: Transaction | undefined;
  for (const transaction of transactions) {
    if (transaction.currencyCode !== currencyCode || !(transaction.exchangeRate > 0)) continue;
    if (Number.isNaN(transaction.date.getTime())) continue;
    if (!latest || transaction.date > latest.date) latest = transaction;
  }
  if (latest) return String(latest.exchangeRate);

  const fallback = FALLBACK_RATES[currencyCode];
  return fallback ? String(fallback) : '';
}

/** The short symbol shown beside an amount input, e.g. $, ¥ or RM. */
export function currencySymbol(currencyCode: string): string {
  try {
    const part = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currencyCode || 'SGD',
      currencyDisplay: 'narrowSymbol',
    })
      .formatToParts(0)
      .find((item) => item.type === 'currency');
    return part?.value ?? currencyCode;
  } catch {
    return currencyCode;
  }
}
