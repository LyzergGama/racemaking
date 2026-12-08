"use client";
import { useActionState, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { AreaField, SelectField, TextField } from "@/features/sessions/controls";
import { addGeoLink, removeGeoLink, setGeoLifecycle, setGeoVerification, type GeoFormState } from "./geometry-actions";
import { LINK_KINDS, VERIFICATIONS, canApprove, isEditable, nextStatuses, reasonRequired, type VenueLifecycle, type VenueVerification } from "./model";
import type { VenueLink } from "./queries";
import type { GeometryAuditEntry } from "./geometry-queries";
import { formatInZone } from "@/lib/time/zones";
const btn = "inline-flex min-h-11 items-center justify-center border px-4 font-display text-lg tracking-wide disabled:opacity-40";
export type Subject = "boundary" | "track";
const hasKey = (t: (k: string) => string, has: (k: string) => boolean, key?: string) => (key && has(key) ? t(key) : t("auth.generic"));

/** Geometry content (drawing, gates, direction) is editable only while DRAFT or REJECTED; the database enforces it too. */
export const geometryEditable = (s: VenueLifecycle) => s === "draft" || s === "rejected";

/** What still blocks review/approval, as computed by the database. Approval is disabled while any approval blocker remains. */
export function Blockers({ review, approval, lifecycle }: { review: string[]; approval: string[]; lifecycle: VenueLifecycle }) {
  const t = useTranslations("admin.venues.geo.blockers");
  if (lifecycle === "archived") return null;
  const list = (items: string[]) => items.length === 0 ? <p className="text-xs text-acid">{t("ok")}</p> : <ul className="list-disc space-y-1 pl-5 text-xs">{items.map((x) => <li key={x} className="break-words">{x}</li>)}</ul>;
  return (
    <div className="space-y-2 border border-line p-3">
      <h3 className="font-mono text-[11px] uppercase tracking-widest text-ash">{t("title")}</h3>
      <div><p className="text-xs text-ash">{t("review")}</p>{list(review)}</div>
      <div><p className="text-xs text-ash">{t("approval")}</p>{list(approval)}</div>
      <p className="text-[11px] text-ash">{t("hint")}</p>
    </div>
  );
}

function Transition({ subject, id, venueId, to, blocked }: { subject: Subject; id: string; venueId: string; to: VenueLifecycle; blocked: boolean }) {
  const t = useTranslations(); const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(setGeoLifecycle, {} as GeoFormState);
  const needReason = reasonRequired(to);
  const tone = to === "approved" ? "border-acid text-acid" : needReason ? "border-signal text-signal" : "border-line text-bone";
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild><button type="button" disabled={blocked} className={cn(btn, tone)}>{t(`admin.venues.act.to.${to}`)}</button></Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-obsidian/80" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[90vw] max-w-md -translate-x-1/2 -translate-y-1/2 border border-line bg-graphite p-4">
          <Dialog.Title className="font-display text-2xl">{t(`admin.venues.geo.act.title.${subject}.${to}`)}</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-ash">{t(`admin.venues.geo.act.body.${subject}.${to}`)}</Dialog.Description>
          {state.error && <p role="alert" className="mt-3 border border-signal p-3 text-sm">{hasKey(t, t.has, state.error)}</p>}
          {state.detail && <p className="mt-1 break-words font-mono text-[11px] text-ash">{state.detail}</p>}
          <form action={action} className="mt-4 space-y-3">
            <input type="hidden" name="subject" value={subject} /><input type="hidden" name="id" value={id} /><input type="hidden" name="venueId" value={venueId} /><input type="hidden" name="to" value={to} />
            <AreaField id="note" label={`${t("admin.venues.act.reason")}${needReason ? " *" : ""}`} required={needReason} maxLength={500} />
            <div className="flex flex-wrap justify-end gap-2">
              <Dialog.Close asChild><button type="button" className={cn(btn, "border-line text-bone")}>{t("admin.venues.act.dismiss")}</button></Dialog.Close>
              <button type="submit" disabled={pending} className={cn(btn, tone, "bg-transparent")}>{pending ? t("admin.venues.act.working") : t("admin.venues.act.confirm")}</button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Only transitions the shared state machine allows are shown. Approve is disabled while the database still lists approval blockers. */
export function GeoLifecycleActions({ subject, id, venueId, lifecycle, approvalBlockers }: { subject: Subject; id: string; venueId: string; lifecycle: VenueLifecycle; approvalBlockers: string[] }) {
  const t = useTranslations("admin.venues.geo.act");
  const next = nextStatuses(lifecycle);
  const blocked = approvalBlockers.length > 0;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">{next.map((to) => <Transition key={to} subject={subject} id={id} venueId={venueId} to={to} blocked={to === "approved" && blocked} />)}</div>
      {next.includes("approved") && blocked && <p role="note" className="text-xs text-signal">{t("approveBlocked")}</p>}
    </div>
  );
}

export function GeoVerificationPanel({ subject, id, venueId, lifecycle, verification, sourceCount }: { subject: Subject; id: string; venueId: string; lifecycle: VenueLifecycle; verification: VenueVerification; sourceCount: number }) {
  const t = useTranslations(); const v = useTranslations("admin.venues.verify"); const g = useTranslations("admin.venues.geo.verify");
  const [state, action, pending] = useActionState(setGeoVerification, {} as GeoFormState);
  if (!isEditable(lifecycle)) return null;
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="subject" value={subject} /><input type="hidden" name="id" value={id} /><input type="hidden" name="venueId" value={venueId} />
      {state.error && <p role="alert" className="border border-signal p-3 text-sm">{hasKey(t, t.has, state.error)}</p>}
      <SelectField id="level" label={v("level")} defaultValue={verification} disabled={lifecycle === "approved"}>{VERIFICATIONS.map((x) => <option key={x} value={x}>{t(`admin.venues.verification.${x}`)}</option>)}</SelectField>
      <TextField id="note" label={v("note")} maxLength={500} />
      {sourceCount === 0 && <p className="text-xs text-ash">{g("needSource")}</p>}
      {lifecycle === "approved" && <p className="text-xs text-ash">{g("approvedLock")}</p>}
      {verification !== "verified" && canApprove("verified") && <p className="text-[11px] text-ash">{g("needSource")}</p>}
      <button type="submit" disabled={pending || lifecycle === "approved"} className={cn(btn, "border-line text-bone")}>{pending ? t("admin.venues.act.working") : v("save")}</button>
    </form>
  );
}

