import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/ui";
import { RouteCreator } from "@/features/routes/RouteCreator";
import { resolveMapProvider } from "@/lib/map/provider";
export default async function NewRoutePage() {
  const provider = resolveMapProvider();
  if (!provider) { const t = await getTranslations("map"); return <div className="p-4 md:p-8"><EmptyState title={t("notConfigured")} hint={t("notConfiguredHint")} /></div>; }
  return <RouteCreator provider={provider} />;
}
