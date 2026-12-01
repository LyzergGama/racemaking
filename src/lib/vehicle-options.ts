export const KINDS = ["car", "motorcycle"] as const;
export type Kind = (typeof KINDS)[number];
export const OPTIONS = {
  car: {
    transmission: ["manual", "automatic", "dct", "cvt", "sequential"],
    drivetrain: ["fwd", "rwd", "awd", "4wd"],
    engine: ["inline_3", "inline_4", "inline_5", "inline_6", "v6", "v8", "v10", "v12", "flat_4", "flat_6", "rotary", "electric"],
    weight: [300, 5000],
  },
  motorcycle: {
    transmission: ["manual", "automatic", "semi_auto"],
    drivetrain: ["chain", "belt", "shaft"],
    engine: ["single", "parallel_twin", "v_twin", "flat_twin", "inline_3", "inline_4", "v4", "electric"],
    weight: [50, 600],
  },
} as const;
export const ASPIRATIONS = ["na", "turbo", "supercharged", "twin_charged"] as const;
export const OWNER_SPEC_SOURCES = ["manufacturer", "owner_reported"] as const; // never 'independently_verified'
export const MOD_CATEGORIES = ["engine", "intake_exhaust", "forced_induction", "fuel_tune", "drivetrain", "suspension", "brakes", "wheels_tires", "body_aero"] as const;
