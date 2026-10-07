import type {
  ActionRecord, AlertsResponse, AuditEntry, Channel, ChannelSyncState,
  ConfirmedOrderInput, DemoStatus, InventoryRow, ListingMap, Order,
  OrderStatus, ParsePreview, PublicUser, Resolution, SyncRun,
  UserPreferences, UserRole, WorkspaceSettings,
} from "@orderwatch/shared";

/** Thin typed wrapper over the API. All state lives on the server. */

/** Thrown on 401 so "your session ended" is distinguishable from "server down". */
export class UnauthorizedError extends Error {
  constructor(message = "Your session has ended. Please sign in again.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

/** Thrown on 403 so the UI can say "you don't have access" rather than "error". */
export class ForbiddenError extends Error {
  constructor(message = "You don't have access to that.") {
    super(message);
    this.name = "ForbiddenError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    credentials: "include",
    headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers,
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) throw new UnauthorizedError();
  if (res.status === 403) throw new ForbiddenError((body as { error?: string }).error);
  if (!res.ok) {
    throw new Error((body as { error?: string }).error ?? `${res.status} ${res.statusText}`);
  }
  return body as T;
}

const post = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) });
const patch = <T>(path: string, body: unknown) =>
  request<T>(path, { method: "PATCH", body: JSON.stringify(body) });
const del = <T>(path: string) => request<T>(path, { method: "DELETE" });

export interface OrderQuery {
  channel?: Channel | "all";
  status?: OrderStatus | "all";
  q?: string;
  include?: "active" | "archived" | "all";
  limit?: number;
  offset?: number;
}

export interface StatsResponse {
  totals: {
    total: number; active: number; archived: number; awaiting: number;
    synced: number; customers: number; revenue_cents: number; aovCents: number;
  };
  byChannel: { channel: Channel; label: string; orders: number; units: number; revenueCents: number }[];
  byStatus: Record<string, number>;
  daily: { day: string; orders: number; revenueCents: number }[];
  topProducts: { sku: string; title: string; units: number; orders: number; revenueCents: number }[];
  fulfilment: { shipped: number; late: number; on_time: number; onTimeRate: number };
  inventory: { onHandCents: number; committedCents: number; skusShort: number };
  windowDays: number;
  sampleData: true;
}

export const api = {
  status: () => request<DemoStatus & { needsSetup: boolean }>("/status"),

  orders: (f: OrderQuery = {}) => {
    const p = new URLSearchParams();
    if (f.channel && f.channel !== "all") p.set("channel", f.channel);
    if (f.status && f.status !== "all") p.set("status", f.status);
    if (f.q?.trim()) p.set("q", f.q.trim());
    if (f.include && f.include !== "active") p.set("include", f.include);
    if (f.limit) p.set("limit", String(f.limit));
    if (f.offset) p.set("offset", String(f.offset));
    const qs = p.toString();
    return request<{ orders: Order[]; total: number; filtered: number }>(
      `/orders${qs ? `?${qs}` : ""}`);
  },

  parseEmail: (email: string) => post<ParsePreview>("/orders/parse-email", { email }),
  importOrder: (order: ConfirmedOrderInput) =>
    post<{ order: Order; result: "created" | "updated"; message: string }>("/orders", order),

  setOrderStatus: (key: string, status: OrderStatus) =>
    patch<{ order: Order; notice: string }>(`/orders/${encodeURIComponent(key)}/status`, { status }),
  archiveOrders: (keys: string[]) => post<{ archived: number; notice: string }>("/orders/archive", { keys }),
  unarchiveOrders: (keys: string[]) => post<{ restored: number }>("/orders/unarchive", { keys }),
  deleteOrders: (keys: string[]) => post<{ deleted: number; notice: string }>("/orders/delete", { keys }),
  archiveCandidates: () =>
    request<{ keys: string[]; count: number; olderThanDays: number }>("/orders/archive/candidates"),

  inventory: () => request<{
    inventory: InventoryRow[]; shortages: number; lowStock: number;
    pendingMatches: ListingMap[]; lowStockThreshold: number; calculatedAt: string;
  }>("/inventory"),

  matches: () => request<{ matches: {
    channel: Channel; listingTitle: string; suggestedSku: string | null; orderKeys: string[];
  }[] }>("/inventory/matches"),
  confirmMatch: (channel: Channel, listingTitle: string, sku: string) =>
    post<{ updatedOrders: number }>("/inventory/matches/confirm", { channel, listingTitle, sku }),
  rejectMatch: (channel: Channel, listingTitle: string) =>
    post<{ clearedOrders: number }>("/inventory/matches/reject", { channel, listingTitle }),

  alerts: () => request<AlertsResponse>("/alerts"),
  draft: (alertId: string, resolution: Resolution, orderKey?: string) =>
    post<{
      action: ActionRecord; subject: string; order: Order; resolution: Resolution;
      demoMode: boolean; simulated: true; notice: string;
    }>(`/alerts/${encodeURIComponent(alertId)}/draft`, { resolution, orderKey }),
  autoResolve: () => post<{ simulated: true; results: {
    alertId: string; title: string; status: "handled" | "skipped" | "failed";
    reason: string; draft?: string; demoMode?: boolean;
  }[] }>("/alerts/auto-resolve"),

  approve: (actionId: string, draft: string) =>
    post<{ action: ActionRecord; inventoryEffect: string | null; notice: string }>(
      `/actions/${encodeURIComponent(actionId)}/approve`, { draft }),
  dismiss: (actionId: string) =>
    post<{ action: ActionRecord }>(`/actions/${encodeURIComponent(actionId)}/dismiss`),
  actions: () => request<{ actions: ActionRecord[] }>("/actions"),

  stats: (days = 30) => request<StatsResponse>(`/stats?days=${days}`),

  /** Formats minor units for display. One place, so rounding never drifts. */

  sync: () => request<{
    channels: (ChannelSyncState & { label: string; live: boolean })[];
    runs: SyncRun[]; live: boolean; notice: string;
  }>("/sync"),
  runSync: (channel?: Channel) => post<{ results: {
    channel: Channel; status: string; created: number; updated: number; reason?: string; error?: string;
  }[] }>("/sync/run", channel ? { channel } : {}),
  toggleSync: (channel: Channel, enabled: boolean) =>
    patch<{ channel: ChannelSyncState }>(`/sync/${channel}`, { enabled }),

  preferences: (patchBody: Partial<UserPreferences>) =>
    patch<{ preferences: UserPreferences }>("/auth/preferences", patchBody),

  admin: {
    users: () => request<{ users: PublicUser[] }>("/admin/users"),
    createUser: (body: { name: string; email: string; password: string; role: UserRole }) =>
      post<{ user: PublicUser }>("/admin/users", body),
    setRole: (id: string, role: UserRole) =>
      patch<{ user: PublicUser }>(`/admin/users/${id}/role`, { role }),
    setDisabled: (id: string, disabled: boolean) =>
      patch<{ user: PublicUser }>(`/admin/users/${id}/disabled`, { disabled }),
    deleteUser: (id: string) => del<{ deleted: boolean }>(`/admin/users/${id}`),
    settings: () => request<{ settings: WorkspaceSettings }>("/admin/settings"),
    saveSettings: (body: Partial<WorkspaceSettings>) =>
      patch<{ settings: WorkspaceSettings }>("/admin/settings", body),
    audit: () => request<{ entries: AuditEntry[] }>("/admin/audit"),
    resetDemo: () => post<{ ok: boolean; message: string }>("/admin/reset-demo"),
  },
};

export type { Order, InventoryRow, ParsePreview };
