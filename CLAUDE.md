# CLAUDE.md

Working rules for OrderSync (the app is branded **OrderWatch**). Read this
before changing code.

## What this app is

An operations assistant for a small team selling across Shopify, TikTok Shop,
Amazon, and eBay. It unifies orders, does the stock arithmetic, flags what is
about to go wrong, and drafts a fix someone approves.

**One shared workspace.** Everyone sees the same orders; roles (owner / admin /
staff) decide what you may change, not what you may see.

**What is real and what is not.** The data layer, auth, roles, sync pipeline
and deployment are production-shaped. The marketplace *connectors* are sample
feeds — no credentials exist and nothing contacts a real marketplace — and all
customer messages and stock pushes are simulated. Say so plainly in the UI;
never imply an email was sent.

## Commands

```bash
createdb ordersync_dev ordersync_test   # Postgres 16+ must be running
npm install
npm run dev            # frontend :5173 + backend :8787 (Vite proxies /api)
npm run typecheck      # all three workspaces — must be clean
npm test               # node:test suite against ordersync_test — must be green
npm run build
npm run migrate -w backend -- --seed
```

Run `npm run typecheck && npm test` before claiming anything works. Tests need
`ordersync_test` to exist; they drop and recreate its schema on every run, so
never point `DATABASE_URL` at a database you care about while testing.

## Committing

**Commit each finished piece of work without being asked.** Do not leave
completed work sitting in the working tree waiting for permission.

"Finished" means the change is coherent and verified — `npm run typecheck` is
clean and `npm test` is green. It does not mean "a file was written". Work in
progress, a half-ported module, or a failing suite is not a commit; finish it
or say what is blocked.

- One commit per logical change, not one per file.
- Write a real message: what changed and why, not a file list.
- Screen the diff for `.env`, database files and key material first.
- **Commit only. Do not push** unless asked — pushing is outward-facing and
  stays an explicit decision.

## Layout

Three npm workspaces. `shared` is the contract between the other two.

```
shared/src/     Domain model + deterministic logic. No I/O, no model calls.
backend/src/    Express API, Postgres, auth, sync, the AI boundary.
  data/           One repository per table. Every function takes a Queryable.
  sync/           Connector interface, sample connectors, engine, scheduler.
  routes/         HTTP only — validate, call a repository, shape a response.
backend/migrations/  Numbered .sql, applied once, in order, on boot.
frontend/src/   React UI. Holds no business logic.
```

`backend` and `frontend` both depend on `@orderwatch/shared`. Logic that both
sides need goes in `shared` — never duplicated.

## Non-negotiable invariants

These are what the product is. Breaking one is a bug even if tests pass.

1. **AI is for judgment, never arithmetic.** Reading messy email text,
   guessing a SKU, and writing prose go to the model. Stock math, duplicate
   detection, deadlines, and alert thresholds are deterministic TypeScript in
   `shared/src/`. Never move a calculation into a prompt.

2. **Starting stock is physical stock.** `Product.startingStock` is only ever
   changed by an explicitly approved inventory correction. Commitments are
   *derived* from the current order list on every read
   (`shared/src/inventory.ts`). Never cache `committed` and never decrement
   `startingStock` on import — that is the double-count this app exists to
   prevent.

3. **Order identity is `channel + marketplace order id`,** via
   `orderKey()` in `shared/src/orders.ts`. Every code path that creates an
   order — seed data included — builds its key with that function. Never
   hand-build `` `${channel}:${id}` ``.

4. **An unstated field is not an assertion.** Most notification emails say
   nothing about fulfilment. `upsertOrder` leaves the stored status alone when
   the incoming one is `undefined`; only an explicit status overwrites. Do not
   reintroduce a `.default()` for `status` at the API edge.

5. **Uncertain matches reserve nothing.** A line is `matched` only when a
   human confirmed it or a confirmed mapping already existed. `pending_review`
   and `unmatched` lines contribute zero committed stock. The AI
   auto-accept bar is `AUTO_ACCEPT_CONFIDENCE` (0.9) in `backend/src/ai.ts`.

