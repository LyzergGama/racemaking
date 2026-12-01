import sharp from "sharp";
/** Thrown with an i18n key. */
export class PhotoError extends Error { constructor(public key: string) { super(key); } }
const MAX_BYTES = 10 * 1024 * 1024, MIN_W = 800, MIN_H = 600, MAX_EDGE = 1920, MIN_SHARPNESS = 1.5;
const LAPLACIAN = [0, 1, 0, 1, -4, 1, 0, 1, 0];
const opts = { failOn: "error", limitInputPixels: 50_000_000 } as const;

function hasImageMagic(b: Buffer) {
  const jpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const png = b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP";
  return jpeg || png || webp;
}
/** Edge-energy heuristic: catches blank or severely blurred images. It cannot tell what the photo shows. */
export async function sharpness(input: Buffer): Promise<number> {
  const lap = await sharp(input, opts).rotate().resize({ width: 512, withoutEnlargement: true }).greyscale()
    .convolve({ width: 3, height: 3, kernel: LAPLACIAN }).png().toBuffer();
  return (await sharp(lap).stats()).channels[0].stdev;
}
/** Validates, then re-encodes to WebP (max 1920px). Output has no EXIF/GPS metadata. */
export async function processVehiclePhoto(input: Buffer): Promise<{ buffer: Buffer; width: number; height: number }> {
  if (input.length === 0) throw new PhotoError("garage.photo.required");
  if (input.length > MAX_BYTES) throw new PhotoError("garage.photo.size");
  if (!hasImageMagic(input)) throw new PhotoError("garage.photo.type");
  try {
    const meta = await sharp(input, opts).metadata();
    const swap = (meta.orientation ?? 1) >= 5;
    const w = swap ? meta.height : meta.width, h = swap ? meta.width : meta.height;
    if (!w || !h || w < MIN_W || h < MIN_H) throw new PhotoError("garage.photo.small");
    if ((await sharpness(input)) < MIN_SHARPNESS) throw new PhotoError("garage.photo.blurry");
    const { data, info } = await sharp(input, opts).rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
    return { buffer: data, width: info.width, height: info.height };
  } catch (e) {
    if (e instanceof PhotoError) throw e;
    throw new PhotoError("garage.photo.invalid");
  }
}
