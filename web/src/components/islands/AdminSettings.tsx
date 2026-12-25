// The shop itself in the settings: its description, who sells, where to come
// and when (settings-place.tsx), and the return terms. The rest of the page is in settings-page.tsx.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { createI18n, LOCALES } from '@/lib/i18n';
import { icons as builtIn } from '@/lib/icons';
import { returnTerms } from '@/lib/returns';
import { businessFields, check, lineFits, termsIn } from '@/lib/settings';
import { shop, type Business } from '@/lib/shop';
import settingsJson from '@/data/settings.json';
import { Doorstep, useDoor } from './console-ui';
import { Field, haptic, Reveal, Switch } from './fields';
import { LINK, SettingsPage, type Editor, type PageProps } from './settings-page';
import { PlaceSection, type PlaceProps } from './settings-place';
import { PaperReceipt, ReturnDials, ShopFront } from './settings-visuals';
import { Beside } from './stage';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Button, ChoiceCard, ToolButton } from './ui';

function About({ values, keep, leave, shake, i18n, front }: Editor & { /** The home page's main photo, for the picture of the shop. */ front: string }) {
  const { t, intl, locale } = i18n;
  const language = new Intl.DisplayNames([intl], { type: 'language' });
  const field = 'shop.description';
  const { max } = settingsJson.fields[field];
  const start = values[field];
  const [text, setText] = useState<Record<string, string>>(Object.fromEntries(LOCALES.map(({ id }) => [id, typeof start === 'string' ? start : (start[id] ?? '')])));
  const [left, setLeft] = useState<string[]>([]);
  /** The language being written is the one shown. */
  const [seen, setSeen] = useState<string>(locale);
  return (
    <Beside stage={<ShopFront text={text[seen] ?? ''} language={LOCALES.length > 1 ? language.of(seen) : undefined} front={front} i18n={i18n} />}>
      {LOCALES.map(({ id }) => {
        const value = text[id]!;
        return (
          <div key={id} onFocusCapture={() => setSeen(id)}>
            <Field
              multiline
              label={LOCALES.length > 1 ? t('settings.inLanguage', { what: t(`settings.${field}`), language: language.of(id) ?? id }) : t(`settings.${field}`)}
              value={value}
              maxLength={max}
              hint={value.length > max * 0.8 ? t('settings.length', { count: value.length, max }) : undefined}
              error={left.includes(id) && !value.trim() ? t('settings.textMissing') : undefined}
              shake={value.trim() ? 0 : shake}
              onInput={(v) => {
                const now = { ...text, [id]: v };
                setText(now);
                keep(field, now, true);
              }}
              onBlur={() => (setLeft((now) => [...now, id]), leave(field))}
            />
          </div>
        );
      })}
    </Beside>
  );
}

