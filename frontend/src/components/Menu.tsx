import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A dropdown that behaves like one: closes on Escape and on a click outside,
 * returns focus to its trigger, and reports its state to assistive tech.
 * Every menu in the app uses this rather than re-deriving the behaviour.
 */
export function Menu({
  trigger, children, align = "start", label,
}: {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "start" | "end";
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      // Send focus back where it came from, not to the top of the document.
      root.current?.querySelector<HTMLElement>("[data-menu-trigger]")?.focus();
    };
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  return (
    <div className="menu-root" ref={root}>
      {trigger({ open, toggle: () => setOpen((v) => !v) })}
      {open && (
        <div className={`menu menu-${align}`} role="menu" aria-label={label}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  children, onClick, icon, danger, disabled,
}: {
  children: ReactNode; onClick: () => void; icon?: ReactNode;
  danger?: boolean; disabled?: boolean;
}) {
  return (
    <button className={`menu-item${danger ? " danger" : ""}`} role="menuitem"
            disabled={disabled} onClick={onClick} type="button">
      {icon}
      <span>{children}</span>
    </button>
  );
}

export const MenuLabel = ({ children }: { children: ReactNode }) => (
  <p className="menu-label">{children}</p>
);
export const MenuSeparator = () => <hr className="menu-separator" />;
