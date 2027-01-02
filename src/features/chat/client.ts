"use client";

import { createClient } from "@/lib/supabase/browser";
import {
  parseSessionChatThreads,
  parseSessionMessage,
  parseSessionMessages,
  type SessionChatThread,
  type SessionMessage,
} from "./types";

export type SessionChatClient = {
  getCurrentUserId(): Promise<string | null>;
  listMessages(sessionId: string, limit?: number): Promise<{ messages: SessionMessage[]; failed: boolean }>;
  sendMessage(sessionId: string, body: string): Promise<{ message: SessionMessage | null; error: string | null }>;
  listThreads(): Promise<{ threads: SessionChatThread[]; failed: boolean }>;
  subscribe(
    sessionId: string,
    handlers: {
      onNewMessage: () => void;
      onStatusChange?: (connected: boolean) => void;
    },
  ): () => void;
};

function mapChatError(err: { code?: string; message?: string } | null | undefined): string {
  const m = (err?.message ?? "").toLowerCase();
  if (err?.code === "42501") return "chat.err.unauthorized";
  if (err?.code === "P0002") return "chat.err.notFound";
  if (m.includes("chat is closed")) return "chat.err.closed";
  if (m.includes("cannot be empty")) return "chat.err.empty";
  if (m.includes("too long")) return "chat.err.tooLong";
  return "chat.err.sendFailed";
}

export function createBrowserSessionChatClient(): SessionChatClient {
  const supabase = createClient();
  return {
    async getCurrentUserId() {
      try {
        const { data } = await supabase.auth.getUser();
        return data.user?.id ?? null;
      } catch {
        return null;
      }
    },
    async listMessages(sessionId: string, limit = 100) {
      const { data, error } = await supabase.rpc("list_session_messages", {
        p_session_id: sessionId,
        p_limit: limit,
      });
      if (error) return { messages: [], failed: true };
      return { messages: parseSessionMessages(data), failed: false };
    },
    async sendMessage(sessionId: string, body: string) {
      const { data, error } = await supabase.rpc("send_session_message", {
        p_session_id: sessionId,
        p_body: body,
      });
      if (error) return { message: null, error: mapChatError(error) };
      return { message: parseSessionMessage(data), error: null };
    },
    async listThreads() {
      const { data, error } = await supabase.rpc("list_my_session_chats");
      if (error) return { threads: [], failed: true };
      return { threads: parseSessionChatThreads(data), failed: false };
    },
    subscribe(sessionId, handlers) {
      const channel = supabase
        .channel(`session-chat-${sessionId}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "session_messages",
            filter: `session_id=eq.${sessionId}`,
          },
          () => {
            handlers.onNewMessage();
          },
        )
        .subscribe((status) => {
          handlers.onStatusChange?.(status === "SUBSCRIBED");
        });
      return () => {
        void supabase.removeChannel(channel);
      };
    },
  };
}
