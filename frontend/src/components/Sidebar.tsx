import { CHANNELS, CHANNEL_LABELS, ROLE_LABELS, type Channel } from "@orderwatch/shared";
import { useAuth } from "../auth/AuthProvider";
import { useStore } from "../store";
import { Icon } from "./Icon";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "./Menu";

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
  const { signOut, user, can } = useAuth();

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
          aria-label={item.label}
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
            <path d={collapsed ? "m9 6 6 6-6 6" : "m15 6-6 6 6 6"} />
          </svg>
        </button>
      </header>

      {/* The caret promised a menu; now there is one. */}
      <Menu label="Workspace menu" trigger={({ open, toggle }) => (
        <button className="workspace" data-menu-trigger onClick={toggle}
                aria-label={`Account: ${user?.name ?? "Workspace"}`} aria-haspopup="menu" aria-expanded={open}>
          <span className="workspace-avatar">{initials}</span>
          <span className="workspace-text">
            <strong>{user?.name ?? "Workspace"}</strong>
            <span>{user ? ROLE_LABELS[user.role] : "Signed out"}</span>
          </span>
          <Icon name="chevron" size={14} />
        </button>
      )}>
        {(close) => (
          <>
            <MenuLabel>{user?.email}</MenuLabel>
            <MenuSeparator />
            {can("admin") && (
              <MenuItem icon={<Icon name="reset" size={15} />}
                        onClick={() => { onReset(); close(); }}>Reset demo data</MenuItem>
            )}
            <MenuSeparator />
            <MenuItem danger icon={<Icon name="arrow" size={15} />}
                      onClick={() => { void signOut(); close(); }}>Sign out</MenuItem>
          </>
        )}
      </Menu>

      <nav id="sidebar-navigation" aria-label="Main navigation">
        <p className="nav-label">Daily work</p>
        <ul className="nav">{renderNav("work")}</ul>
        <p className="nav-label nav-group-label">Workspace</p>
        <ul className="nav">{renderNav("manage")}</ul>
      </nav>

      <div className="sidebar-channels">
        <p className="nav-label">
          Sales channels <span>{CHANNELS.length}</span>
        </p>
        {CHANNELS.map((c) => {
          const figures = stats?.byChannel.find((x) => x.channel === c);
          const isFiltered = filters.channel === c;
          return (
            <div className={`rail-channel${isFiltered ? " is-filtered" : ""}`} key={c}>
              <button className="rail-channel-main" onClick={() => pickChannel(c)}
                      aria-label={`${CHANNEL_LABELS[c]} orders`}
                      aria-pressed={isFiltered}
                      title={`Show only ${CHANNEL_LABELS[c]} orders`}>
                <span className={`channel-dot channel-dot-${c}`} />
                <span className="rail-channel-name">{CHANNEL_LABELS[c]}</span>
                <span className="rail-channel-count">{figures?.orders ?? 0}</span>
              </button>
            </div>
          );
        })}
        <p className="channel-caption">Sample connections · no live accounts</p>
      </div>

    </aside>
  );
}
