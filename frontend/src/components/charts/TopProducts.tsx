import { money } from "../../lib/money";

export interface ProductDatum {
  sku: string; title: string; units: number; orders: number; revenueCents: number;
}

/**
 * Best sellers by units.
 *
 * One measure across nominal categories, so every bar takes the same hue —
 * colouring them individually would spend the identity channel re-encoding
 * what bar length already shows. Revenue rides alongside as a direct label
 * rather than becoming a second axis.
 */
export function TopProducts({ data }: { data: ProductDatum[] }) {
  if (!data.length) return <p className="empty">No fulfilled lines yet.</p>;
  const max = Math.max(1, ...data.map((d) => d.units));

  return (
    <div className="product-bars">
      {data.map((d) => (
        <div className="product-bar" key={d.sku}>
          <span className="product-bar-name" title={d.title}>{d.title}</span>
          <span className="product-bar-track">
            <span className="product-bar-fill" style={{ width: `${(d.units / max) * 100}%` }} />
          </span>
          <span className="product-bar-units">{d.units}</span>
          <span className="product-bar-revenue">{money(d.revenueCents, "USD", true)}</span>
        </div>
      ))}
    </div>
  );
}
