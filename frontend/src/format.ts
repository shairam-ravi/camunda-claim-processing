// Display formatting shared by the screens (UI-SPEC 5). Dates are shown in the browser's time zone.

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "Today", "Yesterday", else "9 Dec 2026". */
export function relativeDay(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY_MS);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "2:06 PM". */
export function timeOfDay(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** "just now", "5 min ago", "2h ago", "3d ago". */
export function timeAgo(iso: string, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const AMOUNT = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "1,450.00": for a column whose header names the currency. */
export function formatNumber(amount: number): string {
  return AMOUNT.format(amount);
}

/** "1,450.00 EUR". */
export function formatAmount(amount: number, currency: string): string {
  return `${AMOUNT.format(amount)} ${currency}`;
}

/** Sums per currency, in first-seen order: "865.50 EUR · 10.00 USD". */
export function sumByCurrency(items: { amount: number; currency: string }[]): string {
  if (items.length === 0) return AMOUNT.format(0);
  const totals = new Map<string, number>();
  for (const { amount, currency } of items) totals.set(currency, (totals.get(currency) ?? 0) + Number(amount));
  return [...totals].map(([currency, total]) => formatAmount(total, currency)).join(' · ');
}

/** A calendar date ("2026-12-09") or timestamp as "9 Dec 2026". */
export function formatDate(date: string): string {
  const d = new Date(date.length === 10 ? `${date}T00:00:00` : date);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Whole days from a calendar date ("2026-12-09") to the day of a later timestamp. */
export function daysBetween(fromDate: string, toIso: string): number {
  const from = new Date(`${fromDate}T00:00:00`);
  return Math.round((startOfDay(new Date(toIso)) - from.getTime()) / DAY_MS);
}
