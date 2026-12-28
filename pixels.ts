// An image's bytes made into what the page shows and compares: an object URL for drawing, and its pixels, read through
// a canvas in strips so a tall page (1280 × 16000) stays within every browser's canvas limits. Decoded with no color
// conversion, so equal files give equal pixels. Also the diff mask drawn as strips of canvases.

import type { Pixels } from "./diff.ts";

/** A side of an image as the page holds it: its URL (revoke with `release`) and its pixels. */
export type Decoded = { readonly url: string; readonly pixels: Pixels };

/** The most pixels one strip of canvas holds. */
const STRIP_PIXELS = 4_000_000;

/** Decodes `bytes` of type `type` (see the file's head). */
export async function decode(bytes: Uint8Array, type: string): Promise<Decoded> {
	const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
	const url = URL.createObjectURL(blob);
	try {
		const bitmap = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
		try {
			const { width, height } = bitmap;
			const data = new Uint8ClampedArray(width * height * 4);
			const strip = Math.max(1, Math.floor(STRIP_PIXELS / Math.max(1, width)));
			const canvas = document.createElement("canvas");
			canvas.width = width;
			for (let y = 0; y < height; y += strip) {
				const rows = Math.min(strip, height - y);
				canvas.height = rows;
				const context = canvas.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
				if (context === null) throw new Error("image review: no canvas to read the image with");
				context.clearRect(0, 0, width, rows);
				context.drawImage(bitmap, 0, y, width, rows, 0, 0, width, rows);
				data.set(context.getImageData(0, 0, width, rows).data, y * width * 4);
			}
			return { url, pixels: { width, height, data } };
		} finally {
			bitmap.close();
		}
	} catch (error) {
		URL.revokeObjectURL(url);
		throw error;
	}
}

/** Lets go of `decoded`'s URL. */
export function release(decoded: Decoded | null | undefined): void {
	if (decoded) URL.revokeObjectURL(decoded.url);
}

/** The most rows one strip of the mask draws. */
export const MASK_STRIP_ROWS = 2048;

/**
 * Strip `index` of `mask` (the new image's changed pixels, `width` wide, `height` high) drawn as an image's data URL:
 * changed pixels in the mark's color, the rest transparent; none for a strip without a change.
 */
export function maskStrip(mask: Uint8Array, width: number, height: number, index: number): string | undefined {
	const top = index * MASK_STRIP_ROWS;
	const rows = Math.min(MASK_STRIP_ROWS, height - top);
	if (rows <= 0 || width === 0) return undefined;
	const start = top * width;
	const end = start + rows * width;
	if (mask.subarray(start, end).indexOf(1) < 0) return undefined;
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = rows;
	const context = canvas.getContext("2d");
	if (context === null) return undefined;
	const image = context.createImageData(width, rows);
	const out = new Uint32Array(image.data.buffer);
	// Magenta, opaque, in the platform's byte order (RGBA in memory).
	const mark = new Uint8ClampedArray([255, 0, 200, 255]);
	const markWord = new Uint32Array(mark.buffer)[0]!;
	for (let at = start; at < end; at++) if (mask[at] === 1) out[at - start] = markWord;
	context.putImageData(image, 0, 0);
	return canvas.toDataURL("image/png");
}
