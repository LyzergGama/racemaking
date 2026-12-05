"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { AreaField, SelectField, TextField } from "@/features/sessions/controls";
import { addLink, removeLink, setLifecycle, setVerification, type VenueFormState } from "./actions";
import { LINK_KINDS, VERIFICATIONS, canApprove, isEditable, nextStatuses, reasonRequired, type VenueLifecycle, type VenueVerification } from "./model";
import type { VenueLink } from "./queries";
const btn = "inline-flex min-h-11 items-center justify-center border px-4 font-display text-lg tracking-wide disabled:opacity-40";
const msg = (t: (k: string) => string, has: (k: string) => boolean, key?: string) => (key && has(key) ? t(key) : t("auth.generic"));

function LifecycleButton({ id, to, blocked }: { id: string; to: VenueLifecycle; blocked: boolean }) {
  const t = useTranslations(); const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(setLifecycle, {} as VenueFormState);
  const needReason = reasonRequired(to);
  const tone = to === "approved" ? "border-acid text-acid" : to === "rejected" || to === "suspended" || to === "archived" ? "border-signal text-signal" : "border-line text-bone";
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild><button type="button" disabled={blocked} aria-describedby={blocked ? "approve-blocked" : undefined} className={cn(btn, tone)}>{t(`admin.venues.act.to.${to}`)}</button></Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-obsidian/80" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[90vw] max-w-md -translate-x-1/2 -translate-y-1/2 border border-line bg-graphite p-4">
          <Dialog.Title className="font-display text-2xl">{t(`admin.venues.act.title.${to}`)}</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-ash">{t(`admin.venues.act.body.${to}`)}</Dialog.Description>
          {state.error && <p role="alert" className="mt-3 border border-signal p-3 text-sm">{msg(t, t.has, state.error)}</p>}
          <form action={action} className="mt-4 space-y-3">
            <input type="hidden" name="id" value={id} /><input type="hidden" name="to" value={to} />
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

/** Only transitions the state machine allows are rendered; the database re-checks each one. Approve is disabled until the venue is VERIFIED. */
export function LifecycleActions({ id, lifecycle, verification }: { id: string; lifecycle: VenueLifecycle; verification: VenueVerification }) {
  const t = useTranslations("admin.venues.act");
  const next = nextStatuses(lifecycle);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {isEditable(lifecycle) && <Link href={`/admin/venues/${id}/edit`} className={cn(btn, "border-line text-bone")}>{t("edit")}</Link>}
        {next.map((to) => <LifecycleButton key={to} id={id} to={to} blocked={to === "approved" && !canApprove(verification)} />)}
      </div>
      {next.includes("approved") && !canApprove(verification) && <p id="approve-blocked" role="note" className="text-xs text-signal">{t("approveBlocked")}</p>}
    </div>
  );
}

export function VerificationPanel({ id, lifecycle, verification, sourceCount }: { id: string; lifecycle: VenueLifecycle; verification: VenueVerification; sourceCount: number }) {
  const t = useTranslations(); const v = useTranslations("admin.venues.verify");
  const [state, action, pending] = useActionState(setVerification, {} as VenueFormState);
  if (!isEditable(lifecycle)) return null;
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      {state.error && <p role="alert" className="border border-signal p-3 text-sm">{msg(t, t.has, state.error)}</p>}
      <SelectField id="level" label={v("level")} defaultValue={verification} disabled={lifecycle === "approved"}>
        {VERIFICATIONS.map((x) => <option key={x} value={x}>{t(`admin.venues.verification.${x}`)}</option>)}
      </SelectField>
      <TextField id="note" label={v("note")} maxLength={500} />
      {sourceCount === 0 && <p className="text-xs text-ash">{v("needSource")}</p>}
      {lifecycle === "approved" && <p className="text-xs text-ash">{v("approvedLock")}</p>}
      <button type="submit" disabled={pending || lifecycle === "approved"} className={cn(btn, "border-line text-bone")}>{pending ? t("admin.venues.act.working") : v("save")}</button>
    </form>
  );
}

function RemoveLink({ id, link }: { id: string; link: VenueLink }) {
  const t = useTranslations(); const [state, action, pending] = useActionState(removeLink, {} as VenueFormState);
  return (
    <form action={action} className="shrink-0">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="linkId" value={link.id} />
      <button type="submit" disabled={pending} className="min-h-11 px-2 text-sm text-signal underline">{t("admin.venues.links.remove")}</button>
      {state.error && <p role="alert" className="text-xs text-signal">{msg(t, t.has, state.error)}</p>}
    </form>
  );
}

export function LinksPanel({ id, lifecycle, links }: { id: string; lifecycle: VenueLifecycle; links: VenueLink[] }) {
  const t = useTranslations(); const l = useTranslations("admin.venues.links");
  const [state, action, pending] = useActionState(addLink, {} as VenueFormState);
  const editable = isEditable(lifecycle);
  const err = (field: string) => (state.error && state.field === field ? msg(t, t.has, state.error) : undefined);
  return (
    <div className="space-y-3">
      {links.length === 0 ? <p className="text-sm text-ash">{l("none")}</p> : (
        <ul className="space-y-2">
          {links.map((k) => (
            <li key={k.id} className="flex items-start justify-between gap-2 border border-line p-3">
              <div className="min-w-0">
                <p className="font-mono text-[11px] uppercase tracking-widest text-ash">{t(`admin.venues.linkKind.${k.kind}`)}</p>
                <a href={k.url} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-sm text-signal underline">{k.label ?? k.url}</a>
                {k.label && <p className="break-all text-xs text-ash">{k.url}</p>}
                {k.note && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-ash">{k.note}</p>}
              </div>
              {editable && <RemoveLink id={id} link={k} />}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <form action={action} className="space-y-3 border-t border-line pt-3">
          <input type="hidden" name="id" value={id} />
          {state.error && !state.field && <p role="alert" className="border border-signal p-3 text-sm">{msg(t, t.has, state.error)}</p>}
          <SelectField id="kind" label={l("kind")} defaultValue="official" error={err("kind")}>{LINK_KINDS.map((x) => <option key={x} value={x}>{t(`admin.venues.linkKind.${x}`)}</option>)}</SelectField>
          <TextField id="url" label={l("url")} type="url" inputMode="url" required error={err("url")} />
          <TextField id="label" label={l("label")} maxLength={120} error={err("label")} />
          <TextField id="note" label={l("note")} maxLength={500} error={err("note")} />
          <button type="submit" disabled={pending} className={cn(btn, "border-signal text-signal")}>{pending ? t("admin.venues.act.working") : l("add")}</button>
        </form>
      )}
    </div>
  );
}
