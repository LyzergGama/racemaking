import { NavigationScreen } from "@/features/navigation/NavigationScreen";
import { resolveSessionNavigationTarget } from "@/features/navigation/sessionDestination";
import type { SessionNavigationError, SessionNavigationTarget } from "@/features/navigation/types";
import { resolveMapProvider } from "@/lib/map/provider";

// Never statically generate or cache /navigate: when launched from a session (?session=<uuid>),
// it may carry an authorized private meeting point resolved strictly on the server.
export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function NavigatePage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawSession = Array.isArray(params.session) ? params.session[0] : params.session;

  let initialSessionTarget: SessionNavigationTarget | null = null;
  let initialSessionError: SessionNavigationError | null = null;

  if (typeof rawSession === "string" && rawSession.trim().length > 0) {
    const resolved = await resolveSessionNavigationTarget(rawSession);
    if (resolved.ok) {
      initialSessionTarget = resolved.target;
    } else {
      initialSessionError = resolved.error;
    }
  }

  return (
    <NavigationScreen
      provider={resolveMapProvider()}
      initialSessionTarget={initialSessionTarget}
      initialSessionError={initialSessionError}
    />
  );
}
