import { getTranslations } from "next-intl/server";
import { SectionHeader } from "@/components/ui";
import { VenueForm } from "@/features/venues/VenueForm";
export const dynamic = "force-dynamic";
export default async function NewVenue() {
  const t = await getTranslations("admin.venues");
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
      <SectionHeader>{t("newTitle")}</SectionHeader><div className="stripe" aria-hidden />
      <VenueForm mode="create" />
    </div>
  );
}
