"use client";

import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { createClient } from "@/lib/supabase/browser";
import {
  ALL_SESSION_KINDS,
  RIDE_CATEGORIES,
  COMPETE_CATEGORIES,
  type SessionCategory,
  type SessionKind,
  type SessionStatus,
} from "@/features/sessions/lifecycle";
import type { PublicSession } from "./types";

const mapMetaRowSchema = z.object({
  id: z.string().uuid(),
  session_kind: z.enum(ALL_SESSION_KINDS),
  payment_status: z.enum(["coming_soon"]).nullable().optional(),
  registration_closed: z.boolean().optional(),
});

export type SessionMapMeta = {
  id: string;
  sessionKind: SessionKind;
  paymentStatus: "coming_soon" | null;
  registrationClosed: boolean;
};

const dragConfigSchema = z
  .object({
    distance_m: z.number().int(),
    timing_mode: z.enum(["standing_start", "rolling_start"]),
    tree_mode: z.enum(["pro", "sportsman"]).optional(),
  })
  .nullable()
  .optional();

const quickPreviewSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1),
  session_kind: z.enum(ALL_SESSION_KINDS),
  category: z.enum([...RIDE_CATEGORIES, ...COMPETE_CATEGORIES] as [SessionCategory, ...SessionCategory[]]),
  status: z.enum(["draft", "published", "open", "full", "in_progress", "completed", "cancelled", "expired"]),
  starts_at: z.string(),
  ends_at: z.string(),
  capacity: z.number().int().positive(),
  slots_available: z.number().int().nonnegative(),
  vehicle_kind: z.enum(["car", "motorcycle"]).nullable(),
  venue_id: z.string().uuid().nullable(),
  venue_name: z.string().nullable(),
  venue_province: z.string().nullable().optional(),
  accepts_requests: z.boolean(),
  registration_closed: z.boolean().optional(),
  payment_status: z.enum(["coming_soon"]).nullable().optional(),
  organizer_name: z.string().min(1),
  organizer_verified: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  requirements: z.string().nullable().optional(),
  drag_config: dragConfigSchema,
  track_route_mode: z.enum(["preset_circuit", "custom_venue_route"]).nullable().optional(),
});

export type SessionQuickPreview = {
  id: string;
  title: string;
  sessionKind: SessionKind;
  category: SessionCategory;
  status: SessionStatus;
  startsAt: string;
  endsAt: string;
  capacity: number;
  slotsAvailable: number;
  vehicleKind: "car" | "motorcycle" | null;
  venueId: string | null;
  venueName: string | null;
  venueProvince: string | null;
  acceptsRequests: boolean;
  registrationClosed: boolean;
  paymentStatus: "coming_soon" | null;
  organizerName: string;
  organizerVerified: string | null;
  description: string | null;
  requirements: string | null;
  dragConfig: {
    distance_m: number;
    timing_mode: "standing_start" | "rolling_start";
    tree_mode?: "pro" | "sportsman";
  } | null;
  trackRouteMode: "preset_circuit" | "custom_venue_route" | null;
};

export function parseMapMetaRows(raw: unknown): Map<string, SessionMapMeta> {
  const out = new Map<string, SessionMapMeta>();
  const parsed = z.array(mapMetaRowSchema).safeParse(raw);
  if (!parsed.success) return out;
  for (const row of parsed.data) {
    out.set(row.id, {
      id: row.id,
      sessionKind: row.session_kind,
      paymentStatus: row.payment_status ?? null,
      registrationClosed: Boolean(row.registration_closed),
    });
  }
  return out;
}

export function parseQuickPreview(raw: unknown): SessionQuickPreview | null {
  const parsed = quickPreviewSchema.safeParse(raw);
  if (!parsed.success) return null;
  const d = parsed.data;
  return {
    id: d.id,
    title: d.title,
    sessionKind: d.session_kind,
    category: d.category,
    status: d.status,
    startsAt: d.starts_at,
    endsAt: d.ends_at,
    capacity: d.capacity,
    slotsAvailable: d.slots_available,
    vehicleKind: d.vehicle_kind,
    venueId: d.venue_id,
    venueName: d.venue_name,
    venueProvince: d.venue_province ?? null,
    acceptsRequests: d.accepts_requests,
    registrationClosed: Boolean(d.registration_closed),
    paymentStatus: d.payment_status ?? null,
    organizerName: d.organizer_name,
    organizerVerified: d.organizer_verified ?? null,
    description: d.description ?? null,
    requirements: d.requirements ?? null,
    dragConfig: d.drag_config ?? null,
    trackRouteMode: d.track_route_mode ?? null,
  };
}

export async function fetchSessionsMapMeta(ids: string[]): Promise<Map<string, SessionMapMeta>> {
  if (ids.length === 0) return new Map();
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc("get_sessions_map_meta", {
      p_ids: ids.slice(0, 500),
    });
    if (error || !data) return new Map();
    return parseMapMetaRows(data);
  } catch {
    return new Map();
  }
}

export async function fetchSessionQuickPreview(
  sessionId: string,
): Promise<{ preview: SessionQuickPreview | null; signedOut: boolean }> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc("get_session_quick_preview", {
      p_session_id: sessionId,
    });
    if (error) {
      return { preview: null, signedOut: error.code === "42501" };
    }
    return { preview: parseQuickPreview(data), signedOut: false };
  } catch {
    return { preview: null, signedOut: false };
  }
}

/**
 * Non-blocking enrichment hook loading closed-enum 9-kind visual metadata for discovered map sessions.
 * Gracefully degrades to an empty map if offline/unconfigured/mocked without breaking sessions_nearby.
 */
export function useSessionsMapMeta(
  sessions: PublicSession[],
  enabled: boolean,
): Map<string, SessionMapMeta> {
  const [meta, setMeta] = useState<Map<string, SessionMapMeta>>(() => new Map());
  const idKey = useMemo(() => sessions.map((s) => s.id).sort().join(","), [sessions]);

  useEffect(() => {
    if (!enabled || !idKey) return;
    let cancelled = false;
    const ids = idKey.split(",");
    void fetchSessionsMapMeta(ids).then((result) => {
      if (!cancelled) setMeta(result);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, idKey]);

  return useMemo(() => (enabled && idKey ? meta : new Map()), [enabled, idKey, meta]);
}

/**
 * Loads authenticated Quick Join preview (title, organizer name, available slots, safe details)
 * for the currently tapped map session. Never returns private meeting points or routes.
 */
export function useSessionQuickPreview(
  sessionId: string | null,
  enabled: boolean,
): { loading: boolean; preview: SessionQuickPreview | null; signedOut: boolean } {
  const [state, setState] = useState<{
    forId: string | null;
    preview: SessionQuickPreview | null;
    signedOut: boolean;
  }>({ forId: null, preview: null, signedOut: false });

  useEffect(() => {
    if (!enabled || !sessionId) return;
    let cancelled = false;
    void fetchSessionQuickPreview(sessionId).then((res) => {
      if (!cancelled) {
        setState({ forId: sessionId, preview: res.preview, signedOut: res.signedOut });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, sessionId]);

  if (!enabled || !sessionId) {
    return { loading: false, preview: null, signedOut: false };
  }
  const loading = state.forId !== sessionId;
  return {
    loading,
    preview: loading ? null : state.preview,
    signedOut: loading ? false : state.signedOut,
  };
}
