# Z-Shopping

A shop template: one codebase that serves many shops, each with its own name,
look, languages, currency, catalogue and plan. Z-Shopping is the first shop
made with it. The site is built with Astro and
TypeScript and hosted on AWS Amplify; the backend is Python on AWS (CDK, Lambda,
DynamoDB, Cognito, API Gateway).

## Layout

| Folder | What it holds |
|---|---|
| `web/` | The Astro site: pages, components, the Material 3 Expressive design tokens and the product catalogue |
| `web/src/shops/<shop>/` | All that is particular to one shop: `shop.json` (name, plan, country, currency, languages), theme, emblem, products, brands, stock snapshot, home-page picks, delivery methods and public files. The site and the backend both read these files, and the build fails with a list of problems if one points at something missing or lacks a translation |
| `web/src/data/` | What every shop shares: categories, order statuses, languages, exchange rates, search tuning and the plans |
| `web/src/i18n/` | Interface text, one file per language (`en.json`, `fr.json`) |
| `web/src/assets/products/` | Product photos, optimised to WebP at build time |
| `web/src/assets/library/` | The original photo library, kept for future products. Nothing here ships unless a page imports it |
| `infra/` | The Python backend: CDK stack, Lambda handlers, seed script and tests |
| `Idea/` | Design inspiration |
| `amplify.jsonc` | Amplify Hosting build settings |

## Requirements

Node 22.12 or later, pnpm 10.20 (`corepack enable`), uv, and Python 3.13
(uv installs it if needed). Deploying the backend also needs AWS credentials.

## Commands

Run everything from the repo root with pnpm:

| Command | What it does |
|---|---|
| `pnpm install` | Install the web and CDK dependencies |
| `pnpm dev` | Start the site at http://localhost:4321 |
| `pnpm shop <shop> <dev\|build\|preview>` | The same for another shop, for example `pnpm shop maison-sanaga dev` |
| `pnpm shop:new <shop> ...` | Make everything a new shop starts with (see "Setting up a shop") |
| `pnpm shop:setup <shop>` | Set up a shop made on the Shops page: its backend, then its site (see "Setting up a shop") |
| `pnpm shop:update <shop> [<shop> ...]` | Bring shops to the version of the code you are in (see "Updating the shops") |
| `pnpm shop:theme <shop>` | Generate a shop's colours from the `themeSeed` in its `shop.json` |
| `pnpm address:data` | Refresh the address and phone rules of every country |
| `pnpm market:data` | Refresh the exchange rates and every country's time zones, hours and days off |
| `pnpm check` | Type-check the site |
| `pnpm build` | Build the static site into `web/dist` |
| `pnpm preview` | Serve the built site, with the production CSP |
| `pnpm infra:test` | Run the Python tests (uv installs the Python dependencies) |
| `pnpm infra:synth` | Generate the CloudFormation template |
| `pnpm infra:deploy -- -c siteOrigins=https://<your-amplify-domain>` | Deploy the backend |
| `pnpm platform:synth` | Generate the template of what all the shops share |
| `pnpm platform:deploy` | Deploy it, once, before the first shop |
| `pnpm staff -- --add <email> --name <name>` | Give someone an account to run the platform (see "Who gets in") |
| `pnpm seed -- --table <ProductsTableName> --stock-table <StockTableName>` | Load the catalogue and opening stock into DynamoDB (`--shop <shop>` for another one) |
| `pnpm dispatch -- --table <OrdersTableName> --order <number>` | Send an order out with a courier (see "Handover code") |
| `pnpm message -- --table <OrdersTableName> --order <number>` | Write a customer the message their order calls for (see "Order messages") |
| `pnpm returns -- --table <OrdersTableName>` | See what customers send back and take each return a step further (see "Returns") |
| `pnpm message:templates` | Print the WhatsApp templates to have approved |
| `pnpm stock -- ...` | Change how many are left of one colour and size (see "Stock") |

## Shops

`SHOP` names the folder in `web/src/shops/` a build is for; without it, the
build is Z-Shopping's, in its own name and colours. `maison-sanaga` is only a
test shop, never to be published: an invented boutique in Douala, French
first, with prices in XAF and the Essential plan. It proves that a second
shop goes up from its settings alone.

### Setting up a shop

There are two ways, with the same questions and the same start:

- **On the Shops page**, for the platform's people: *Add a shop* asks for its
  name, country, look, plan and delivery, and shows it as it takes shape.
  Nothing is added to the code: its answers stay in the platform's table.
- **With a command**, which writes a folder in `web/src/shops/`. That suits a
  shop whose files will be worked on by hand.

**From the Shops page**, the shop is then set up by itself, in about 20 minutes,
if the platform was deployed with `-c github=...` (see "Deploying"): a build
job makes its backend and its Amplify app, and the page follows along. If it
stops, *Try again* starts it once more. Without that option, the page gives the
command that does the same from a computer with AWS access:

`pnpm shop:setup chez-awa`

Options for the backend can follow, such as `-c pawapay=sandbox`. The shop's
short name, country, currency and languages stay as they were made; the rest can
change later. Its site is built from the answers each time: Amplify keeps them
as `SHOP_ANSWERS`, with its address as `SHOP_URL`, and `web/scripts/shop-made.mjs`
writes the folder from them. Go on with step 3 below.

**With the command**:

`pnpm shop:new chez-awa --name "Chez Awa" --country CM --delivery 1500`

`--delivery` is what a parcel costs in the shop's own country, in its currency.
In a terminal, it asks for what is missing among these four. The rest may be left out:

| Option | Without it |
|---|---|
| `--languages fr,en` | Every language of the site, the country's own first; the first one is the default |
| `--currency XAF` | The country's |
| `--plan essential` | `essential` |
| `--colour "#7A1F35"` | A warm brown; every colour of the shop is made from it |
| `--letters CA` | The first letters of the first two words of the name, on its emblem |
| `--days 1-5` | 1 to 5 working days for delivery |
| `--url https://...` | A made-up address, to replace in `shop.json` once there is one |

The shop has nothing to sell yet, so its site says that it opens soon. It is
paid by mobile money where people have it, else by card, and in cash on
delivery. Its photos are silk drawn in its colour until it sends its own.
`web/src/data/new-shop.json` holds what all new shops start with.

1. **Look at it.** `pnpm shop <shop> dev`, with `?as=owner` for its own pages.
   Correct what is wrong in its folder, or delete the folder and start again.
2. **Put it online**, as in "Deploying": the platform again with its address, a
   backend with `-c shop=<shop>`, and an Amplify app with `SHOP=<shop>`. There is
   nothing to seed. Every shop is deployed on its own.
3. **Switch its payments on**, as in "Payments". The accounts and their keys
   belong to the shop. Until then, only cash on delivery works.
4. **Name its owner** from `<address>/<language>/admin/team/` (see "Who gets in").
   The Shops page shows how far each shop is.
5. **The owner does the rest there:** the first products with their stock, then
   the registered details for receipts, the delivery areas and prices, the return
   terms, the name and emblem, and the home page. The shop opens when its first
   product is published. Until products are picked for the home page, it shows
   the ones on sale by itself.
