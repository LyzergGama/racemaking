"use client";
import { useActionState, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { leaveSession, requestToJoin, withdrawJoinRequest, type JoinActionState } from "./actions";

export const btn = "inline-flex min-h-11 items-center justify-center border px-4 font-display text-lg tracking-wide disabled:opacity-40";
type Action = (p: JoinActionState, fd: FormData) => Promise<JoinActionState>;
const none: JoinActionState = {};

/** Runs a server action and tells the parent when it succeeded, so a client-loaded state can reload. No effect needed: the wrapper sees the result. */
function useJoinAction(action: Action, onChanged?: () => void) {
  return useActionState<JoinActionState, FormData>(async (prev, fd) => {
    const r = await action(prev, fd);
    if (r.ok) onChanged?.();
    return r;
  }, none);
}

/** A destructive or hard-to-reverse step behind a confirmation dialog. `fields` are the hidden form values the action reads. */
export function ConfirmAction({ trigger, triggerClass, title, body, confirm, fields, action, onChanged }: {
  trigger: string; triggerClass: string; title: string; body: string; confirm: string; fields: Record<string, string>; action: Action; onChanged?: () => void;
}) {
  const t = useTranslations(); const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useJoinAction(action, onChanged);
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
            {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <Dialog.Close asChild><button type="button" className={cn(btn, "border-line text-bone")}>{t("participation.dismiss")}</button></Dialog.Close>
            <button type="submit" disabled={pending} className={cn(btn, triggerClass, "bg-transparent")}>{pending ? t("participation.working") : confirm}</button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Rider: Request to Join. Rendered only when the model says a request is possible; the database refuses everything else. */
export function RequestJoinButton({ sessionId, onChanged }: { sessionId: string; onChanged?: () => void }) {
  const t = useTranslations(); const [state, formAction, pending] = useJoinAction(requestToJoin, onChanged);
  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="sessionId" value={sessionId} />
      {state.error && <p role="alert" className="border border-signal p-3 text-sm">{t(state.error)}</p>}
      <button type="submit" disabled={pending} className={cn(btn, "w-full border-signal bg-signal text-obsidian")}>{pending ? t("participation.working") : t("participation.rider.request")}</button>
    </form>
  );
}

export function WithdrawButton({ requestId, sessionId, onChanged }: { requestId: string; sessionId: string; onChanged?: () => void }) {
  const t = useTranslations("participation.rider");
  return <ConfirmAction action={withdrawJoinRequest} onChanged={onChanged} fields={{ requestId, sessionId }} trigger={t("withdraw")} triggerClass="border-line text-bone" title={t("withdrawTitle")} body={t("withdrawBody")} confirm={t("withdrawConfirm")} />;
}
export function LeaveButton({ sessionId, onChanged }: { sessionId: string; onChanged?: () => void }) {
  const t = useTranslations("participation.rider");
  return <ConfirmAction action={leaveSession} onChanged={onChanged} fields={{ sessionId }} trigger={t("leave")} triggerClass="border-signal text-signal" title={t("leaveTitle")} body={t("leaveBody")} confirm={t("leaveConfirm")} />;
}
