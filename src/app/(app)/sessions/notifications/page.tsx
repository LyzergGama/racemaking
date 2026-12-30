import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { SectionHeader } from "@/components/ui";
import { NotificationsList } from "@/features/arrival/NotificationsList";
import { listNotifications } from "@/features/arrival/queries";

// Private to the signed-in person (/sessions is a private path in proxy.ts).
export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const t = await getTranslations("arrival.notifications");
  const { data, failed } = await listNotifications();
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 md:p-8">
      <Link href="/sessions" className="rm-press inline-flex min-h-11 items-center gap-2 font-mono text-xs uppercase tracking-widest text-ash hover:text-bone"><ArrowLeft size={16} aria-hidden />{t("back")}</Link>
      <SectionHeader>{t("title")}</SectionHeader>
      <div className="stripe" aria-hidden />
      {failed ? <p role="alert" className="border border-signal p-3 text-sm">{t("loadFailed")}</p> : <NotificationsList items={data ?? []} />}
    </div>
  );
}