6. **Before customers come**, order something in every way it takes payment, send
   it, hand it over with its code, and return it.

Prices are whole units of the shop's currency. Only departments with products
are shown, and a shop that sells just its own label has no brands page.

`persona.json` holds the invented people used to review pages on the dev
server: `?as=shopper`, `?as=visitor` (orders placed without an account),
`?as=new` or `?as=guest` in the shop, and `?as=owner`,
`opening`, `manager`, `packer`, `catalogue`, `accounts`, `support`, `unstaffed`
or `passerby` on the shop's own pages.

Work on one shop at a time in a checkout: Astro keeps its work in progress in
`web/.astro/`, so building or checking one shop breaks a dev server running for
another until it restarts.

## Prices and currencies

A shop writes its prices in one currency and is paid in it. Shoppers see them
in their own country's currency, rounded the way prices in it are written, and
checkout and the order page state the amount really charged. The country comes
from the account, the shopper's choice, or the device's time zone and
languages; nothing is looked up over the network.

`pnpm market:data` writes the rates and the time zones into `web/src/data/`,
so run it before a release. It compares two sources, and leaves out a currency
they disagree on: those countries see the shop's own currency. Our own rules
are in `markets.json`: official parities with the euro such as the CFA francs,
and which currencies are written as a code.

## Addresses

The address form follows the country it is for: which fields there are, their
order and names (ZIP code, PIN code, Eircode, prefecture, emirate), which are
compulsory, and what a postcode and a phone number look like. The rules for
every country are generated by `pnpm address:data` from Google's address data
(CC BY 4.0) and libphonenumber (Apache 2.0) into `web/src/data/address/`, and
the order API checks against the same file, shipped to it as a Lambda layer.

Our own rules are in `rules.json` there. Where a postcode is compulsory, the
street address finds the door and the phone is optional. Elsewhere the phone is
compulsory and a landmark is asked for; with no postcodes at all, as in
Cameroon, the quarter and the landmark are compulsory and the street is not.
`streetAddressed` lists the exceptions.

## Delivery areas

A shop's `shipping.json` lists its delivery methods, then its areas: where each
one is, and what every method costs there, from what amount it is free, and how
many working days it takes. An area is a list of countries, or `"*"` for the
rest of the world with `except` for the ones left out, and can be narrowed to
some `cities`, `regions` (codes as in `subdivisions.json`) or `postcodes`
(their first characters). An address belongs to the first area that covers it,
so narrow areas come before wide ones. An area with no methods is a place the
shop does not deliver to, and so is anywhere no area covers.

That file is what a shop starts with; its owner changes areas, prices and
methods from the Settings page (see "Settings").

Checkout prices delivery once the address is known, and the order API prices it
again from the same rules. The bag and product pages say only what holds for the
shopper's whole country. The site sends the delivery price it showed
(`shippingCents`): if delivery now costs more, or is no longer offered, the order
is refused with a 409 (`delivery`) instead of costing more than agreed. An order
keeps the days it was promised and the name its method had, so a later change
moves neither. The build refuses an area that is never reached, or that names an
unknown country, region or method.

## Payments

A shop's `payments.json` lists the ways to pay it starts with, in order. Its
owner turns them on and off, orders them, limits cash and asks for a part of it
first from the Settings page, but cannot change the company behind one: that decides where the money goes.

| Way | Offered when | Paid |
| --- | --- | --- |
| `mobile_money` | the shopper's country, else the one it goes to, has wallets | on the provider's page |
| `card` | always | on the provider's page |
| `cash` | the delivery area is in `areas`, up to `upTo` | to the courier |

Mobile money and cash are asked for in the money of the country, so they are
offered only where that is the shop's own currency or at an official parity
with it (`fixed` in `markets.json`): the shop never carries an exchange risk.
Cash is rounded to coins in use (`cash` in the same file). `pnpm wallets:data`
rewrites `wallets.json`, the countries, operators and currencies pawaPay
reaches. The site and the order API apply the same rules, and are tested with
the same examples (`web/src/lib/payments.cases.json`).

An order can be paid at checkout or later from its page, and another way can be
picked after a failure. An order paid in cash is confirmed at once, unless the
shop asks for a part first.

### A part before a cash order leaves

`first` on the shop's `cash` way asks for something online before the parcel
leaves: `"delivery"`, what delivery costs, or a share in percent, one of those in
`payments.methods` of `web/src/data/settings.json`. The courier collects the
rest. The part is paid with the shop's online ways, so cash is not offered to
someone who can use none of them. An order with free delivery has nothing to pay
first under `"delivery"`.

The order waits, holding its pieces as any unpaid one, and is confirmed when the
part comes in. It is never `PAID`, and does not count towards the limit on unpaid
orders. The server refuses a choice that shows less than it would ask for.

A part paid first goes back if the order is cancelled before it leaves. Once it
has left, `keeps` in the `cancelReasons` of `web/src/data/admin.json` says when
the shop may keep it for the trip: `always`, for a parcel that was refused or
whose customer cannot be reached, or `unlessLaw`, for one who changed their mind
where the law does not give delivery back. Whoever cancels says which, the
customer reads it on their order, and it can still be given back later. Both need
the right to confirm refunds. Have a lawyer check this for each country.

The providers are pawaPay (mobile money) and Stripe (cards), each behind the
same small interface in `infra/functions/payment_providers.py`, so another
company can be added there. Both are off until you switch them on:

1. Open an account with the provider and store its key by hand in Secrets
   Manager as `<shop>/pawapay-key` or `<shop>/stripe-key`.
2. Deploy with `-c pawapay=sandbox` and `-c stripe=sandbox` to test, and
   `live` for real money. Sandbox mode refuses a live Stripe key.
3. In the provider's dashboard, send notifications to
   `<ApiUrl>/payments/pawapay` (deposits) or `<ApiUrl>/payments/stripe`
   (`checkout.session.completed`, `.async_payment_succeeded`, `.expired`).
4. Build the site with `PUBLIC_PAYMENT_PROVIDERS`, such as `pawapay,stripe`.

Stripe does not open accounts in every country, Cameroon among them, so a shop
registered there needs another card provider or sells without cards. Money is
given back in the provider's dashboard, by hand (see "Returns"). The function
logs an error with the payment to give back if an order is ever paid twice.
On the dev server, a test page stands in for both providers.

## Plans

`web/src/data/plans.json` lists the plans, cheapest first, and the lowest one
that has each feature; code asks `hasFeature()` (`web/src/lib/plan.ts`).
Loyalty tiers, several places for stock, automatic order messages and alerts on
products are gated this way. A feature with an API must be refused there too
(`infra/functions/terms.py`), since hiding it on the site is not a lock.

The `plan` in `shop.json` is only the one a shop starts on. The platform's people
move it to another, or suspend it, on its page in the console. That is kept as
the shop's terms, in the platform's Staff table, which the shop can read and
never write; it needs no deployment.

- **Another plan** counts at once in the shop's APIs. Nothing is deleted: what
  the plan leaves out stops, and works again if the plan comes back.
