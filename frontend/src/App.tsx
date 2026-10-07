import { useEffect, useState } from "react";
import { DEMO_NOW } from "@orderwatch/shared";
import { useAuth } from "./auth/AuthProvider";
import { Sidebar, type View } from "./components/Sidebar";
import { Icon } from "./components/Icon";
import { Attention } from "./pages/Attention";
import { Intake } from "./pages/Intake";
import { Inventory } from "./pages/Inventory";
import { Overview } from "./pages/Overview";
import { Timing } from "./pages/Timing";
import { Sync } from "./pages/Sync";
import { Settings } from "./pages/Settings";
import { Admin } from "./pages/Admin";
import { ThemeController } from "./theme";
import { SignIn } from "./pages/SignIn";
import { SignUp } from "./pages/SignUp";
import { StoreProvider, useStore } from "./store";

const titles: Record<View, string> = {
  overview: "Dashboard",
  inventory: "Products & inventory",
  intake: "Add an order",
  attention: "Action center",
  timing: "Performance test",
  sync: "Connections",
  settings: "Settings",
  admin: "Admin",
};
export function App() {
  const { status } = useAuth();
  const [authView, setAuthView] = useState<"signin" | "signup">("signin");

  if (status === "loading") return <div className="auth-shell" />;
  if (status === "anon") {
    return authView === "signin" ? (
      <SignIn onSwitch={() => setAuthView("signup")} />
    ) : (
      <SignUp onSwitch={() => setAuthView("signin")} />
    );
  }

  return (
    <StoreProvider>
      <ThemeController />
      <Dashboard />
    </StoreProvider>
  );
}

function Dashboard() {
  const readView = (): View => {
    const candidate = window.location.hash.slice(1);
    return Object.hasOwn(titles, candidate) ? candidate as View : "overview";
  };
  const [view, setView] = useState<View>(readView);
  useEffect(() => {
    const restore = () => { setView(readView()); window.scrollTo({ top: 0 }); };
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, []);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem("orderwatch.sidebarCollapsed") === "true"; }
    catch { return false; }
  });
  const toggleSidebar = () => setSidebarCollapsed(current => {
    const next = !current;
    try { localStorage.setItem("orderwatch.sidebarCollapsed", String(next)); } catch { /* Storage is optional. */ }
    return next;
  });
  const { resetDemo, demoMode, loading, error } = useStore();
  const { can, user } = useAuth();
  const [resetKey, setResetKey] = useState(0);
  const [notice, setNotice] = useState("");
  const now = DEMO_NOW;
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const navigate = (next: View) => {
    window.location.hash = next;
    setView(next);
    if (window.matchMedia("(max-width: 680px)").matches) setSidebarCollapsed(true);
    window.scrollTo({ top: 0 });
  };
  return (
    <div className={`shell${sidebarCollapsed ? " shell-sidebar-collapsed" : ""}`}>
      <a className="skip-link" href="#main-content" onClick={e => { e.preventDefault(); document.getElementById("main-content")?.focus(); }}>Skip to content</a>
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggle={toggleSidebar}
        view={view}
        onNavigate={navigate}
        onReset={async () => {
          try {
            await resetDemo();
            setResetKey((k) => k + 1);
            navigate("overview");
            setNotice("Demo reset. You're back to the original sample data.");
          } catch (error) {
            setNotice(`Could not reset the demo: ${error instanceof Error ? error.message : "Please try again."}`);
          }
        }}
      />
      <main className="main" id="main-content" tabIndex={-1}>
        <div className="topbar">
          <div className="breadcrumb">
            Workspace <span>/</span> <strong>{titles[view]}</strong>
          </div>
          <div className="topbar-right">
            <span className="demo-indicator">
              <span />
              {user ? `${user.name} · ${user.role}` : "Demo workspace"}
            </span>
            <span className="topbar-date">
              <Icon name="calendar" size={15} />
              Demo date ·{" "}
              {now.toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </span>
          </div>
        </div>
        {error && <div className="banner banner-error">{error}</div>}
        {loading && <DashboardSkeleton />}
        {!loading && (
          <div key={resetKey}>
            {view === "overview" && <Overview onNavigate={navigate} />}
            {view === "intake" && <Intake onNavigate={navigate} />}
            {view === "attention" && <Attention />}
            {view === "inventory" && <Inventory />}
            {view === "timing" && <Timing />}
            {view === "sync" && <Sync />}
            {view === "settings" && <Settings />}
            {view === "admin" && (can("admin")
              ? <Admin />
              : <p className="empty">Admin access is required for this page.</p>)}
          </div>
        )}
        <footer className="app-footer">
          <span>
            <span className="footer-dot" />
            All sample data. All external actions are simulated.
          </span>
          <span>
            {demoMode
              ? "AI demo mode · prepared sample outputs"
              : "AI assistance enabled"}
          </span>
        </footer>
      </main>
      {notice && (
        <div className="toast" role="status">
          <Icon name="check" size={18} />
          {notice}
        </div>
      )}
    </div>
  );
}

/**
 * Shapes in the places the real content will land, so the layout does not
 * jump when data arrives. A spinner in the middle of the page tells you
 * nothing about what is coming.
 */
function DashboardSkeleton() {
  return (
    <div className="page" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading your workspace…</span>
      <div className="tiles">
        {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton skeleton-tile" />)}
      </div>
      <div className="skeleton skeleton-card" style={{ margin: "18px 0" }} />
      <div className="insights-grid">
        <div className="skeleton skeleton-card" />
        <div className="skeleton skeleton-card" />
      </div>
      <div style={{ marginTop: 18 }}>
        {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton skeleton-row" />)}
      </div>
    </div>
  );
}
