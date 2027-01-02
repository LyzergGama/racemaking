"use client";

import { useActionState, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Clock,
  LayoutDashboard,
  Lock,
  Map as MapIcon,
  MessageSquare,
  Unlock,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { setRegistrationOpen, type JoinActionState } from "@/features/participation/actions";
import type { SessionCategory, SessionKind, SessionStatus } from "./lifecycle";
import { getSessionVisualIdentity } from "./visualIdentity";
import { CategoryChips, SessionStatusBadge } from "./StatusBadge";
import { cn } from "@/lib/cn";
import { formatInZone } from "@/lib/time/zones";

export type DashboardTab = "overview" | "requests" | "livemap" | "chat";

function RegistrationToggle({
  sessionId,
  status,
  registrationClosed,
  checkInOpen,
}: {
  sessionId: string;
  status: SessionStatus;
  registrationClosed: boolean;
  checkInOpen: boolean;
}) {
  const t = useTranslations();
  const [state, action, pending] = useActionState<JoinActionState, FormData>(setRegistrationOpen, {});
  const canToggle =
    !checkInOpen && (status === "published" || status === "open" || status === "full");

  if (!canToggle) return null;

  const isClosed = status === "published" || registrationClosed;
  const nextOpen = isClosed;

  return (
    <form action={action} className="inline-flex flex-col items-start gap-1">
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="open" value={nextOpen ? "true" : "false"} />
      <button
        type="submit"
        disabled={pending}
        data-testid="dashboard-registration-toggle"
        className={cn(
          "rm-press inline-flex min-h-11 cursor-pointer items-center gap-1.5 border px-3.5 font-mono text-xs font-semibold uppercase tracking-wider transition-colors disabled:opacity-50",
          nextOpen
            ? "border-acid bg-acid text-obsidian hover:opacity-95"
            : "border-signal/80 bg-graphite text-signal hover:border-signal",
        )}
      >
        {nextOpen ? <Unlock size={14} aria-hidden /> : <Lock size={14} aria-hidden />}
        <span>
          {pending
            ? t("participation.working")
            : nextOpen
              ? t("sessions.dashboard.openRegistration")
              : t("sessions.dashboard.closeRegistration")}
        </span>
      </button>
      {state.error && (
        <p role="alert" className="text-xs text-signal">
          {t.has(state.error) ? t(state.error) : t("auth.generic")}
        </p>
      )}
    </form>
  );
}

/**
 * Dedicated Phase 9 Organizer Session Management Dashboard shell.
 * Organizes session overview, pending join requests + participant roster, live participant map,
 * real-time session chat, and registration / lifecycle controls in one mobile-first command center.
 */
export function OrganizerDashboard({
  sessionId,
  title,
  category,
  sessionKind,
  paymentStatus,
  status,
  registrationClosed,
  checkInOpen,
  startsAt,
  capacity,
  activeCount,
  pendingCount,
  initialTab = "overview",
  lifecycleSlot,
  overviewSlot,
  requestsSlot,
  liveMapSlot,
  chatSlot,
  footerSlot,
}: {
  sessionId: string;
  title: string;
  category: SessionCategory;
  sessionKind?: SessionKind | null;
  paymentStatus?: "coming_soon" | null;
  status: SessionStatus;
  registrationClosed: boolean;
  checkInOpen: boolean;
  startsAt: string;
  capacity: number;
  activeCount: number;
  pendingCount: number;
  initialTab?: DashboardTab;
  lifecycleSlot: ReactNode;
  overviewSlot: ReactNode;
  requestsSlot: ReactNode;
  liveMapSlot: ReactNode;
  chatSlot: ReactNode;
  footerSlot?: ReactNode;
}) {
  const t = useTranslations("sessions");
  const [tab, setTab] = useState<DashboardTab>(initialTab);
  const visual = getSessionVisualIdentity(sessionKind ?? null, category);

  const tabs: { id: DashboardTab; label: string; Icon: typeof LayoutDashboard; badge?: number }[] = [
    { id: "overview", label: t("dashboard.tabOverview"), Icon: LayoutDashboard },
    {
      id: "requests",
      label: t("dashboard.tabRequests"),
      Icon: Users,
      badge: pendingCount > 0 ? pendingCount : undefined,
    },
    { id: "livemap", label: t("dashboard.tabLiveMap"), Icon: MapIcon },
    { id: "chat", label: t("dashboard.tabChat"), Icon: MessageSquare },
  ];

  const isRegistrationOpen =
    (status === "open" || status === "full") && !registrationClosed && !checkInOpen;

  return (
    <article
      data-testid="organizer-session-dashboard"
      className="mx-auto max-w-4xl space-y-5 p-4 md:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/sessions"
          className="rm-press inline-flex min-h-11 items-center gap-2 font-mono text-xs uppercase tracking-widest text-ash hover:text-bone"
        >
          <ArrowLeft size={16} aria-hidden />
          {t("back")}
        </Link>
        <span className="border border-line bg-graphite px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-acid">
          {t("dashboard.eyebrow")}
        </span>
      </div>

      {/* Retro Motorsport Session Command Header */}
      <header
        className="space-y-3 border border-line border-l-4 bg-graphite/80 p-4"
        style={{ borderLeftColor: visual.hex }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CategoryChips
            category={category}
            sessionKind={sessionKind}
            paymentStatus={paymentStatus}
          />
          <SessionStatusBadge status={status} registrationClosed={registrationClosed} />
        </div>

        <h1 className="break-words font-display text-4xl leading-none tracking-wide md:text-5xl">
          {title}
        </h1>

        {/* 4-cell KPI telemetry bar */}
        <dl className="grid grid-cols-2 gap-2 border-t border-line/80 pt-3 sm:grid-cols-4">
          <div className="border border-line/70 bg-obsidian/70 p-2.5">
            <dt className="font-mono text-[9px] uppercase tracking-widest text-ash">
              {t("dashboard.kpiRegistration")}
            </dt>
            <dd
              data-testid="dashboard-registration-state"
              className={cn(
                "mt-0.5 font-mono text-xs font-semibold uppercase",
                isRegistrationOpen ? "text-acid" : "text-ash",
              )}
            >
              {status === "draft"
                ? t("status.draft")
                : checkInOpen
                  ? t("availability.frozen")
                  : isRegistrationOpen
                    ? t("dashboard.regOpen")
                    : t("dashboard.regClosed")}
            </dd>
          </div>

          <div className="border border-line/70 bg-obsidian/70 p-2.5">
            <dt className="font-mono text-[9px] uppercase tracking-widest text-ash">
              {t("dashboard.kpiRoster")}
            </dt>
            <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-bone">
              {activeCount} / {capacity}
            </dd>
          </div>

          <div className="border border-line/70 bg-obsidian/70 p-2.5">
            <dt className="font-mono text-[9px] uppercase tracking-widest text-ash">
              {t("dashboard.kpiPending")}
            </dt>
            <dd
              className={cn(
                "mt-0.5 font-mono text-sm font-semibold tabular-nums",
                pendingCount > 0 ? "text-signal" : "text-bone",
              )}
            >
              {pendingCount}
            </dd>
          </div>

          <div className="border border-line/70 bg-obsidian/70 p-2.5">
            <dt className="font-mono text-[9px] uppercase tracking-widest text-ash">
              {t("detail.start")}
            </dt>
            <dd className="mt-0.5 flex items-center gap-1 truncate font-mono text-xs text-bone">
              <Clock size={11} className="shrink-0 text-ash" aria-hidden />
              <span className="truncate">{formatInZone(startsAt, "WIB")}</span>
            </dd>
          </div>
        </dl>
      </header>

      {/* Organizer Quick Controls: Open/Close Registration + Lifecycle (Edit / Publish / Complete / Cancel) */}
      <section
        aria-label={t("detail.actions")}
        className="space-y-2 border border-line bg-obsidian/80 p-3.5"
      >
        <div className="flex flex-wrap items-start gap-2">
          <RegistrationToggle
            sessionId={sessionId}
            status={status}
            registrationClosed={registrationClosed}
            checkInOpen={checkInOpen}
          />
          {lifecycleSlot}
        </div>
      </section>

      {/* Mobile-first horizontal scrollable Dashboard Tabs */}
      <nav aria-label={t("dashboard.tabsLabel")} className="border-b border-line">
        <div role="tablist" className="no-scrollbar flex gap-1 overflow-x-auto pb-2">
          {tabs.map(({ id, label, Icon, badge }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`dashboard-tab-${id}`}
                onClick={() => setTab(id)}
                className={cn(
                  "rm-press inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 border px-3.5 font-mono text-xs font-semibold uppercase tracking-wider transition-colors",
                  active
                    ? "border-signal bg-signal text-obsidian"
                    : "border-line bg-graphite text-ash hover:border-bone hover:text-bone",
                )}
              >
                <Icon size={14} aria-hidden />
                <span>{label}</span>
                {badge !== undefined && (
                  <span
                    className={cn(
                      "px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums",
                      active ? "bg-obsidian text-signal" : "bg-signal text-obsidian",
                    )}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Active Tab Panel */}
      <div role="tabpanel" className="space-y-5">
        {tab === "overview" && overviewSlot}
        {tab === "requests" && requestsSlot}
        {tab === "livemap" && liveMapSlot}
        {tab === "chat" && chatSlot}
      </div>

      {footerSlot}
    </article>
  );
}
