import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { Sparkline } from "./charts/Sparkline";

/**
 * A headline figure. Not a chart: one number is the whole message, so it gets
 * type size rather than a plot. The optional sparkline says only "rising or
 * falling" and carries no axis — the number is what is read.
 */
export function StatTile({
  label, value, note, tone = "neutral", icon, trend, onClick,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: "neutral" | "warn" | "critical" | "ok";
  icon?: IconName;
  trend?: number[];
  onClick?: () => void;
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag className={`tile tile-${tone}${onClick ? " tile-clickable" : ""}`}
         {...(onClick ? { onClick, type: "button" as const } : {})}>
      <div className="tile-top">
        <span className="tile-label">{label}</span>
        {icon && <span className="tile-icon"><Icon name={icon} size={18} /></span>}
      </div>
      <div className="tile-figure">
        <span className="tile-value">{value}</span>
        {trend && trend.length > 1 && (
          <Sparkline values={trend} tone={tone === "neutral" ? "accent" : tone} />
        )}
      </div>
      {note && <div className="tile-note"><span />{note}</div>}
    </Tag>
  );
}
