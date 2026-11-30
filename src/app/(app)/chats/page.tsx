import { useTranslations } from "next-intl";
import { EmptyState, PlaceholderTag, SectionHeader } from "@/components/ui";
export default function Page() {
  const t = useTranslations("chats");
  const p = useTranslations("placeholder");
  return (<div className="mx-auto max-w-2xl p-4 md:p-8"><div className="mb-4 flex items-center gap-3"><SectionHeader>{t("title")}</SectionHeader><PlaceholderTag label={p("label")} /></div>
    <EmptyState title={t("empty")} hint={t("emptyHint")} /></div>);
}
