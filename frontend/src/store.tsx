import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from "react";
import type {
  ActionRecord, Alert, Channel, InventoryRow, ListingMap, Order, OrderStatus, TimingRun,
} from "@orderwatch/shared";
import { ForbiddenError, UnauthorizedError, api, type StatsResponse } from "./api";
import { useAuth } from "./auth/AuthProvider";

/**
 * The server owns all order, inventory and action state. This is a cache of
 * it plus the purely local demo timer, and `refresh()` is the single way
 * anything gets re-read after a mutation.
 */
export interface OrderFilters {
  channel: Channel | "all";
  status: OrderStatus | "all";
  include: "active" | "archived" | "all";
  q: string;
}

interface Store {
  loading: boolean;
  error: string | null;
  demoMode: boolean;

  orders: Order[];
  orderTotal: number;
  orderFiltered: number;
  inventory: InventoryRow[];
  pendingMatches: ListingMap[];
  alerts: Alert[];
  supportingOrders: Order[];
  actions: ActionRecord[];
  stats: StatsResponse | null;

  filters: OrderFilters;
  setFilters: (patch: Partial<OrderFilters>) => void;
  page: number;
  setPage: (p: number) => void;
  pageSize: number;

  selected: string[];
  toggleSelected: (key: string) => void;
  clearSelected: () => void;
  selectAllVisible: () => void;

  timings: TimingRun[];
  setTimings: (t: TimingRun[]) => void;

  refresh: () => Promise<void>;
  resetDemo: () => Promise<void>;
  orderByKey: (key: string) => Order | undefined;
}

/** Long enough to skip intermediate keystrokes, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;
const PAGE_SIZE = 50;

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const { markSignedOut, can, preferences } = useAuth();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);

  const [orders, setOrders] = useState<Order[]>([]);
  const [orderTotal, setOrderTotal] = useState(0);
  const [orderFiltered, setOrderFiltered] = useState(0);
  const [inventory, setInventory] = useState<InventoryRow[]>([]);
  const [pendingMatches, setPendingMatches] = useState<ListingMap[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [supportingOrders, setSupportingOrders] = useState<Order[]>([]);
  const [actions, setActions] = useState<ActionRecord[]>([]);
  const [stats, setStats] = useState<StatsResponse | null>(null);

  const [filters, setFiltersState] = useState<OrderFilters>({
    channel: preferences.defaultChannel ?? "all",
    status: "all", include: "active", q: "",
  });
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [timings, setTimings] = useState<TimingRun[]>([]);

  /**
   * Monotonic request id. Filter changes fire overlapping fetches and the
   * responses can land out of order, so a reply is only applied if no newer
   * request has started since.
   */
  const latest = useRef(0);

  const load = useCallback(async (f: OrderFilters, pageIndex: number) => {
    const ticket = ++latest.current;
    setError(null);
    try {
      const [status, o, inv, al, act, st] = await Promise.all([
        api.status(),
        api.orders({ ...f, limit: PAGE_SIZE, offset: pageIndex * PAGE_SIZE }),
        api.inventory(),
        api.alerts(),
        api.actions(),
        api.stats(30),
      ]);
      if (ticket !== latest.current) return;
      setDemoMode(status.demoMode);
      setOrders(o.orders); setOrderTotal(o.total); setOrderFiltered(o.filtered);
      setInventory(inv.inventory); setPendingMatches(inv.pendingMatches);
      setAlerts(al.alerts); setSupportingOrders(al.supportingOrders);
      setActions(act.actions); setStats(st);
    } catch (e) {
      if (ticket !== latest.current) return;
      // An expired cookie is not an outage.
      if (e instanceof UnauthorizedError) { markSignedOut(); return; }
      if (e instanceof ForbiddenError) { setError(e.message); return; }
      setError(`${(e as Error).message}. Is the API running? Start it with \`npm run dev:api\`.`);
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [markSignedOut]);

  const refresh = useCallback(() => load(filters, page), [load, filters, page]);

  // Filters apply server-side, so a change is a refetch. Search is debounced;
  // a channel chip is not, because it is a single deliberate click.
  useEffect(() => {
    if (!filters.q) { void load(filters, page); return; }
    const timer = window.setTimeout(() => void load(filters, page), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [load, filters, page]);

  const setFilters = useCallback((patch: Partial<OrderFilters>) => {
    setFiltersState((f) => ({ ...f, ...patch }));
    setPage(0);          // a new filter always starts at the first page
    setSelected([]);     // and clears a selection that may no longer be visible
  }, []);

  const resetDemo = useCallback(async () => {
    if (!can("admin")) throw new Error("Only an admin can reset the demo data.");
    await api.admin.resetDemo();
    setFiltersState({ channel: "all", status: "all", include: "active", q: "" });
    setPage(0); setSelected([]); setTimings([]);
    await load({ channel: "all", status: "all", include: "active", q: "" }, 0);
  }, [load, can]);

  const byKey = useMemo(() => {
    const m = new Map<string, Order>();
    for (const o of [...orders, ...supportingOrders]) m.set(o.key, o);
    return m;
  }, [orders, supportingOrders]);

  const value: Store = {
    loading, error, demoMode,
    orders, orderTotal, orderFiltered, inventory, pendingMatches,
    alerts, supportingOrders, actions, stats,
    filters, setFilters, page, setPage, pageSize: PAGE_SIZE,
    selected,
    toggleSelected: (key) =>
      setSelected((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key])),
    clearSelected: () => setSelected([]),
    selectAllVisible: () =>
      setSelected((s) => (s.length === orders.length ? [] : orders.map((o) => o.key))),
    timings, setTimings,
    refresh, resetDemo,
    orderByKey: (key) => byKey.get(key),
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const s = useContext(StoreContext);
  if (!s) throw new Error("useStore must be used inside <StoreProvider>");
  return s;
}
