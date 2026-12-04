"use client";
import Link from "next/link";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { linkRoute, unlinkRoute } from "./routeActions";
import type { SessionFormState } from "./actions";
import type { RoutePolicy } from "./lifecycle";
import type { RouteRef } from "./routeLink";
const btn = "inline-flex min-h-11 items-center justify-center border px-4 font-display text-lg tracking-wide disabled:opacity-40";

/** Shown only for categories that may have a route (convoy: required, community event: optional). Reuses the route library and the existing RPCs. */
export function RouteSection({ sessionId, policy, canEdit, linked, available, failed }: {
  sessionId: string; policy: Exclude<RoutePolicy, "prohibited">; canEdit: boolean; linked: RouteRef | null; available: RouteRef[]; failed?: boolean;
}) {
  const t = useTranslations(); const r = useTranslations("sessions.route");
  const [linkState, linkAction, linking] = useActionState(linkRoute, {} as SessionFormState);
  const [unlinkState, unlinkAction, unlinking] = useActionState(unlinkRoute, {} as SessionFormState);
  const error = linkState.error ?? unlinkState.error;
  return (
    <section aria-label={r("title")} className="space-y-2">
      <h2 className="font-display text-2xl">{r("title")}</h2>
      <p className="text-xs text-ash">{policy === "required" ? r("requiredHint") : r("optionalHint")}</p>
      {failed && <p role="alert" className="border border-signal p-3 text-sm">{t("auth.generic")}</p>}
      {error && <p role="alert" className="border border-signal p-3 text-sm">{t(error)}</p>}
      {linked ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-line p-3">
          <span className="break-words text-sm">{linked.title}</span>
          <div className="flex flex-wrap gap-2">
            <Link href={`/routes/${linked.id}`} className={cn(btn, "border-line text-bone")}>{r("view")}</Link>
            {canEdit && (
              <form action={unlinkAction}>
                <input type="hidden" name="sessionId" value={sessionId} /><input type="hidden" name="routeId" value={linked.id} />
                <button type="submit" disabled={unlinking} className={cn(btn, "border-signal text-signal")}>{unlinking ? r("working") : r("unlink")}</button>
              </form>
            )}
          </div>
        </div>
      ) : (
        <p className="text-sm text-ash">{r("none")}</p>
      )}
      {!linked && canEdit && (available.length > 0 ? (
        <form action={linkAction} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="sessionId" value={sessionId} />
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">{r("choose")}
            <select name="routeId" required defaultValue="" className="min-h-11 border border-line bg-graphite px-2 text-bone">
              <option value="" disabled>{r("choose")}</option>
              {available.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
            </select>
          </label>
          <button type="submit" disabled={linking} className={cn(btn, "border-signal bg-signal text-obsidian")}>{linking ? r("working") : r("link")}</button>
        </form>
      ) : (
        <p className="text-sm text-ash">{r("noRoutes")}</p>
      ))}
      {!linked && canEdit && <Link href="/routes/new" className="inline-block min-h-11 py-2 text-sm text-signal underline">{r("create")}</Link>}
      {!canEdit && <p className="text-xs text-ash">{r("locked")}</p>}
      <p className="text-xs text-ash">{r("privateNote")}</p>
    </section>
  );
}