- **A suspended shop** takes no new order and no payment. Orders already paid go
  on, with their delivery and returns, and its team keeps its access. Customers
  read that it is closed for now; only the team reads why. The reasons are in
  `web/src/data/staff.json`.
- **The site follows.** Its APIs answer at once, and its pages once Amplify has
  built it again, which the change starts by itself through an event. Until then
  the shop's page says that the site is behind, and can ask for it again.

## Languages

Every page exists once per language under `/<language>/` (`/en/`, `/fr/`).
The bare domain sends visitors to the language they chose before, or their
browser's language. To add a language, add it to `web/src/data/locales.json`
and to the shop's `shop.json`, add `web/src/i18n/<id>.json`, and add its translation to every translated
field in the data files; the build lists anything still missing.

## Accounts, checkout and orders

Sign-in, sign-up, password reset, the account page, checkout and order
tracking run in the browser against Cognito and the order API. The web app
finds them through these settings, set as Amplify environment variables (or in
`web/.env.local` for local work), using the stack outputs:

| Setting | Stack output |
|---|---|
| `PUBLIC_API_URL` | `ApiUrl` |
| `PUBLIC_PHOTOS_URL` | `PhotosUrl` |
| `PUBLIC_AWS_REGION` | `Region` |
| `PUBLIC_USER_POOL_ID` | `UserPoolId` |
| `PUBLIC_USER_POOL_CLIENT_ID` | `UserPoolClientId` |
| `PUBLIC_AUTH_DOMAIN` | `AuthDomain` (social sign-in only) |
| `PUBLIC_AUTH_PROVIDERS` | `AuthProviders` (social sign-in only) |
| `PUBLIC_PAYMENT_PROVIDERS` | `PaymentProviders` (once a payment provider is on) |
| `PUBLIC_MESSAGE_CHANNELS` | `MessageChannels` (once messages are on) |
| `PUBLIC_STAFF_API_URL` | `StaffApiUrl`, from the `ShopPlatform` stack |
| `PUBLIC_STAFF_POOL_ID` | `StaffPoolId`, from the `ShopPlatform` stack |
| `PUBLIC_STAFF_CLIENT_ID` | `StaffClientId`, from the `ShopPlatform` stack |

Social sign-in (Google, Facebook and Instagram) is optional. Store each
app secret in Secrets Manager (`<shop>/google-client-secret`,
`<shop>/facebook-app-secret`, `<shop>/instagram-app-secret`), then
deploy with `-c authDomainPrefix=<name>` plus `-c googleClientId=<id>`,
`-c facebookAppId=<id>` and `-c instagramAppId=<id>` for the providers you
want. In the Google and Facebook consoles, allow
`https://<name>.auth.<region>.amazoncognito.com/oauth2/idpresponse` as the
redirect URL.

Cognito has no built-in Instagram provider, so Instagram goes through a
small OpenID Connect bridge on the API (`infra/functions/instagram_oidc.py`)
that signs tokens with a KMS key. In the Meta app (Instagram API with
Instagram Login), set the redirect URL to `<ApiUrl>/oidc/instagram/callback`.
Instagram only lets business and creator accounts sign in, and shares no
email address: those accounts get a placeholder on the reserved `.invalid`
domain, which the site never shows. The sign-in pages only show the providers listed in
`PUBLIC_AUTH_PROVIDERS`; the local stand-in shows all of them.

The same settings add the API and Cognito origins to the CSP. Without them,
`pnpm dev` uses a local stand-in that keeps accounts and orders in the
browser (every confirmation code is `123456`, and a banner says so), and a
production build shows accounts as unavailable.

How orders are paid is described under "Payments"; with no provider switched
on, an order is saved as awaiting payment.

### Without an account

What was typed at checkout is kept in the tab until the order is placed
(`web/src/lib/checkout-draft.ts`), and the browser's Back goes one step back.
Pages that show an account or an order load again on Back and after signing out
in another tab (`web/src/lib/fresh-page.ts`), so nothing private stays on screen.

Checkout asks for no account: a name, an address and a phone number are enough.
Each order placed that way has a secret key. The browser that placed it keeps
the key, and the order's link carries it after the `#`, so it is in no log.
`/<language>/track/` lists the orders placed on the device, and finds one again
by its number and phone. A courier and the shop's staff know both of those, so an
order found that way shows its steps and pieces, but never the name and address,
the handover code or where its messages go, nor what it cost once it has left,
and nothing can be sent back from there. The link does all of it
(`infra/functions/guest.py`).

The owner decides who may order like this, on the Settings page (`guests` in
`payments.json`): `anyone`, `online` for only those who pay before it leaves, or
`account` for nobody. Orders for one phone number count together towards the
limit on unpaid ones. Staff see such orders marked, and never the key.

### Receipts

The print button on an order's page prints, or saves as a PDF, a document made
for paper (`web/src/components/islands/Receipt.tsx`) instead of the page. It is
a receipt only once the money is in: online when the provider confirmed the
payment, on delivery once the parcel was handed over. Until then, and for a
cancelled order, it is an order summary that says it is not a receipt
(`web/src/lib/receipt.ts`). Its sums are the ones kept with the order, in the
shop's currency, with what was paid in the currency it was paid in. Name the
seller on it from the Settings page, or in `business` in `shop.json`: registered
`name`, `address` (a list of lines), and optionally `phone`, `whatsapp` (with the
country code), `email` and `ids` (registration and tax numbers, each with a
`label` and a `value`). It shows no
VAT, so it does not replace a tax invoice where the law asks for one.

### Sharing a piece

The share button of a product opens a picture of it with its name, its price and
the day of that price, the shop's emblem and a code that opens its page. It is
drawn in the browser, in the shop's own colours and faces, and is sent through
the phone's own share sheet, or saved where a browser cannot send files. The
shop's staff have the same button on a product's page in the console: there the
price is in the shop's currency, and a product that is off sale has no button.
A piece with no size left says so on the picture.

`web/src/data/share-card.json` lists the formats (their size in pixels, and how
much of the top and bottom the apps cover with their buttons, where nothing is
written), the looks, and the size and quality of the photos.
`web/src/lib/share-card.ts` decides what goes where and
`web/src/lib/share-card-draw.ts` paints it. What a product brings to its picture
is in `/share/<id>.json`, read only when someone opens it.

Every page also names itself, with a picture, for apps that show a preview of a
link (Open Graph). The price is left out of it, since they keep a preview long
after a price has changed.

The digits as tall as capitals on the picture come from
`web/src/assets/fonts/cormorant-garamond-lining-digits.woff2`, taken from
Cormorant Garamond (SIL Open Font License, beside it), because a canvas cannot
ask a face for them.

### Slow, costly or lost connections

`web/src/data/connection.json` has the rules of all of this.

- **Data saver.** A switch in the phone menu and at the foot of every page. Photos
  come about `photoPixels` wide on the screen, a card has one photo instead of
  two, and a product's photo is fetched whole only with "Sharper photo". It turns
  itself on, and says so once, when a phone asks to save data or the connection is
  one of `connections`; what the shopper chose always wins. Photos keep their
  files: only the `sizes` they claim change, before the browser picks one
  (`web/src/scripts/head-init.mjs`, and `worker.js` from the second page on).
