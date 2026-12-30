import { z } from "zod";
import { PLACE_CATEGORIES, type PlaceCategory } from "@/lib/geocoding/types";

export type { PlaceCategory };

export const placeCategorySchema = z.enum(PLACE_CATEGORIES);

export const placeBboxSchema = z.tuple([
  z.number().finite().min(-180).max(180),
  z.number().finite().min(-90).max(90),
  z.number().finite().min(-180).max(180),
  z.number().finite().min(-90).max(90),
]);

export const placeSearchResultSchema = z.object({
  label: z.string().min(1).max(300),
  name: z.string().min(1).max(200).optional(),
  subtitle: z.string().min(1).max(300).optional(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  source: z.string().min(1).max(60),
  placeId: z.string().max(200).optional(),
  category: placeCategorySchema.optional(),
  countryCode: z.string().min(2).max(4).optional(),
  bbox: placeBboxSchema.optional(),
  attribution: z.string().max(200).optional(),
});

export type PlaceSearchResult = z.infer<typeof placeSearchResultSchema>;

export const placeSearchRequestSchema = z.object({
  query: z.string().trim().min(2).max(160),
  limit: z.number().int().min(1).max(8).optional(),
  proximity: z
    .object({
      lat: z.number().finite().min(-90).max(90),
      lng: z.number().finite().min(-180).max(180),
    })
    .optional(),
});

export type PlaceSearchRequest = z.infer<typeof placeSearchRequestSchema>;

export const placeSearchResponseSchema = z.object({
  results: z.array(placeSearchResultSchema),
  provider: z.string().max(60).optional(),
  fallbackUsed: z.boolean().optional(),
  attribution: z.string().max(200).optional(),
});

export type PlaceSearchResponse = z.infer<typeof placeSearchResponseSchema>;

export type PlaceSearchErrorCode =
  | "geocoder_not_configured"
  | "provider_unavailable"
  | "network_error"
  | "invalid_request"
  | "rate_limited";
