# Phase 5 M4 frontend: handover

Branch `feature/m4-session-management`, based on the supplied ZIP (Phase 5 M3, `a1730f8`). `main` is untouched. No migration was added or changed.

## Routes

| Route | What it does |
|---|---|
| `/create` | RIDE / COMPETE form. Saves a **draft** and redirects to `/sessions/[id]`. Never publishes. |
| `/sessions` | Organizer's own sessions, filter by lifecycle group (Semua, Draf, Dipublikasikan, Berlangsung, Selesai), loading / error / empty states. |
| `/sessions/[id]` | Owner-only detail with the precise meeting point, all three time zones, and Publish / Edit / Cancel / Delete draft (confirmation dialogs). `force-dynamic`, `revalidate = 0`, plus `Cache-Control: private, no-store` on `/create`, `/sessions`, `/sessions/*` (`next.config.ts`). |
| `/sessions/[id]/edit` | Draft: schedule, capacity, vehicle, labels and wording. Other non-terminal: title, description, requirements only. Completed / cancelled / expired: read-only notice, no form. |

## Backend discrepancy (read this first)

The brief says Claude IV's M4 backend is in the supplied source. **It is not.** The ZIP contains no `createSessionDraft`, `updateSession`, `publishSession`, `cancelSession`, `deleteDraft` or `get_my_session` (grep over the whole tree finds none), and the migrations stop at `20261203000004`. What the ZIP does contain is the complete M1 database layer, so the frontend integrates with that:

| Contract name | What this branch does | Source of truth |
|---|---|---|
| `createSessionDraft` | `features/sessions/actions.ts`: INSERT of the granted columns only (no status, organizer or public_location) | column grants + `sessions_before_insert` |
| `updateSession` | UPDATE of only the columns the current status allows | column grants + `sessions_before_update` |
| `publishSession` / `cancelSession` | `rpc('transition_session')` to `published` / `cancelled` | `transition_session`, state machine |
| `deleteDraft` | DELETE filtered by owner **and** `status = 'draft'` | `sessions_delete_own_draft` |
| `get_my_session` | `features/sessions/queries.ts#getMySession`: owner-scoped select with an explicit column list, server-side only | `sessions_select_own` |

If Claude IV's real backend lands with different signatures, only `actions.ts` and `queries.ts` need to change; components and pages consume their results. No service-role key is used anywhere.

## Design notes and deliberate choices

- **Time zones.** The database stores no zone, so the zone is an input aid. Wall-clock input is converted with `Intl` (`lib/time/zones.ts`), never read as UTC; the form previews the real instant in WIB, WITA, WIT and ISO UTC; the server re-parses with the same code. The detail page shows all three zones; the list shows WIB, labelled.
- **Stricter than the database:** editing a draft also requires a future start (the DB only checks this on insert and publish).
- **Fields beyond the brief's list**, because the schema and discovery use them: vehicle kind, area label (RIDE), destination (convoy only).
- **Venue-session location:** COMPETE sends `venue_id` and no point. The picker lists only closed-course venues that permit the exact category; the database re-checks.
- **Meeting point reads:** PostgREST returns `geography` as hex EWKB; `lib/geo/ewkb.ts` parses it (GeoJSON also accepted). Verified against hand-packed fixtures only, not a live database.
- **Palette:** M3 tokens in `globals.css` differ slightly from the hex values in the brief (e.g. obsidian `#0a0a0b` vs `#101114`). Per "reuse the M3 design system" they were not changed.
- **New dev dependencies** (for DOM tests only): `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/dom`.

## Verified in this environment

`npx eslint .` clean. `npx tsc --noEmit` clean. `npx vitest run`: **20 files, 161 tests passed** (99 new for M4, 62 pre-existing). Mutation spot-check: removing the closed-course filter and loosening `canDelete` made 9 tests fail, then the files were restored. `next build` compiled and type-checked and listed `/create`, `/sessions`, `/sessions/[id]`, `/sessions/[id]/edit` as dynamic; this needed a temporary font stub and dummy Supabase env (reverted), because the sandbox cannot reach Google Fonts. A real browser (Playwright/Chromium) against `next dev` with a temporary in-memory fake client (removed) confirmed: no horizontal overflow and no console errors at 390 px and 1280 px on all four routes; terminal states render no action controls; published shows only Edit and Cancel; the delete dialog opens and closes on Escape; the list HTML contains no coordinates.

## NOT verified (please run these)

- **Anything against a live Supabase.** No Docker daemon here: the pgTAP suite (`npm run db:test`) was not run, RLS and trigger behaviour is taken from reading the migrations, and the EWKB assumption above is unconfirmed.
- **The MapLibre picker.** No tile provider or network: click-to-place, marker drag and the read-only map were never exercised. The marker is pointer-only; the latitude / longitude inputs are the keyboard path.
- **Server actions end to end** (tests use a recording fake of the Supabase client).
- **Real fonts, axe accessibility scan, Playwright e2e** (none added; they need a seeded backend).
- `next build` with the real Google Fonts.

## Review and apply

```
git checkout -b feature/m4-session-management a1730f8     # in your clone
git am m4-frontend-patches/*.patch
npm ci
npm run lint && npm run typecheck && npm test
npm run db:start && npm run db:reset && npm run db:test   # confirm the backend suite is still green
npm run dev    # manual pass below
```

Manual pass with a local Supabase and a verified closed-course venue seeded: create a RIDE draft (click the map, then type coordinates), confirm the residential box is required; create a COMPETE draft per category and confirm only permitted venues appear; confirm the new session is `draft`; Publish; confirm Edit then offers only wording; Cancel; create another draft and Delete it; open a session id belonging to another user (expect "not found"); switch the zone to WIT and check the stored time on the detail page.
