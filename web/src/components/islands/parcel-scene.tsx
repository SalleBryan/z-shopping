// Where an order stands, drawn: an open box with its own pieces dropping in, a
// box tied and sealed, the road to the customer's door. Only a picture of what
// the words beside it say, so screen readers skip it. The looks are in
// global.css ("Parcels").
import type { ShopOrder } from '@/lib/admin';
import { emblemSvg } from '@/lib/logo';
import type { ReorderFacts } from '@/lib/reorder';
import type { OrderReturn } from '@/lib/returns';
import { icons } from '@/lib/icons';

/**
 * wait: nothing to pack yet. open: its pieces go in, or are looked at. tied:
 * ready to leave. road: on its way there; back: on its way to the shop.
 * home: arrived. off: will not leave.
 */
export type Scene = 'wait' | 'open' | 'tied' | 'road' | 'back' | 'home' | 'off';

export const sceneOf = (order: Pick<ShopOrder, 'status'>): Scene =>
  (({ PENDING_PAYMENT: 'wait', PAID: 'open', CONFIRMED: 'open', PACKED: 'tied', SHIPPED: 'road', DELIVERED: 'home' }) as Record<string, Scene>)[order.status] ?? 'off';
export const sceneOfReturn = (ret: Pick<OrderReturn, 'status'>): Scene => (({ REQUESTED: 'home', ACCEPTED: 'back', RECEIVED: 'open' }) as Record<string, Scene>)[ret.status] ?? 'tied';

/** The photos of what is in it, each once, in the colour that was bought. */
export const photosOf = (items: { productId: string; color: string }[], facts: Record<string, ReorderFacts>) => [
  ...new Set(items.map((i) => facts[i.productId]?.colorImages[i.color] ?? facts[i.productId]?.image).filter((x): x is string => !!x)),
];

const Icon = ({ name, x, y, size }: { name: keyof typeof icons; x: number; y: number; size: number }) => (
  <svg x={x} y={y} width={size} height={size} viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: icons[name] }} />
);
const Emblem = ({ id, x, y, size }: { id: string; x: number; y: number; size: number }) => (
  <g dangerouslySetInnerHTML={{ __html: emblemSvg(id, '').replace('<svg ', `<svg x="${x}" y="${y}" width="${size}" height="${size}" `) }} />
);

/** Where the pieces stick out of the box, for one, two or three of them. */
const PLACES = [[[100, 48]], [[84, 50], [116, 47]], [[74, 52], [126, 52], [100, 45]]] as const;

function Open({ photos, id }: { photos: string[]; id: string }) {
  const shown = photos.slice(0, 3);
  const places = PLACES[shown.length - 1] ?? [];
  return (
    <>
      <path class="lux-box-inside" d="M55 66 66 54h68l11 12z" />
      <path class="lux-box-flap" d="M55 66 66 54 45 43 32 55z" />
      <path class="lux-box-flap" d="M145 66 134 54l21-11 13 12z" />
      {shown.map((src, i) => {
        const [x, y] = places[i]!;
        return (
          <g key={src} class="lux-drop" style={{ '--d': i }}>
            <clipPath id={`${id}-${i}`}>
              <circle cx={x} cy={y} r="20" />
            </clipPath>
            <circle class="lux-drop-ring" cx={x} cy={y} r="21.5" />
            <image href={src} x={x - 20} y={y - 20} width="40" height="40" preserveAspectRatio="xMidYMid slice" clip-path={`url(#${id}-${i})`} />
          </g>
        );
      })}
      <path class="lux-box-front" d="M55 66h90v52a4 4 0 0 1-4 4H59a4 4 0 0 1-4-4z" />
      <path class="lux-box-edge" d="M55 66h90" />
      <Emblem id={`${id}-e`} x={88} y={80} size={24} />
    </>
  );
}

function Tied({ id, seal = true }: { id: string; seal?: boolean }) {
  return (
    <g class="lux-lid">
      <path class="lux-box-front" d="M55 60h90v58a4 4 0 0 1-4 4H59a4 4 0 0 1-4-4z" />
      <rect class="lux-box-lid" x="50" y="50" width="100" height="15" rx="3" />
      <path class="lux-ribbon-line" pathLength="1" d="M100 122V50" />
      <path class="lux-ribbon-line" pathLength="1" d="M55 92h90" />
      <path class="lux-ribbon-line lux-bow" pathLength="1" d="M100 50C88 30 70 34 76 44c4 7 16 6 24 6C112 30 130 34 124 44c-4 7-16 6-24 6" />
      {seal && (
        <g class="lux-box-seal">
          <Emblem id={`${id}-e`} x={86} y={78} size={28} />
        </g>
      )}
    </g>
  );
}

const ROAD = 'M36 96C70 34 122 138 166 60';
function Road({ id, back, empty }: { id: string; back: boolean; empty: boolean }) {
  return (
    <>
      <path class="lux-road" d={ROAD} />
      <Emblem id={`${id}-e`} x={14} y={84} size={32} />
      <g class="lux-pin">
        <Icon name="location-on-outline-rounded" x={152} y={24} size={34} />
      </g>
      {!empty && (
        <g class="lux-travel" data-back={back || undefined} style={{ offsetPath: `path('${ROAD}')` }}>
          <rect class="lux-box-front" x="-16" y="-13" width="32" height="26" rx="2.5" />
          <path class="lux-ribbon-line" d="M0 13V-13M-16 0h32" />
        </g>
      )}
    </>
  );
}

/** The arch of a door with light behind it, and the parcel in front. */
function Home({ id, empty }: { id: string; empty: boolean }) {
  return (
    <>
      <path class="lux-doorway" d="M66 124V60a34 34 0 0 1 68 0v64z" />
      {!empty && (
        <g transform="translate(40 56) scale(0.6 0.56)">
          <Tied id={id} />
        </g>
      )}
    </>
  );
}

/** `empty` leaves the parcel out, for a list that holds none. */
export function ParcelScene({ scene, photos = [], empty = false, id = 'parcel', class: className = '' }: { scene: Scene; photos?: string[]; empty?: boolean; id?: string; class?: string }) {
  return (
    <svg viewBox="8 14 184 114" aria-hidden="true" class={`lux-parcel overflow-visible ${className}`} data-scene={scene}>
      {scene !== 'road' && scene !== 'back' && <ellipse class="lux-parcel-shade" cx="100" cy="124" rx="58" ry="4" />}
      {scene === 'open' && <Open photos={photos} id={id} />}
      {scene === 'tied' && <Tied id={id} />}
      {(scene === 'road' || scene === 'back') && <Road id={id} back={scene === 'back'} empty={empty} />}
      {scene === 'home' && <Home id={id} empty={empty} />}
      {(scene === 'wait' || scene === 'off') && (
        <g class="lux-box-ghost">
          <path d="M55 62h90v56a4 4 0 0 1-4 4H59a4 4 0 0 1-4-4z" />
          <rect x="50" y="49" width="100" height="14" rx="3" />
          <Icon name={scene === 'wait' ? 'schedule-outline-rounded' : 'close-rounded'} x={84} y={76} size={32} />
        </g>
      )}
    </svg>
  );
}
