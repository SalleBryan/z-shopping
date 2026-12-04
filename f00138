import { useRef, useState } from 'preact/hooks';
import { AvatarError, fileToAvatar, initials } from '@/lib/avatar';
import { haptic } from './fields';
import { SvgIcon } from './SvgIcon';

/** A round portrait: the photo, or a serif monogram, inside a slowly turning gilt ring. */
export function Portrait({ picture, name, email = '', size = 'size-32', ring = true }: { picture?: string; name: string; email?: string; size?: string; ring?: boolean }) {
  return (
    <span class={`relative grid shrink-0 place-items-center rounded-full ${size} ${ring ? 'lux-portrait-ring p-1' : ''}`}>
      <span class="grid size-full place-items-center overflow-hidden rounded-full bg-[radial-gradient(120%_120%_at_30%_20%,var(--brand-sand),var(--brand))] text-on-night">
        {picture ? (
          <img key={picture.slice(-24)} src={picture} alt="" class="size-full animate-pop-in object-cover" />
        ) : (
          <span class="font-display text-[2.6em] leading-none tracking-wide">{initials(name, email)}</span>
        )}
      </span>
    </span>
  );
}

/**
 * Pick a profile photo: tap or drop an image onto the portrait. The photo is
 * cropped and shrunk in the browser before `onPick` receives it.
 */
export function PhotoPicker({
  picture,
  name,
  email,
  onPick,
  t,
  size = 'size-40',
}: {
  picture?: string;
  name: string;
  email?: string;
  onPick: (dataUrl: string) => void;
  t: (key: string) => string;
  size?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const take = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      onPick(await fileToAvatar(file));
      haptic(8);
    } catch (e) {
      setError(t(e instanceof AvatarError ? e.key : 'account.photo.unreadable'));
      haptic([14, 50, 14]);
    }
    setBusy(false);
  };
  return (
    <div class="flex flex-col items-center gap-3">
      <button
        type="button"
        data-ripple
        aria-label={t(picture ? 'account.photo.change' : 'account.photo.choose')}
        onClick={() => input.current?.click()}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void take(e.dataTransfer?.files[0]);
        }}
        class={`group relative rounded-full transition-[scale] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${over ? 'scale-105' : ''}`}
      >
        <Portrait picture={picture} name={name} email={email} size={size} />
        {/* Dashed halo while dragging, and a camera badge */}
        <span class={`pointer-events-none absolute -inset-2 rounded-full border-2 border-dashed border-primary transition-opacity ${over ? 'opacity-100' : 'opacity-0'}`} />
        <span class="absolute right-1 bottom-1 grid size-11 place-items-center rounded-full bg-inverse-surface text-inverse-on-surface shadow-lg ring-4 ring-surface transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) group-hover:scale-110">
          {busy ? <span class="m3-loader size-5" /> : <SvgIcon name="photo-camera-outline-rounded" class="size-5" />}
        </span>
      </button>
      <input ref={input} type="file" accept="image/*" class="sr-only" tabIndex={-1} onChange={(e) => void take((e.currentTarget as HTMLInputElement).files?.[0])} />
      {error && (
        <p role="alert" class="animate-rise-in text-body-s text-error">
          {error}
        </p>
      )}
    </div>
  );
}
