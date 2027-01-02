"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, MessageSquare } from "lucide-react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/ui";
import { CategoryChips, SessionStatusBadge } from "@/features/sessions/StatusBadge";
import { getSessionVisualIdentity } from "@/features/sessions/visualIdentity";
import { cn } from "@/lib/cn";
import { formatInZone } from "@/lib/time/zones";
import { SessionChatPanel } from "./SessionChatPanel";
import type { SessionChatThread } from "./types";

export function ChatsHub({ threads }: { threads: SessionChatThread[] }) {
  const t = useTranslations("chats");
  const [selectedId, setSelectedId] = useState<string | null>(threads[0]?.sessionId ?? null);

  if (threads.length === 0) {
    return <EmptyState title={t("empty")} hint={t("emptyHint")} />;
  }

  const active = threads.find((th) => th.sessionId === selectedId) ?? threads[0];
  const activeTerminal =
    active.status === "cancelled" ||
    active.status === "completed" ||
    active.status === "expired";

  return (
    <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
      <ul aria-label={t("threadListLabel")} className="space-y-2">
        {threads.map((th) => {
          const visual = getSessionVisualIdentity(th.sessionKind, th.category);
          const selected = th.sessionId === active.sessionId;
          return (
            <li key={th.sessionId}>
              <button
                type="button"
                onClick={() => setSelectedId(th.sessionId)}
                className={cn(
                  "rm-card-press block w-full cursor-pointer border border-l-4 p-3 text-left transition-colors",
                  selected
                    ? "border-bone bg-graphite"
                    : "border-line bg-obsidian/70 hover:border-ash",
                )}
                style={{ borderLeftColor: visual.hex }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-display text-lg leading-tight text-bone">
                    {th.title}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-ash">
                    {th.isOrganizer ? t("roleOrganizer") : t("roleParticipant")}
                  </span>
                </div>
                <p className="mt-1 truncate text-xs text-ash">
                  {th.lastMessageBody ?? t("noMessagesYet")}
                </p>
                <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-ash">
                  <span>{formatInZone(th.startsAt, "WIB")}</span>
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare size={10} aria-hidden />
                    {th.messageCount}
                  </span>
                </div>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border border-line bg-graphite p-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <CategoryChips category={active.category} sessionKind={active.sessionKind} />
              <SessionStatusBadge status={active.status} />
            </div>
            <h2 className="font-display text-2xl leading-tight text-bone">{active.title}</h2>
          </div>
          <Link
            href={active.isOrganizer ? `/sessions/${active.sessionId}` : `/sessions/joined/${active.sessionId}`}
            className="rm-press inline-flex min-h-10 items-center gap-1.5 border border-line bg-obsidian px-3 font-mono text-xs uppercase tracking-wider text-bone hover:border-signal hover:text-signal"
          >
            <span>{t("openSession")}</span>
            <ArrowUpRight size={14} aria-hidden />
          </Link>
        </div>

        <SessionChatPanel key={active.sessionId} sessionId={active.sessionId} readOnly={activeTerminal} />
      </div>
    </div>
  );
}
