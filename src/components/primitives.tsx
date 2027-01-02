"use client";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tabs from "@radix-ui/react-tabs";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

export const Skeleton = ({ className }: { className?: string }) => (
  <div aria-hidden className={cn("rm-skeleton", className)} />
);

type Overlay = { trigger: React.ReactNode; title: string; children: React.ReactNode };
const panel = "fixed z-50 rm-hud-panel rm-hud-brackets p-4";

export function Modal({ trigger, title, children }: Overlay) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="rm-overlay fixed inset-0 z-50 bg-obsidian/80 backdrop-blur-xs" />
        <Dialog.Content
          className={cn(
            panel,
            "rm-modal left-1/2 top-1/2 w-[92vw] max-w-md -translate-x-1/2 -translate-y-1/2 border-t-2 border-t-signal",
          )}
        >
          <div className="flex items-start justify-between gap-3 border-b border-line pb-2.5">
            <Dialog.Title className="font-display text-2xl tracking-[0.06em] text-bone">{title}</Dialog.Title>
            <Dialog.Close
              aria-label="Tutup"
              className="rm-press flex min-h-9 min-w-9 cursor-pointer items-center justify-center border border-line bg-obsidian text-ash hover:border-signal hover:text-bone"
            >
              <X size={16} aria-hidden />
            </Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">{title}</Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Bottom sheet on phones, side panel on desktop. */
export function Sheet({ trigger, title, children }: Overlay) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="rm-overlay fixed inset-0 z-50 bg-obsidian/70 backdrop-blur-xs" />
        <Dialog.Content
          className={cn(
            panel,
            "rm-drawer pb-safe inset-x-0 bottom-0 max-h-[82dvh] overflow-y-auto overscroll-contain border-t-2 border-t-signal md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-96 md:border-l-2 md:border-t-0 md:border-l-signal",
          )}
        >
          <div className="mx-auto mb-3 flex w-14 flex-col items-center gap-0.5 md:hidden" aria-hidden>
            <span className="h-0.5 w-12 bg-signal/80" />
            <span className="h-0.5 w-8 bg-line" />
          </div>
          <div className="flex items-start justify-between gap-3 border-b border-line pb-2.5">
            <Dialog.Title className="font-display text-2xl tracking-[0.06em] text-bone">{title}</Dialog.Title>
            <Dialog.Close
              aria-label="Tutup"
              className="rm-press flex min-h-9 min-w-9 cursor-pointer items-center justify-center border border-line bg-obsidian text-ash hover:border-signal hover:text-bone"
            >
              <X size={16} aria-hidden />
            </Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">{title}</Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function TabSet({ tabs }: { tabs: { id: string; label: string; content: React.ReactNode }[] }) {
  return (
    <Tabs.Root defaultValue={tabs[0]?.id}>
      <Tabs.List className="no-scrollbar flex overflow-x-auto border-b border-line bg-obsidian/40">
        {tabs.map((t) => (
          <Tabs.Trigger
            key={t.id}
            value={t.id}
            className="rm-press min-h-11 shrink-0 cursor-pointer border-b-2 border-transparent px-4 font-mono text-xs uppercase tracking-[0.16em] text-ash hover:text-bone data-[state=active]:border-signal data-[state=active]:bg-graphite/60 data-[state=active]:text-signal"
          >
            {t.label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {tabs.map((t) => (
        <Tabs.Content key={t.id} value={t.id} className="rm-screen-enter py-4">
          {t.content}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
