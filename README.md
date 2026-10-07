# OrderWatch

An operations assistant for a one-person e-commerce brand selling across Shopify,
TikTok Shop, Amazon, and eBay. It watches orders across every channel, does the
stock arithmetic, flags what is about to go wrong, and drafts the fix for you to
approve.

> **Prototype.** All data is synthetic and every outward action (customer emails,
> marketplace stock updates) is simulated. Nothing leaves your machine.

## Status

Production-shaped, with one honest exception.

| Area | State |
|---|---|
| Data | Postgres, numbered migrations, transactional writes |
| Scaling | Stateless instances; sessions and sync leases live in the database |
| Auth | Accounts, scrypt passwords, roles (owner / admin / staff), audit log |
| Sync | Scheduler, per-channel cursors, leases, retries, run history |
| **Marketplace connectors** | **Sample feeds — no live integration** |
| Outward actions | All simulated and labelled |

**The connectors are the exception.** Shopify, TikTok Shop, Amazon and eBay all
require a developer account, a registered OAuth app and per-seller tokens.
Rather than fake that, the whole pipeline around it is real and the connector
is a seam: `Connector` in `backend/src/sync/connector.ts` has three members, and
a real `ShopifyConnector` implementing them drops into the same engine with no
other change. The engine owns cursors, dedupe, retries and bookkeeping.

## Demo flow

