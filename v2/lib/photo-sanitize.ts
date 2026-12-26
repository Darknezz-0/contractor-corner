// Photo metadata stripping — GPS/EXIF never reaches storage.
//
// Pure byte-level metadata removal (no re-encode, no image library):
// - JPEG: drop APP1 (EXIF + XMP) and APP12/APP13/APP14-adjacent
//   metadata segments and COM comments; keep image data untouched.
//   EXIF orientation is lost with APP1 — the client already resizes
//   through canvas (which bakes orientation in) before upload, and
//   the base64 path sends that same canvas output, so stored photos
//   display upright without EXIF.
// - PNG: drop eXIf and text chunks (tEXt/iTXt/zTXt).
// - WebP: drop EXIF/XMP chunks, clear the VP8X feature flags, fix
//   the RIFF size.
//
// Also sniffs the real type from magic bytes so a renamed file
// cannot smuggle a non-image past the MIME allowlist.

export type PhotoMime = "image/jpeg" | "image/png" | "image/webp";

export const PHOTO_MIME_ALLOWLIST: readonly PhotoMime[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
];

export function sniffPhotoMime(bytes: Uint8Array): PhotoMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 // WEBP
  ) {
    return "image/webp";
  }
  return null;
}

function stripJpeg(bytes: Uint8Array): Uint8Array {
  // Walk marker segments until SOS (start of scan); after SOS the
  // entropy-coded data is copied verbatim to EOF.
  const out: number[] = [0xff, 0xd8];
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) break; // malformed — bail to verbatim tail
    const marker = bytes[i + 1];
    if (marker === 0xda) {
      // SOS: copy the rest untouched.
      for (let j = i; j < bytes.length; j++) out.push(bytes[j]);
      return new Uint8Array(out);
    }
    if (marker === 0xd9) break; // EOI
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2 || i + 2 + len > bytes.length) break; // malformed
    // Drop APP1 (EXIF/XMP), APP12, APP13 (Photoshop IRB), APP15, COM.
    const drop =
      marker === 0xe1 || marker === 0xec || marker === 0xed ||
      marker === 0xef || marker === 0xfe;
    if (!drop) {
      for (let j = i; j < i + 2 + len; j++) out.push(bytes[j]);
    }
    i += 2 + len;
  }
  // Malformed/truncated header: keep whatever remains after the
  // segments we already processed rather than corrupting further.
  for (let j = i; j < bytes.length; j++) out.push(bytes[j]);
  return new Uint8Array(out);
}

function stripPng(bytes: Uint8Array): Uint8Array {
  const drop = new Set(["eXIf", "tEXt", "iTXt", "zTXt"]);
  const parts: Uint8Array[] = [bytes.slice(0, 8)];
  let i = 8;
  while (i + 12 <= bytes.length) {
    const len =
      (bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3];
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    const chunkEnd = i + 12 + len;
    if (len < 0 || chunkEnd > bytes.length) {
      parts.push(bytes.slice(i)); // malformed tail, keep verbatim
      i = bytes.length;
      break;
    }
    if (!drop.has(type)) parts.push(bytes.slice(i, chunkEnd));
    i = chunkEnd;
    if (type === "IEND") break;
  }
  if (i < bytes.length) parts.push(bytes.slice(i));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function stripWebp(bytes: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [bytes.slice(0, 12)]; // RIFF header, size fixed below
  let i = 12;
  while (i + 8 <= bytes.length) {
    const type = String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
    const len =
      bytes[i + 4] | (bytes[i + 5] << 8) | (bytes[i + 6] << 16) | (bytes[i + 7] << 24);
    const chunkEnd = i + 8 + len + (len % 2); // chunks are even-padded
    if (len < 0 || chunkEnd > bytes.length) {
      parts.push(bytes.slice(i));
      i = bytes.length;
      break;
    }
    if (type !== "EXIF" && type !== "XMP ") {
      const chunk = bytes.slice(i, chunkEnd);
      if (type === "VP8X" && chunk.length >= 9) {
        // Clear EXIF (0x08) and XMP (0x04) feature flags.
        chunk[8] = chunk[8] & ~0x08 & ~0x04;
      }
      parts.push(chunk);
    }
    i = chunkEnd;
  }
  if (i < bytes.length) parts.push(bytes.slice(i));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  // RIFF size = file size - 8.
  const riffSize = total - 8;
  out[4] = riffSize & 0xff;
  out[5] = (riffSize >> 8) & 0xff;
  out[6] = (riffSize >> 16) & 0xff;
  out[7] = (riffSize >> 24) & 0xff;
  return out;
}

/**
 * Validate + strip a photo. Throws a plain-language error when the
 * bytes are not really a JPEG/PNG/WebP or do not match the declared
 * type. Returns the cleaned bytes and the true MIME type.
 */
export function sanitizePhoto(
  bytes: Uint8Array,
  declaredMime: string,
): { bytes: Uint8Array; mimeType: PhotoMime } {
  const sniffed = sniffPhotoMime(bytes);
  if (!sniffed) {
    throw new Error("That file doesn't look like a JPEG, PNG or WebP photo.");
  }
  if (declaredMime && declaredMime !== sniffed) {
    throw new Error("That photo's file type doesn't match its contents — try exporting it again as JPEG, PNG or WebP.");
  }
  const cleaned =
    sniffed === "image/jpeg" ? stripJpeg(bytes)
    : sniffed === "image/png" ? stripPng(bytes)
    : stripWebp(bytes);
  return { bytes: cleaned, mimeType: sniffed };
}
