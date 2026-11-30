import { useTranslations } from "next-intl";
import { PhotoSlot } from "@/components/PhotoSlot";
import { EmptyState, PlaceholderTag, SectionHeader } from "@/components/ui";
export default function Page() {
  const t = useTranslations("sessions");
  const p = useTranslations("placeholder");
  const a = useTranslations("alt");
  return (<div className="mx-auto max-w-2xl p-4 md:p-8"><div className="mb-4 flex items-center gap-3"><SectionHeader>{t("title")}</SectionHeader><PlaceholderTag label={p("label")} /></div>
    <PhotoSlot alt={a("sessionCover")} className="mb-4 h-40" />
    <EmptyState title={t("empty")} hint={t("emptyHint")} /></div>);
}
