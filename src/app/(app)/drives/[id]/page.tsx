import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/ui";
import { DriveDetailView } from "@/features/telemetry/DriveDetailView";
import { getMyDrive } from "@/features/telemetry/queries";
import { resolveMapProvider } from "@/lib/map/provider";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function DriveDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const t = await getTranslations("telemetry");
  const { drive, failed, signedOut } = await getMyDrive(id);
  if (signedOut) redirect("/login");
  if (failed) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <EmptyState title={t("history.loadFailed")} hint={t("history.emptyHint")} />
        <Link href="/drives" className="mt-4 inline-block text-signal underline">
          {t("history.back")}
        </Link>
      </div>
    );
  }
  if (!drive) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <EmptyState title={t("history.notFound")} hint={t("history.notFoundHint")} />
        <Link href="/drives" className="mt-4 inline-block text-signal underline">
          {t("history.back")}
        </Link>
      </div>
    );
  }
  return <DriveDetailView drive={drive} provider={resolveMapProvider()} />;
}
