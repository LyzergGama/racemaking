"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/browser";
import {
  parseRealtimeLiveLocationRow,
  parseSessionRoster,
  type RealtimeLiveLocationRow,
  type RouteAlertKind,
  type SessionRosterPayload,
} from "./types";

const BUCKET = "vehicle-photos";
const SIGNED_URL_TTL_SEC = 3600;

export type UpsertLiveLocationParams = {
  sessionId: string;
  lat: number;
  lng: number;
  accuracyM: number;
  headingDeg: number | null;
  speedMps: number | null;
  fixRecordedAtIso: string;
  isOffRoute?: boolean;
  isBehind?: boolean;
  isStationary?: boolean;
};

export type LiveSessionClient = {
  getSessionRoster: (sessionId: string) => Promise<{ roster: SessionRosterPayload | null; failed: boolean }>;
  upsertLiveLocation: (params: UpsertLiveLocationParams) => Promise<{ ok: boolean; throttled?: boolean; unauthorized?: boolean }>;
  stopLiveLocation: (sessionId: string) => Promise<void>;
  reportRouteAlert: (params: {
    sessionId: string;
    participantUserId: string;
    alertKind: RouteAlertKind;
    distanceM: number;
    cooldownSeconds?: number;
  }) => Promise<{ sent: boolean }>;
  signVehiclePhotos: (paths: string[]) => Promise<Map<string, string>>;
  subscribeLiveLocations: (
    sessionId: string,
    handlers: {
      onUpsert: (row: RealtimeLiveLocationRow) => void;
      onDelete: (userId: string) => void;
      onStatusChange?: (connected: boolean) => void;
    },
  ) => () => void;
};

export function createBrowserLiveSessionClient(): LiveSessionClient {
  const supabase = createClient();

  return {
    async getSessionRoster(sessionId) {
      try {
        const { data, error } = await supabase.rpc("get_session_roster", { p_session_id: sessionId });
        if (error) return { roster: null, failed: true };
        if (data === null || data === undefined) return { roster: null, failed: false };
        const parsed = parseSessionRoster(data);
        return parsed ? { roster: parsed, failed: false } : { roster: null, failed: true };
      } catch {
        return { roster: null, failed: true };
      }
    },

    async upsertLiveLocation(params) {
      try {
        const { data, error } = await supabase.rpc("upsert_live_location", {
          p_session_id: params.sessionId,
          p_lat: params.lat,
          p_lng: params.lng,
          p_accuracy_m: params.accuracyM,
          p_heading_deg: params.headingDeg,
          p_speed_mps: params.speedMps,
          p_fix_recorded_at: params.fixRecordedAtIso,
          p_is_off_route: Boolean(params.isOffRoute),
          p_is_behind: Boolean(params.isBehind),
          p_is_stationary: Boolean(params.isStationary),
        });
        if (error) {
          return {
            ok: false,
            unauthorized: error.code === "P0002" || error.code === "42501",
          };
        }
        const obj = data && typeof data === "object" ? (data as { accepted?: boolean; throttled?: boolean }) : null;
        return { ok: true, throttled: Boolean(obj?.throttled) };
      } catch {
        return { ok: false };
      }
    },

    async stopLiveLocation(sessionId) {
      try {
        await supabase.rpc("stop_live_location", { p_session_id: sessionId });
      } catch {
        // Best-effort cleanup on stop/unmount
      }
    },

    async reportRouteAlert(params) {
      try {
        const { data, error } = await supabase.rpc("report_session_route_alert", {
          p_session_id: params.sessionId,
          p_participant_user_id: params.participantUserId,
          p_alert_kind: params.alertKind,
          p_distance_m: Math.max(1, Math.min(500_000, Math.round(params.distanceM))),
          p_cooldown_seconds: params.cooldownSeconds ?? 180,
        });
        if (error || !data || typeof data !== "object") return { sent: false };
        return { sent: Boolean((data as { sent?: unknown }).sent) };
      } catch {
        return { sent: false };
      }
    },

    async signVehiclePhotos(paths) {
      const unique = [...new Set(paths.filter((p) => typeof p === "string" && p.length > 0))];
      const out = new Map<string, string>();
      if (unique.length === 0) return out;
      try {
        const { data } = await supabase.storage.from(BUCKET).createSignedUrls(unique, SIGNED_URL_TTL_SEC);
        for (const item of data ?? []) {
          if (item.path && item.signedUrl) {
            out.set(item.path, item.signedUrl);
          }
        }
      } catch {
        // Fallback cleanly to vehicle icon when storage signing is unavailable
      }
      return out;
    },

    subscribeLiveLocations(sessionId, handlers) {
      let channel: RealtimeChannel | null = null;
      try {
        channel = supabase
          .channel(`session-live-${sessionId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "session_live_locations",
              filter: `session_id=eq.${sessionId}`,
            },
            (payload) => {
              if (payload.eventType === "DELETE") {
                const oldRow = payload.old as { user_id?: unknown } | null;
                if (oldRow && typeof oldRow.user_id === "string") {
                  handlers.onDelete(oldRow.user_id);
                }
                return;
              }
              const parsed = parseRealtimeLiveLocationRow(payload.new);
              if (parsed) {
                if (parsed.is_sharing) {
                  handlers.onUpsert(parsed);
                } else {
                  handlers.onDelete(parsed.user_id);
                }
              }
            },
          )
          .subscribe((status) => {
            handlers.onStatusChange?.(status === "SUBSCRIBED");
          });
      } catch {
        handlers.onStatusChange?.(false);
      }

      return () => {
        if (channel) {
          void supabase.removeChannel(channel);
        }
      };
    },
  };
}
