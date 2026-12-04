import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState, SectionHeader } from "@/components/ui";
import { SessionForm } from "@/features/sessions/SessionForm";
import { getMySession } from "@/features/sessions/queries";
import { editScope } from "@/features/sessions/lifecycle";
import { resolveMapProvider } from "@/lib/map/provider";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export default async function EditSession({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getTranslations();
  const { session: s, failed } = await getMySession(id);
  if (failed) throw new Error("session load failed");
  if (!s) return <div className="mx-auto max-w-xl p-8"><EmptyState title={t("sessions.detail.notFound")} hint={t("sessions.detail.notFoundHint")} /></div>;
  const scope = editScope(s.status);
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
      <SectionHeader>{t("edit.title")}</SectionHeader>
      <div className="stripe" aria-hidden />
      {scope === "none" ? (
        <div role="note" className="space-y-3 border border-line p-4">
          <p className="font-display text-2xl">{t("edit.readOnlyTitle")}</p><p className="text-sm text-ash">{t("edit.readOnlyBody")}</p>
          <Link href={`/sessions/${s.id}`} className="inline-flex min-h-11 items-center border border-line px-4 text-sm">{t("edit.cancel")}</Link>
        </div>
      ) : <SessionForm mode="edit" provider={resolveMapProvider()} session={s} scope={scope} />}
    </div>
  );
}
