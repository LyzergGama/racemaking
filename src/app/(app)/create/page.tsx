import { useTranslations } from "next-intl";
import { Button, Field, PlaceholderTag, SectionHeader, TechLabel } from "@/components/ui";
export default function CreatePage() {
  const t = useTranslations("create"); const p = useTranslations("placeholder");
  return (
    <div className="mx-auto max-w-xl space-y-4 p-4 md:p-8">
      <div className="flex items-center gap-3"><SectionHeader>{t("title")}</SectionHeader><PlaceholderTag label={p("label")} /></div>
      <Field disabled label={t("fTitle")} /><Field disabled label={t("fCategory")} /><Field disabled label={t("fDate")} /><Field disabled label={t("fCapacity")} /><Field disabled label={t("fMeeting")} />
      <p role="note" className="border border-signal p-3 text-sm">{t("warn")}</p>
      <p className="leading-relaxed"><TechLabel>{t("venueNote")}</TechLabel></p>
      <div className="pt-2"><Button disabled>{t("submit")}</Button></div>
    </div>
  );
}
