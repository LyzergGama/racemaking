"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { parseNotifications } from "@/features/arrival/model";
import { googleDirectionsUrl, resolveDestination } from "@/features/directions/directionsUrl";
import { parseJoinedSession } from "@/features/participation/model";
import type { SessionCategory, SessionKind } from "@/features/sessions/lifecycle";
import { backendConfigured } from "@/lib/env";
import { parsePoint } from "@/lib/geo/ewkb";
import { createClient } from "@/lib/supabase/browser";
import { AcceptedModal, type AcceptedSessionPayload } from "./AcceptedModal";
import {
  createLaterReminder,
  loadStoredReminders,
  pickNextActiveReminder,
  reconcileReminders,
  saveStoredReminders,
  snoozeReminder,
  stopReminder,
  type DepartureReminderEntry,
} from "./reminders";
import { SmartDepartureBanner } from "./SmartDepartureBanner";

async function resolveAuthorizedGoogleMapsUrl(
  sessionId: string,
): Promise<{ googleMapsUrl: string | null; title?: string; venueName?: string | null; startsAt?: string; endsAt?: string; category?: SessionCategory; sessionKind?: SessionKind | null }> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc("get_joined_session", { p_id: sessionId });
    if (error || !data) return { googleMapsUrl: null };
    const joined = parseJoinedSession(data);
    if (!joined) return { googleMapsUrl: null };

    let venuePoint = null;
    if (!joined.meetingPoint && joined.venueId) {
      const { data: vRow } = await supabase
        .from("approved_venues")
        .select("location")
        .eq("id", joined.venueId)
        .maybeSingle();
      venuePoint = parsePoint((vRow as { location?: unknown } | null)?.location);
    }

    const dest = resolveDestination(joined.meetingPoint, venuePoint);
    return {
      googleMapsUrl: dest ? googleDirectionsUrl(dest.point) : null,
      title: joined.title,
      venueName: joined.venue?.name ?? null,
      startsAt: joined.startsAt,
      endsAt: joined.endsAt,
      category: joined.category as SessionCategory,
    };
  } catch {
    return { googleMapsUrl: null };
  }
}

/**
 * Global client overlay mounted in AppLayout (sibling to Shell — never mutates AppShellStore):
 * - Listens to Realtime `session_participants` approval/removal events + unread `join_request_approved` notifications.
 * - Presents the prominent "YOU'RE ACCEPTED!" modal with RaceMAKING Navigation, Google Maps, and Later CTAs.
 * - Drives non-spammy Smart Departure Reminders ("HEADING THERE NOW?") that auto-stop when navigating, leaving, or ending.
 */
