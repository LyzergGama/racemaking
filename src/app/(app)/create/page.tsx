import { getTranslations } from "next-intl/server";
import { SectionHeader } from "@/components/ui";
import { SessionForm } from "@/features/sessions/SessionForm";
import { listOrganizerSavedRoutes, listRideVenues, listTrackOptions } from "@/features/sessions/queries";
import { resolveMapProvider } from "@/lib/map/provider";
export const dynamic = "force-dynamic";
export default async function CreatePage() {
  const t = await getTranslations("create");
  const [{ options, failed }, { venues: rideVenues }, { routes: savedRoutes }] = await Promise.all([
    listTrackOptions(),
    listRideVenues(),
    listOrganizerSavedRoutes(),
  ]);
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
      <SectionHeader>{t("title")}</SectionHeader>
      <div className="stripe" aria-hidden />
      <p className="text-sm text-ash">{t("intro")}</p>
      <SessionForm
        mode="create"
        provider={resolveMapProvider()}
        trackOptions={options}
        rideVenues={rideVenues}
        savedRoutes={savedRoutes}
        venuesFailed={failed}
      />
    </div>
  );
}
