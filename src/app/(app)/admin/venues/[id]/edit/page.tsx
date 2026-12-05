import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState, SectionHeader } from "@/components/ui";
import { isEditable } from "@/features/venues/model";
import { getVenue } from "@/features/venues/queries";
import { VenueForm } from "@/features/venues/VenueForm";
export const dynamic = "force-dynamic";
export default async function EditVenue({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getTranslations("admin.venues");
  const { venue, failed } = await getVenue(id);
  if (failed) throw new Error("venue load failed");
  if (!venue) return <div className="mx-auto max-w-xl p-8"><EmptyState title={t("detail.notFound")} hint={t("detail.notFoundHint")} /></div>;
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
      <SectionHeader>{t("editTitle")}</SectionHeader><div className="stripe" aria-hidden />
      {isEditable(venue.lifecycle_status) ? <VenueForm mode="edit" venue={venue} />
        : <div role="note" className="space-y-3 border border-line p-4"><p className="text-sm text-ash">{t("detail.readOnly")}</p><Link href={`/admin/venues/${venue.id}`} className="inline-flex min-h-11 items-center border border-line px-4 text-sm">{t("back")}</Link></div>}
    </div>
  );
}
