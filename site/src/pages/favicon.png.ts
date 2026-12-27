import { readFile } from "node:fs/promises";
import type { APIRoute } from "astro";
import sharp from "sharp";

export const prerender = true;

export const GET: APIRoute = async () => {
  const ico = await readFile("public/brand-logo.ico");
  // The ICO contains one 256×256 PNG. Its directory entry gives the length and offset.
  const length = ico.readUInt32LE(14);
  const offset = ico.readUInt32LE(18);
  const png = await sharp(ico.subarray(offset, offset + length))
    .resize(48, 48)
    .png({ compressionLevel: 9 })
    .toBuffer();

  return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png" } });
};
