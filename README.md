# Z-Shopping

A storefront for shoes, bags and clothing. The site is built with Astro and
TypeScript and hosted on AWS Amplify; the backend is Python on AWS (CDK, Lambda,
DynamoDB, Cognito, API Gateway).

## Layout

| Folder | What it holds |
|---|---|
| `web/` | The Astro site: pages, components, the Material 3 Expressive design tokens and the product catalogue |
| `web/src/data/products.json` | The catalogue. The site and the backend seed script both read it |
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

## Deploying

1. **Backend:** with AWS credentials set up, run `pnpm infra:deploy` once,
   passing your Amplify domain as `siteOrigins` so the API accepts calls from
   it. Note the outputs (API URL, user pool ids, products table), then run
   `pnpm seed`.
2. **Site:** in the Amplify console, connect this GitHub repository. Amplify
   reads `amplify.jsonc`, installs with pnpm and serves `web/dist`. Turn on
   password protection for every branch except `main` under
   *Hosting > Access control*.

## Security notes

- **CSP:** Amplify cannot add response headers to a static site, so Astro
  writes a Content-Security-Policy `<meta>` tag with a hash for every script and
  style. Keep it working by avoiding inline `style="..."` attributes, and add the
  API and Cognito origins to `connect-src` in `web/astro.config.mjs` when the
  site starts calling them. Headers that only work as real HTTP headers
  (HSTS, `frame-ancestors`) would need Astro's server output on Amplify.
- **Prices:** the order API prices every line from the products table and
  ignores any price the browser sends.
- **Accounts:** Cognito handles passwords and email verification; the web
  client has no secret, and order routes need a valid Cognito token.
- **Secrets:** none belong in the repo. Put future keys (Stripe, for example)
  in AWS Secrets Manager or Systems Manager Parameter Store.

## Content

The product photos and brand names came from the original class project.
Before going public, replace them with your own or properly licensed photos,
and swap the sample prices in `products.json` for real ones.