- **Pages kept on the device.** A service worker (`web/src/scripts/worker.js`,
  served as `/sw.js`) keeps the pages and photos a shopper opened, up to `keep`,
  and from the first visit the bag, the search index and the page that stands in
  for one that is not there. A page always comes from the network first; after
  `waitSeconds` its copy is shown, with the time it was kept. Files named after
  their contents (`/_astro/`) are fetched once.
- **Never kept:** the pages of staff, accounts and checkout (`never`),
  and anything from the shop's API. Copies hold no personal data: the bag and the
  account are filled in by the page from what the browser already has.
- **An order sent again** after the connection dropped is the same order. The
  browser sends a random `attempt` with it, the same for the same order during
  `attemptMinutes`; `POST /orders` and `/guest/orders` give back the order that
  attempt already made, unless it was cancelled. Only a hash of it is saved.
- **Taking the worker back.** With `"worker": false`, the next build tells every
  browser that comes by to drop it and all it kept.

The dev server has no worker, so pages there are always the newest. Add `?net=off`
to any page to see it without a connection, and `?net=on` to go back; the page
that stands in is `/<language>/offline/`. To try the worker itself, use
`pnpm build` and `pnpm preview`.

## The shop's own pages

The people who run the shop work from `/<language>/admin/`, made for a phone
first. Every plan has it. So far it holds the orders, the products, the settings
and the team. The orders are in five lists: to send, on the way, returns, not
paid and finished. An order opens on what to do next:
pack it, send it with a courier or a carrier, mark it as arrived, answer a
return, or cancel it. It also gives the customer's phone, address and payment,
and writes the message the order calls for, in their language, ready to send on
WhatsApp. An order is found by its number, name or phone.

- **Proof.** Staff never see a customer's handover code. Marking a parcel as
  arrived without it is possible, and the order then says it was the shop's word.
- **Money.** None moves by itself. A paid order can only be cancelled once you
  confirm you gave the money back, on the provider's site.
- **Stock.** Cancelled pieces go back on sale, unless they are missing or damaged.
- **Customers cancel too**, from the order's page (`infra/functions/cancel.py`,
  with the steps in `customerCancels` of `admin.json`). One that nobody paid for
  or started packing is cancelled at once, or as soon as a payment page still
  open for it has closed. For one that was paid or packed they ask instead: the order then says so in the shop's lists, and the shop gives
  the money back and cancels it. Once it left, they can only return it.
- **Packed by mistake.** Until it leaves, an order that was marked as packed can go
  back to be packed; its customer is told nothing. Its history keeps both steps.
- **Two people at once.** A step already taken by someone else is refused, and
  the order shows where it is now. Its history names who took each step; the
  customer never sees that.

`web/src/data/admin.json` holds the lists and the reasons to cancel, each with
what the customer reads. The commands below do the same from a computer.

### Products and prices

Owners, managers and whoever has the Catalogue role set prices and take products
off sale from the Products page, add products, and edit their texts, photos,
colours, sizes and measurements. `products.json` holds what the shop starts with; the Products
table holds what staff changed since.

A price, and what is on sale:

- **In force at once.** The next order pays the new price, and a product off sale
  cannot be ordered. Pages that are open or were built before ask
  `GET /availability?ids=`, which answers with the price and what is off sale
  beside the stock: lists, home page, search, favourites and the bag follow it.
  The page of a product off sale stays, for whoever has its link, as sold out.
- **No surprise at the till.** The bag says when a price changed. Checkout sends
  the total the customer saw, and the order is refused, with the new prices, if it
  is no longer right.
- **Prices to check.** Products with `pricePlaceholder` in `products.json` have an
  example price. They wait in a list of their own until someone changes the price
  or says that it is right.
- **Slips of the finger.** A price under half or over twice the one before is
  asked about first. `web/src/data/catalogue.json` holds these limits, the quick
  changes on offer and the countries whose price is shown.
- **What changed.** Each product keeps its last 20 changes, with who made them and
  when, and any earlier price can be put back. If two people change a price at the
  same time, the second is refused and sees the new one.
- **The site is built again** after a change, so its pages start with the right
  prices, on the Amplify app given under "Settings". Several changes in a row
  share a build. `pnpm seed` can be run again at any time: it leaves alone all
  that staff changed.

Texts, photos, colours, sizes and measurements, and new products:

- **A draft first.** The editor goes through photos, texts, choices, measurements
  and publishing, beside the product as customers will see it, and saves by itself. Only staff see
  the draft, any of them can go on with it, and it says what is still missing.
- **One step at a time.** The next step opens once this one has what a product
  cannot do without: a photo; the name and description in every language, the
  department, kind and brand; a colour, a size and the price. The API refuses to
  publish without them too. `nameLeast` and `descriptionLeast` in
  `web/src/data/catalogue.json` are the shortest texts it takes. A name the shop
  already has is pointed out, not refused.
- **Publishing** puts it in the Products table as a new edition and has the site
  built again. The build asks `GET /catalogue` for the products staff edited or
  added, copies their photos into the site and lays both over `products.json`
  (`web/products.mjs`). If the API does not answer, the build stops, and the shop
  stays as it was.
- **Going back.** The history of a product says what each edition changed. "Put
  back how it was before" makes a draft of the edition before it, to look at and
  publish. Drafts and earlier editions are in the Settings table.
- **Photos** are made smaller in the browser, which also takes out what the camera
  wrote in them, such as the place. They go straight to a private bucket of the
  shop, with a permission for that one file, and the API reads how each one begins
  before it is used. Its address is the `PhotosUrl` output: without
  `PUBLIC_PHOTOS_URL` the browser refuses to send or show them.
- **Limits** (lengths, number and size of photos), the colours on offer and the
  sizes of each department are in `web/src/data/catalogue.json`. Departments, their
  kinds and the brands still come from the data files.
- **Not counted yet.** A product added here is always available, until someone says
  on the Stock page how many there are.

### Measurements

Each size of a product can have its measurements, taken on the product itself:
the inside of a shoe, a shirt laid flat, the case of a watch. Staff type them in
the editor, one size at a time, beside a drawing that shows where to measure.
They can be left out, since a product is never shown with a number nobody took.

- **Which ones.** `web/src/data/measures.json` says what each department or kind
  is measured by, the least and the most that make sense, and what counts as
  close. The API checks by the same file (`infra/functions/pieces.py`), and both
  are held to the examples in `web/src/lib/measures.cases.json`. A size that
  measures less than the one before it is asked about, not refused.
- **For shoppers.** The size picked shows its measurements on the product page.
  "Measurements" there opens them for every size, with the drawing and how each
  is taken, in centimetres or inches (inches first in the countries under
  `inches`). Watches and rings go by the millimetre.
- **Compare with yours.** The shopper measures one they own. Each difference is
  divided by what is close for that measurement (`near`), and the size with the
  smallest sum is the closest; of two that are equal, the larger. When any
  difference is more than `near`, the page says that no size is close. What they
  type stays on their device.