function RemoveLink({ subject, id, venueId, link }: { subject: Subject; id: string; venueId: string; link: VenueLink }) {
  const t = useTranslations(); const [state, action, pending] = useActionState(removeGeoLink, {} as GeoFormState);
  return (
    <form action={action} className="shrink-0">
      <input type="hidden" name="subject" value={subject} /><input type="hidden" name="id" value={id} /><input type="hidden" name="venueId" value={venueId} /><input type="hidden" name="linkId" value={link.id} />
      <button type="submit" disabled={pending} className="min-h-11 px-2 text-sm text-signal underline">{t("admin.venues.links.remove")}</button>
      {state.error && <p role="alert" className="text-xs text-signal">{hasKey(t, t.has, state.error)}</p>}
    </form>
  );
}

export function GeoLinksPanel({ subject, id, venueId, lifecycle, links }: { subject: Subject; id: string; venueId: string; lifecycle: VenueLifecycle; links: VenueLink[] }) {
  const t = useTranslations(); const l = useTranslations("admin.venues.links");
  const [state, action, pending] = useActionState(addGeoLink, {} as GeoFormState);
  const editable = isEditable(lifecycle);
  const err = (field: string) => (state.error && state.field === field ? hasKey(t, t.has, state.error) : undefined);
  return (
    <div className="space-y-3">
      {links.length === 0 ? <p className="text-sm text-ash">{l("none")}</p> : (
        <ul className="space-y-2">{links.map((k) => (
          <li key={k.id} className="flex items-start justify-between gap-2 border border-line p-3">
            <div className="min-w-0">
              <p className="font-mono text-[11px] uppercase tracking-widest text-ash">{t(`admin.venues.linkKind.${k.kind}`)}</p>
              <a href={k.url} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-sm text-signal underline">{k.label ?? k.url}</a>
              {k.label && <p className="break-all text-xs text-ash">{k.url}</p>}
              {k.note && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-ash">{k.note}</p>}
            </div>
            {editable && <RemoveLink subject={subject} id={id} venueId={venueId} link={k} />}
          </li>))}</ul>
      )}
      {editable && (
        <form action={action} className="space-y-3 border-t border-line pt-3">
          <input type="hidden" name="subject" value={subject} /><input type="hidden" name="id" value={id} /><input type="hidden" name="venueId" value={venueId} />
          {state.error && !state.field && <p role="alert" className="border border-signal p-3 text-sm">{hasKey(t, t.has, state.error)}</p>}
          <SelectField id="kind" label={l("kind")} defaultValue="verification_source" error={err("kind")}>{LINK_KINDS.map((x) => <option key={x} value={x}>{t(`admin.venues.linkKind.${x}`)}</option>)}</SelectField>
          <TextField id="url" label={l("url")} type="url" inputMode="url" required error={err("url")} />
          <TextField id="label" label={l("label")} maxLength={120} error={err("label")} />
          <TextField id="note" label={l("note")} maxLength={500} error={err("note")} />
          <button type="submit" disabled={pending} className={cn(btn, "border-signal text-signal")}>{pending ? t("admin.venues.act.working") : l("add")}</button>
        </form>
      )}
    </div>
  );
}

/** Audit history for boundary and track configurations (read-only). `trackNames` labels track rows. */
export function GeoAuditList({ entries, trackNames }: { entries: GeometryAuditEntry[]; trackNames: Record<string, string> }) {
  const t = useTranslations("admin.venues");
  if (entries.length === 0) return <p className="text-sm text-ash">{t("geo.audit.none")}</p>;
  return (
    <ol className="space-y-2">{entries.map((a) => (
      <li key={a.id} className="border border-line p-3 text-sm">
        <p className="font-mono text-[11px] uppercase tracking-widest text-ash">{formatInZone(a.created_at, "WIB")} · {a.actor ?? t("audit.system")}</p>
        <p className="mt-1"><span className="font-mono text-[11px] uppercase tracking-widest text-ash">{a.subject === "boundary" ? t("geo.audit.boundary") : `${t("geo.audit.track")}: ${(a.track_configuration_id && trackNames[a.track_configuration_id]) || "—"}`}</span>{" · "}{t(`audit.action.${a.action}`)}
          {a.from_lifecycle !== a.to_lifecycle && a.from_lifecycle && a.to_lifecycle ? ` · ${t(`lifecycle.${a.from_lifecycle}`)} → ${t(`lifecycle.${a.to_lifecycle}`)}` : ""}
          {a.from_verification !== a.to_verification && a.from_verification && a.to_verification ? ` · ${t(`verification.${a.from_verification}`)} → ${t(`verification.${a.to_verification}`)}` : ""}</p>
        {a.note && <p className="mt-1 whitespace-pre-wrap break-words text-ash">{a.note}</p>}
        {Object.keys(a.changes).length > 0 && <p className="mt-1 break-words font-mono text-[11px] text-ash">{t("audit.fields")}: {Object.keys(a.changes).join(", ")}</p>}
      </li>))}</ol>
  );
}
