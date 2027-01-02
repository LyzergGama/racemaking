"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageSquare, RefreshCw, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { backendConfigured } from "@/lib/env";
import { formatInZone } from "@/lib/time/zones";
import { createBrowserSessionChatClient, type SessionChatClient } from "./client";
import { SESSION_CHAT_MAX_LENGTH, type SessionMessage } from "./types";

/**
 * Authorized real-time session chat panel embedded in the Organizer Session Management Dashboard,
 * Participant Joined Session screen, and Chats Hub.
 * Server enforces strict organizer or active-participant RLS on reads and writes.
 */
export function SessionChatPanel({
  sessionId,
  readOnly = false,
  client: injectedClient,
}: {
  sessionId: string;
  readOnly?: boolean;
  client?: SessionChatClient;
}) {
  const t = useTranslations("chat");
  const client = useMemo<SessionChatClient | null>(() => {
    if (injectedClient) return injectedClient;
    if (!backendConfigured) return null;
    try {
      return createBrowserSessionChatClient();
    } catch {
      return null;
    }
  }, [injectedClient]);

  const [messages, setMessages] = useState<SessionMessage[]>([]);
  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(client));
  const [failed, setFailed] = useState(false);
  const [connected, setConnected] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const loadMessages = useCallback(async () => {
    if (!client) return;
    const res = await client.listMessages(sessionId);
    setLoading(false);
    if (res.failed) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setMessages(res.messages);
  }, [client, sessionId]);

  useEffect(() => {
    if (!client) return;
    let active = true;
    void client.getCurrentUserId().then((uid) => {
      if (active) setMyUserId(uid);
    });
    void client.listMessages(sessionId).then((res) => {
      if (!active) return;
      setLoading(false);
      if (res.failed) setFailed(true);
      else {
        setFailed(false);
        setMessages(res.messages);
      }
    });
    const unsubscribe = client.subscribe(sessionId, {
      onNewMessage: () => {
        if (active) void loadMessages();
      },
      onStatusChange: (ok) => {
        if (active) setConnected(ok);
      },
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [client, sessionId, loadMessages]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || readOnly || sending) return;
    const trimmed = draft.trim();
    if (!trimmed) {
      setSendError("chat.err.empty");
      return;
    }
    if (trimmed.length > SESSION_CHAT_MAX_LENGTH) {
      setSendError("chat.err.tooLong");
      return;
    }
    setSending(true);
    setSendError(null);
    const res = await client.sendMessage(sessionId, trimmed);
    setSending(false);
    if (res.error) {
      setSendError(res.error);
      return;
    }
    setDraft("");
    if (res.message) {
      const created = res.message;
      setMessages((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]));
    } else {
      await loadMessages();
    }
  };

  if (!client) {
    return (
      <section className="border border-line bg-graphite p-4 text-sm text-ash">
        {t("unavailable")}
      </section>
    );
  }

  return (
    <section
      aria-label={t("title")}
      data-testid="session-chat-panel"
      className="flex flex-col border border-line bg-obsidian/90"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line bg-graphite px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <MessageSquare size={15} className="text-acid" aria-hidden />
          <p className="font-display text-xl leading-none tracking-wide text-bone">
            {t("title")}
          </p>
          <span
            className={cn(
              "inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest",
              connected
                ? "border-acid/50 bg-acid/10 text-acid"
                : "border-line bg-obsidian text-ash",
            )}
          >
            <span
              className={cn("h-1.5 w-1.5 rounded-full", connected ? "bg-acid" : "bg-ash")}
              aria-hidden
            />
            {connected ? t("live") : t("synced")}
          </span>
        </div>

        <button
          type="button"
          onClick={() => void loadMessages()}
          aria-label={t("refresh")}
          className="rm-press flex min-h-8 min-w-8 cursor-pointer items-center justify-center border border-line bg-obsidian text-ash hover:border-signal hover:text-bone"
        >
          <RefreshCw size={13} aria-hidden />
        </button>
      </div>

      <div
        ref={listRef}
        data-testid="session-chat-messages"
        className="max-h-80 min-h-48 space-y-2 overflow-y-auto overscroll-contain p-3.5"
      >
        {loading && <p className="font-mono text-xs text-ash">{t("loading")}</p>}

        {failed && (
          <p role="alert" className="border border-signal bg-graphite p-2.5 text-xs text-signal">
            {t("loadFailed")}
          </p>
        )}

        {!loading && !failed && messages.length === 0 && (
          <p className="py-6 text-center font-mono text-xs text-ash">{t("empty")}</p>
        )}

        {messages.map((m) => {
          const isMine = myUserId !== null && m.senderId === myUserId;
          const displayName = m.senderAlias ?? m.senderUsername;
          return (
            <div
              key={m.id}
              data-testid="session-chat-message"
              className={cn(
                "flex flex-col",
                isMine ? "items-end" : "items-start",
              )}
            >
              <div
                className={cn(
                  "max-w-[85%] border px-3 py-2",
                  isMine
                    ? "border-signal/60 bg-signal/12 text-bone"
                    : "border-line bg-graphite text-bone",
                )}
              >
                <div className="mb-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                  <span className="font-semibold text-bone">{displayName}</span>
                  {m.isOrganizer && (
                    <span className="border border-acid/60 bg-acid/15 px-1 py-0.25 text-[9px] font-bold uppercase tracking-widest text-acid">
                      {t("organizerBadge")}
                    </span>
                  )}
                  <span className="text-ash">{formatInZone(m.createdAt, "WIB")}</span>
                </div>
                <p className="whitespace-pre-wrap break-words text-sm leading-snug">{m.body}</p>
              </div>
            </div>
          );
        })}
      </div>

      {readOnly ? (
        <div className="border-t border-line bg-graphite/60 px-3.5 py-2.5 font-mono text-xs text-ash">
          {t("readOnlyNote")}
        </div>
      ) : (
        <form onSubmit={handleSend} className="space-y-1.5 border-t border-line bg-graphite/60 p-3">
          {sendError && (
            <p role="alert" className="text-xs text-signal">
              {t(sendError.replace(/^chat\./, ""))}
            </p>
          )}
          <div className="flex items-stretch gap-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (sendError) setSendError(null);
              }}
              maxLength={SESSION_CHAT_MAX_LENGTH}
              placeholder={t("placeholder")}
              aria-label={t("inputLabel")}
              data-testid="session-chat-input"
              disabled={sending}
              className="min-h-11 flex-1 border border-line bg-obsidian px-3 text-sm text-bone placeholder:text-ash focus:border-signal focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || draft.trim().length === 0}
              data-testid="session-chat-send"
              className="rm-press inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 border border-signal bg-signal px-4 font-mono text-xs font-semibold uppercase tracking-wider text-obsidian hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Send size={14} aria-hidden />
              <span>{sending ? t("sending") : t("send")}</span>
            </button>
          </div>
          <div className="flex items-center justify-between font-mono text-[10px] text-ash">
            <span>{t("privacyHint")}</span>
            <span className="tabular-nums">
              {draft.length}/{SESSION_CHAT_MAX_LENGTH}
            </span>
          </div>
        </form>
      )}
    </section>
  );
}
