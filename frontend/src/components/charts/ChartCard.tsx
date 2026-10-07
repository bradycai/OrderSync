import { useState, type ReactNode } from "react";

/**
 * Chart frame with the table view built in.
 *
 * The table is not a nicety: it is how a chart stays readable for anyone who
 * cannot separate the hues, and it is the documented relief for marks that sit
 * under 3:1 on the light surface.
 */
export function ChartCard({
  title, subtitle, children, table,
}: { title: string; subtitle?: string; children: ReactNode; table: { head: string[]; rows: (string | number)[][] } }) {
  const [showTable, setShowTable] = useState(false);
  return (
    <section className="card chart-card">
      <div className="orders-heading">
        <div>
          <h2 className="section-title">{title}</h2>
          {subtitle && <p className="fine">{subtitle}</p>}
        </div>
        <button className="chart-table-toggle" aria-expanded={showTable}
                onClick={() => setShowTable((v) => !v)}>
          {showTable ? "Show chart" : "Show as table"}
        </button>
      </div>

      {showTable ? (
        <table className="table compact">
          <thead><tr>{table.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {table.rows.map((r, i) => (
              <tr key={i}>{r.map((c, j) => (
                <td key={j} className={typeof c === "number" ? "num" : undefined}>{c}</td>
              ))}</tr>
            ))}
          </tbody>
        </table>
      ) : children}
    </section>
  );
}
