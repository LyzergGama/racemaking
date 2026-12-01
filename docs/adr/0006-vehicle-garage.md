# ADR 0006: Vehicle garage and photos (Phase 3)
- Two kinds: car and motorcycle, one `vehicles` table with per-kind CHECK constraints (drivetrain, transmission, engine configuration, weight range).
- A vehicle cannot exist without a photo. The database enforces it: `cover_photo_path` is NOT NULL, must sit under the owner's folder, and the object must already exist in the `vehicle-photos` bucket (RLS WITH CHECK on insert and update).
- Photos pass server-side checks (raw cap 10 MB, magic bytes for JPEG/PNG/WebP, minimum 800x600, a blur/blank heuristic) and are re-encoded to WebP at most 1920px, which strips EXIF and GPS data. Object paths are `<owner id>/<random uuid>.webp` in a private bucket; viewers get short-lived signed URLs.
- The blur check only catches blank or severely blurred images. It cannot know whether the photo shows the vehicle; abuse is handled by reports and moderation in Phase 8.
- Spec sources: `manufacturer`, `owner_reported`, `independently_verified`. Owners can only choose the first two (CHECK via RLS). The UI maps any unknown value to owner-reported and never shows a verified label without the stored value.
- Limits: 10 vehicles per user, 50 modifications per vehicle (triggers).
- Reads: any signed-in user can read vehicles and modifications; only owners write.
- Nine modification categories: engine, intake and exhaust, forced induction, fuel and ECU tune, drivetrain, suspension, brakes, wheels and tires, body and aero.
