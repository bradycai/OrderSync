export type IconName =
  | "overview"
  | "inventory"
  | "intake"
  | "attention"
  | "timing"
  | "arrow"
  | "search"
  | "reset"
  | "check"
  | "box"
  | "spark"
  | "calendar"
  | "mail"
  | "archive"
  | "admin"
  | "settings"
  | "sync"
  | "sun"
  | "moon"
  | "monitor"
  | "trash"
  | "chevron";
const paths: Record<IconName, string> = {
  overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  inventory: "m3 7 9-4 9 4v10l-9 4-9-4V7Zm0 0 9 4 9-4M12 11v10M7 5l10 4v5",
  intake: "M3 5h18v14H3z m0 0 9 8 9-8",
  attention: "m12 3 10 18H2L12 3Zm0 6v5m0 3v.1",
  timing:
    "M9 2h6m-3 0v3m6 1 2-2 M12 9v5l3 2 M21 14a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  search: "M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Zm5.5-2 5 5",
  reset: "M3 10a9 9 0 1 1 2 8M3 4v6h6",
  check: "m5 12 4 4L19 6",
  box: "M3 8h18v13H3zM2 3h20v5H2zM9 12h6",
  spark: "m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z",
  calendar: "M3 5h18v16H3zM7 2v6m10-6v6M3 11h18",
  mail: "M3 5h18v14H3z m0 0 9 7 9-7",
  archive: "M3 4h18v4H3zM5 8v12h14V8M10 12h4",
  admin: "M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM4 21a8 8 0 0 1 16 0",
  settings: "M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm8.5 3a8.5 8.5 0 0 0-.2-1.8l2-1.5-2-3.4-2.3 1a8.5 8.5 0 0 0-3-1.8L14.5 2h-5l-.5 2.5a8.5 8.5 0 0 0-3 1.8l-2.3-1-2 3.4 2 1.5a8.6 8.6 0 0 0 0 3.6l-2 1.5 2 3.4 2.3-1a8.5 8.5 0 0 0 3 1.8L9.5 22h5l.5-2.5a8.5 8.5 0 0 0 3-1.8l2.3 1 2-3.4-2-1.5c.13-.59.2-1.19.2-1.8Z",
  sync: "M3 12a9 9 0 0 1 15.3-6.4L21 8M21 4v4h-4M21 12a9 9 0 0 1-15.3 6.4L3 16M3 20v-4h4",
  sun: "M12 4V2m0 20v-2m8-8h2M2 12h2m13.7-5.7 1.4-1.4M4.9 19.1l1.4-1.4m11.4 0 1.4 1.4M4.9 4.9l1.4 1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  moon: "M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z",
  monitor: "M3 4h18v12H3zM8 20h8m-4-4v4",
  trash: "M4 7h16M9 7V4h6v3m-7 0v13h8V7",
  chevron: "m6 9 6 6 6-6",
};
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
