import { cn } from "@/lib/cn";
export const TechLabel = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <span className={cn("font-mono text-[11px] uppercase tracking-widest text-ash", className)}>{children}</span>
);
export const PlaceholderTag = ({ label }: { label: string }) => (
  <span className="border border-signal px-1.5 py-0.5 font-mono text-[10px] tracking-widest text-signal">{label}</span>
);
export const StatusPill = ({ children }: { children: React.ReactNode }) => (
  <span className="border border-acid px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest text-acid">{children}</span>
);
export const VerificationBadge = ({ label }: { label: string }) => (
  <span className="border border-line px-1.5 py-0.5 font-mono text-[10px] tracking-widest text-ash">{label}</span>
);
export const DataRow = ({ k, v }: { k: string; v: string }) => (
  <div className="flex items-baseline justify-between gap-4 border-b border-line py-2.5">
    <TechLabel className="shrink-0">{k}</TechLabel>
    <span className="text-right font-mono text-sm tabular-nums text-bone break-words">{v}</span>
  </div>
);
export const SectionHeader = ({ children }: { children: React.ReactNode }) => (
  <h1 className="font-display text-4xl leading-none tracking-wide">{children}</h1>
);
export const Button = ({ className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button
    className={cn(
      "rm-press min-h-11 cursor-pointer select-none border border-signal bg-signal px-4 font-display text-lg tracking-wide text-obsidian hover:bg-signal/90 disabled:cursor-not-allowed disabled:opacity-40",
      className,
    )}
    {...p}
  />
);
export const Field = ({ label, ...p }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <label className="block">
    <TechLabel>{label}</TechLabel>
    <input
      className="mt-1.5 min-h-11 w-full border border-line bg-graphite px-3 text-sm text-bone transition-colors placeholder:text-ash/70 focus:border-signal focus:outline-none"
      {...p}
    />
  </label>
);
export const EmptyState = ({ title, hint }: { title: string; hint: string }) => (
  <div className="border border-dashed border-line bg-graphite/40 p-8 text-center">
    <p className="font-display text-2xl tracking-wide">{title}</p>
    <p className="mt-2 text-sm text-ash">{hint}</p>
  </div>
);
