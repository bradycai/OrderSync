/**
 * A bare trend shape for a stat tile. No axes, no labels — the tile's number
 * is the headline and this only says "rising or falling". Decorative enough
 * that it is hidden from assistive tech; the figure beside it carries meaning.
 */
export function Sparkline({ values, tone = "accent" }: { values: number[]; tone?: string }) {
  if (values.length < 2) return null;
  const W = 72, H = 22, max = Math.max(...values), min = Math.min(...values);
  const span = max - min || 1;
  const d = values
    .map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * W).toFixed(1)} ${(H - ((v - min) / span) * H).toFixed(1)}`)
    .join(" ");
  return (
    <svg className="sparkline" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
      <path d={d} fill="none" stroke={`var(--${tone})`} strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" opacity="0.75" />
    </svg>
  );
}
