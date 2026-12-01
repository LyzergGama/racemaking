import { z } from "zod";
import { ASPIRATIONS, KINDS, MOD_CATEGORIES, OPTIONS, OWNER_SPEC_SOURCES, type Kind } from "@/lib/vehicle-options";
// Messages are i18n keys.
const intField = (min: number, max: number, msg: string) =>
  z.string().trim().transform((v) => (v === "" ? null : Number(v))).refine((v) => v === null || (Number.isInteger(v) && v >= min && v <= max), msg);
const choice = (values: readonly string[], msg: string) =>
  z.string().refine((v) => v === "" || values.includes(v), msg).transform((v) => (v === "" ? null : v));
const allEngines = [...OPTIONS.car.engine, ...OPTIONS.motorcycle.engine];
const allTransmissions = [...OPTIONS.car.transmission, ...OPTIONS.motorcycle.transmission];
const allDrivetrains = [...OPTIONS.car.drivetrain, ...OPTIONS.motorcycle.drivetrain];

export const vehicleSchema = z.object({
  kind: z.string().refine((v) => (KINDS as readonly string[]).includes(v), "garage.err.kind").transform((v) => v as Kind),
  make: z.string().trim().min(1, "garage.err.make").max(40, "garage.err.make"),
  model: z.string().trim().min(1, "garage.err.model").max(60, "garage.err.model"),
  year: z.string().trim().transform(Number).refine((v) => Number.isInteger(v) && v >= 1900 && v <= new Date().getFullYear() + 1, "garage.err.year"),
  displacement_cc: intField(1, 10000, "garage.err.displacement"),
  engine_config: choice(allEngines, "garage.err.mismatch"),
  aspiration: choice(ASPIRATIONS, "garage.err.mismatch"),
  transmission: choice(allTransmissions, "garage.err.mismatch"),
  drivetrain: choice(allDrivetrains, "garage.err.mismatch"),
  hp: intField(1, 3000, "garage.err.hp"),
  torque_nm: intField(1, 4000, "garage.err.torque"),
  weight_kg: intField(50, 5000, "garage.err.weight"),
  spec_source: z.string().refine((v) => (OWNER_SPEC_SOURCES as readonly string[]).includes(v), "garage.err.specSource"),
}).superRefine((v, ctx) => {
  const o = OPTIONS[v.kind];
  const bad = (path: string, msg: string) => ctx.addIssue({ code: "custom", message: msg, path: [path] });
  if (v.engine_config && !(o.engine as readonly string[]).includes(v.engine_config)) bad("engine_config", "garage.err.mismatch");
  if (v.transmission && !(o.transmission as readonly string[]).includes(v.transmission)) bad("transmission", "garage.err.mismatch");
  if (v.drivetrain && !(o.drivetrain as readonly string[]).includes(v.drivetrain)) bad("drivetrain", "garage.err.mismatch");
  if (v.weight_kg !== null && (v.weight_kg < o.weight[0] || v.weight_kg > o.weight[1])) bad("weight_kg", "garage.err.weight");
});
export const modSchema = z.object({
  category: z.string().refine((v) => (MOD_CATEGORIES as readonly string[]).includes(v), "garage.err.category"),
  title: z.string().trim().min(1, "garage.err.title").max(80, "garage.err.title"),
  details: z.string().trim().max(500, "garage.err.details").transform((v) => (v === "" ? null : v)),
  spec_source: z.string().refine((v) => (OWNER_SPEC_SOURCES as readonly string[]).includes(v), "garage.err.specSource"),
});