const EMPTY: Business = { name: '', address: ['', ''] };
function Seller({ values, keep, leave, shake, i18n }: Editor) {
  const { t, l } = i18n;
  const field = 'shop.business';
  const [seller, setSeller] = useState<Business | null>(values[field]);
  const [left, setLeft] = useState<string[]>([]);
  if (!seller)
    return (
      <Beside stage={<PaperReceipt seller={null} i18n={i18n} />}>
        <div class="flex flex-col items-start gap-3 rounded-2xl border border-dashed border-outline-variant p-4">
          <p class="text-body-m">{t('settings.business.none', { name: shop.name })}</p>
          <Button type="button" variant="tonal" class="rounded-full" onClick={() => setSeller(EMPTY)}>
            <SvgIcon name="add-rounded" class="size-5" />
            {t('settings.business.add')}
          </Button>
        </div>
      </Beside>
    );
  const ids = seller.ids ?? [];
  const { address: lines, ids: rows } = businessFields;
  const change = (more: Partial<Business>, now = false) => {
    const next = { ...seller, ...more };
    setSeller(next);
    keep(field, next, !now);
  };
  /** One text of it: its error once it was left, or when publishing asked. */
  const text = (id: string, spec: { max: number; pattern?: string; required?: boolean }, value: string, missing: string) => {
    const wrong = !value.trim() ? (spec.required ? missing : '') : lineFits(spec, value) ? '' : t(`settings.business.${id}Wrong`);
    return {
      value,
      maxLength: spec.max,
      autoComplete: 'off',
      error: (left.includes(id) || shake > 0) && wrong ? wrong : undefined,
      shake: wrong ? shake : 0,
      onBlur: () => (setLeft((now) => [...now, id]), leave(field)),
    };
  };
  return (
    <Beside stage={<PaperReceipt seller={seller} i18n={i18n} />}>
      <div class="grid gap-3 @xl:grid-cols-2">
        <div class="flex flex-col gap-3">
          <Field label={t('settings.business.name')} icon="storefront-outline-rounded" required {...text('name', businessFields.name, seller.name, t('settings.business.nameMissing'))} onInput={(name) => change({ name })} />
          {seller.address.map((value, i) => (
            <Field
              key={i}
              label={t('settings.business.address', { number: i + 1 })}
              icon="location-on-outline-rounded"
              {...text(`address${i}`, { ...lines, required: i === 0 && !seller.address.some((x) => x.trim()) }, value, t('settings.business.addressMissing'))}
              onInput={(v) => change({ address: seller.address.map((x, n) => (n === i ? v : x)) })}
            />
          ))}
          {seller.address.length < lines.most && (
            <button type="button" data-ripple class={LINK} onClick={() => setSeller({ ...seller, address: [...seller.address, ''] })}>
              {t('settings.business.addLine')}
            </button>
          )}
        </div>
        <div class="flex flex-col gap-3">
          <Field label={t('settings.business.phone')} icon="call-outline-rounded" type="tel" inputMode="tel" {...text('phone', businessFields.phone, seller.phone ?? '', '')} onInput={(phone) => change({ phone })} />
          <Field label={t('settings.business.whatsapp')} icon="whatsapp" type="tel" inputMode="tel" hint={t('settings.business.whatsappText')} {...text('whatsapp', businessFields.whatsapp, seller.whatsapp ?? '', '')} onInput={(whatsapp) => change({ whatsapp })} />
          <Field label={t('settings.business.email')} icon="mail-outline-rounded" type="email" inputMode="email" {...text('email', businessFields.email, seller.email ?? '', '')} onInput={(email) => change({ email })} />
        </div>
      </div>
      <div class="flex flex-col gap-3">
        <h3 class="text-body-l font-medium">{t('settings.business.ids')}</h3>
        <p class="-mt-2 text-body-m text-on-surface-variant">{t('settings.business.idsText')}</p>
        {ids.map((row, i) => {
          const edit = (more: Partial<(typeof ids)[number]>) => change({ ids: ids.map((x, n) => (n === i ? { ...x, ...more } : x)) });
          const half = { label: !!row.value.trim(), value: !!l(row.label).trim() };
          return (
            <div key={i} class="grid animate-rise-in grid-cols-[minmax(0,1fr)_auto] items-start gap-2 @md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]">
              <Field label={t('settings.business.idLabel')} {...text(`label${i}`, { ...rows.fields.label, required: half.label }, l(row.label), t('settings.business.idMissing'))} onInput={(label) => edit({ label })} />
              <div class="col-start-1 @md:col-start-2">
                <Field label={t('settings.business.idValue')} {...text(`value${i}`, { ...rows.fields.value, required: half.value }, row.value, t('settings.business.idMissing'))} onInput={(value) => edit({ value })} />
              </div>
              <span class="col-start-2 row-start-1 pt-2 @md:col-start-3">
                <ToolButton icon="delete-outline-rounded" label={t('settings.business.idRemove')} onClick={() => change({ ids: ids.filter((_, n) => n !== i) }, true)} />
              </span>
            </div>
          );
        })}
        {ids.length < rows.most && (
          <button type="button" data-ripple class={LINK} onClick={() => setSeller({ ...seller, ids: [...ids, { label: '', value: '' }] })}>
            {t('settings.business.idAdd')}
          </button>
        )}
      </div>
      <AskFirst
        label={t('settings.business.remove')}
        question={t('settings.business.removeSure', { name: shop.name })}
        keep={t('common.cancel')}
        yes={t('settings.business.remove')}
        onYes={() => (setSeller(null), setLeft([]), keep(field, null))}
      />
    </Beside>
  );
}

function Days({ field, keep, leave, values, shake, i18n: { t } }: Editor & { field: 'returns.days' | 'returns.refundDays' }) {
  const { min, max } = settingsJson.fields[field];
  const [text, setText] = useState(String(values[field]));
  const [left, setLeft] = useState(false);
  const value = /^\d+$/.test(text.trim()) ? Number(text) : undefined;
  const wrong = check(field, value) === undefined;
  return (
    <Field
      label={t(`settings.${field}.label`)}
      value={text}
      inputMode="numeric"
      maxLength={String(max).length}
      autoComplete="off"
      error={(left || shake > 0) && wrong ? t('settings.range', { min, max }) : undefined}
      shake={wrong ? shake : 0}
      onInput={(v) => {
        setText(v);
        keep(field, /^\d+$/.test(v.trim()) ? Number(v) : undefined, true);
      }}
      onBlur={() => (setLeft(true), leave(field))}
    />
  );
}

