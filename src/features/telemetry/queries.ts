import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/features/sessions/schema";
import {
  parseDriveDetail,
  parseDriveList,
  type DriveRecordingDetail,
  type DriveRecordingListItem,
} from "./types";

export async function listMyDrives(
  limit = 50,
): Promise<{ drives: DriveRecordingListItem[]; failed: boolean; signedOut: boolean }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { drives: [], failed: false, signedOut: true };

  const { data, error } = await supabase.rpc("list_my_drives", { p_limit: limit });
  if (error) return { drives: [], failed: true, signedOut: false };
  const parsed = parseDriveList(data);
  if (!parsed) return { drives: [], failed: true, signedOut: false };
  return { drives: parsed, failed: false, signedOut: false };
}

export async function getMyDrive(
  driveId: string,
): Promise<{ drive: DriveRecordingDetail | null; failed: boolean; signedOut: boolean }> {
  if (!idSchema.safeParse(driveId).success) {
    return { drive: null, failed: false, signedOut: false };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { drive: null, failed: false, signedOut: true };

  const { data, error } = await supabase.rpc("get_my_drive", { p_drive_id: driveId });
  if (error) return { drive: null, failed: true, signedOut: false };
  if (data === null || data === undefined) return { drive: null, failed: false, signedOut: false };
  const parsed = parseDriveDetail(data);
  if (!parsed) return { drive: null, failed: true, signedOut: false };
  return { drive: parsed, failed: false, signedOut: false };
}
