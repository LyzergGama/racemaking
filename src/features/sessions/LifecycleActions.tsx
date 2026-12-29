"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { cancelSession, completeSession, deleteDraft, publishSession, type SessionFormState } from "./actions";
import { canCancel, canComplete, canDelete, canPublish, editScope, type SessionStatus } from "./lifecycle";
const btn = "inline-flex min-h-11 items-center justify-center border px-4 font-display text-lg tracking-wide disabled:opacity-40";

function Confirm({ id, trigger, triggerClass, confirmClass, title, body, confirm, action }: {
  id: string; trigger: string; triggerClass: string; confirmClass?: string; title: string; body: string; confirm: string; action: (p: SessionFormState, fd: FormData) => Promise<SessionFormState>;
}) {
  const t = useTranslations(); const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(action, {} as SessionFormState);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild><button type="button" className={cn(btn, triggerClass)}>{trigger}</button></Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-obsidian/80" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[90vw] max-w-md -translate-x-1/2 -translate-y-1/2 border border-line bg-graphite p-4">
          <Dialog.Title className="font-display text-2xl">{title}</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-ash">{body}</Dialog.Description>
          {state.error && <p role="alert" className="mt-3 border border-signal p-3 text-sm">{t(state.error)}</p>}
          <form action={formAction} className="mt-4 flex flex-wrap justify-end gap-2">
            <input type="hidden" name="id" value={id} />
            <Dialog.Close asChild><button type="button" className={cn(btn, "border-line text-bone")}>{t("sessions.act.dismiss")}</button></Dialog.Close>
            <button type="submit" disabled={pending} className={cn(btn, confirmClass ?? cn(triggerClass, "bg-transparent"))}>{pending ? t("sessions.act.working") : confirm}</button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Only the controls the lifecycle state permits are rendered; the database re-checks every one of them. */
export function LifecycleActions({ id, status, routeBlocked = false }: { id: string; status: SessionStatus; routeBlocked?: boolean }) {
  const t = useTranslations("sessions.act");
  const scope = editScope(status);
  if (!canPublish(status) && !canComplete(status) && !canCancel(status) && scope === "none" && !canDelete(status)) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {canPublish(status) && routeBlocked && <button type="button" disabled aria-describedby="route-block-hint" className={cn(btn, "border-signal bg-signal text-obsidian")}>{t("publish")}</button>}
      {canPublish(status) && !routeBlocked && <Confirm id={id} action={publishSession} trigger={t("publish")} triggerClass="border-signal bg-signal text-obsidian" confirmClass="border-signal bg-transparent text-signal" title={t("publishTitle")} body={t("publishBody")} confirm={t("publishConfirm")} />}
      {canComplete(status) && <Confirm id={id} action={completeSession} trigger={t("complete")} triggerClass="border-acid bg-acid text-obsidian" confirmClass="border-acid bg-transparent text-acid" title={t("completeTitle")} body={t("completeBody")} confirm={t("completeConfirm")} />}
      {scope !== "none" && <Link href={`/sessions/${id}/edit`} className={cn(btn, "border-line text-bone")}>{t("edit")}</Link>}
      {canCancel(status) && <Confirm id={id} action={cancelSession} trigger={t("cancel")} triggerClass="border-signal text-signal" title={t("cancelTitle")} body={t("cancelBody")} confirm={t("cancelConfirm")} />}
      {canDelete(status) && <Confirm id={id} action={deleteDraft} trigger={t("delete")} triggerClass="border-line text-ash" title={t("deleteTitle")} body={t("deleteBody")} confirm={t("deleteConfirm")} />}
    </div>
  );
}
