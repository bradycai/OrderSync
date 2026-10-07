import { useState } from "react";
import { CHANNELS, CHANNEL_LABELS, ROLE_LABELS, type Channel } from "@orderwatch/shared";
import { useAuth } from "../auth/AuthProvider";
import { money } from "../lib/money";
import { useStore } from "../store";
import { Icon, type IconName } from "./Icon";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "./Menu";
import "./Sidebar.css";

export type View =
  | "overview" | "inventory" | "intake" | "attention"
  | "sync" | "timing" | "settings" | "admin";

/** `admin: true` hides the entry unless the signed-in person is an admin. */
const NAV: { id: View; label: string; admin?: boolean; group: "work" | "manage" }[] = [
  { id: "overview", label: "Dashboard", group: "work" },
  { id: "inventory", label: "Inventory", group: "work" },
  { id: "intake", label: "Add order", group: "work" },
  { id: "attention", label: "Action center", group: "work" },
  { id: "sync", label: "Connections", group: "manage" },
  { id: "settings", label: "Settings", group: "manage" },
  { id: "admin", label: "Admin", admin: true, group: "manage" },
];

const THEMES: { value: "system" | "light" | "dark"; icon: IconName; label: string }[] = [
  { value: "system", icon: "monitor", label: "Match system" },
  { value: "light", icon: "sun", label: "Light" },
  { value: "dark", icon: "moon", label: "Dark" },
];