- **Not measured yet.** The page then says "Size help", which leads to the shop's
  contacts and says how long there is to return it.
- **Drawings** are in `web/src/lib/measure-drawings.ts`. A new kind needs one with
  a line for each of its measurements, and a test checks that.

They are kept in whole millimetres, under `measures` of the product. The ones in
`persona.json` are invented, and only the dev server shows them.

### Settings

Owners and managers change the shop from four pages, listed under `pages` in
`settings.json`: its description, who sells (printed on receipts) and the return
terms, where customers can come and when it is open, in `/admin/settings/`; its
name, emblem and colour in `/admin/settings/brand/`; where it delivers, how, for
how much, and how it is paid in `/admin/settings/delivery/`; and its home page
in `/admin/settings/home/`. A shop's own files in `web/src/shops/<shop>/` hold
what it starts with; the Settings table holds what it changed since.
`web/src/data/settings.json` lists what can be changed and within what limits.

- **Draft, then publish.** A change is kept as soon as it is made, and only the
  team sees it until someone publishes. If someone else changed the draft in the
  meantime, publishing is refused, so nobody publishes what they have not seen.
- **Undo.** Each publication is a version, with who made it and when. Going back
  to one puts it in the draft first. The page lists the last 20.
- **How it reaches the shop.** The site is static, so it is built again: the
  build asks `GET /settings` for what was published and lays it over the shop's
  files (`web/published.mjs`). If it gets no answer the build stops, and the site
  stays as it was. The page tells when the shop shows the new version.
- **Orders keep their terms.** An order is saved with the return terms of that
  day. For an hour after a change (`promiseMinutes`) it gets the kinder of the
  old and the new ones, since the site takes a few minutes to show them. The same
  goes for delivery (the lower price, the longer days) and for a way to pay that
  was just turned off.
- **The home page.** Its layout is made of ready parts: the opening (a main
  photo, two departments and one product in the spotlight), and below it up to
  five sections that can be moved, left out and filled. Photos come from the
  shop's products or are sent like theirs, and the build copies the published
  ones into the site (`web/products.mjs`). A picked product that is off sale
  gives its place to the next featured one, and a department with nothing on
  sale to the fullest one not on the page yet (`onSale` in
  `web/src/lib/home.ts`), so nothing on it leads nowhere.
- **About the shop.** `/<language>/about/`, linked from the foot of every page and
  the phone menu, says who the shop is: its contacts, hours, address and the way
  there, who sells, what buying there means, and how to tell that a site or a
  message is really the shop's. It is made only of settings (`shop.business`,
  `shop.place`, `shop.hours`), and what has not been given yet is said, never
  invented. A shop can be *online only*: no address or way there is shown, and
  its hours are when it answers.
- **Hours.** Up to two spans a day, on the half hour. They are read in the shop's
  time zone, wherever the visitor is; one is asked for only in a country with
  several. The site is static, so whether the shop is open is worked out in the
  browser (`web/src/lib/hours.ts`), with "closes soon" in the last 30 minutes
  (`soon` in `settings.json`). Public holidays are not known, and the page says so.
- **The brand.** A shop has one colour (`themeSeed`), and every shade in light and
  in dark is drawn from it (`web/src/lib/theme.mjs`, also behind
  `pnpm shop:theme`), so texts can always be read; one with almost no hue gives a
  black and white shop. The emblem is the shop's `emblem.svg`, or one drawn from
  up to three letters or a logo inside a frame (`web/src/lib/emblem.mjs`, frames
  in `emblem-frames.json`). The build puts both in place of `theme.css` and
  `emblem.svg`; those files stay as they are, and serve again when the shop goes
  back to them. The published name is also used in messages to customers and in
  the console. The registered name on receipts is a setting of its own, and so is
  the sender of text messages, which is registered with the operators.
- **Checked together.** Areas, methods and ways to pay depend on each other, so
  they are checked as a whole on every change, by the page and by the API: every
  area can be reached, uses known methods, countries and regions, the shop's own
  country keeps a delivery, and at least one way to pay stays on. An area goes in
  the list by how exact it is: parts of countries, then countries, then the rest.
- **Try an address.** The delivery page shows what any address would be offered,
  with the draft, using the same code as checkout. On its map an area stands
  farther from the shop the more working days its quickest method can take.

For publishing to update the site by itself, deploy the backend with the id of
the shop's Amplify app: `-c amplifyApp=<app id>`, and `-c amplifyBranch=<branch>`
if it is not `main`. Without it, a change is saved and shows the next time the
site is built.

### Who gets in

The people who run shops have accounts of their own, apart from the shoppers',
in a user pool that every shop shares: one person can work in several shops
with one sign-in. There is no way to sign up. An owner invites someone from the
Team page, and they get a first password by email.

`web/src/data/staff.json` holds the roles and what each may do; the site and
both APIs read it.

| Role | What it may do |
|---|---|
| Owner | Everything, including who works in the shop. Needs a second step to sign in |
| Manager | The orders, refunds, earnings, products, stock and settings, not the team |
| Orders | Pack, send and answer returns, and count the stock; confirms cash received and refunds only if the owner says so, and can be kept to one place of the shop (see "Stock") |
| Catalogue | Set prices, take products off sale, add and edit them, and count the stock; sees no order |
| Accounts | Look at orders, payments and what the shop earns (see "Daily summary"), and change nothing |

- **Seen at a glance.** The Team page draws each permission as a door, open or
  closed, in the order of `staff.json`, and an invitation as the email will read.
- **Checked every time.** The APIs look a person's role up on each request
  (`infra/functions/staff.py`), so taking it away works at once. Hiding a button
  is only a courtesy.
- **Never locked out.** A shop cannot lose its last owner, and nobody can change
  their own access. The Team page suggests a second owner while there is one.
- **The platform.** Whoever runs the platform can name a shop's first owner, and
  after that only see its team. They see its orders once an owner lets them in,
  for 1, 3 or 7 days, and can change nothing.
- **Every shop on one page.** The platform's people also have a Shops page, on
  any shop's site: how far each shop is, and the one thing it needs next. A shop
  is open once its site answers, its owner has signed in and a product is on
  sale. It counts as quiet after `quietDays` (in `staff.json`) without anyone of
  its team. The rules are in `web/src/lib/shops.ts`. The platform reads
  `/shop-status.json` on each site for this, which holds only what the site
  shows anyway; no order or customer is in it.
- **Adding a shop.** Only the platform's people can (see "Setting up a shop").
  The console checks every answer again (`infra/functions/new_shop.py`), with the
  rules of `web/src/data/new-shop.json`; `web/src/lib/new-shop.cases.json` holds
  examples that both sides are tested with. A set-up that says nothing for
  `stuckMinutes` (in `staff.json`) counts as stopped.
- **One shop.** Its page there holds its plan and whether it takes orders (see
  "Plans"), and lists what passed between it and the platform. If two people
  change the same shop, the second is told and sees how it is now.
- **What changed.** The Team page shows the latest invitations, changes and
  departures, and who made them.