6. **Canceled and shipped orders hold no stock.** See `holdsStock()`.

7. **Everything outward-facing is simulated and labelled.** No endpoint may
   imply an email was sent or a marketplace was updated. Mutating responses
   carry `simulated: true` and a `notice` saying so. Keep that wording honest.

8. **No invented time-savings claims.** The demo timer records only what the
   user actually measures. Do not add a "saves X hours" figure anywhere.

9. **Nothing is cached in a module variable.** Several instances share one
   database, so in-process state is wrong by construction. Read from Postgres
   on every request. The one exception is the rate limiter, which is
   deliberately per-instance and documented as such.

10. **The sample feed must not touch `HOODIE-BLK-M`.** That SKU carries the
    seeded shortage story. Channel sync also ships paused for the same reason —
    a fresh workspace must show the curated example, not a wall of noise.

## Working with Postgres

- **Repositories, not a god object.** Each table has a module under
  `backend/src/data/`. Every function takes an optional `Queryable` so it can
  run standalone or compose into one transaction.
- **`transaction(tx => …)`** for anything multi-step. Inside it, queries must
  be **sequential** — one pg client cannot have two queries in flight, and
  `Promise.all` on a `tx` silently corrupts results.
- **Let the database enforce invariants it can.** Order identity is a unique
  index, not a lookup-then-insert. One automated follow-up per alert state is
  a partial unique index. Application checks lose races; constraints do not.
- **Concurrency is the default assumption.** Before adding a read-then-write,
  ask what two instances doing it simultaneously produces. Use
  `INSERT … ON CONFLICT`, `SELECT … FOR UPDATE`, or a conditional `UPDATE`.
- **Schema changes are new numbered migrations.** Never edit an applied one.

## Conventions

- **Demo clock.** `DEMO_NOW` (`shared/src/seed.ts`) is a fixed date so overdue
  orders stay overdue across runs. Alert detection uses it. Wall-clock
  `new Date()` is for audit fields (`decidedAt`, `revisions`) only.
- **Database writes** go through `db.write(tables => …)`, which is one
  transaction with rollback. The callback must be **synchronous** — returning
  a promise throws. Never nest `db.write` calls.
- **Validate at the edge** with zod, then work with parsed data.
- **The AI boundary is `backend/src/ai.ts`.** It is the only place that
  chooses between a live model call and a prepared demo output. Every result
  carries `demoMode`. Do not call the Anthropic SDK anywhere else.
- **Demo mode** is what runs when `ANTHROPIC_API_KEY` is unset. Outputs in
  `backend/src/demoOutputs.ts` are hand-written; never describe them as model
  output.
- Model id lives in `backend/src/claude.ts` (`claude-opus-5`).
- **Roles** are checked with `atLeast(role, minimum)` and gated server-side by
  `requireRole("admin")`. Hiding a nav item is presentation, never protection.
- **Theming** is CSS custom properties only. A hard-coded hex in a rule is a
  dark-mode bug waiting to happen — add a token instead.

## Testing

`backend/test/*.test.ts`, run with `node --test` via tsx. When you fix a bug,
**add the failing test first** and show it failing before the fix. Prefer
testing an invariant through the real router over testing a helper in
isolation.

Tests must not call the live model: set `ANTHROPIC_API_KEY=""` and point
`DATABASE_PATH` / `AUTH_DATA_DIR` at a temp dir.

## Careful with

- Preserve the user's local owner account (`brady@example.com`). Do not delete,
  disable, demote, or change its password unless the user explicitly requests it.
  Its initial local credentials live in ignored `.env.local`; never print or
  commit that file. Local startup creates the account only if missing.
- Test runs must use `ordersync_test`, never `ordersync_dev`. The test launcher
  sets its database and disables live AI before application imports.

- The root `.env` holds a **real API key**. Never print it, commit it, or run
  something that spends credits without saying so first.
- `ordersync_dev` holds real accounts and password hashes. Experiments go
  against `ordersync_test` or a throwaway database, never the dev one.
- `resetSchema()` drops everything. It exists for tests; never call it from a
  route or a script pointed at a database someone is using.
