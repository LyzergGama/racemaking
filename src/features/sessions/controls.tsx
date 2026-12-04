"use client";
import { useId } from "react";
import { cn } from "@/lib/cn";
import { TechLabel } from "@/components/ui";

/** Form controls with the same look as ui.Field, plus error wiring (aria-invalid / aria-describedby). `id` doubles as the field name so errors can focus it. */
type Shared = { label: string; error?: string; hint?: string };
const base = "mt-1 w-full border bg-graphite px-3 text-sm disabled:opacity-50";
const edge = (e?: string) => (e ? "border-signal" : "border-line");
function Wrap({ label, error, hint, id, children }: Shared & { id: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id}><TechLabel>{label}</TechLabel></label>
      {children}
      {hint && !error && <p id={`${id}-d`} className="mt-1 text-xs text-ash">{hint}</p>}
      {error && <p id={`${id}-d`} className="mt-1 text-xs text-signal">{error}</p>}
    </div>
  );
}
const aria = (id: string, e?: string, h?: string) => ({ "aria-invalid": e ? true : undefined, "aria-describedby": e || h ? `${id}-d` : undefined });
export function TextField({ id, label, error, hint, className, ...p }: Shared & { id: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return <Wrap id={id} label={label} error={error} hint={hint}><input id={id} name={id} className={cn(base, "min-h-11", edge(error), className)} {...aria(id, error, hint)} {...p} /></Wrap>;
}
export function AreaField({ id, label, error, hint, className, ...p }: Shared & { id: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <Wrap id={id} label={label} error={error} hint={hint}><textarea id={id} name={id} className={cn(base, "min-h-24 py-2", edge(error), className)} {...aria(id, error, hint)} {...p} /></Wrap>;
}
export function SelectField({ id, label, error, hint, className, children, ...p }: Shared & { id: string } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <Wrap id={id} label={label} error={error} hint={hint}><select id={id} name={id} className={cn(base, "min-h-11", edge(error), className)} {...aria(id, error, hint)} {...p}>{children}</select></Wrap>;
}
export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3 border-t border-line pt-4">
      <h2 id={id} className="font-display text-2xl tracking-wide">{title}</h2>
      {children}
    </section>
  );
}
