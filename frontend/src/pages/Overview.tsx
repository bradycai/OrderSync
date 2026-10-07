import { useState } from "react";
import {
  CHANNELS, CHANNEL_LABELS, type Channel, type OrderStatus,
} from "@orderwatch/shared";
import { api } from "../api";
import { useAuth } from "../auth/AuthProvider";
import { ChannelBadge } from "../components/ChannelBadge";
import { Icon } from "../components/Icon";
import { StatTile } from "../components/StatTile";
import { ChartCard } from "../components/charts/ChartCard";
import { ChannelBars } from "../components/charts/ChannelBars";
import { FulfilmentBar } from "../components/charts/FulfilmentBar";
import { TrendChart } from "../components/charts/TrendChart";
import { TopProducts } from "../components/charts/TopProducts";
import { money } from "../lib/money";
import { useStore } from "../store";
import type { View } from "../components/Sidebar";

const STATUS_LABEL: Record<OrderStatus, string> = {
  awaiting_shipment: "Awaiting shipment",
  shipped: "Shipped",
  delivered: "Delivered",
  canceled: "Canceled",
};

const SOURCE_LABEL: Record<string, string> = {
  seed: "Sample", email_import: "Email", sync: "Synced", manual: "Manual",
};

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function Overview({ onNavigate }: { onNavigate: (v: View) => void }) {
  const {
    orders, orderFiltered, inventory, alerts, stats, loading,
    filters, setFilters, page, setPage, pageSize,
    selected, toggleSelected, clearSelected, selectAllVisible, refresh,
  } = useStore();
  const { can } = useAuth();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [section, setSection] = useState<"orders" | "analytics">("orders");
  const hasFilters = filters.channel !== "all" || filters.status !== "all" || filters.include !== "active" || !!filters.q;
  const clearFilters = () => setFilters({ channel: "all", status: "all", include: "active", q: "" });

  const shortage = inventory.find((r) => r.isShort);
  const overdueKeys = new Set(
    alerts.filter((a) => a.kind === "overdue_shipment").flatMap((a) => a.relatedOrderKeys));
  const pages = Math.max(1, Math.ceil(orderFiltered / pageSize));

  // Fixed channel order: colour follows the entity, so a ranking change must
  // not repaint the bars, and only true neighbours ever touch.
  const orderedChannels = CHANNELS.map((channel) =>
    stats?.byChannel.find((c) => c.channel === channel)
    ?? { channel, label: CHANNEL_LABELS[channel], orders: 0, units: 0 });

  const byStatus = stats?.byStatus ?? {};
  const fulfilment = [
    { key: "awaiting", label: "Awaiting shipment", value: byStatus.awaiting_shipment ?? 0, tone: "warn" as const },
    { key: "shipped", label: "Shipped", value: byStatus.shipped ?? 0, tone: "ok" as const },
    { key: "delivered", label: "Delivered", value: byStatus.delivered ?? 0, tone: "ok" as const },
    { key: "canceled", label: "Canceled", value: byStatus.canceled ?? 0, tone: "muted" as const },
  ];

  async function bulk(action: "archive" | "unarchive" | "delete") {
    if (!selected.length) return;
    if (action === "delete" &&
        !window.confirm(`Permanently delete ${selected.length} order(s)? This cannot be undone.`)) return;
    setBusy(true);
    try {
      const result = action === "archive" ? await api.archiveOrders(selected)
        : action === "unarchive" ? await api.unarchiveOrders(selected)
        : await api.deleteOrders(selected);
      setNotice("archived" in result ? `Archived ${result.archived} order(s).`
        : "restored" in result ? `Restored ${result.restored} order(s).`
        : `Deleted ${result.deleted} order(s).`);
      clearSelected();
      await refresh();
    } catch (e) { setNotice((e as Error).message); }
    finally { setBusy(false); }
  }

  async function archiveCompleted() {
    setBusy(true);
    try {
      const { keys, olderThanDays } = await api.archiveCandidates();
      if (!keys.length) { setNotice(`Nothing finished is older than ${olderThanDays} days.`); return; }
      if (!window.confirm(`Archive ${keys.length} completed order(s) older than ${olderThanDays} days?`)) return;
      const { archived } = await api.archiveOrders(keys);
      setNotice(`Archived ${archived} completed order(s).`);
      await refresh();
    } catch (e) { setNotice((e as Error).message); }
    finally { setBusy(false); }
  }

  async function changeStatus(key: string, status: OrderStatus) {
    setBusy(true);
    try { await api.setOrderStatus(key, status); await refresh(); }
    catch (e) { setNotice((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="page overview-page">
      <header className="page-head head-with-action">
        <div>
          <p className="eyebrow workspace-pill"><span /> YOUR OPERATIONS, CONNECTED</p>
          <h1>Today at a glance</h1>
          <p className="sub">
            {alerts.length > 0
              ? `${alerts.length} item${alerts.length === 1 ? "" : "s"} need your attention before you ship.`
              : "No active alerts. Review your orders and inventory below."}
          </p>
        </div>
        <div className="dashboard-actions">
          <button className="btn" onClick={() => onNavigate("attention")}>
            <Icon name="attention" size={15} /> Review action center
          </button>
          <button className="btn btn-primary" onClick={() => onNavigate("intake")}>
            <Icon name="mail" size={15} /> Add an order
          </button>
        </div>
      </header>

      <section className="start-panel" aria-labelledby="start-panel-title">
        <div className="start-panel-intro">
          <p className="section-kicker">QUICK ACTIONS</p>
          <h2 id="start-panel-title">{alerts.length > 0 ? "Keep orders moving" : "Your queue is clear"}</h2>
          <p>
            {alerts.length > 0
              ? "Resolve customer-impacting issues first, then use the rest of the workspace to keep inventory and orders aligned."
              : "Use these shortcuts to bring in orders, check stock, or review your connections."}
          </p>
        </div>
        <div className="start-steps">
          <button className="start-step" onClick={() => onNavigate("attention")}>
            <span className="step-number"><Icon name="attention" size={18} /></span>
            <span className="step-copy">
              <strong>{alerts.length > 0 ? `Resolve ${alerts.length} active issue${alerts.length === 1 ? "" : "s"}` : "Review action center"}</strong>
              <small>Shortages, late shipments, and customer-impacting work</small>
            </span>
            <Icon name="arrow" size={15} />
          </button>
          <button className="start-step" onClick={() => onNavigate("inventory")}>
            <span className="step-number"><Icon name="inventory" size={18} /></span>
            <span className="step-copy">
              <strong>Check products & inventory</strong>
              <small>See what is available and confirm product matches</small>
            </span>
            <Icon name="arrow" size={15} />
          </button>
          <button className="start-step" onClick={() => onNavigate("intake")}>
            <span className="step-number"><Icon name="mail" size={18} /></span>
            <span className="step-copy">
              <strong>Add an order</strong>
              <small>Paste a marketplace email and review it before saving</small>
            </span>
            <Icon name="arrow" size={15} />
          </button>
        </div>
      </section>

      <section className="tiles">
        <StatTile label="Active orders" value={stats?.totals.active ?? orderFiltered}
                  icon="box" trend={stats?.daily.map((d) => d.orders)}
                  onClick={() => { clearFilters(); setSection("orders"); }}
                  note={`${stats?.totals.synced ?? 0} synced · ${stats?.totals.archived ?? 0} archived`} />
        <StatTile label="Awaiting shipment" value={stats?.totals.awaiting ?? 0}
                  icon="mail" tone={(stats?.totals.awaiting ?? 0) > 0 ? "warn" : "neutral"}
                  onClick={() => { setFilters({ channel: "all", status: "awaiting_shipment", include: "active", q: "" }); setSection("orders"); }}
                  note={`${stats?.fulfilment.late ?? 0} past their deadline`} />
        <StatTile label="Low-stock products" icon="inventory"
                  value={inventory.filter((r) => r.isLow || r.isShort).length}
                  tone={inventory.some((r) => r.isShort) ? "critical" : "warn"}
                  note={shortage ? `${shortage.sku} is short` : "Available stock is healthy"}
                  onClick={() => onNavigate("inventory")} />
        <StatTile label="Action needed" value={alerts.length} icon="attention"
                  tone={alerts.length ? "critical" : "ok"}
                  note={alerts.length ? "Review before shipping" : "All clear"}
                  onClick={() => onNavigate("attention")} />
      </section>

      <div className="view-switch" role="group" aria-label="Dashboard view">
        <button className={section === "orders" ? "active" : ""} aria-pressed={section === "orders"} onClick={() => setSection("orders")}>Orders</button>
        <button className={section === "analytics" ? "active" : ""} aria-pressed={section === "analytics"} onClick={() => setSection("analytics")}>Analytics</button>
      </div>
      {section === "analytics" && <>
      <div className="dashboard-section-heading">
        <div>
          <p className="section-kicker">PERFORMANCE</p>
          <h2>Business snapshot</h2>
        </div>
        <span className="fine">Across every sales channel</span>
      </div>
      <section className="tiles performance-tiles">
        <StatTile label="Estimated order value" icon="spark"
                  value={money(stats?.totals.revenue_cents ?? 0)}
                  trend={stats?.daily.map((d) => d.revenueCents)}
                  note="Catalog price × units, excluding canceled" />
        <StatTile label="Average order value" icon="box"
                  value={money(stats?.totals.aovCents ?? 0)}
                  note={`${stats?.totals.customers ?? 0} distinct customers`} />
        <StatTile label="Orders within deadline" value={`${stats?.fulfilment.onTimeRate ?? 100}%`}
                  icon="check"
                  tone={(stats?.fulfilment.onTimeRate ?? 100) < 80 ? "warn" : "ok"}
                  note={`${stats?.fulfilment.late ?? 0} of ${(stats?.fulfilment.late ?? 0) + (stats?.fulfilment.on_time ?? 0) + (stats?.fulfilment.shipped ?? 0)} past deadline`} />
        <StatTile label="Inventory value" icon="inventory"
                  value={money(stats?.inventory.onHandCents ?? 0, "USD", true)}
                  tone={(stats?.inventory.skusShort ?? 0) > 0 ? "critical" : "neutral"}
                  note={`${money(stats?.inventory.committedCents ?? 0, "USD", true)} already committed`} />
      </section>

      <ChartCard
        title="Orders per day"
        subtitle={`Last ${stats?.windowDays ?? 30} days · sample data`}
        table={{ head: ["Day", "Orders"],
                 rows: (stats?.daily ?? []).map((d) => [d.day, d.orders]) }}>
        <TrendChart points={stats?.daily ?? []} />
      </ChartCard>

      <div className="insights-grid">
        {shortage && (
          <section className="focus-card">
            <p className="section-kicker">Inventory status</p>
            <h2 className="section-title">Stock shortage</h2>
            <p className="focus-copy">
              {shortage.title}, {shortage.color} / {shortage.size} has{" "}
              <strong>{shortage.committed} units committed</strong> across{" "}
              {shortage.contributingOrderKeys.length} orders, with only {shortage.startingStock} in stock.
            </p>
            <button className="text-button" onClick={() => onNavigate("attention")}>
              Review shortage <Icon name="arrow" size={14} />
            </button>
          </section>
        )}

        <ChartCard
          title="Orders by channel"
          subtitle="Order volume across your sales channels"
          table={{ head: ["Channel", "Orders", "Units"],
                   rows: (stats?.byChannel ?? []).map((c) => [c.label, c.orders, c.units]) }}>
          <ChannelBars data={orderedChannels} />
        </ChartCard>

        <ChartCard
          title="Best sellers"
          subtitle="By units, across every channel"
          table={{ head: ["Product", "Units", "Orders", "Revenue"],
                   rows: (stats?.topProducts ?? []).map((p) => [p.title, p.units, p.orders, money(p.revenueCents)]) }}>
          <TopProducts data={stats?.topProducts ?? []} />
        </ChartCard>

        <ChartCard
          title="Fulfilment"
          subtitle="Where open orders currently stand"
          table={{ head: ["State", "Orders"],
                   rows: fulfilment.map((f) => [f.label, f.value]) }}>
          <FulfilmentBar segments={fulfilment} />
        </ChartCard>
      </div>

      </>}
      {section === "orders" && <section className="orders-panel">
        <div className="orders-heading">
          <div>
            <h2 className="section-title">Order queue <span className="count-label">{orderFiltered}</span></h2>
            <p className="fine">Filter by channel, status, or customer to find the next order to work.</p>
          </div>
          <div className="filters">
            <button className="text-button" disabled={busy} onClick={archiveCompleted}>
              <Icon name="archive" size={14} /> Archive completed
            </button>
          </div>
        </div>

        <div className="filters">
          <button className={filters.channel === "all" ? "chip active" : "chip"}
                  onClick={() => setFilters({ channel: "all" })}>All channels</button>
          {CHANNELS.map((c: Channel) => (
            <button key={c} className={filters.channel === c ? "chip active" : "chip"}
                    onClick={() => setFilters({ channel: c })}>{CHANNEL_LABELS[c]}</button>
          ))}
          <select className="status-filter" aria-label="Order status" value={filters.status}
                  onChange={(e) => setFilters({ status: e.target.value as OrderStatus | "all" })}>
            <option value="all">All statuses</option>
            {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select className="status-filter" aria-label="Archive filter" value={filters.include}
                  onChange={(e) => setFilters({ include: e.target.value as OrderFiltersInclude })}>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
            <option value="all">Active + archived</option>
          </select>
          <input className="order-search" aria-label="Search orders" placeholder="Search orders, customers, or products…"
                 value={filters.q} onChange={(e) => setFilters({ q: e.target.value })} />
        </div>

        {hasFilters && <div className="filter-summary">
          <span>{orderFiltered} matching orders{filters.channel !== "all" ? ` · ${CHANNEL_LABELS[filters.channel]}` : ""}{filters.status !== "all" ? ` · ${STATUS_LABEL[filters.status]}` : ""}</span>
          <button className="text-button" onClick={clearFilters}>Clear all filters</button>
        </div>}
        {selected.length > 0 && (
          <div className="bulk-bar" role="status">
            <span>{selected.length} selected</span>
            {filters.include === "archived"
              ? <button className="btn" disabled={busy} onClick={() => bulk("unarchive")}>Restore</button>
              : <button className="btn" disabled={busy} onClick={() => bulk("archive")}>Archive</button>}
            {can("admin") && (
              <button className="btn btn-danger" disabled={busy} onClick={() => bulk("delete")}>
                Delete permanently
              </button>
            )}
            <button className="text-button" onClick={clearSelected}>Clear</button>
          </div>
        )}
        {notice && <p className="fine" role="status">{notice}</p>}

        <div className="table-scroll">
          <table className="table orders-table">
            <thead>
              <tr>
                <th className="select-cell">
                  <input type="checkbox" aria-label="Select all orders on this page"
                         checked={selected.length > 0 && selected.length === orders.length}
                         onChange={selectAllVisible} />
                </th>
                <th>Order ID</th><th>Customer</th><th>Item</th>
                <th className="num">Units</th><th>Channel</th><th>Placed</th>
                <th>Ship-by date</th><th>Status</th><th>Added via</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => {
                const units = o.lines.reduce((n, l) => n + l.quantity, 0);
                return (
                  <tr key={o.key} className={selected.includes(o.key) ? "row-selected" : undefined}>
                    <td className="select-cell">
                      <input type="checkbox" aria-label={`Select order ${o.channelOrderId}`}
                             checked={selected.includes(o.key)} onChange={() => toggleSelected(o.key)} />
                    </td>
                    <td className="mono order-id">#{o.channelOrderId}</td>
                    <td className="customer-cell">{o.customerName}</td>
                    <td>
                      {o.lines.map((l, i) => (
                        <div key={i}>
                          <span className="product-title">{l.listingTitle}</span>
                          {l.matchStatus !== "matched" && <span className="pill pill-warn">match pending</span>}
                        </div>
                      ))}
                    </td>
                    <td className="num">{units}</td>
                    <td><ChannelBadge channel={o.channel} /></td>
                    <td className="date-cell">{fmtDate(o.placedAt)}</td>
                    <td className={overdueKeys.has(o.key) ? "date-cell overdue" : "date-cell"}>
                      {fmtDate(o.shipBy)}
                    </td>
                    <td>
                      <select className={`status status-${o.status}`} value={o.status}
                              disabled={busy}
                              aria-label={`Status for order ${o.channelOrderId}`}
                              onChange={(e) => changeStatus(o.key, e.target.value as OrderStatus)}>
                        {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </td>
                    <td className="fine">{SOURCE_LABEL[o.source] ?? o.source}</td>
                  </tr>
                );
              })}
              {!loading && orders.length === 0 && (
                <tr><td colSpan={10} className="empty">
                  <p>{hasFilters ? "No orders match your filters." : "Your order queue is empty."}</p>
                  <button className="btn" onClick={hasFilters ? clearFilters : () => onNavigate("intake")}>{hasFilters ? "Clear filters" : "Add your first order"}</button>
                </td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="table-footer">
          <span className="fine">
            Showing {orders.length} of {orderFiltered}
            {filters.include === "archived" ? " archived" : ""} order(s)
          </span>
          {pages > 1 && (
            <span className="pager">
              <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
              <span className="fine">Page {page + 1} of {pages}</span>
              <button className="btn" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button>
            </span>
          )}
        </div>
      </section>}
    </div>
  );
}

type OrderFiltersInclude = "active" | "archived" | "all";
