import { useEffect, useState } from 'preact/hooks';
import { accountBackend, AccountError, type Account, type AccountBackend, type Address, type Order } from '@/lib/account';
import { createI18n } from '@/lib/i18n';
import { OrderRow, type StatusIcons } from './orders-ui';
import { SvgIcon } from './SvgIcon';
import { AddressFields, Button, Field, LocalPreviewNotice, Notice, Spinner, emptyAddress, missingAddressFields, remainingErrors } from './ui';

export default function AccountDashboard({ locale, statusIcons, localCode }: { locale: string; statusIcons: StatusIcons; localCode: string }) {
  const i18n = createI18n(locale);
  const { t, href, country } = i18n;
  const [api, setApi] = useState<AccountBackend | null>();
  const [account, setAccount] = useState<Account | null>();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [editing, setEditing] = useState<'name' | 'address' | null>(null);
  const [name, setName] = useState('');
  const [address, setAddress] = useState<Address>(emptyAddress());
  const [errors, setErrors] = useState<Partial<Record<keyof Address, string>>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    accountBackend().then(async (b) => {
      setApi(b);
      if (!b) return;
      const me = await b.current();
      if (!me) {
        location.replace(href(`/account/sign-in/?next=${encodeURIComponent(location.pathname)}`));
        return;
      }
      setAccount(me);
      b.listOrders()
        .then(setOrders)
        .catch(() => setOrdersFailed(true));
    });
  }, []);

  if (api === null) return <Notice>{t('auth.unavailable')}</Notice>;
  if (!api || !account) return <Spinner label={t('common.loading')} />;

  const save = async (patch: Partial<Account>) => {
    setBusy(true);
    setMessage(null);
    try {
      setAccount(await api.updateAccount(patch));
      setEditing(null);
      setMessage({ tone: 'success', text: t('account.updated') });
    } catch (e) {
      setMessage({ tone: 'error', text: t(e instanceof AccountError ? e.key : 'auth.error.generic') });
    } finally {
      setBusy(false);
    }
  };
  const a = account.address;

  return (
    <div class="flex flex-col gap-6">
      <div class="flex flex-wrap items-end justify-between gap-4 pt-2">
        <h1 class="font-display text-display-s">{account.name ? t('account.hello', { name: account.name.split(' ')[0]! }) : t('account.helloNoName')}</h1>
        <Button variant="tonal" onClick={() => api.signOut().then(() => location.assign(href('/')))}>
          <SvgIcon name="logout-rounded" class="size-5" />
          {t('auth.signOut')}
        </Button>
      </div>
      <LocalPreviewNotice i18n={i18n} code={localCode} />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <div class="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div class="flex flex-col gap-3">
          {/* Profile */}
          <section class="flex flex-col gap-4 rounded-2xl bg-surface-container-low p-5 sm:p-6" aria-labelledby="profile-title">
            <div class="flex items-center justify-between gap-3">
              <h2 id="profile-title" class="flex items-center gap-3 text-title-l font-medium">
                <SvgIcon name="person-outline-rounded" class="text-on-surface-variant" />
                {t('account.profile')}
              </h2>
              {editing !== 'name' && (
                <Button variant="text" class="h-10 px-3" onClick={() => (setName(account.name), setEditing('name'))}>
                  <SvgIcon name="edit-outline-rounded" class="size-5" />
                  {t('common.edit')}
                </Button>
              )}
            </div>
            {editing === 'name' ? (
              <form
                class="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (name.trim()) save({ name: name.trim() });
                }}
              >
                <Field id="profile-name" label={t('auth.name')} value={name} onInput={setName} autoComplete="name" required maxLength={120} />
                <div class="flex gap-2">
                  <Button type="submit" busy={busy}>{t('common.save')}</Button>
                  <Button type="button" variant="text" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
                </div>
              </form>
            ) : (
              <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-body-l">
                <dt class="text-on-surface-variant">{t('auth.name')}</dt>
                <dd>{account.name || '-'}</dd>
                <dt class="text-on-surface-variant">{t('auth.email')}</dt>
                <dd class="break-all">{account.email}</dd>
              </dl>
            )}
          </section>

          {/* Default address, used to fill in checkout */}
          <section class="flex flex-col gap-4 rounded-2xl bg-surface-container-low p-5 sm:p-6" aria-labelledby="address-title">
            <div class="flex items-center justify-between gap-3">
              <h2 id="address-title" class="flex items-center gap-3 text-title-l font-medium">
                <SvgIcon name="location-on-outline-rounded" class="text-on-surface-variant" />
                {t('account.address')}
              </h2>
              {editing !== 'address' && a && (
                <Button variant="text" class="h-10 px-3" onClick={() => (setAddress(a), setEditing('address'))}>
                  <SvgIcon name="edit-outline-rounded" class="size-5" />
                  {t('common.edit')}
                </Button>
              )}
            </div>
            {editing === 'address' ? (
              <form
                class="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  const missing = missingAddressFields(address, i18n);
                  setErrors(missing);
                  if (Object.keys(missing).length === 0) save({ address });
                }}
              >
                <AddressFields i18n={i18n} value={address} onChange={(a) => (setAddress(a), setErrors((e) => remainingErrors(e, a)))} errors={errors} />
                <div class="flex gap-2">
                  <Button type="submit" busy={busy}>{t('common.save')}</Button>
                  <Button type="button" variant="text" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
                </div>
              </form>
            ) : a ? (
              <address class="text-body-l not-italic">
                {a.name}
                <br />
                {a.line1}
                {a.line2 && (
                  <>
                    <br />
                    {a.line2}
                  </>
                )}
                <br />
                {a.postalCode} {a.city}
                <br />
                {country(a.country)}
              </address>
            ) : (
              <div class="flex flex-col items-start gap-3">
                <p class="text-body-m text-on-surface-variant">{t('account.noAddress')}</p>
                <Button variant="tonal" onClick={() => (setAddress(emptyAddress(account.name)), setEditing('address'))}>
                  {t('account.addAddress')}
                </Button>
              </div>
            )}
          </section>
        </div>

        {/* Orders */}
        <section class="flex flex-col gap-3 rounded-2xl bg-surface-container-low p-3 sm:p-4" aria-labelledby="orders-title">
          <h2 id="orders-title" class="flex items-center gap-3 px-2 pt-2 text-title-l font-medium">
            <SvgIcon name="receipt-long-outline-rounded" class="text-on-surface-variant" />
            {t('account.orders')}
          </h2>
          {ordersFailed ? (
            <Notice tone="error">{t('account.ordersFailed')}</Notice>
          ) : orders === null ? (
            <Spinner label={t('common.loading')} />
          ) : orders.length === 0 ? (
            <div class="flex flex-col items-start gap-3 px-2 pb-2">
              <p class="text-body-m text-on-surface-variant">{t('account.noOrders')}</p>
              <a href={href('/')} data-ripple class="state-layer press-morph inline-flex h-12 items-center bg-primary px-6 text-label-l font-medium text-on-primary">
                {t('common.keepShopping')}
              </a>
            </div>
          ) : (
            <ul class="flex flex-col gap-2">
              {orders.map((o) => (
                <li key={o.orderId}>
                  <OrderRow order={o} i18n={i18n} icons={statusIcons} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
