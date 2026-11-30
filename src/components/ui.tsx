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
  <div className="flex justify-between border-b border-line py-2"><TechLabel>{k}</TechLabel><span className="font-mono text-sm">{v}</span></div>
);
export const SectionHeader = ({ children }: { children: React.ReactNode }) => (
  <h1 className="font-display text-4xl tracking-wide">{children}</h1>
);
export const Button = ({ className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button className={cn("min-h-11 border border-signal bg-signal px-4 font-display text-lg tracking-wide text-obsidian disabled:opacity-40", className)} {...p} />
);
export const Field = ({ label, ...p }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <label className="block"><TechLabel>{label}</TechLabel>
    <input disabled className="mt-1 min-h-11 w-full border border-line bg-graphite px-3 text-sm" {...p} /></label>
);
export const EmptyState = ({ title, hint }: { title: string; hint: string }) => (
  <div className="border border-dashed border-line p-8 text-center"><p className="font-display text-2xl">{title}</p><p className="mt-2 text-sm text-ash">{hint}</p></div>
);
