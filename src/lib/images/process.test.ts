import sharp from "sharp";
import { expect, test } from "vitest";
import { PhotoError, processVehiclePhoto } from "./process";
const svg = (w: number, h: number) => Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"><rect width="${w}" height="${h}" fill="#cfd8e3"/><rect y="${h * 0.62}" width="${w}" height="${h * 0.38}" fill="#444"/><rect x="${w * 0.2}" y="${h * 0.4}" width="${w * 0.6}" height="${h * 0.25}" rx="30" fill="#b22"/><circle cx="${w * 0.33}" cy="${h * 0.68}" r="${h * 0.09}" fill="#111"/><circle cx="${w * 0.67}" cy="${h * 0.68}" r="${h * 0.09}" fill="#111"/></svg>`);
const jpeg = (w: number, h: number) => sharp(svg(w, h)).withExif({ IFD0: { Copyright: "secret-gps-test" } }).jpeg().toBuffer();
const key = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof PhotoError ? e.key : "other"; } };

test("accepts a sharp photo, re-encodes to webp and strips EXIF", async () => {
  const out = await processVehiclePhoto(await jpeg(1200, 800));
  const meta = await sharp(out.buffer).metadata();
  expect(meta.format).toBe("webp");
  expect(meta.exif).toBeUndefined();
});
test("downsizes large photos to 1920px", async () => {
  const out = await processVehiclePhoto(await jpeg(3000, 2000));
  expect(Math.max(out.width, out.height)).toBe(1920);
});
test("rejects tiny, blurry, blank and non-image uploads", async () => {
  expect(await key(processVehiclePhoto(await jpeg(400, 300)))).toBe("garage.photo.small");
  expect(await key(processVehiclePhoto(await sharp(svg(1200, 800)).blur(14).jpeg().toBuffer()))).toBe("garage.photo.blurry");
  expect(await key(processVehiclePhoto(await sharp({ create: { width: 1200, height: 800, channels: 3, background: "#808080" } }).jpeg().toBuffer()))).toBe("garage.photo.blurry");
  expect(await key(processVehiclePhoto(Buffer.from("not an image at all")))).toBe("garage.photo.type");
  expect(await key(processVehiclePhoto(Buffer.alloc(0)))).toBe("garage.photo.required");
});
