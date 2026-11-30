import { useTranslations } from "next-intl";
import { Button, Field, PlaceholderTag, SectionHeader, TechLabel } from "@/components/ui";
export default function CreatePage() {
  const t = useTranslations("create"); const p = useTranslations("placeholder");
  return (
    <div className="mx-auto max-w-xl space-y-4 p-4 md:p-8">
      <div className="flex items-center gap-3"><SectionHeader>{t("title")}</SectionHeader><PlaceholderTag label={p("label")} /></div>
      <Field label={t("fTitle")} /><Field label={t("fCategory")} /><Field label={t("fDate")} /><Field label={t("fCapacity")} /><Field label={t("fMeeting")} />
      <p role="note" className="border border-signal p-3 text-sm">{t("warn")}</p>
      <TechLabel>{t("venueNote")}</TechLabel>
      <div><Button disabled>{t("submit")}</Button></div>
    </div>
  );
}
