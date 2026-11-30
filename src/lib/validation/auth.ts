import { z } from "zod";
// Messages are i18n keys, translated in the UI.
export const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,20}$/, "validation.username");
export const emailSchema = z.string().trim().email("validation.email");
export const passwordSchema = z.string().min(8, "validation.password").max(72, "validation.password");
export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1, "validation.required") });
export const registerSchema = z.object({ email: emailSchema, password: passwordSchema, username: usernameSchema });
export const resetSchema = z.object({ email: emailSchema });
export const newPasswordSchema = z.object({ password: passwordSchema });
export const profileSchema = z.object({
  username: usernameSchema,
  alias: z.string().trim().max(40, "validation.alias").transform((v) => (v === "" ? null : v)),
  region: z.string().regex(/^(ID-[A-Z]{2})?$/, "validation.region").transform((v) => (v === "" ? null : v)),
});
