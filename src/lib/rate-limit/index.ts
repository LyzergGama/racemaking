export type Policy =
  | "auth"
  | "route_create"
  | "session_create"
  | "participation_request"
  | "message"
  | "navigation_route"
  | "navigation_search";
export interface RateLimiter { check(policy: Policy, key: string): Promise<{ allowed: boolean }>; }
/** Placeholder until the Upstash adapter is added (needs an Upstash account). Always allows. */
class NoopRateLimiter implements RateLimiter {
  async check() { return { allowed: true }; }
}
export const rateLimiter: RateLimiter = new NoopRateLimiter();