function Returns(editor: Editor) {
  const { values, keep, i18n } = editor;
  const { t, country } = i18n;
  const own = termsIn(values);
  const [stay, setStay] = useState(false);
  const { within, refund, sendBack } = returnTerms(shop.country, new Date(), own);
  const period = (p: { days: number; working?: boolean }) => t(`return.period.${p.working ? 'working' : 'days'}`, { count: p.days });
  const place = country(shop.country);
  // What the law of the shop's own country already asks for, over what is chosen here.
  const law = [
    (within.days !== own.days || within.working) && t('settings.returns.law.days', { country: place, period: period(within) }),
    (refund.days !== own.refundDays || refund.working) && t('settings.returns.law.refund', { country: place, period: period(refund) }),
    sendBack !== own.sendBack && t('settings.returns.law.sendBack', { country: place }),
  ].filter(Boolean);
  const outcome = (id: (typeof own.outcomes)[number], on: boolean) => {
    const next = on ? [...own.outcomes, id] : own.outcomes.filter((o) => o !== id);
    setStay(!next.length);
    if (next.length) keep('returns.outcomes', next);
    else haptic([30, 40, 30]);
  };
  const reads = (
    <ReturnDials within={within} refund={own.outcomes.includes('refund') ? refund : undefined} i18n={i18n}>
      <p class="font-display text-title-l leading-snug text-pretty">
        {t(own.outcomes.length > 1 ? 'product.returns' : `product.returnsOnly.${own.outcomes[0]}`, { period: period(within) })} {t(`product.returnsCost.${sendBack}`)}
      </p>
      {law.map((text) => (
        <p key={String(text)} class="text-body-m text-on-surface-variant">
          {text}
        </p>
      ))}
      <p class="text-body-m text-on-surface-variant">{t('settings.returns.laws')}</p>
    </ReturnDials>
  );
  return (
    <Beside stage={reads}>
      <div class="grid gap-3 @md:grid-cols-2">
        <Days {...editor} field="returns.days" />
        <Days {...editor} field="returns.refundDays" />
      </div>
      <fieldset class="flex flex-col gap-2">
        <legend class="mb-2 text-body-l font-medium">{t('settings.returns.sendBack')}</legend>
        <div class="grid gap-2 @xl:grid-cols-2">
          {(['customer', 'shop'] as const).map((who) => (
            <ChoiceCard
              key={who}
              name="send-back"
              value={who}
              checked={own.sendBack === who}
              onPick={() => keep('returns.sendBack', who)}
              icon={builtIn[who === 'shop' ? 'storefront-outline-rounded' : 'person-outline-rounded']}
              title={t(`settings.returns.sendBack.${who}`)}
              detail={t(`settings.returns.sendBack.${who}Text`)}
            />
          ))}
        </div>
      </fieldset>
      <div class="flex flex-col gap-2">
        <h3 class="text-body-l font-medium">{t('settings.returns.outcomes')}</h3>
        <div class="grid gap-2 @xl:grid-cols-2">
          {(settingsJson.fields['returns.outcomes'].of as typeof own.outcomes).map((id) => (
            <div key={id} class="flex items-center justify-between gap-4 rounded-2xl border border-outline-variant/60 px-4 py-3">
              <span class="text-body-l">{t(`settings.returns.outcomes.${id}`)}</span>
              <Switch checked={own.outcomes.includes(id)} label={t(`settings.returns.outcomes.${id}`)} onChange={(on) => outcome(id, on)} />
            </div>
          ))}
        </div>
        <Reveal open={stay}>
          <p role={stay ? 'alert' : undefined} class="text-body-m text-error">{t('settings.returns.one')}</p>
        </Reveal>
      </div>
    </Beside>
  );
}

const BODY = { business: (e: Editor) => <Seller {...e} />, returns: (e: Editor) => <Returns {...e} /> };

export default function AdminSettings({ locale, front, zones, windows, ...rest }: PageProps & PlaceProps & { locale: string; front: string }): ComponentChildren {
  const i18n = createI18n(locale);
  const [door, knock] = useDoor('settings', i18n);
  if (door.state !== 'in') return <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
  return <SettingsPage page="shop" visit={door.visit} i18n={i18n} onLost={() => knock(true)} body={{ ...BODY, place: (e) => <PlaceSection {...e} zones={zones} windows={windows} />, about: (e) => <About {...e} front={front} /> }} {...rest} />;
}
