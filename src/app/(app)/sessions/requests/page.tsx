import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { EmptyState, SectionHeader } from "@/components/ui";
import { MyRequestsList } from "@/features/participation/MyRequestsList";
import { listMyJoinRequests } from "@/features/participation/queries";
// Rider-private: reads the caller's own requests, so it is never statically generated or cached. /sessions is a private path (proxy.ts), so a signed-out visitor is redirected.
export const dynamic = "force-dynamic";
export default async function MyRequestsPage() {
  const t = await getTranslations("participation.requests");
  const { requests, failed } = await listMyJoinRequests();
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 md:p-8">
      <Link href="/sessions" className="rm-press inline-flex min-h-11 items-center gap-2 font-mono text-xs uppercase tracking-widest text-ash hover:text-bone"><ArrowLeft size={16} aria-hidden />{t("back")}</Link>
      <SectionHeader>{t("title")}</SectionHeader>
      <Link href="/sessions/notifications" className="rm-press inline-flex min-h-11 items-center font-mono text-xs uppercase tracking-widest text-ash underline hover:text-bone">{(await getTranslations("arrival.notifications"))("title")}</Link>
      <div className="stripe" aria-hidden />
      {failed ? (
        <div role="alert" className="border border-signal p-6 text-center">
          <p className="font-display text-2xl">{t("error")}</p><p className="mt-2 text-sm text-ash">{t("errorHint")}</p>
          <Link href="/sessions/requests" className="mt-4 inline-flex min-h-11 items-center border border-signal px-4 text-signal">{(await getTranslations("system"))("retry")}</Link>
        </div>
      ) : requests.length === 0 ? <EmptyState title={t("empty")} hint={t("emptyHint")} />
        : <MyRequestsList requests={requests} />}
      <p className="text-xs text-ash">{t("privacy")}</p>
    </div>
  );
}
