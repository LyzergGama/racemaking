import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { EmptyState } from "@/components/ui";
import { TrackForm } from "@/features/venues/GeoForms";
import { geometryEditable } from "@/features/venues/GeoPanels";
import { getVenueGeometry } from "@/features/venues/geometry-queries";
import { resolveMapProvider } from "@/lib/map/provider";
export const dynamic = "force-dynamic";
export default async function EditTrack({ params }: { params: Promise<{ id: string; trackId: string }> }) {
  const { id, trackId } = await params;
  const t = await getTranslations("admin.venues.geo.tracks");
  const geo = await getVenueGeometry(id);
  if (geo.failed) throw new Error("geometry load failed");
  const track = geo.tracks.find((k) => k.id === trackId);
  if (!track) return <div className="mx-auto max-w-xl p-8"><EmptyState title={t("notFound")} hint="" /></div>;
  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 md:p-8">
      <Link href={`/admin/venues/${id}/tracks/${trackId}`} className="inline-flex min-h-11 items-center gap-2 font-mono text-xs uppercase tracking-widest text-ash"><ArrowLeft size={16} aria-hidden />{track.name}</Link>
      <h1 className="font-display text-4xl leading-none">{t("editTitle")}</h1>
      {!(track.lifecycle_status === "draft" || track.lifecycle_status === "rejected") ? <p role="note" className="border border-signal p-3 text-sm">{t("locked")}</p>
        : <TrackForm venueId={id} track={track} boundary={geo.boundary?.geometry} provider={resolveMapProvider()} />}
    </div>
  );
}