To start, after deploying the platform (see "Deploying"), run
`pnpm staff -- --add <email> --name <name>` for yourself and for a second person.
Sign in on a shop at `/<language>/admin/`, set up the second step, and name the
shop's owner on its Team page. If someone loses the phone that gives their codes,
`pnpm staff -- --unlock <email>` lets them set it up again.

## Stock

A shop's `availability.json` is its opening stock: units per colour and size.
`pnpm seed` with `--stock-table` loads it once into the Stock table, which
counts from there; loading again never resets a product already counted. A
product or variant that is not listed is not counted, and always available.

Placing an order takes its pieces in the same database transaction that saves
it, so the last pair is sold once. The order API answers a shopper who came
second with what is left, and the bag shows it. Pages are built with the
opening stock and ask `GET /availability?ids=` for the live numbers: product
pages, cards, search, bag, checkout and "buy again". "Only N left" shows from
`lowStockThreshold` in `shop.json`.

An order to be paid online keeps its pieces for `holds.minutes` (`shop.json`),
or until its payment page has closed if that is later. Every five minutes
`infra/functions/holds.py` asks the provider one last time about each order
whose time is up, then cancels the unpaid ones and puts their pieces back on
sale; one whose payment is still being decided is left alone. Orders paid on
delivery have no time limit, and neither has any order while no payment
provider is on. An account can have at most `holds.unpaidOrders` orders not
paid yet, so nobody can empty the shop without paying.

Staff change the numbers on the Stock page (`infra/functions/stockroom.py`), and
it is in force at once:

- **Add a delivery** adds what came in. **Count the shelf** takes what someone
  counts by hand, and that includes pieces that are sold and not packed yet: they
  are still there, so the page shows them and takes them off by itself.
- **Orders go on meanwhile.** The page sends by how many a number changes, so an
  order placed while someone types is not lost. If someone else of the team
  changed the product in the meantime, saving is refused and shows how it is now.
- **Lists.** To restock: a colour and size is sold out, or has
  `lowStockThreshold` or fewer left, the number from which customers read "Only N
  left"; those with the most sold out come first. Sold out: all of them are. Not
  counted: at least one is not. What is off sale is only in the full list.
- **What changed.** Each product keeps its last 20 deliveries and counts, with who
  entered them and when. Orders are not among them.

**Several places, from the Pro plan.** A shop that also keeps pieces in a
warehouse says so on the Stock page ("Add a warehouse"); up to eight places
(`placesMost` in `web/src/data/catalogue.json`). A shop with one place sees none
of this. The rules are in `infra/functions/places.py` and `web/src/lib/places.ts`,
which are tested with the same examples (`web/src/lib/places.cases.json`).

- **Two sorts.** A place either sends orders, or only refills the others.
  Customers see one total: what the places that send have. Pieces kept elsewhere
  are for the staff only.
- **By place.** Deliveries and counts are entered for one place. The page can be
  opened on one place or on all of them.
- **Moving pieces.** What leaves one place for another is on the way, and nobody
  can buy it, until someone at the other end says it arrived. If some are
  missing, they say how many came and the history keeps the difference.
- **Which place packs an order.** The first place in the list that has all of it.
  If none has, the one with the most of it, then the next for the rest: the order
  page then shows each part to pack where it is, with a parcel number for each,
  or lets staff bring it all to one place first.
- **Staff of one place.** Someone with the Orders role can be kept to one place on
  the Team page. They see and change only its stock and its orders; the APIs
  check it. A search for an order of another place says which place has it.
- **Closing a place.** Only once it has no piece, no order to pack and nothing on
  its way. The shop itself always stays, and one place must send orders.

`pnpm stock` changes the numbers from a computer, for the shop itself and
without a line in that history:
`pnpm stock -- --table <StockTableName> --product <id> --color <id> --size <size> --add 5`
(or `--set 12`, or `--stop` to stop counting it).

## Handover code

A courier hands a parcel over against a short code, so there is proof it
arrived. Every plan has it. Sending an order out makes two things: a secret
link for the courier (`/<language>/courier/#...`), and a code that only the
customer sees, on their order's page. The customer checks the parcel, pays if
it is paid on delivery, then tells the courier the code. Typing it marks the
order delivered and, for cash, records when it was collected
(`infra/functions/handover.py`).

Send an order out from the shop's own pages, or with
`pnpm dispatch -- --table <OrdersTableName> --order A1B2C3D4`, which prints the
courier's link. Running it again gives a new link and a new code, and the first
ones stop working. This is for the shop's own couriers: a parcel sent with a
postal carrier has no code.

`handover` in `shop.json` sets the length of the code (`digits`), how many are
tried before the link locks (`tries`) and how long the link works (`days`). The
same wrong code sent twice counts once, since its first answer may be lost on
the way.

While the courier's page is open it asks again every `courier.refreshSeconds`
of `web/src/data/admin.json`, and whenever it is looked at. An order cancelled
on the way tells the courier to take no money and bring the parcel back; a link
that was replaced says to ask the shop. The parcel stays on the courier's phone
until it is delivered or its link ran out (`web/src/lib/courier.ts`), so the
address opens without a connection, with the time it was last checked. In a shop
with several places, the page says which pieces to collect in each, by the
place's name: places have no address yet.

A courier who cannot deliver says why, from `courier.problems` of `admin.json`.
The shop sees it on the order and in its list, as it does when the wrong codes
ran out, and the reason to cancel it leads to (`cancel`) is offered first. The
order stays on its way until the shop decides, and the code still works. The
page has buttons to call or write to the shop when `business` in `shop.json` has
its `phone` or `whatsapp`.

With `pnpm dev`, open `/en/admin/?as=owner` to try both sides, or `/__dev/send`
to send out an order placed in that browser.

## Order messages

Customers are told when their order is confirmed, leaves, runs late, arrives or
is cancelled. `web/src/data/messages.json` holds the texts, which name no one
and never contain the handover code.

An order is late from noon, where it is going, on the day after the last
working day promised. Its page then says so, on every plan.

**By hand, on every plan.** The shop's own pages write the text for you, and
`pnpm message -- --table <OrdersTableName> --order
A1B2C3D4` prints the text the order calls for, in the customer's language, and
a link that opens WhatsApp with it (`--event late` for the late one).

**By themselves, from the Pro plan.** At checkout, or later on the order's page,
a customer can choose WhatsApp or SMS and a number; nobody gets a message
without choosing. Each change of an order then sends its message once
(`infra/functions/messages.py`), and one that fails is tried three times, about
15 minutes apart. Both channels are off until you switch them on:

1. **SMS** goes through Amazon SNS. Deploy with `-c sms=<sender name>`, 3 to 11
   letters and digits. A new AWS account only reaches numbers you have verified
   until you ask AWS to lift that, and some countries want the sender name
   registered first.
2. **WhatsApp** goes through Meta's Cloud API. Open a WhatsApp Business account,
   store its permanent token as `<shop>/whatsapp-token` in Secrets Manager, have
   the templates that `pnpm message:templates` prints approved, then deploy with
   `-c whatsapp=<phone number id>`. Changing a text means having it approved
   again.