export function Sidebar({
  view, onNavigate, onReset, collapsed, onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
  view: View;
  onNavigate: (v: View) => void;
  onReset: () => void;
}) {
  const { alerts, stats, filters, setFilters } = useStore();
  const { signOut, user, can, preferences, setPreferences } = useAuth();
  const [openChannel, setOpenChannel] = useState<Channel | null>(null);

  const visible = NAV.filter((item) => !item.admin || can("admin"));
  const initials = (user?.name ?? "?").split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

  /** A channel in the rail is a filter, not a label. */
  function pickChannel(channel: Channel) {
    setFilters({ channel: filters.channel === channel ? "all" : channel });
    onNavigate("overview");
  }

  const renderNav = (group: "work" | "manage") =>
    visible.filter((i) => i.group === group).map((item) => (
      <li key={item.id}>
        <button
          className={`nav-item ${view === item.id ? "active" : ""}`}
          title={collapsed ? item.label : undefined}
          aria-current={view === item.id ? "page" : undefined}
          onClick={() => onNavigate(item.id)}
        >
          <Icon name={item.id} />
          <span className="nav-item-label">{item.label}</span>
          {item.id === "attention" && alerts.length > 0 && (
            <span className="nav-count">{alerts.length}</span>
          )}
        </button>
      </li>
    ));

  return (
    <aside className={`sidebar${collapsed ? " sidebar-collapsed" : ""}`}>
      {/* Brand and the collapse control share one row: the toggle belongs to
          the rail's header, not floating above it. */}
      <header className="rail-header">
        <a className="brand" href="#overview" aria-label="OrderSync overview"
           onClick={(e) => { e.preventDefault(); onNavigate("overview"); }}>
          <span className="brand-mark"><Icon name="inventory" size={22} /></span>
          <span className="brand-name">OrderSync<span className="brand-dot">.</span></span>
        </a>
        <button className="rail-icon-button" onClick={onToggle}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-expanded={!collapsed} aria-controls="sidebar-navigation">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               strokeWidth="1.8" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <path d="M9 4v16" />
            <path d={collapsed ? "m13 9 3 3-3 3" : "m16 9-3 3 3 3"} />
          </svg>
        </button>
      </header>

      {/* The caret promised a menu; now there is one. */}
      <Menu label="Workspace menu" trigger={({ open, toggle }) => (
        <button className="workspace" data-menu-trigger onClick={toggle}
                aria-haspopup="menu" aria-expanded={open}>
          <span className="workspace-avatar">{initials}</span>
          <span className="workspace-text">
            <strong>Studio Supply</strong>
            <span>{user ? ROLE_LABELS[user.role] : "Signed out"}</span>
          </span>
          <Icon name="chevron" size={14} />
        </button>
      )}>
        {(close) => (
          <>
            <MenuLabel>{user?.email}</MenuLabel>
            <MenuSeparator />
            <MenuItem icon={<Icon name="settings" size={15} />}
                      onClick={() => { onNavigate("settings"); close(); }}>Settings</MenuItem>
            {can("admin") && (
              <MenuItem icon={<Icon name="admin" size={15} />}
                        onClick={() => { onNavigate("admin"); close(); }}>Admin</MenuItem>
            )}
            {can("admin") && (
              <MenuItem icon={<Icon name="reset" size={15} />}
                        onClick={() => { onReset(); close(); }}>Reset demo data</MenuItem>
            )}
            <MenuItem icon={<Icon name="timing" size={15} />}
                      onClick={() => { onNavigate("timing"); close(); }}>Performance test</MenuItem>
            <MenuSeparator />
            <MenuItem danger icon={<Icon name="arrow" size={15} />}
                      onClick={() => { void signOut(); close(); }}>Sign out</MenuItem>
          </>
        )}
      </Menu>

      <nav id="sidebar-navigation" aria-label="Main navigation">
        <p className="nav-label">Daily work</p>
        <ul className="nav">{renderNav("work")}</ul>
        <p className="nav-label">Workspace</p>
        <ul className="nav">{renderNav("manage")}</ul>
      </nav>

      <div className="sidebar-channels">
        <p className="nav-label">
          Sales channels <span>{CHANNELS.length}</span>
        </p>
        {CHANNELS.map((c) => {
          const figures = stats?.byChannel.find((x) => x.channel === c);
          const isFiltered = filters.channel === c;
          const isOpen = openChannel === c;
          return (
            <div className={`rail-channel${isFiltered ? " is-filtered" : ""}`} key={c}>
              <button className="rail-channel-main" onClick={() => pickChannel(c)}
                      aria-pressed={isFiltered}
                      title={`Show only ${CHANNEL_LABELS[c]} orders`}>
                <span className={`channel-dot channel-dot-${c}`} />
                <span className="rail-channel-name">{CHANNEL_LABELS[c]}</span>
                <span className="rail-channel-count">{figures?.orders ?? 0}</span>
              </button>
              <button className="rail-channel-toggle"
                      aria-expanded={isOpen}
                      aria-label={`${isOpen ? "Hide" : "Show"} ${CHANNEL_LABELS[c]} details`}
                      onClick={() => setOpenChannel(isOpen ? null : c)}>
                <Icon name="chevron" size={13} />
              </button>
              {isOpen && (
                <dl className="rail-channel-detail">
                  <div><dt>Orders</dt><dd>{figures?.orders ?? 0}</dd></div>
                  <div><dt>Units</dt><dd>{figures?.units ?? 0}</dd></div>
                  <div><dt>Revenue</dt><dd>{money(figures?.revenueCents ?? 0, "USD", true)}</dd></div>
                  <button className="rail-channel-link" onClick={() => onNavigate("sync")}>
                    Connection settings <Icon name="arrow" size={12} />
                  </button>
                </dl>
              )}
            </div>
          );
        })}
        <p className="channel-caption">Sample connections · no live accounts</p>
      </div>

      <div className="sidebar-foot">
        <Menu label="Theme" align="start" trigger={({ open, toggle }) => (
          <button className="rail-action" data-menu-trigger onClick={toggle}
                  aria-haspopup="menu" aria-expanded={open}>
            <Icon name={THEMES.find((t) => t.value === preferences.theme)!.icon} size={16} />
            <span className="sidebar-action-label">
              {THEMES.find((t) => t.value === preferences.theme)!.label}
            </span>
          </button>
        )}>
          {(close) => (
            <>
              <MenuLabel>Appearance</MenuLabel>
              {THEMES.map((t) => (
                <MenuItem key={t.value} icon={<Icon name={t.icon} size={15} />}
                          onClick={() => { void setPreferences({ theme: t.value }); close(); }}>
                  {t.label}{preferences.theme === t.value ? " ✓" : ""}
                </MenuItem>
              ))}
            </>
          )}
        </Menu>

        <button className="rail-action" onClick={() => onNavigate("settings")}>
          <Icon name="settings" size={16} />
          <span className="sidebar-action-label">Settings</span>
        </button>
      </div>
    </aside>
  );
}
