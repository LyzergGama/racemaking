import type { NextRequest } from "next/server";
import { handlePlaceSearchRequest } from "@/lib/geocoding/apiHandler";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return handlePlaceSearchRequest(req);
}
