# Z-Shopping

A storefront for shoes, bags and clothing. The site is built with Astro and
TypeScript and hosted on AWS Amplify; the backend is Python on AWS (CDK, Lambda,
DynamoDB, Cognito, API Gateway).

## Layout

| Folder | What it holds |
|---|---|
| `web/` | The Astro site: pages, components, the Material 3 Expressive design tokens and the product catalogue |
| `web/src/data/` | Everything the shop shows, as data: products, categories, brands, stock snapshot, home-page picks, delivery methods, order statuses, languages and shop settings. The site and the backend both read these files, and the build fails with a list of problems if one points at something missing or lacks a translation |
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
| `pnpm check` | Type-check the site |
| `pnpm build` | Build the static site into `web/dist` |
| `pnpm preview` | Serve the built site, with the production CSP |
| `pnpm infra:test` | Run the Python tests (uv installs the Python dependencies) |
| `pnpm infra:synth` | Generate the CloudFormation template |
| `pnpm infra:deploy -- -c siteOrigins=https://<your-amplify-domain>` | Deploy the backend |
| `pnpm seed -- --table <ProductsTableName>` | Load the catalogue into DynamoDB |

## Languages

Every page exists once per language under `/<language>/` (`/en/`, `/fr/`).
The bare domain sends visitors to the language they chose before, or their
browser's language. To add a language, add it to `web/src/data/locales.json`,
add `web/src/i18n/<id>.json`, and add its translation to every translated
field in the data files; the build lists anything still missing.

## Accounts, checkout and orders

Sign-in, sign-up, password reset, the account page, checkout and order
tracking run in the browser against Cognito and the order API. The web app
finds them through four settings, set as Amplify environment variables (or in
`web/.env.local` for local work), using the stack outputs:

| Setting | Stack output |
|---|---|
| `PUBLIC_API_URL` | `ApiUrl` |
| `PUBLIC_AWS_REGION` | `Region` |
| `PUBLIC_USER_POOL_ID` | `UserPoolId` |
| `PUBLIC_USER_POOL_CLIENT_ID` | `UserPoolClientId` |
| `PUBLIC_AUTH_DOMAIN` | `AuthDomain` (social sign-in only) |
| `PUBLIC_AUTH_PROVIDERS` | `AuthProviders` (social sign-in only) |

Social sign-in (Google, Facebook and Instagram) is optional. Store each
app secret in Secrets Manager (`z-shopping/google-client-secret`,
`z-shopping/facebook-app-secret`, `z-shopping/instagram-app-secret`), then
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

Payment is not connected yet: orders are saved as awaiting payment, with the
delivery address and method, and priced by the API.

## Stock

`web/src/data/availability.json` is a snapshot of units left per colour and
size. Products or variants that are not listed count as available. Sold-out
sizes are disabled, low stock shows "only N left" (the threshold is in
`settings.json`), and the cart and checkout block lines that cannot be
fulfilled. Setting `PUBLIC_LIVE_STOCK=true` makes the islands refresh stock
from `GET /availability?ids=` once the inventory service provides it.

## Deploying

1. **Backend:** with AWS credentials set up, run `pnpm infra:deploy` once,
   passing your Amplify domain as `siteOrigins` so the API accepts calls from
   it. Note the outputs (API URL, region, user pool ids, products table), then
   run `pnpm seed`.
2. **Site:** in the Amplify console, connect this GitHub repository. Amplify
   reads `amplify.jsonc`, installs with pnpm and serves `web/dist`. Add the
   four `PUBLIC_*` settings above as environment variables. Turn on
   password protection for every branch except `main` under
   *Hosting > Access control*.

## Security notes

- **CSP:** Amplify cannot add response headers to a static site, so Astro
  writes a Content-Security-Policy `<meta>` tag with a hash for every script and
  style. Keep it working by avoiding inline `style="..."` attributes. The API
  and Cognito origins are added to `connect-src` from the `PUBLIC_*` settings.
  Headers that only work as real HTTP headers
  (HSTS, `frame-ancestors`) would need Astro's server output on Amplify.
- **Prices:** the order API prices every line from the products table and
  ignores any price the browser sends.
- **Accounts:** Cognito handles passwords and email verification; the web
  client has no secret, and order routes need a valid Cognito token.
- **Secrets:** none belong in the repo. Put future keys (Stripe, for example)
  in AWS Secrets Manager or Systems Manager Parameter Store.

## Content

Brand marks come from Simple Icons where the brand has one, or are monograms
on the brand's shape and colour (`web/src/data/brands.json`). Brand names and
logos are trademarks of their owners and are shown only to identify the
brands sold.

The product photos and brand names came from the original class project.
Before going public, replace them with your own or properly licensed photos,
and swap the sample prices in `products.json` for real ones.