3. Build the site with `PUBLIC_MESSAGE_CHANNELS`, such as `whatsapp,sms`.

Both companies charge for each message; texts are kept to two SMS parts.
With `pnpm dev`, open `/__dev/messages` to read what would have been sent and to
make an order late.

## Alerts on products

From the Pro plan, a shopper can ask to be told when a sold-out colour and size
is back, or when a price went down, by WhatsApp or SMS and without an account.
It works on the channels switched on for order messages; without one, the site
offers no alerts.

- **One message each.** `infra/functions/alert_sender.py` looks every ten
  minutes at the products somebody waits for. It erases an alert, with its
  number, as it sends the message; an alert nobody could be told about goes
  after `keptDays`.
- **Back in stock:** those who asked first are told first, `perPiece` people for
  each piece that is back. When pieces are still left `waveHours` later, the
  next ones are told. A shopper is never told of a piece they have no chance of
  getting.
- **Lower price:** told once it is at least `leastDrop` percent below the price
  they saw, and only while some of the product can be bought.
- **When:** between the `hours` of the day where the shopper is. Nothing is sent
  about a product off sale, or by a suspended shop.

These rules are in `web/src/data/alerts.json`, and the texts in
`messages.json`. The key that stops an alert stays in the browser that asked,
which lists its alerts on the Favourites page. A shop sees how many people wait
for each size, on the Stock page, and how many want a lower price, on the
Products page, but never who they are.

Unlike order messages, WhatsApp counts alerts as marketing, so
`pnpm message:templates` prints theirs in that category and they cost more. Some
countries have rules of their own for such messages, about the hours or the
words to stop them: check with the operators before switching alerts on there.

With `pnpm dev`, `/__dev/messages` also shows the alerts that are due. It does
not wait for the morning.

## Daily summary

From the Pro plan, whoever may see what the shop earns (`money.view`: owners,
managers and accounts) has a Summary page beside the orders. It shows one day
at a time, chosen from the last 14, and the rules are data
(`web/src/data/summary.json`). `infra/functions/summary_rules.py` works the
days out and `web/src/lib/summary.ts` does the same in development; both are
tested with `web/src/lib/summary.cases.json`.

- **Sales** are the pieces of the orders placed on that day, where the shop is,
  that were paid or confirmed and not cancelled since. Promo codes are taken
  off. Delivery is not in them, nor are pieces that came back for their money.
- **A usual day** is the middle one of up to 14 finished days before. It takes
  seven days, five of them with sales, before anything is said, and a quarter
  more or less to say it. Today is never compared: it is not over.
- **Profit** is sales less what the pieces cost when they were ordered. It
  leaves out delivery, payment fees, rent and wages, and says so. It appears
  once the cost behind 80% of the sales is known, and is then on that part only.
- **Costs** are typed on the page of a product, or in the summary for what sold
  without one. A new cost counts from then on; corrected within 24 hours, it
  replaces the last. The first one also covers the orders before it. They never
  leave the private side: only people with `money.view` are sent them.
- **Cash to hand in** starts when an order paid at the door is delivered, and
  ends when someone who may confirm money (`orders.refund`) says it arrived.
  It is kept beside the order, in rows of its own, so that the customer's copy
  never shows it. Sending a parcel with a courier can say their name, which is
  how the cash is grouped. After two days it is marked.

## Promo codes

From the Pro plan, a shop makes promo codes on the Promo codes page of its
console: a percentage or an amount off the pieces, or the delivery. A code can
ask for a smallest bag, be for one order each or for first orders only, stop
after a number of orders, and have a first and a last day, which count whole on
the shop's clock.

- **For shoppers:** a code is typed in the bag or at checkout, or arrives with a
  link such as `/en/?promo=MERCI10`, which works on any page. The bag asks again
  what the code gives each time it is opened.
- **The order decides.** `infra/functions/promos.py` works the discount out
  again when the order is placed, and refuses it if it is not what the page
  showed. The use is counted in the transaction that saves the order, so the
  last use cannot be had twice. Cancelling an order, or not paying it in time,
  gives the use back.
- **One each, and first orders,** go by the account and by the phone number of
  the delivery. The number is kept only in a form that cannot be read back.
- **Returns** give back what was paid: each line of an order keeps its part of
  the discount (`offCents`), and so does each piece of it.
- **For the shop:** each code shows its orders, what it took off and the pieces
  sold. One that was used can be stopped, not deleted, since orders name it.

What codes can do is in `web/src/data/promos.json`. An order always keeps part
of its price (`mostOff`), whatever the code says. The site and the API are
tested with the same examples (`web/src/lib/promos.cases.json`). Some countries
have rules about announcing price reductions: check them before a sale for
everyone.

## Returns

From the day an order is delivered, its page lets the customer send pieces back
for their money or for another size or colour. Every plan has it.

A shop sets its own terms on its Settings page, starting from `returns.json`: how long a customer may ask
(`days`), how long the shop takes to give the money back (`refundDays`), who
pays for the way back (`sendBack`) and what can be asked for (`outcomes`). The
law of the shop's country and of the country the order went to can only make
them kinder. `web/src/data/return-rights.json` holds those laws, each with its
source; in a country that is not listed, only the shop's terms apply. They were
checked in December 2026 and are not legal advice: have a lawyer confirm them
before you open. Goods a law leaves out, such as ones made to measure, are not
told apart yet.

- The shop pays for the way back when it is at fault: damaged, wrong or late
  pieces, or ones that differ from their page. `web/src/data/return-steps.json`
  holds the reasons and the steps.
- What delivery cost is given back once everything comes back, where the law
  says so or the shop is at fault.
- For an exchange, the new piece is set aside as soon as it is asked for, and
  goes back on sale if the return is refused or called off.
- The site and the order API apply the same rules, and are tested with the same
  examples (`web/src/lib/returns.cases.json`).

No money moves by itself. Answer from the shop's own pages, or with
`pnpm returns -- --table <OrdersTableName>`, which lists the open returns and
the day each refund is due. To answer one, add `--stock <StockTableName>`,
`--order A1B2C3D4` and one of `--accept "How to send it back"`, `--received`,
`--refunded`, `--exchanged` or `--refuse "Why"`. Give the money back first, on
the provider's site or in cash, then use `--refunded`. Pieces go back on sale
with the last step, except damaged ones; `--not-for-sale` keeps them all out.
Each step prints a message for the customer, with a link that opens WhatsApp
with it.

With `pnpm dev`, open `/__dev/returns` to answer the returns asked for in that
browser.

## Updating the shops

What is merged into `main` reaches no shop by itself. Each shop stays on its
version until someone of the platform updates it on the **Updates** page
(`/<language>/admin/updates/`), so a mistake is seen in one shop and not in all.

1. **Offer a version.** Add an entry at the top of `web/src/data/releases.json`:
   its day as `id` (`2026-12-25`, then `2026-12-25.2`), and what shops will notice,
   in every language. The version is the code as it was when that entry reached
   `main`; what is merged later waits for the next entry. If the platform was
   deployed with `-c github=...`, it then deploys itself first.
