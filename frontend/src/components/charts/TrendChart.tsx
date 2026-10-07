import { useId, useMemo, useState } from "react";

export interface TrendPoint { day: string; orders: number }

/**
 * Orders per day — a single series, so no legend: the title names it.
 *
 * Mark specs: 2px line with round joins, area fill at 10% opacity, an 8px end
 * marker carrying a 2px surface ring, hairline solid gridlines one step off the
 * surface. Only the endpoint and the peak are directly labelled; the crosshair
 * tooltip carries the rest rather than flooding the plot with numbers.
 */
export function TrendChart({
  points, height = 190, label = "Orders per day",
}: { points: TrendPoint[]; height?: number; label?: string }) {
  const gradientId = useId();
  const [hover, setHover] = useState<number | null>(null);

  // Wide aspect: scaled to a full-width card, a squarer box would make a
  // sparse series tower over the page.
  const W = 1040, H = height, PAD = { t: 18, r: 18, b: 24, l: 38 };
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;

  const { max, ticks, coords, peakIndex } = useMemo(() => {
    const values = points.map((p) => p.orders);
    const raw = Math.max(1, ...values);
    // Round the ceiling to a clean number so the ticks read as round values.
    const step = Math.max(1, Math.ceil(raw / 4 / 5) * 5);
    const max = step * 4;
    const coords = points.map((p, i) => ({
      x: PAD.l + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW),
      y: PAD.t + plotH - (p.orders / max) * plotH,
      ...p,
    }));
    return {
      max, coords,
      ticks: [0, 1, 2, 3, 4].map((n) => n * step),
      peakIndex: values.indexOf(Math.max(...values)),
    };
  }, [points, plotH, plotW, PAD.l, PAD.t]);

  if (!points.length) return <p className="empty">No orders in this window.</p>;

  const line = coords.map((c, i) => `${i ? "L" : "M"}${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(" ");
  const area = `${line} L${coords.at(-1)!.x.toFixed(1)} ${PAD.t + plotH} L${coords[0].x.toFixed(1)} ${PAD.t + plotH} Z`;
  const last = coords.at(-1)!;
  const active = hover === null ? null : coords[hover];
  const fmtDay = (d: string) =>
    new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  return (
    <figure className="chart">
      {/* width:100% + viewBox aspect; a fixed height attribute would
          letterbox the plot into the middle of a wider card. */}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" preserveAspectRatio="xMidYMid meet"
           aria-label={`${label}. Peak ${points[peakIndex].orders} on ${fmtDay(points[peakIndex].day)}.`}
           onMouseLeave={() => setHover(null)}
           onMouseMove={(e) => {
             const box = e.currentTarget.getBoundingClientRect();
             const x = ((e.clientX - box.left) / box.width) * W;
             const i = Math.round(((x - PAD.l) / plotW) * (points.length - 1));
             setHover(Math.min(points.length - 1, Math.max(0, i)));
           }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {ticks.map((t) => {
          const y = PAD.t + plotH - (t / max) * plotH;
          return (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y} y2={y} stroke="var(--grid)" strokeWidth="1" />
              <text x={PAD.l - 8} y={y + 3.5} textAnchor="end" className="chart-tick">{t}</text>
            </g>
          );
        })}

        <path d={area} fill={`url(#${gradientId})`} />
        <path d={line} fill="none" stroke="var(--accent)" strokeWidth="2"
              strokeLinejoin="round" strokeLinecap="round" />

        {/* End marker: 8px, ringed in the surface so it stays legible on the line. */}
        <circle cx={last.x} cy={last.y} r="4"
                fill="var(--accent)" stroke="var(--chart-surface)" strokeWidth="2" />

        {active && (
          <g pointerEvents="none">
            <line x1={active.x} x2={active.x} y1={PAD.t} y2={PAD.t + plotH}
                  stroke="var(--border-strong)" strokeWidth="1" />
            <circle cx={active.x} cy={active.y} r="4.5"
                    fill="var(--accent)" stroke="var(--chart-surface)" strokeWidth="2" />
          </g>
        )}

        <text x={PAD.l} y={H - 5} className="chart-tick">{fmtDay(points[0].day)}</text>
        <text x={W - PAD.r} y={H - 5} textAnchor="end" className="chart-tick">
          {fmtDay(points.at(-1)!.day)}
        </text>
      </svg>

      {active && (
        <div className="chart-tooltip" style={{ left: `${(active.x / W) * 100}%` }} role="status">
          <strong>{active.orders}</strong> order{active.orders === 1 ? "" : "s"}
          <span>{fmtDay(active.day)}</span>
        </div>
      )}
    </figure>
  );
}
