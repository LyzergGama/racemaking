"use client";

import { createClient } from "@/lib/supabase/browser";
import type { DriveTelemetrySummary } from "./types";

export type SaveDriveResult =
  | { ok: true; driveId: string }
  | { ok: false; code: "unauthenticated" | "limit" | "invalid" | "failed" };

export async function saveDriveRecording(summary: DriveTelemetrySummary): Promise<SaveDriveResult> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc("save_drive_recording", {
      p_payload: summary,
    });
    if (error) {
      if (error.code === "42501") return { ok: false, code: "unauthenticated" };
      if (error.code === "23514" && (error.message ?? "").toLowerCase().includes("limit")) {
        return { ok: false, code: "limit" };
      }
      if (error.code === "22023" || error.code === "23514") return { ok: false, code: "invalid" };
      return { ok: false, code: "failed" };
    }
    if (typeof data !== "string" || data.length === 0) {
      return { ok: false, code: "failed" };
    }
    return { ok: true, driveId: data };
  } catch {
    return { ok: false, code: "failed" };
  }
}
