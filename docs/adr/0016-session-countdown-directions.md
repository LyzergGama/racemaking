# ADR 0016: Session countdown and directions (Phase 6 M3)

Status: implemented and **merged to `main`** as #10 (`defcf13`, squash of branch commit `ec9bea0`). Application code, translations and tests only. **No migration, grant, policy or RPC was added or changed.**
Labels: **Locked** (from the M3 brief and ADRs 0014/0015), **Assumed** (chosen here; needs owner sign-off), **Open**.

## Locked
- Live countdown to `starts_at`, driven by server time, tolerant of a wrong device clock and of hydration.
- Google Maps directions for the organizer and for an approved, active participant. Destination: the private meeting point; for a venue-only session, the approved venue's public point.
- The authorized convoy route is displayed with the directions.
- Directions and the private route are hidden from `ends_at` on. An invalid schedule hides the countdown only; directions stay.
- Organizer directions only while the session is `open`, `full` or `in_progress`.
- Private data is read only through the existing authorization boundaries. No app-side GPS, tracking, arrival detection or automatic session start. Sentul authorization is untouched.

## Where things live (`src/features/directions/`)
- `countdown.ts` (pure): strict ISO parsing, schedule validity (both instants parse and `starts < ends`), `countdownState`, remaining-time maths, clock offset maths. No function reads a clock; every one takes `nowMs`.
- `access.ts` (pure): which statuses show directions (`open | full | in_progress`) and the countdown (`published | open | full`), and `hasEnded`.
- `directionsUrl.ts` (pure): the Google Maps link and the destination precedence.
- `queries.ts` (server): `serverNowMs`, `getVenuePoint`, `getOrganizerRoute`.
- `useServerClock.ts`, `SessionLogistics.tsx`, `ExpiryGate.tsx` (client): the ticking clock, the countdown/directions/route block, and a gate that drops private children at `ends_at`.
- Wired into `/sessions/[id]` (organizer) and `/sessions/joined/[id]` (participant). The participant page's old route section moved into `SessionLogistics`; its four message keys moved to the `directions` namespace.

## Design decisions
- **Authorization is not decided by the UI.** The page asks the existing sources and shows what comes back: `get_my_session` and `get_route` (organizer, RLS), `get_joined_session` and `get_joined_session_route` (active participant, live membership row). A person without access receives no private field, so there is nothing for the new code to reveal. The new code only decides what to *show* (`access.ts`), and only ever narrows.
- **Server time.** The server renders `Date.now()` into the page (`force-dynamic`). The first client render returns exactly that value, so server and client markup match. After mount the browser measures `offset = serverNow - deviceNow` once and uses `deviceNow + offset` from then on; a device clock that is hours off changes nothing. The value refreshes when the tab regains focus, because background tabs throttle timers, and re-anchors when a refresh delivers a new server time. No countdown or expiry decision compares the raw device clock with the schedule.
- **No private fetch once over.** Both pages evaluate `directionsVisible` with the server clock before fetching the route or venue point, so after `ends_at` the route and point are not read or serialized. `SessionLogistics` and `ExpiryGate` also unmount the private blocks when the clock reaches `ends_at` in a tab that stays open.
- **Destination.** Private meeting point first (same fail-closed range check as the link builder); otherwise `approved_venues.location`, selected as that single column. That column is already client-readable for verified venues only (column grant plus the verified-only policy), so an unknown or suspended venue gives no row and therefore no directions. No new read path.
- **The link.** `https://www.google.com/maps/dir/?api=1&destination=lat,lng&travelmode=driving`, opened in a new tab with `noopener noreferrer`. There is no origin parameter: Google Maps asks the person's own device for the start. The app never calls `navigator.geolocation` (asserted in a test).
- **Invalid schedule.** Both instants must parse and `starts_at < ends_at`; otherwise only the countdown is hidden. Expiry depends on `ends_at` alone: a readable `ends_at` in the past hides directions even if `starts_at` is bad; an unreadable `ends_at` cannot expire anything, so directions stay subject to the status gate and to the database. (The columns are non-null timestamps; this is defensive.)
- **Started is a label, not a state change.** When `starts_at` passes, the panel says the scheduled start has arrived and that the organizer starts the session manually. Nothing transitions the session.

## Assumed (owner sign-off needed)
- **C1 "Google Maps directions" means the documented directions URL**, not the Directions API or an embedded Google map. It needs no key, no billing and no script, and the route polyline is still drawn on the existing map. If the Directions API (turn-by-turn on our own map) was intended, that is a separate decision with key handling and cost.
- **C2 "Server time" is the Next.js server's clock**, not the database clock. Without a migration there is no RPC that returns `now()`. Both should be NTP-synchronised; a skew between them shifts the app's expiry by that amount.
- **C3 Countdown placement and statuses.** Shown on the organizer page and the participant page, for `published`, `open` and `full`. Not added to the public discovery preview, and not shown once `in_progress` or terminal.
- **C4 Precise meeting point after `ends_at`.** The participant page also stops showing the precise point and its map after `ends_at` (not only the route and directions), matching ADR 0014 A4 ("after the event the precise point and the route are no longer served"). The organizer's own detail page keeps showing the organizer's own meeting point as before.
- **C5 Organizer route display** reads the linked route through `get_route`; the existing link/unlink section is unchanged.

## Known limits
- **Database expiry-access gap (closed by remediation E).** When this ADR was written the participant RPCs gated on status only, so hiding after `ends_at` was an application behaviour. Migration `20261224000001` now ends participant access in the database exactly at `ends_at`; the application's hiding remains as a second layer. Status expiration and its scheduling are separate and unchanged. See [`docs/gap-db-expiry-access.md`](../gap-db-expiry-access.md).
- The countdown starts late by the delay between the server rendering the page and the browser running it (typically a second or two); the offset cannot separate the two. A device clock changed manually while the tab is open shifts the display until the next refresh.
- A tab that already holds the route or point in memory keeps it in the page payload after the UI drops it; hiding is not revocation.
- If the map provider is not configured the route is described but not drawn (same as before).

## Tests
`src/features/directions/{countdown,access,directionsUrl,queries}.test.ts` and `SessionLogistics.test.tsx` (Vitest). They cover the status matrix, the exact `ends_at` boundary, device clocks two hours fast and slow, hydration without warnings, expiry in an open tab, invalid and unreadable schedules, venue-only destinations, the link's shape, and the absence of any geolocation call. No SQL test was added because no SQL changed.
