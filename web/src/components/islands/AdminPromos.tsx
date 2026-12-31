// The shop's promo codes: those running and those that are over, as tickets;
// the panel of one (PromoSheet.tsx); and making or changing one (PromoEditor.tsx).
import { useEffect, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { createI18n, type I18n } from '@/lib/i18n';
import { promoState, type PromoAction, type ShopPromos } from '@/lib/promos';
import { ConsoleHead, Doorstep, useDoor, type Inside } from './console-ui';
import { haptic } from './fields';
import { asked, EmptyShelf, remember } from './product-list';
import { inShop, Ticket, Uses } from './promo-ui';
import { PromoEditor, type Unfinished } from './PromoEditor';
import { PromoSheet } from './PromoSheet';
import { SvgIcon } from './SvgIcon';
import { Button, Notice, Segments, Spinner, useUnsaved } from './ui';

const LISTS = ['on', 'over'] as const;
type List = (typeof LISTS)[number];
/** In the address, in place of a code: one that is being made. */
const NEW = 'new';

interface Props {
  photos: string[];
  /** The price in the middle of the shop's products. */
  typical: number;
}

function PromosPage({ visit, i18n, photos, typical, onLost }: Props & { visit: Inside; i18n: I18n; onLost: () => void }) {
  const { t } = i18n;
  const { api, here } = visit;
  const [now, setNow] = useState<ShopPromos>();
  const [error, setError] = useState('');
  const [list, setList] = useState<List>(() => LISTS.find((x) => x === asked().get('list')) ?? 'on');
  const [openCode, setOpenCode] = useState(() => asked().get('id') ?? undefined);
  const [editing, setEditing] = useState(() => asked().get('edit') ?? undefined);
  /** Codes that were left before they were saved, by the code or NEW. */
  const [drafts, setDrafts] = useState<Record<string, Unfinished | undefined>>({});
  const [again, setAgain] = useState(0);
  const keep = (key: string, left?: Unfinished) => setDrafts((all) => (left || all[key] ? { ...all, [key]: left } : all));
  useUnsaved(Object.values(drafts).some(Boolean));
  /** Said on the panel that opens. */
  const [warning, setWarning] = useState('');

  const failed = (e: unknown) => {
    // Their role changed, or was taken away, while the page was open.
    if (e instanceof AccountError && ['admin.error.staff', 'admin.error.role', 'admin.error.two-step', 'auth.error.signed-out'].includes(e.key)) onLost();
  };
  const load = (quiet = false) =>
    api.promos().then(
      (all) => (setNow(all), setError('')),
      (e) => {
        failed(e);
        if (!quiet) setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
      },
    );
  useEffect(() => {
    void load();
    // What the others in the team changed, when someone comes back to the page.
    const look = () => void (document.hidden || load(true));
    const back = () => (setEditing(asked().get('edit') ?? undefined), setOpenCode(asked().get('id') ?? undefined));
    document.addEventListener('visibilitychange', look);
    addEventListener('popstate', back);
    return () => (document.removeEventListener('visibilitychange', look), removeEventListener('popstate', back));
  }, []);

  if (!now)
    return error ? (
      <div class="flex flex-col items-start gap-3 pt-4">
        <Notice tone="error">{error}</Notice>
        <Button type="button" variant="tonal" class="rounded-full" onClick={() => void load()}>
          {t('courier.retry')}
        </Button>
      </div>
    ) : (
      <Spinner label={t('common.loading')} />
    );

  const { promos, today } = now;
  const inList = (id: List) => promos.filter((p) => (promoState(p, today) === 'over') === (id === 'over'));
  const open = (code: string | undefined) => {
    setOpenCode(code);
    setWarning('');
    remember({ id: code ?? null, edit: null }, 'replace');
  };
  const edit = (code: string) => {
    setOpenCode(undefined);
    setEditing(code);
    remember({ id: null, edit: code }, 'push');
    haptic(6);
    scrollTo({ top: 0, behavior: 'instant' });
  };
  const show = (code: string | undefined, all: ShopPromos) => {
    setEditing(undefined);
    open(code);
    const found = all.promos.find((p) => p.code === code);
    if (found) go(promoState(found, all.today) === 'over' ? 'over' : 'on');
    scrollTo({ top: 0, behavior: 'instant' });
  };
  const go = (id: List) => {
    setList(id);
    remember({ list: id === 'on' ? null : id }, 'replace');
  };
  const act = async (action: PromoAction) => {
    try {
      const all = await api.setPromo(action);
      setNow(all);
      return all;
    } catch (e) {
      failed(e);
      if (e instanceof AccountError && e.key === 'promos.error.changed') {
        const all = await api.promos().catch(() => now);
        setNow(all);
        if (action.do === 'edit') {
          show(all.promos.some((p) => p.code === action.code) ? action.code : undefined, all);
          setWarning(t(e.key));
        }
      }
      throw e;
    }
  };

  const target = promos.find((p) => p.code === editing);
  if (editing === NEW || target)
    return (
      <PromoEditor
        key={`${editing}${again}`}
        promo={target}
        kept={drafts[editing!]?.rev === target?.rev ? drafts[editing!] : undefined}
        onKeep={(left) => keep(editing!, left)}
        onRestart={() => (keep(editing!), setAgain((n) => n + 1), haptic(6))}
        taken={promos.map((p) => p.code)}
        today={today}
        typical={typical}
        i18n={i18n}
        act={async (action) => {
          const all = await act(action);
          return () => show(action.code, all);
        }}
        onBack={() => show(target?.code, now)}
      />
    );

  const shown = inList(list);
  const current = promos.find((p) => p.code === openCode);
  const cost = inShop(i18n);
  const sum = promos.reduce((n, p) => ({ used: n.used + p.used, off: n.off + p.off, sold: n.sold + p.sold }), { used: 0, off: 0, sold: 0 });
  const empty = !promos.length ? 'none' : list;
  return (
    <div class="flex flex-col gap-4 pt-4">
      <ConsoleHead page="promos" can={here.can} photos={photos} i18n={i18n} />
      {promos.length > 0 && (
        <div class="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <Segments value={list} label={t('promos.lists')} options={LISTS.map((id) => ({ id, label: t(`promos.list.${id}`), count: inList(id).length }))} onChange={go} />
          {sum.used > 0 && (
            <p class="flex items-start gap-2.5 text-body-m text-on-surface-variant" data-tooltip={t('promos.sumTip')}>
              <SvgIcon name="receipt-long-outline-rounded" class="size-5 shrink-0 text-brand" />
              <span class="min-w-0">{t('promos.sum', { count: sum.used, off: cost(sum.off), sold: cost(sum.sold) })}</span>
            </p>
          )}
        </div>
      )}
      {(shown.length > 0 || (list === 'on' && promos.length > 0)) && (
        <ul class="grid grid-cols-[minmax(0,1fr)] gap-3.5 md:grid-cols-2 xl:grid-cols-3" aria-label={t(`promos.list.${list}`)}>
          {list === 'on' && (
            <li class="animate-rise-in">
              <button type="button" data-ripple onClick={() => edit(NEW)} class="state-layer group flex h-full min-h-24 w-full items-center gap-4 rounded-[1.5rem] border border-dashed border-outline px-6 py-4 text-left transition-colors duration-(--duration-effects) hover:border-on-surface sm:min-h-34">
                <span class="grid size-14 shrink-0 place-items-center rounded-full bg-inverse-surface text-inverse-on-surface">
                  <SvgIcon name="add-rounded" class="size-7 transition-[rotate] duration-(--duration-spatial) ease-(--ease-spatial) group-hover:rotate-90" />
                </span>
                <span class="flex min-w-0 flex-col gap-1">
                  <span class="text-title-m font-medium">{t('promos.new')}</span>
                  <span class="text-body-m text-on-surface-variant">{t(drafts[NEW] ? 'promos.unfinished' : 'promos.new.text')}</span>
                </span>
              </button>
            </li>
          )}
          {shown.map((p, i) => (
            <li key={p.code} class="animate-rise-in" style={{ animationDelay: `${Math.min(i + 1, 8) * 45}ms` }}>
              <button type="button" onClick={() => (open(p.code), haptic(6))} class="grid h-full w-full rounded-[1.5rem] transition-[translate,scale] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) hover:-translate-y-1 active:scale-[0.98]">
                <Ticket promo={p} today={today} i18n={i18n}>
                  <Uses promo={p} i18n={i18n} />
                </Ticket>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!shown.length && (
        <EmptyShelf
          icon="confirmation-number-outline-rounded"
          title={t(`promos.empty.${empty}.title`)}
          text={t(`promos.empty.${empty}.text`)}
          action={t(`promos.empty.${empty}.action`)}
          onAction={() => (empty === 'none' ? edit(NEW) : go(empty === 'on' ? 'over' : 'on'))}
        />
      )}
      {current && <PromoSheet key={current.code} promo={current} today={today} warning={warning} i18n={i18n} act={async (action) => void (await act(action))} onEdit={() => edit(current.code)} onClose={() => setOpenCode((code) => (code === current.code ? (remember({ id: null }, 'replace'), undefined) : code))} />}
    </div>
  );
}

export default function AdminPromos({ locale, ...rest }: Props & { locale: string }) {
  const i18n = createI18n(locale);
  const [door, knock] = useDoor('promos', i18n);
  return door.state === 'in' ? <PromosPage visit={door.visit} i18n={i18n} onLost={() => knock(true)} {...rest} /> : <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
}