export function SessionUxOverlay() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchSessionId = searchParams?.get("session") ?? null;

  const [accepted, setAccepted] = useState<AcceptedSessionPayload | null>(null);
  const [reminders, setReminders] = useState<DepartureReminderEntry[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const seenAcceptanceIds = useRef<Set<string>>(new Set());

  // Hydrate persisted reminders asynchronously after mount (avoids SSR mismatch & synchronous setState in effect)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const stored = loadStoredReminders();
      if (stored.length > 0) {
        setReminders(reconcileReminders(stored, Date.now()));
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Automatically stop reminder when the rider opens RaceMAKING Navigation for that session
  useEffect(() => {
    if (pathname !== "/navigate" || !searchSessionId) return;
    const timer = window.setTimeout(() => {
      setReminders((prev) => {
        const target = prev.find((r) => r.sessionId === searchSessionId && r.stoppedReason === null);
        if (!target) return prev;
        const next = prev.map((r) =>
          r.sessionId === searchSessionId ? stopReminder(r, "navigated") : r,
        );
        saveStoredReminders(next);
        return next;
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pathname, searchSessionId]);

  // Periodic clock tick for departure-window checks and countdown text
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const openAcceptedForSession = useCallback(
    async (input: {
      notificationId: string | null;
      sessionId: string;
      title: string;
      sessionKind: SessionKind | null;
      category: SessionCategory;
      startsAt: string;
      endsAt: string;
    }) => {
      const dedupeKey = input.notificationId ?? `rt:${input.sessionId}`;
      if (seenAcceptanceIds.current.has(dedupeKey)) return;
      seenAcceptanceIds.current.add(dedupeKey);

      const resolved = await resolveAuthorizedGoogleMapsUrl(input.sessionId);
      const effectiveEnds = resolved.endsAt ?? input.endsAt;
      if (Number.isFinite(Date.parse(effectiveEnds)) && Date.now() >= Date.parse(effectiveEnds)) {
        return;
      }

      setAccepted({
        notificationId: input.notificationId,
        sessionId: input.sessionId,
        title: resolved.title ?? input.title,
        sessionKind: input.sessionKind,
        category: resolved.category ?? input.category,
        startsAt: resolved.startsAt ?? input.startsAt,
        endsAt: effectiveEnds,
        googleMapsUrl: resolved.googleMapsUrl,
        venueName: resolved.venueName ?? null,
      });
    },
    [],
  );

  // Initial check + Realtime listener for approval & membership revocation
  useEffect(() => {
    if (!backendConfigured) return;

    let cancelled = false;
    let channel: ReturnType<ReturnType<typeof createClient>["channel"]> | null = null;
    let supabaseClient: ReturnType<typeof createClient> | null = null;

    const syncFromServer = async () => {
      try {
        const supabase = createClient();
        supabaseClient = supabase;
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user || cancelled) return;

        // 1. Check unread join_request_approved notifications
        const { data: rawNotifs } = await supabase.rpc("list_my_notifications_v3");
        const notifs = parseNotifications(rawNotifs) ?? [];
        const unreadApproval = notifs.find(
          (n) =>
            n.kind === "join_request_approved" &&
            !n.read_at &&
            n.session_status !== "cancelled" &&
            n.session_status !== "completed" &&
            n.session_status !== "expired",
        );

        if (unreadApproval && !cancelled) {
          await openAcceptedForSession({
            notificationId: unreadApproval.notification_id,
            sessionId: unreadApproval.session_id,
            title: unreadApproval.session_title ?? "Sesi RaceMAKING",
            sessionKind: (unreadApproval.session_kind as SessionKind | null) ?? null,
            category: unreadApproval.session_category as SessionCategory,
            startsAt: unreadApproval.starts_at,
            endsAt: unreadApproval.ends_at ?? unreadApproval.starts_at,
          });
        }

        // 2. Reconcile active stored reminders against active memberships so leaving/removal/cancellation auto-stops reminders
        const currentStored = loadStoredReminders().filter((r) => r.stoppedReason === null);
        if (currentStored.length > 0 && !cancelled) {
          const { data: activeRows } = await supabase
            .from("session_participants")
            .select("session_id")
            .eq("user_id", user.id)
            .eq("status", "active");
          if (Array.isArray(activeRows) && !cancelled) {
            const activeSet = new Set(activeRows.map((r) => String(r.session_id)));
            setReminders((prev) => {
              const next = reconcileReminders(prev, Date.now(), activeSet);
              const changed = next.some((e, i) => e.stoppedReason !== prev[i]?.stoppedReason);
              if (changed) saveStoredReminders(next);
              return next;
            });
          }
        }

        // 3. Subscribe to Realtime session_participants changes for this user
        if (cancelled) return;
        channel = supabase
          .channel(`p9-ux-participant-${user.id}`)
          .on(
            "postgres_changes",
            {
              event: "INSERT",
              schema: "public",
              table: "session_participants",
              filter: `user_id=eq.${user.id}`,
            },
            (payload) => {
              const row = payload.new as { session_id?: string; status?: string } | null;
              if (!row?.session_id || row.status !== "active") return;
              void (async () => {
                const { data: latestRaw } = await supabase.rpc("list_my_notifications_v3");
                const latest = parseNotifications(latestRaw) ?? [];
                const match = latest.find(
                  (n) => n.kind === "join_request_approved" && n.session_id === row.session_id,
                );
                await openAcceptedForSession({
                  notificationId: match?.notification_id ?? null,
                  sessionId: row.session_id!,
                  title: match?.session_title ?? "Sesi RaceMAKING",
                  sessionKind: (match?.session_kind as SessionKind | null) ?? null,
                  category: (match?.session_category as SessionCategory | undefined) ?? "convoy",
                  startsAt: match?.starts_at ?? new Date().toISOString(),
                  endsAt: match?.ends_at ?? new Date(Date.now() + 2 * 3600_000).toISOString(),
                });
              })();
            },
          )
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "session_participants",
              filter: `user_id=eq.${user.id}`,
            },
            (payload) => {
              const row = payload.new as { session_id?: string; status?: string } | null;
              if (!row?.session_id || row.status === "active") return;
              setReminders((prev) => {
                const next = prev.map((r) =>
                  r.sessionId === row.session_id ? stopReminder(r, "left") : r,
                );
                saveStoredReminders(next);
                return next;
              });
            },
          )
          .subscribe();
      } catch {
        // Silently degrade if Supabase is unconfigured or unreachable
      }
    };

    void syncFromServer();

    return () => {
      cancelled = true;
      if (channel && supabaseClient) {
        void supabaseClient.removeChannel(channel);
      }
    };
  }, [openAcceptedForSession]);

  const markRead = async (notificationId: string | null) => {
    if (!notificationId || !backendConfigured) return;
    try {
      const supabase = createClient();
      await supabase.rpc("mark_notification_read", { p_notification_id: notificationId });
    } catch {
      // ignore
    }
  };

  const handleAcceptedNavigate = () => {
    if (!accepted) return;
    const sid = accepted.sessionId;
    void markRead(accepted.notificationId);
    setReminders((prev) => {
      const next = prev.map((r) => (r.sessionId === sid ? stopReminder(r, "navigated") : r));
      saveStoredReminders(next);
      return next;
    });
    setAccepted(null);
    router.push(`/navigate?session=${sid}`);
  };

  const handleAcceptedGoogleMaps = () => {
    if (!accepted) return;
    const sid = accepted.sessionId;
    void markRead(accepted.notificationId);
    setReminders((prev) => {
      const next = prev.map((r) => (r.sessionId === sid ? stopReminder(r, "google_maps") : r));
      saveStoredReminders(next);
      return next;
    });
    setAccepted(null);
  };

  const handleAcceptedLater = () => {
    if (!accepted) return;
    const now = Date.now();
    void markRead(accepted.notificationId);
    setReminders((prev) => {
      const filtered = prev.filter((r) => r.sessionId !== accepted.sessionId);
      const entry = createLaterReminder(
        {
          sessionId: accepted.sessionId,
          title: accepted.title,
          sessionKind: accepted.sessionKind,
          category: accepted.category,
          startsAt: accepted.startsAt,
          endsAt: accepted.endsAt,
          googleMapsUrl: accepted.googleMapsUrl,
        },
        now,
      );
      const next = [...filtered, entry];
      saveStoredReminders(next, now);
      return next;
    });
    setNowMs(now);
    setAccepted(null);
  };

  const activeReminder = !accepted
    ? pickNextActiveReminder(reminders, nowMs, pathname, searchSessionId)
    : null;

  const handleReminderNavigate = () => {
    if (!activeReminder) return;
    const sid = activeReminder.sessionId;
    setReminders((prev) => {
      const next = prev.map((r) => (r.sessionId === sid ? stopReminder(r, "navigated") : r));
      saveStoredReminders(next);
      return next;
    });
    router.push(`/navigate?session=${sid}`);
  };

  const handleReminderGoogleMaps = () => {
    if (!activeReminder) return;
    const sid = activeReminder.sessionId;
    setReminders((prev) => {
      const next = prev.map((r) => (r.sessionId === sid ? stopReminder(r, "google_maps") : r));
      saveStoredReminders(next);
      return next;
    });
  };

  const handleReminderSnooze = () => {
    if (!activeReminder) return;
    const now = Date.now();
    const sid = activeReminder.sessionId;
    setReminders((prev) => {
      const next = prev.map((r) => (r.sessionId === sid ? snoozeReminder(r, now) : r));
      saveStoredReminders(next, now);
      return next;
    });
    setNowMs(now);
  };

  const handleReminderDismiss = () => {
    if (!activeReminder) return;
    const sid = activeReminder.sessionId;
    setReminders((prev) => {
      const next = prev.map((r) => (r.sessionId === sid ? stopReminder(r, "dismissed") : r));
      saveStoredReminders(next);
      return next;
    });
  };

  return (
    <>
      {accepted && (
        <AcceptedModal
          payload={accepted}
          onNavigate={handleAcceptedNavigate}
          onGoogleMaps={handleAcceptedGoogleMaps}
          onLater={handleAcceptedLater}
        />
      )}

      {activeReminder && (
        <div className="pt-safe pointer-events-none fixed inset-x-3 top-3 z-40 md:left-60 md:right-4">
          <SmartDepartureBanner
            reminder={activeReminder}
            nowMs={nowMs}
            onNavigate={handleReminderNavigate}
            onGoogleMaps={handleReminderGoogleMaps}
            onSnooze={handleReminderSnooze}
            onDismiss={handleReminderDismiss}
          />
        </div>
      )}
    </>
  );
}
