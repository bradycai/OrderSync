export interface Segment { key: string; label: string; value: number; tone: "ok" | "warn" | "critical" | "muted" }

const TONE: Record<Segment["tone"], string> = {
  ok: "var(--ok)", warn: "var(--warn)", critical: "var(--critical)", muted: "var(--muted)",
};

/**
 * Fulfilment state as one stacked bar.
 *
 * These are status colours, not series colours — reserved meaning, and each
 * segment ships with a label and a count rather than relying on hue. Segments
 * are separated by a 2px surface gap, never a stroke.
 */
export function FulfilmentBar({ segments }: { segments: Segment[] }) {
  const total = segments.reduce((n, s) => n + s.value, 0);
  if (!total) return <p className="empty">Nothing to fulfil.</p>;

  return (
    <div className="fulfilment">
      <div className="fulfilment-track" role="img"
           aria-label={segments.map((s) => `${s.label}: ${s.value}`).join(", ")}>
        {segments.filter((s) => s.value > 0).map((s) => (
          <span key={s.key} className="fulfilment-seg"
                style={{ flexGrow: s.value, background: TONE[s.tone] }}
                title={`${s.label}: ${s.value}`} />
        ))}
      </div>
      <ul className="fulfilment-legend">
        {segments.map((s) => (
          <li key={s.key}>
            <span className="legend-dot" style={{ background: TONE[s.tone] }} />
            {s.label}
            <strong>{s.value}</strong>
            <span className="fine">{Math.round((s.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
