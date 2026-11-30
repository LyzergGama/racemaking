# ADR 0005: Auth and profiles (Phase 2)
- Email and password via Supabase Auth, email confirmation required, cookie sessions via @supabase/ssr.
- `profiles` is owner-only (RLS default deny, column-level update grants). Users can never change `role` or `verification_level`; those are set only by reviewed records or admins in later phases.
- Public profile data is served through the `profiles_public` view (id, username, alias, avatar_path, region_code, verification_level). The view runs with owner rights on purpose; Supabase's advisor will flag it as a security-definer view. It is reviewed and intentional.
- A trigger creates the profile at sign-up; an invalid or taken username falls back to a generated one. The sign-up action checks `username_available` first.
- Next.js 16 renamed `middleware.ts` to `proxy.ts`; session refresh and route guards live in `src/proxy.ts`. Private: /sessions, /create, /chats, /profile. /map stays public.
- Rate limiting: `RateLimiter` interface with a no-op implementation until the Upstash adapter is added.
