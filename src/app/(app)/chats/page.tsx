import { getTranslations } from "next-intl/server";
import { SectionHeader } from "@/components/ui";
import { ChatsHub } from "@/features/chat/ChatsHub";
import { parseSessionChatThreads } from "@/features/chat/types";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ChatsPage() {
  const t = await getTranslations("chats");
  let threads: ReturnType<typeof parseSessionChatThreads> = [];
  let failed = false;

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("list_my_session_chats");
    if (error) failed = true;
    else threads = parseSessionChatThreads(data);
  } catch {
    failed = true;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 md:p-8">
      <SectionHeader>{t("title")}</SectionHeader>
      <div className="stripe" aria-hidden />
      {failed ? (
        <p role="alert" className="border border-signal bg-graphite p-3 text-sm text-signal">
          {t("loadFailed")}
        </p>
      ) : (
        <ChatsHub threads={threads} />
      )}
    </div>
  );
}
