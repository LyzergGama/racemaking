import { cn } from "@/lib/cn";

export const TechLabel = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <span className={cn("font-mono text-[11px] uppercase tracking-[0.16em] text-ash", className)}>{children}</span>
);

export const PlaceholderTag = ({ label }: { label: string }) => (
  <span className="inline-flex items-center gap-1.5 border border-signal/80 bg-signal/10 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-widest text-signal">
    <span className="h-1.5 w-1.5 bg-signal" aria-hidden />
    {label}
  </span>
);

export const StatusPill = ({ children }: { children: React.ReactNode }) => (
  <span className="inline-flex items-center gap-1.5 border border-acid/85 bg-acid/10 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-widest text-acid">
    <span className="rm-status-pulse h-1.5 w-1.5 bg-acid" aria-hidden />
    {children}
  </span>
);

export const VerificationBadge = ({ label }: { label: string }) => (
  <span className="inline-flex items-center border border-line bg-obsidian/80 px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-ash">
    {label}
  </span>
);

export const DataRow = ({ k, v }: { k: string; v: string }) => (
  <div className="flex items-baseline justify-between gap-4 border-b border-line/80 py-2.5">
    <TechLabel className="shrink-0">{k}</TechLabel>
    <span className="break-words text-right font-mono text-sm tabular-nums text-bone">{v}</span>
  </div>
);

export const SectionHeader = ({ children }: { children: React.ReactNode }) => (
  <h1 className="flex items-center gap-2.5 font-display text-4xl leading-none tracking-[0.06em] text-bone">
    <span className="h-7 w-1 shrink-0 bg-signal rm-glow-signal" aria-hidden />
    <span>{children}</span>
  </h1>
);

export const Button = ({ className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button
    className={cn(
      "rm-press rm-chamfer-sm min-h-11 cursor-pointer select-none border border-signal bg-signal px-5 font-display text-lg tracking-[0.08em] text-obsidian hover:bg-signal/90 hover:rm-glow-signal disabled:cursor-not-allowed disabled:opacity-40",
      className,
    )}
    {...p}
  />
);

export const Field = ({ label, ...p }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <label className="block">
    <TechLabel>{label}</TechLabel>
    <input
      className="mt-1.5 min-h-11 w-full border border-line bg-obsidian/90 px-3 text-sm text-bone transition-colors placeholder:text-ash/75 focus:border-signal focus:bg-obsidian focus:outline-none"
      {...p}
    />
  </label>
);

export const EmptyState = ({ title, hint }: { title: string; hint: string }) => (
  <div className="rm-hud-brackets border border-dashed border-line bg-graphite/60 p-8 text-center">
    <p className="font-display text-2xl tracking-[0.06em] text-bone">{title}</p>
    <p className="mt-2 font-mono text-xs leading-relaxed text-ash">{hint}</p>
  </div>
);