2. **Try it on one shop.** The page suggests one that is not open yet, or else
   the one with the fewest products. The server refuses a second shop until the
   site of the first one says that it runs on the new version.
3. **Look at it, then update the others.** If one stops, those that have not
   begun are left as they are, and can be asked for again.

A shop can be *put back* to the version it had before its last update. That
brings back the code, not data: orders, stock and settings stay. So a version
must keep reading what the one before it wrote.

Without `-c github=...` nothing runs by itself, and the page gives the command:
`pnpm shop:update chez-awa`, from a copy of the code that is on `main`.

- **How a site keeps its version.** Each Amplify branch has `SHOP_COMMIT`, and
  `web/scripts/at-commit.mjs` takes that code before it builds. Its automatic
  builds are off, so that a merge starts none. A site gives its version in
  `/shop-status.json`.
- **Options are remembered.** What a shop's backend was deployed with (payments,
  sender name, Amplify app) is kept in `/shops/<shop>/options` and used again by
  each update. A shop from before this has to be deployed once by hand with its
  options; one whose Amplify app was made by hand also needs
  `-c amplifyApp=<app id>`, and automatic builds turned off in Amplify.

## Deploying

1. **Platform:** with AWS credentials set up, run `pnpm platform:deploy` once for
   all the shops. It holds the accounts of the people who run them. It accepts
   every shop's `url` in `shop.json`, so deploy it again when a shop is added;
   `-c siteOrigins=<address>,<address>` adds other addresses, such as Amplify's.

   For shops to be set up by themselves, add
   `-c github=https://github.com/<owner>/<repository>`. First run `cdk bootstrap`
   in the account, and keep a GitHub access token in Secrets Manager as
   `_platform/github-token`, with the `repo` and `admin:repo_hook` scopes: Amplify
   and the build job read the code with it. The console then accepts calls from
   any `https` address, since a new shop's is not known beforehand; every request
   still needs a staff account. The job may do what `cdk deploy` does, so whoever
   can change `main` can change every shop: protect that branch.
2. **Backend:** with AWS credentials set up, run `pnpm infra:deploy` once,
   passing your Amplify domain as `siteOrigins` so the API accepts calls from
   it. Note the outputs (API URL, region, user pool ids, products and stock
   tables), then run `pnpm seed` with both tables.
3. **Site:** in the Amplify console, connect this GitHub repository. Amplify
   reads `amplify.jsonc`, installs with pnpm and serves `web/dist`. Add the
   `PUBLIC_*` settings above as environment variables. Deploy the backend again
   with `-c amplifyApp=<app id>`, so that publishing settings updates the site. Turn on
   password protection for every branch except `main` under
   *Hosting > Access control*.

## Security notes

- **CSP:** Amplify cannot add response headers to a static site, so Astro
  writes a Content-Security-Policy `<meta>` tag with a hash for every script and
  style. Keep it working by avoiding inline `style="..."` attributes. The API
  and Cognito origins are added to `connect-src` from the `PUBLIC_*` settings,
  and the photo bucket to it and to `img-src`.
  Headers that only work as real HTTP headers
  (HSTS, `frame-ancestors`) would need Astro's server output on Amplify.
- **Prices:** the order API prices every line from the products table. What the
  browser says it showed can only have the order refused, never priced.
- **Accounts:** Cognito handles passwords and email verification; the web
  client has no secret, and order routes need a valid Cognito token. The routes
  under `/guest` need the order's own key instead; placing an order there and
  finding one again are held to a few requests a second.
- **Staff:** a shopper's account opens none of the shop's own pages, and a staff
  account cannot shop. The staff table, not the token, says who may do what.
  Owners and the platform's people need a code from an authenticator app.
- **Secrets:** none belong in the repo. Payment and sign-in keys are kept in
  AWS Secrets Manager, and only the function that needs one can read it.
- **Payments:** card numbers and wallet PINs are only ever typed on the payment
  company's own page. An order becomes paid on that company's answer to our
  server, for the exact amount and currency asked; never on what a
  notification or a page address says. Only that function, the ones that cancel
  orders and the handover function can change an order's status.
- **Couriers:** a courier's link is a secret of its own, of which only a hash is
  kept. It shows one parcel and never the code, and shows no
  address once the parcel is delivered.

- **Messages:** a customer's number stays on their order; the record of what was
  sent does not repeat it, and is deleted after 90 days. The function that sends
  messages can read orders but not change them.
- **Promo codes:** `POST /promo` is open to anyone and slowed down, so codes
  cannot be guessed by the thousand. It never says how often a code was used,
  nor that the shop stopped it.
- **Alerts:** `POST /alerts` is open to anyone and slowed down. It takes one
  alert per number and size, at most `mostPerPhone` per number. Asking again
  is answered with "already waiting", so whoever types a number can learn that
  much about that one item, and nothing else. The key that stops an alert is
  given only once, and staff get counts only.

## Content

Brand marks come from Simple Icons where the brand has one, or are monograms
on the brand's shape and colour (`brands.json` in the shop's folder). Brand names and
logos are trademarks of their owners and are shown only to identify the
brands sold.

The logo files in `web/src/shops/z-shopping/public/brands/` come from Wikimedia
Commons, where each is marked public domain (a text logo below the threshold
of originality) or CC0. Fetched 2026-12-03.

| File | Brand | Commons file | Licence |
| --- | --- | --- | --- |
| hermes.webp | Hermès | File:Hermes Logo.png | CC0 (cropped to a square around the logo) |
| hugo.svg | Hugo (Hugo Boss) | File:Hugo logo 2021.svg | Public domain |
| gucci.svg | Gucci | File:Gucci logo.svg | Public domain |
| prada.svg | Prada | File:Prada-Logo.svg | Public domain |
| givenchy.svg | Givenchy | File:Givenchy - logo (France, 2003).svg | Public domain |
| balenciaga.svg | Balenciaga | File:Balenciaga Logo.svg | Public domain |
| amiri.svg | Amiri | File:AMIRI logo.svg | Public domain |
| timberland.svg | Timberland | File:Timberland wordmark.svg | Public domain |
| longchamp.svg | Longchamp | File:Longchamp logo.svg | Public domain |
| coach.svg | Coach | File:Coach New Logo.svg | Public domain |
| michael-kors.svg | Michael Kors | File:Michael Kors Logo.svg | Public domain (viewBox added so it scales) |
| louis-vuitton.svg | Louis Vuitton | File:Louis Vuitton SVG Monogram Logo.svg | Public domain |
| hublot.svg | Hublot | File:Hublot logo.svg | Public domain |
| richard-mille.svg | Richard Mille | File:Richard Mille Logo.svg | Public domain (viewBox added) |
| vans.svg | Vans | File:Vans-logo.svg | Public domain (viewBox added) |
| lacoste.svg | Lacoste | File:Lacoste wordmark 1984.svg | Public domain |
| casio.svg | Casio | File:Casio logo.svg | Public domain |

The product photos and brand names came from the original class project.
Before going public, replace them with your own or properly licensed photos,
and swap the sample prices in `products.json` for real ones.
