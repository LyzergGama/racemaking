import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { EmptyState } from "@/components/ui";
import { TrackForm } from "@/features/venues/GeoForms";
import { getVenueGeometry } from "@/features/venues/geometry-queries";
import { getVenue } from "@/features/venues/queries";
import { resolveMapProvider } from "@/lib/map/provider";
export const dynamic = "force-dynamic";
export default async function NewTrack({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getTranslations("admin.venues");
  const [{ venue }, geo] = await Promise.all([getVenue(id), getVenueGeometry(id)]);
  if (geo.failed) throw new Error("geometry load failed");
  if (!venue) return <div className="mx-auto max-w-xl p-8"><EmptyState title={t("detail.notFound")} hint={t("detail.notFoundHint")} /></div>;
  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 md:p-8">
      <Link href={`/admin/venues/${id}`} className="inline-flex min-h-11 items-center gap-2 font-mono text-xs uppercase tracking-widest text-ash"><ArrowLeft size={16} aria-hidden />{venue.name}</Link>
      <h1 className="font-display text-4xl leading-none">{t("geo.tracks.newTitle")}</h1>
      <TrackForm venueId={id} boundary={geo.boundary?.geometry} provider={resolveMapProvider()} />
    </div>
  );
}
