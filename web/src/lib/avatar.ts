// Profile photos: any image the shopper picks is centre-cropped to a square
// and re-encoded small in the browser, so only a light WebP leaves the device
// (and no original photo, or its location data, is ever kept).
export const AVATAR_SIZE = 384;
const MAX_INPUT_BYTES = 15 * 1024 * 1024;

export class AvatarError extends Error {
  constructor(public readonly key: 'account.photo.notImage' | 'account.photo.tooLarge' | 'account.photo.unreadable') {
    super(key);
  }
}

/** A square WebP data URL of the photo, about 20-60 KB. */
export async function fileToAvatar(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new AvatarError('account.photo.notImage');
  if (file.size > MAX_INPUT_BYTES) throw new AvatarError('account.photo.tooLarge');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new AvatarError('account.photo.unreadable');
  }
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  bitmap.close();
  return canvas.toDataURL('image/webp', 0.85);
}

/** Initials for the monogram shown when there is no photo. */
export const initials = (name: string, email = '') =>
  (name.trim() ? name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]) : [email[0] ?? '']).join('').toUpperCase();
