// Sets up a new shop, with nothing to sell yet:
//   pnpm shop:new <id> --name "Maison Sanaga" --country CM --delivery 1500
// What is left out is asked for, or takes the usual value (src/data/new-shop.json).
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { filesOf, languagesOf, lettersOf, problemsIn, SILKS, silk } from '../new-shop.mjs';

const OPTIONS = /** @type {const} */ (['name', 'country', 'delivery', 'languages', 'plan', 'colour', 'letters', 'currency', 'days', 'url']);
const { values, positionals } = parseArgs({ allowPositionals: true, args: process.argv.slice(2).filter((a) => a !== '--'), options: Object.fromEntries(OPTIONS.map((o) => [o, { type: /** @type {const} */ ('string') }])) });
const answers = /** @type {import('../new-shop.mjs').Answers} */ ({ ...values, id: positionals[0] });

const QUESTIONS = /** @type {const} */ ([
  ['id', 'Short name, for its folder and its address (such as maison-sanaga)'],
  ['name', 'Name customers read'],
  ['country', 'Country it is in (two letters, such as CM)'],
  ['delivery', 'What delivery costs in that country, in its currency'],
]);
if (process.stdin.isTTY) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  for (const [key, question] of QUESTIONS) answers[key] ||= (await prompt.question(`${question}: `)).trim();
  prompt.close();
}
answers.country = (answers.country ?? '').toUpperCase();

const fail = (/** @type {string[]} */ lines) => {
  console.error(lines.join('\n'));
  process.exit(1);
};
const missing = QUESTIONS.filter(([key]) => !answers[key]);
if (missing.length) fail(['Usage: pnpm shop:new <id> --name <name> --country <country> --delivery <price>', `       [${OPTIONS.slice(3).map((o) => `--${o}`).join('] [')}]`]);
const problems = problemsIn(answers);
if (problems.length) fail(problems);
const dir = `src/shops/${answers.id}`;
if (existsSync(dir)) fail([`web/${dir} is there already.`]);

const files = filesOf(answers);
const { themeSeed, languages } = { languages: answers.languages?.split(',') ?? languagesOf(answers.country), ...JSON.parse(/** @type {string} */ (files['shop.json'])) };
/** Astro's own. @type {typeof import('sharp')} */
const sharp = createRequire(createRequire(import.meta.url).resolve('astro/package.json'))('sharp');
try {
  mkdirSync(join(dir, 'assets'), { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  await Promise.all(SILKS.map(({ file, ...size }) => sharp(silk(themeSeed, size), { raw: { width: size.width, height: size.height, channels: 3 } }).webp({ quality: 97, smartSubsample: true }).toFile(join(dir, file))));
} catch (e) {
  // Half a shop would stop every command that lists them.
  rmSync(dir, { recursive: true, force: true });
  throw e;
}

const { id } = answers;
console.log(`
${answers.name} is in web/${dir}, in ${languages.join(' and ')}, with the letters ${(answers.letters ?? lettersOf(answers.name)).toUpperCase()} as its emblem.

  See it:        pnpm shop ${id} dev
  Its backend:   pnpm infra:deploy -- -c shop=${id} -c siteOrigins=<its address>
  Its site:      an Amplify app with SHOP=${id}, then its address as "url" in shop.json
  Its owner:     pnpm platform:deploy, then name them at <its address>/${languages[0]}/admin/

"Setting up a shop" in README.md says what each step needs.`);
