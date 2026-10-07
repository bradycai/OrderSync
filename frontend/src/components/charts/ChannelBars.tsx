import { useState } from "react";
import type { Channel } from "@orderwatch/shared";

export interface ChannelDatum { channel: Channel; label: string; orders: number; units: number }

/**
 * Orders by channel.
 *
 * Rendered in a fixed channel order rather than sorted by value: colour
 * follows the entity, so a changing ranking must not repaint the bars, and a
 * stable order is what makes two visits comparable. Fixed order also means
 * only true neighbours ever touch, which is the pairlist the palette was
 * validated against.
 *
 * Every bar is directly labelled — required relief for the two light-mode
 * hues that sit just under 3:1 on white.
 */
export function ChannelBars({ data }: { data: ChannelDatum[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...data.map((d) => d.orders));

  if (!data.length) return <p className="empty">No orders yet.</p>;

  return (
    <div className="channel-bars">
      {data.map((d) => (
        <div key={d.channel}
             className={`channel-bar${hover === d.channel ? " is-hover" : ""}`}
             onMouseEnter={() => setHover(d.channel)}
             onMouseLeave={() => setHover(null)}>
          <span className="channel-bar-name">
            <span className="channel-swatch" style={{ background: `var(--ch-${d.channel})` }} />
            {d.label}
          </span>
          <span className="channel-bar-track">
            {/* 4px rounded data-end, square at the baseline. */}
            <span className="channel-bar-fill"
                  style={{ width: `${Math.max(2, (d.orders / max) * 100)}%`,
                           background: `var(--ch-${d.channel})` }} />
          </span>
          <span className="channel-bar-value">{d.orders}</span>
          <span className="channel-bar-units">{d.units} units</span>
        </div>
      ))}
    </div>
  );
}
