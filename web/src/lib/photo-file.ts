// Makes a photo from a phone ready to send: no larger than the shop shows it,
// so it goes quickly over a mobile network, and without what the camera wrote
// in it, such as where it was taken.
import { limits } from '@/lib/piece-draft';

export interface ReadyPhoto {
  blob: Blob;
  width: number;
  height: number;
}
const encode = (canvas: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));

/** Nothing when the browser cannot read the file. `cutOut` keeps its see-through parts, where they can be kept. */
export async function readyPhoto(file: Blob, cutOut = false): Promise<ReadyPhoto | undefined> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => undefined);
  if (!bitmap) return undefined;
  const scale = Math.min(1, limits.photoSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  const width = (canvas.width = Math.max(1, Math.round(bitmap.width * scale)));
  const height = (canvas.height = Math.max(1, Math.round(bitmap.height * scale)));
  const pen = canvas.getContext('2d')!;
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  // A cut-out photo stands on white, as it would in a file without see-through parts. Some browsers can only write such a file.
  if (!cutOut || (await encode(canvas, 'image/webp', 0.5))?.type !== 'image/webp') {
    pen.globalCompositeOperation = 'destination-over';
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, width, height);
  }
  for (const quality of [0.86, 0.7, 0.5]) {
    // Some browsers cannot write WebP and give another kind.
    let blob = await encode(canvas, 'image/webp', quality);
    if (blob?.type !== 'image/webp') blob = await encode(canvas, 'image/jpeg', quality);
    if (blob && blob.size <= limits.photoBytes) return { blob, width, height };
  }
  return undefined;
}
