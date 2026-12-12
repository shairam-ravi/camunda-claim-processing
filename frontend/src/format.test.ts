import { describe, expect, it } from 'vitest';
import { formatAmount, relativeDay, sumByCurrency, timeAgo, timeOfDay } from './format';

// Local times, so the tests don't depend on the machine's time zone.
const now = new Date(2026, 11, 12, 15, 0); // 12 Dec 2026, 3:00 PM

describe('format helpers (UI-SPEC 5.1, slice 2)', () => {
  it('UI-SPEC 5.1: relative day is Today, Yesterday, else the date', () => {
    expect(relativeDay(new Date(2026, 11, 12, 0, 5).toISOString(), now)).toBe('Today');
    expect(relativeDay(new Date(2026, 11, 11, 23, 59).toISOString(), now)).toBe('Yesterday');
    expect(relativeDay(new Date(2026, 11, 9, 10, 0).toISOString(), now)).toBe('9 Dec 2026');
  });

  it('UI-SPEC 5.1: time of day is hours and minutes', () => {
    expect(timeOfDay(new Date(2026, 11, 12, 14, 6).toISOString())).toBe('2:06 PM');
    expect(timeOfDay(new Date(2026, 11, 12, 2, 6).toISOString())).toBe('2:06 AM');
  });

  it('UI-SPEC 5.2: time ago in the largest whole unit', () => {
    expect(timeAgo(new Date(2026, 11, 12, 14, 59, 40).toISOString(), now)).toBe('just now');
    expect(timeAgo(new Date(2026, 11, 12, 14, 55).toISOString(), now)).toBe('5 min ago');
    expect(timeAgo(new Date(2026, 11, 12, 13, 0).toISOString(), now)).toBe('2h ago');
    expect(timeAgo(new Date(2026, 11, 9, 15, 0).toISOString(), now)).toBe('3d ago');
  });

  it('UI-SPEC 5.3: amounts have grouping, two decimals and the currency', () => {
    expect(formatAmount(1450, 'EUR')).toBe('1,450.00 EUR');
    expect(formatAmount(45.5, 'EUR')).toBe('45.50 EUR');
    expect(formatAmount(12400, 'USD')).toBe('12,400.00 USD');
  });

  it('UI-SPEC 5.5: amounts are summed per currency, never across currencies', () => {
    expect(sumByCurrency([
      { amount: 820, currency: 'EUR' },
      { amount: 45.5, currency: 'EUR' },
      { amount: 10, currency: 'USD' },
    ])).toBe('865.50 EUR · 10.00 USD');
    expect(sumByCurrency([])).toBe('0.00');
  });
});