0. **Create an account** on first launch (local only — see [Accounts](#accounts)).
1. **Import email** → load the TikTok Shop sample → *Extract order details* → review
   the preview → import.
2. Load the **Shopify duplicate** sample and import it again — the preview says it
   will update order `shopify:1042` in place rather than create a second copy.
3. **Overview** → the order appears in the unified table; filter by channel.
4. **Needs attention** → 5 black medium hoodies in stock, but Shopify, TikTok Shop,
   and eBay each sold 2. The alert shows `5 − 6 = -1` and all three contributing orders.
5. Open the alert → pick a resolution (delay, partial shipment, refund, or stock
   correction) → *Draft the message* → edit it → **Approve (simulated)**.
6. **Inventory → Confirm product matches** → the Amazon listing "Premium Fleece
   Hoodie, Black, Medium" is only a 72% match. Confirm it to reserve stock, or
   **Not a match** to clear it. Until you decide, it reserves nothing.
7. **Needs attention → AI warning assistant** → handles routine overdue warnings in
   one click. Critical shortages, uncertain matches, and anything already under
   review are deliberately left for you.
8. **Channel sync** → channels ship **paused** so the seeded example is not
   buried. Enable one and *Sync now* to watch orders arrive, cursors advance and
   a second run dedupe to zero new orders.
9. **Settings** → switch to dark mode, set table density, pick a default channel.
   Admins also edit the workspace rules the deterministic logic reads.
10. **Admin** → add a teammate as staff, sign in as them, and watch the Admin
    nav item disappear and `/api/admin/*` return 403.
11. Select orders in the table → **Archive**, or *Archive completed* for
    everything finished and older than the configured window.
12. **Demo timer** → time the same reconciliation manually and with the app.

## Design rules

- **AI is used for judgment, never arithmetic.** Email extraction, uncertain SKU
  matching, and message drafting go to the model. Stock math, duplicate detection,
  deadlines, and alert thresholds are plain deterministic TypeScript.
- **Starting stock is immutable.** `Product.startingStock` is physical stock on hand.
  Commitments are derived from the current order list on every request
  (`shared/src/inventory.ts`), so re-importing a notification can never double-deduct.
- **Canceled orders hold no stock**, and lines whose SKU match is still
  `pending_review` are excluded from commitments until a human confirms them.
- **Identity is `channel + marketplace order id`** (`shared/src/orders.ts`). That single
  rule is what makes repeated notifications idempotent, and the server enforces it.
- **Uncertain matches stay out of the math.** A suggested SKU below 90% confidence is
  held as `pending_review` and contributes nothing to committed stock until the founder
  confirms it on import — at which point the mapping is remembered for next time.
- **An unstated field is not an assertion.** Most notification emails say nothing
  about fulfilment, so a re-import leaves the stored status alone; only an explicit
  status overwrites it. Otherwise a resent email would move a shipped order back to
  unshipped and silently re-commit stock that has already left the building.
- **A rejected suggestion is not re-offered.** Marking a match wrong clears the
  affected lines and records the rejection, so the same wrong SKU is never proposed
  again.
- **Constraints beat checks.** Order identity is a unique index; one automated
  follow-up per alert state is a partial unique index. Two instances racing will
  defeat an application-level check, so the ones that matter live in the schema.
- **Nothing is cached in a process.** Instances are interchangeable and hold no
  state between requests, which is what makes running several of them safe.
- **Sync ships paused.** A fresh workspace shows the curated shortage example,
  not a feed burying it, and the sample connectors deliberately never sell the
  SKU that example depends on.
- **No time-savings claims.** The demo timer records only what you actually measure.

## API

All endpoints are under `/api`. The Vite dev server proxies to `:8787`.

| Method | Endpoint | What it does |
|---|---|---|
| `GET` | `/api/status` | Demo-mode flag and model id. `simulated` is always `true`. |
| `GET` | `/api/orders` | Lists orders. Filters: `?channel=`, `?status=`, `?q=`. |
| `POST` | `/api/orders/parse-email` | AI-extracts an order from pasted text and resolves each line to a SKU. Returns a preview; **writes nothing**. |
| `POST` | `/api/orders` | Saves the reviewed order. Deduped on channel + order ID: a repeat returns `200 updated`, a new one `201 created`. |
| `GET` | `/api/inventory` | Starting stock, committed, available per SKU, recomputed from live orders. |
| `GET` | `/api/alerts` | Shortages and overdue orders, with the supporting order records. |
| `POST` | `/api/alerts/:id/draft` | Drafts a customer message for the chosen `resolution`. Creates a `pending_review` action. |
| `POST` | `/api/alerts/auto-resolve` | Runs the warning assistant over every eligible alert. Never touches critical ones. |
| `POST` | `/api/actions/:id/approve` | Records the decision. Marked simulated; nothing is sent. |
| `POST` | `/api/actions/:id/dismiss` | Declines a pending suggestion. |
| `GET` | `/api/actions` | Approval history. |
| `GET` | `/api/inventory/matches` | Order lines still waiting on a SKU decision. |
| `POST` | `/api/inventory/matches/confirm` | Confirms a listing → SKU mapping, re-resolves affected lines, recalculates stock. |
| `POST` | `/api/inventory/matches/reject` | Marks a suggestion wrong. The lines stay unreserved and it is never suggested again. |
| `PATCH` | `/api/orders/:key/status` | Marks an order shipped, delivered or canceled. |
| `POST` | `/api/orders/archive` · `/unarchive` | Hides or restores orders in bulk. Archived orders release their stock. |
| `GET` | `/api/orders/archive/candidates` | Completed orders older than the configured window. |
| `POST` | `/api/orders/delete` | **Admin.** Permanent. |
| `GET` | `/api/stats` | Dashboard aggregates, computed in SQL. |
| `GET` | `/api/sync` | Per-channel state and recent run history. |
| `POST` | `/api/sync/run` | **Admin.** Pulls one channel or all of them. |
| `PATCH` | `/api/sync/:channel` | **Admin.** Pause or resume a channel. |
| `GET` | `/api/health` | Liveness + database check. Public. |

Everything except `/api/status` and `/api/auth/*` requires a session cookie and
returns `401` without one.

### Accounts

| Method | Endpoint | What it does |
|---|---|---|
| `POST` | `/api/auth/signup` | Creates a local account. Name, email, password (8+ chars). |
| `POST` | `/api/auth/signin` | Starts a session. One generic error for both bad email and bad password. |
| `POST` | `/api/auth/signout` | Ends the session. |
| `GET` | `/api/auth/me` | The signed-in user and their UI preferences, or `401`. |
| `PATCH` | `/api/auth/preferences` | Theme, density, default channel. Per person. |

### Admin (`admin` role or above)

| Method | Endpoint | What it does |
|---|---|---|
| `GET` · `POST` | `/api/admin/users` | List people; create a teammate. |
| `PATCH` | `/api/admin/users/:id/role` · `/disabled` | Change role; disable (signs them out at once). |
| `DELETE` | `/api/admin/users/:id` | Remove an account. |
| `GET` · `PATCH` | `/api/admin/settings` | Workspace rules. |
| `GET` | `/api/admin/audit` | Who changed what. |
| `POST` | `/api/admin/reset-demo` | Reseed operational data; keeps accounts and audit. |

The workspace always keeps one active owner, and nobody can change their own
role, disable themselves, or grant a role above their own.

**One shared workspace.** Every member sees the same orders — this is a tool for
one business, not a multi-tenant SaaS. Roles decide what you may *change*:

| Role | Can |
|---|---|
| **Staff** | Everything operational: import, confirm matches, draft, approve, archive |
| **Admin** | Also: manage people, workspace rules, channel sync, delete orders, reset demo |
| **Owner** | Also: manage other admins |

The first person to sign up becomes the owner and public sign-up then closes
(`ALLOW_OPEN_SIGNUP=true` reopens it). Admins add teammates with a temporary
password, since there is no email delivery.

Passwords are hashed with scrypt (`node:crypto`). Sessions live in Postgres so
any instance can serve any cookie. Cookies are `httpOnly`, `sameSite=lax`, last
`AUTH_SESSION_DAYS` (default 7), and are `secure` whenever the request arrives
over HTTPS. Sign-in and sign-up are rate limited.

Still not included, deliberately: email verification, password reset, SSO, and
per-user data isolation.

### Resolutions

`POST /api/alerts/:id/draft` takes one of `delay_and_apologize`, `partial_shipment`,
`offer_refund`, `cancel_and_refund`, or `inventory_correction`. The choice drives the
draft. `inventory_correction` is the one action that changes stored state on approval —
and it adjusts *starting stock*, the field an import never touches.

## Layout

Three npm workspaces. `shared` is the contract between the other two.

```
shared/src/        Domain model + deterministic logic. No I/O, no model calls.
  types.ts           Model, API contract, roles, settings
  seed.ts            Synthetic catalog, listing maps, orders, sample emails
  inventory.ts       Stock math (the written specification)
  orders.ts          Identity, dedupe/upsert, deadlines, SKU resolution
  alerts.ts          Shortage and overdue detection
  autoResolve.ts     What the assistant may touch, and the change-detection rule

backend/migrations/  Numbered .sql, applied once in order behind an advisory lock
backend/src/
  index.ts           App factory, route wiring, boot and graceful shutdown
  data/              One repository per table; pool.ts owns transaction()
    inventory.ts       The commitment aggregate in SQL
    sessions.ts        Database-backed sessions, so any instance serves any cookie
    sync.ts            Cursors and the per-channel lease
  sync/
    connector.ts       The seam a real marketplace client implements
    mock.ts            Sample feeds: paging, cursors, repeats, latency
    engine.ts          Leases, page transactions, cursor advance, retries
    scheduler.ts       Interval loop; re-reads its interval from settings
  auth/              scrypt passwords, session cookie, role gate
  routes/            HTTP only: validate, call a repository, shape a response
  http/              Request logging, rate limiting
backend/test/        node:test suites against ordersync_test

frontend/src/
  api.ts             Typed client; UnauthorizedError / ForbiddenError
  store.tsx          Server-state cache, debounced search, paging, selection
  theme.tsx          Applies theme and density to <html>
  pages/             Overview, Intake, Attention, Inventory, Sync, Settings, Admin, Timing
```

## Run locally

Requires Node.js 24+ and PostgreSQL 16+.

```sh
createdb ordersync_dev ordersync_test
npm install
cp .env.example .env     # optional; defaults work for local Postgres
npm run dev
```

Open http://localhost:5173. The schema is created and the demo data seeded on
first boot. **The first account you create owns the workspace**; after that,
public sign-up closes and admins add teammates from the Admin page.

### Deploying

```sh
docker compose up --build     # Postgres + two API replicas + nginx on :8080
```

Two replicas are not decoration — they are how the scaling claims are checked.
Sessions live in Postgres so either instance can serve any cookie, each sync
channel is leased so only one instance pulls it, and a partial unique index
stops both instances answering the same alert.

For a single host, `Dockerfile` alone is enough; point `DATABASE_URL` at a
managed Postgres and set `TRUST_PROXY=1` behind a TLS terminator so secure
cookies and the rate limiter see the real protocol and client address.

Migrations run automatically on boot behind an advisory lock, so a rolling
deploy of several instances applies them exactly once. To run them by hand:

```sh
npm run migrate -w backend -- --seed
```

`GET /api/health` reports database connectivity for the load balancer, and
`SIGTERM` drains in-flight requests before closing the pool.

## AI setup

OrderSync runs **with or without** AI credentials.

| | Without a key | With a key |
|---|---|---|
| Email extraction | Prepared sample outputs | Live model |
| SKU suggestions | Prepared sample outputs | Live model |
| Message drafting | Hand-written drafts | Live model |
| Everything else | Identical | Identical |

With no `ANTHROPIC_API_KEY`, the app starts in **demo mode** and every AI-produced
panel is labelled as such in the UI. The whole demo flow works this way — the key
only changes the three steps above.

To use the real model, put a key in the root `.env`:

```sh
cp .env.example .env
# then set ANTHROPIC_API_KEY=sk-ant-...
```

The model is `claude-opus-5`, set in `backend/src/claude.ts`. Live calls cost money
against your Anthropic account; demo mode costs nothing. The backend prints which
mode it started in.

Provider failures (no credits, bad key, rate limit) are translated into plain
guidance in the UI and never change your data — see `backend/src/aiErrors.ts`.

## Environment variables

All read from the root `.env`.

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgres://localhost:5432/ordersync_dev` | **Required in production.** |
| `ANTHROPIC_API_KEY` | *(unset)* | Unset ⇒ AI demo mode. |
| `API_PORT` | `8787` | Backend port. |
| `TRUST_PROXY` | *(unset)* | Set to `1` behind a load balancer or TLS terminator. |
| `NODE_ENV` | `development` | `production` hides error details and emits JSON logs. |
| `PG_POOL_MAX` | `10` | Connections per instance. |
| `PGSSLMODE` | *(unset)* | `require` for managed Postgres over TLS. |
| `AUTH_SESSION_DAYS` | `7` | Session cookie lifetime. |
| `ALLOW_OPEN_SIGNUP` | `false` | Reopens public sign-up after the first account. |

## Tests

```sh
npm test            # 43 tests, no live model calls, no network
npm run typecheck   # all three workspaces
```

Tests run against `ordersync_test`, dropping and recreating its schema each
time, serially (`--test-concurrency=1`). They never touch `ordersync_dev` and
never spend API credits.

They cover the invariants that make the product trustworthy rather than line
coverage: that the SQL commitment aggregate matches the shared specification
exactly, that a repeated notification cannot double-count stock or revive a
shipped order, that order identity is case-insensitive, that uncertain and
rejected matches reserve nothing, that archiving releases stock, that a sync
pass is idempotent and never disturbs the seeded example, that one channel is
leased by one instance, that a failed page is retried rather than skipped, that
two concurrent assistant runs produce exactly one follow-up, that stock
corrections are refused when inventory moved underneath them, that staff cannot
reach admin routes, and that concurrent sign-ups cannot be lost.

When fixing a bug, add the failing test first.

## Troubleshooting

**`database "ordersync_dev" does not exist`** — run
`createdb ordersync_dev ordersync_test`, or point `DATABASE_URL` elsewhere.

**Sync shows nothing** — channels ship paused. Enable one on the Sync page, or
set a `syncIntervalMinutes` in Settings for the scheduler to pick it up.

**The Admin nav item is missing** — you are signed in as staff. Hiding it is
presentation; the routes return 403 regardless.

**Port 8787 already in use** — the backend exits with that message. Stop the other
process or set `API_PORT`.

**Everything returns 401 / you keep landing on sign-in** — your session expired
(7 days by default). Sign in again. Deleting `backend/data/sessions.json` signs
everyone out.

**Forgot the password** — there is no reset flow. Another admin can delete the
account and recreate it, or `psql ordersync_dev -c "DELETE FROM users;"` returns
the workspace to first-run state (orders are untouched).

**"Anthropic API credits are too low"** — add credits, or remove
`ANTHROPIC_API_KEY` from `.env` and restart to continue in demo mode.

**Demo data looks wrong** — *Reset demo* in the sidebar or on the Admin page;
it keeps accounts and the audit log. To start completely fresh,
`dropdb ordersync_dev && createdb ordersync_dev` and restart.

**Today's date looks wrong in the header** — intentional. Alert detection uses a
fixed demo clock (`DEMO_NOW`) so overdue orders stay overdue every time you run it.
