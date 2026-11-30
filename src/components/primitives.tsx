"use client";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tabs from "@radix-ui/react-tabs";
import { cn } from "@/lib/cn";
export const Skeleton = ({ className }: { className?: string }) => (
  <div aria-hidden className={cn("animate-pulse bg-line", className)} />
);
type Overlay = { trigger: React.ReactNode; title: string; children: React.ReactNode };
const panel = "fixed border-line bg-graphite p-4";
export function Modal({ trigger, title, children }: Overlay) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-obsidian/80" />
        <Dialog.Content className={cn(panel, "left-1/2 top-1/2 w-[90vw] max-w-md -translate-x-1/2 -translate-y-1/2 border")}>
          <Dialog.Title className="font-display text-2xl">{title}</Dialog.Title>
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
        <Dialog.Overlay className="fixed inset-0 bg-obsidian/60" />
        <Dialog.Content className={cn(panel, "inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto border-t md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-96 md:border-l md:border-t-0")}>
          <Dialog.Title className="font-display text-2xl">{title}</Dialog.Title>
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
      <Tabs.List className="flex border-b border-line">
        {tabs.map((t) => (
          <Tabs.Trigger key={t.id} value={t.id} className="min-h-11 px-4 font-mono text-xs uppercase tracking-widest text-ash data-[state=active]:border-b-2 data-[state=active]:border-signal data-[state=active]:text-bone">{t.label}</Tabs.Trigger>
        ))}
      </Tabs.List>
      {tabs.map((t) => <Tabs.Content key={t.id} value={t.id} className="py-4">{t.content}</Tabs.Content>)}
    </Tabs.Root>
  );
}
