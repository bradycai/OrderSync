import { useEffect } from "react";
import { useAuth } from "./auth/AuthProvider";

const STORAGE_KEY = "ordersync.theme";

/**
 * Applies the signed-in person's theme and density to <html>.
 *
 * The chosen theme is also mirrored into localStorage and read by a tiny
 * inline script in index.html, so a reload paints the right colours before
 * React mounts rather than flashing light first.
 */
export function ThemeController() {
  const { preferences } = useAuth();

  useEffect(() => {
    const root = document.documentElement;
    if (preferences.theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", preferences.theme);

    root.setAttribute("data-density", preferences.density);
    try { localStorage.setItem(STORAGE_KEY, preferences.theme); } catch { /* optional */ }
  }, [preferences.theme, preferences.density]);

  return null;
}
