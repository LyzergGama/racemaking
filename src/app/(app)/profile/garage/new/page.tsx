import { getTranslations } from "next-intl/server";
import { SectionHeader } from "@/components/ui";
import { VehicleForm } from "@/features/garage/forms";
export default async function NewVehiclePage() {
  const t = await getTranslations("garage");
  return <div className="mx-auto max-w-xl space-y-4 p-4 md:p-8"><SectionHeader>{t("new")}</SectionHeader><VehicleForm /></div>;
}
