import { z } from "zod";
import {
  ALL_SESSION_KINDS,
  COMPETE_CATEGORIES,
  RIDE_CATEGORIES,
  type SessionCategory,
  type SessionKind,
  type SessionStatus,
} from "@/features/sessions/lifecycle";

const messageSchema = z.object({
  id: z.string().uuid(),
  session_id: z.string().uuid(),
  sender_id: z.string().uuid(),
  sender_username: z.string(),
  sender_name: z.string().nullable().optional(),
  sender_alias: z.string().nullable().optional(),
  is_organizer: z.boolean(),
  is_me: z.boolean().optional(),
  body: z.string(),
  created_at: z.string(),
});

const listMessagesEnvelopeSchema = z.object({
  session_id: z.string().uuid(),
  can_send: z.boolean(),
  messages: z.array(messageSchema),
});

const lastMessageSchema = z
  .object({
    body: z.string(),
    sender_name: z.string().nullable().optional(),
    created_at: z.string(),
  })
  .nullable()
  .optional();

const chatThreadSchema = z.object({
  session_id: z.string().uuid(),
  title: z.string(),
  category: z.enum([...RIDE_CATEGORIES, ...COMPETE_CATEGORIES] as [SessionCategory, ...SessionCategory[]]),
  session_kind: z.enum(ALL_SESSION_KINDS).nullable().optional(),
  status: z.enum(["draft", "published", "open", "full", "in_progress", "completed", "cancelled", "expired"]),
  starts_at: z.string(),
  ends_at: z.string(),
  is_organizer: z.boolean(),
  last_message: lastMessageSchema,
  last_message_body: z.string().nullable().optional(),
  last_message_at: z.string().nullable().optional(),
  message_count: z.number().int().nonnegative().optional(),
});

export type SessionMessage = {
  id: string;
  sessionId: string;
  senderId: string;
  senderUsername: string;
  senderAlias: string | null;
  isOrganizer: boolean;
  body: string;
  createdAt: string;
};

export type SessionChatThread = {
  sessionId: string;
  title: string;
  category: SessionCategory;
  sessionKind: SessionKind | null;
  status: SessionStatus;
  startsAt: string;
  endsAt: string;
  isOrganizer: boolean;
  lastMessageBody: string | null;
  lastMessageAt: string | null;
  messageCount: number;
};

function mapMessage(d: z.infer<typeof messageSchema>): SessionMessage {
  return {
    id: d.id,
    sessionId: d.session_id,
    senderId: d.sender_id,
    senderUsername: d.sender_username,
    senderAlias: d.sender_name ?? d.sender_alias ?? null,
    isOrganizer: d.is_organizer,
    body: d.body,
    createdAt: d.created_at,
  };
}

export function parseSessionMessage(raw: unknown): SessionMessage | null {
  const res = messageSchema.safeParse(raw);
  if (!res.success) return null;
  return mapMessage(res.data);
}

export function parseSessionMessages(raw: unknown): SessionMessage[] {
  const env = listMessagesEnvelopeSchema.safeParse(raw);
  if (env.success) return env.data.messages.map(mapMessage);
  const arr = z.array(messageSchema).safeParse(raw);
  if (arr.success) return arr.data.map(mapMessage);
  return [];
}

export function parseSessionChatThreads(raw: unknown): SessionChatThread[] {
  const res = z.array(chatThreadSchema).safeParse(raw);
  if (!res.success) return [];
  return res.data.map((d) => ({
    sessionId: d.session_id,
    title: d.title,
    category: d.category,
    sessionKind: d.session_kind ?? null,
    status: d.status,
    startsAt: d.starts_at,
    endsAt: d.ends_at,
    isOrganizer: d.is_organizer,
    lastMessageBody: d.last_message?.body ?? d.last_message_body ?? null,
    lastMessageAt: d.last_message?.created_at ?? d.last_message_at ?? null,
    messageCount: d.message_count ?? 0,
  }));
}

export const SESSION_CHAT_MAX_LENGTH = 500;
