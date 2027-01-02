"use client";
import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import {
  leaveSession,
  requestToJoin,
  updateMyParticipantVehicle,
  withdrawJoinRequest,
  type JoinActionState,
} from "./actions";
import type { RiderGarageVehicle } from "./useMyJoinRequests";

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

/**
 * Rider: Request to Join with mandatory Garage vehicle selection.
 * Automatically preselects the user's default compatible vehicle, lets them choose another registered vehicle,
 * and requires registering a vehicle in Garage if their Garage has no compatible vehicle.
 */
export function RequestJoinButton({
  sessionId,
  vehicles,
  requiredVehicleKind = null,
  onChanged,
}: {
  sessionId: string;
  vehicles?: RiderGarageVehicle[];
  requiredVehicleKind?: "car" | "motorcycle" | null;
  onChanged?: () => void;
}) {
  const t = useTranslations();
  const [state, formAction, pending] = useJoinAction(requestToJoin, onChanged);

  const eligible = useMemo(() => {
    if (!vehicles) return null;
    if (!requiredVehicleKind) return vehicles;
    return vehicles.filter((v) => v.kind === requiredVehicleKind);
  }, [vehicles, requiredVehicleKind]);

  const defaultVehicleId = useMemo(() => {
    if (!eligible || eligible.length === 0) return "";
    return eligible.find((v) => v.isDefault)?.id ?? eligible[0].id;
  }, [eligible]);

  const [pickedVehicleId, setPickedVehicleId] = useState<string>("");
  const effectiveVehicleId =
    eligible && eligible.some((v) => v.id === pickedVehicleId) ? pickedVehicleId : defaultVehicleId;

  if (eligible !== null && eligible.length === 0) {
    const hasAnyGarageVehicle = (vehicles?.length ?? 0) > 0;
    return (
      <div role="alert" className="space-y-2 border border-signal bg-obsidian p-3 text-xs">
        <p className="font-semibold text-signal">
          {hasAnyGarageVehicle
            ? t("participation.rider.noMatchingVehicle", {
                kind: requiredVehicleKind ? t(`discovery.vehicle.${requiredVehicleKind}`) : "",
              })
            : t("participation.rider.garageRequiredTitle")}
        </p>
        <p className="text-ash">{t("participation.rider.garageRequiredHint")}</p>
        <Link
          href="/profile/garage/new"
          className={cn(btn, "w-full border-acid bg-acid text-obsidian")}
        >
          {t("participation.rider.registerVehicleCta")}
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-2.5">
      <input type="hidden" name="sessionId" value={sessionId} />
      {eligible !== null && (
        <div className="space-y-1">
          <label
            htmlFor={`join-vehicle-${sessionId}`}
            className="block font-mono text-[11px] uppercase tracking-widest text-ash"
          >
            {t("participation.rider.vehicleSelectLabel")}
          </label>
          <select
            id={`join-vehicle-${sessionId}`}
            name="vehicleId"
            value={effectiveVehicleId}
            onChange={(e) => setPickedVehicleId(e.target.value)}
            required
            className="min-h-11 w-full border border-line bg-obsidian px-3 text-sm text-bone focus:border-signal focus:outline-none"
          >
            {eligible.map((v) => (
              <option key={v.id} value={v.id}>
                {v.make} {v.model} ({v.year})
                {v.isDefault ? ` — ${t("garage.defaultBadge")}` : ""}
              </option>
            ))}
          </select>
        </div>
      )}
      {state.error && <p role="alert" className="border border-signal p-3 text-sm">{t(state.error)}</p>}
      <button type="submit" disabled={pending} className={cn(btn, "w-full border-signal bg-signal text-obsidian")}>
        {pending ? t("participation.working") : t("participation.rider.request")}
      </button>
    </form>
  );
}

/** Active participant: switch THEIR OWN registered Garage vehicle for an active session. */
export function SwitchParticipantVehicleForm({
  sessionId,
  currentVehicleId,
  currentVehicleLabel,
  vehicles,
}: {
  sessionId: string;
  currentVehicleId: string | null;
  currentVehicleLabel: string | null;
  vehicles: RiderGarageVehicle[];
}) {
  const t = useTranslations();
  const [selected, setSelected] = useState(
    currentVehicleId ?? vehicles.find((v) => v.isDefault)?.id ?? vehicles[0]?.id ?? "",
  );
  const [state, formAction, pending] = useActionState<JoinActionState, FormData>(
    updateMyParticipantVehicle,
    none,
  );

  return (
    <section className="space-y-2 border border-line bg-graphite/60 p-4">
      <h2 className="font-display text-2xl">{t("participation.joined.myVehicleTitle")}</h2>
      {currentVehicleLabel && (
        <p className="font-mono text-xs text-acid">
          {t("participation.joined.currentVehicle", { label: currentVehicleLabel })}
        </p>
      )}
      {vehicles.length === 0 ? (
        <p className="text-xs text-ash">
          {t("participation.rider.garageRequiredHint")}{" "}
          <Link href="/profile/garage/new" className="text-signal underline">
            {t("participation.rider.registerVehicleCta")}
          </Link>
        </p>
      ) : (
        <form action={formAction} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="sessionId" value={sessionId} />
          <div className="min-w-[200px] flex-1 space-y-1">
            <label
              htmlFor={`switch-vehicle-${sessionId}`}
              className="block font-mono text-[11px] uppercase tracking-widest text-ash"
            >
              {t("participation.joined.switchVehicleLabel")}
            </label>
            <select
              id={`switch-vehicle-${sessionId}`}
              name="vehicleId"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="min-h-11 w-full border border-line bg-obsidian px-3 text-sm text-bone"
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.make} {v.model} ({v.year})
                  {v.isDefault ? ` — ${t("garage.defaultBadge")}` : ""}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={pending || !selected || selected === currentVehicleId}
            className={cn(btn, "border-acid bg-acid text-obsidian")}
          >
            {pending ? t("participation.working") : t("participation.joined.saveVehicle")}
          </button>
        </form>
      )}
      {state.error && <p role="alert" className="border border-signal p-2 text-xs text-signal">{t(state.error)}</p>}
      {state.ok && <p role="status" className="text-xs text-acid">{t("participation.joined.vehicleUpdated")}</p>}
    </section>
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
