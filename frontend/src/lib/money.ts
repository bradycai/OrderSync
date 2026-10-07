/**
 * Money is carried as integer minor units everywhere and only becomes a
 * string here, so rounding happens once and cannot drift between views.
 */
export function money(cents: number, currency = "USD", compact = false): string {
  return new Intl.NumberFormat(undefined, {
    style: "currency", currency,
    ...(compact && Math.abs(cents) >= 100_000
      ? { notation: "compact", maximumFractionDigits: 1 }
      : { maximumFractionDigits: 0 }),
  }).format(cents / 100);
}

export const pct = (n: number) => `${Math.round(n)}%`;
