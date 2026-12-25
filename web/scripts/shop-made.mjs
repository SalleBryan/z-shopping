// Before a build: writes the folder of a shop that was made from the console
// (infra/functions/new_shop.py), which is kept as its answers and never in Git.
// SHOP_ANSWERS holds them as JSON, and SHOP_URL its address once it has one;
// its own stack gives both to its site. Any other shop has its folder already.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { problemsIn } from '../new-shop.mjs';
import { folderOf, writeShop } from './write-shop.mjs';

/** Tells a folder written here from one that is kept in Git, which is left alone. */
const MARK = 'answers.json';
const { SHOP, SHOP_ANSWERS, SHOP_URL } = process.env;
if (SHOP_ANSWERS) {
  const answers = JSON.parse(SHOP_ANSWERS);
  const url = SHOP_URL ? { url: SHOP_URL } : {};
  const problems = problemsIn({ ...answers, ...url });
  if (answers.id !== SHOP) problems.push(`id: ${answers.id}, but SHOP is ${SHOP}`);
  if (problems.length) throw new Error(`SHOP_ANSWERS cannot be right:\n${problems.join('\n')}`);
  const dir = folderOf(answers.id);
  if (existsSync(dir) && !existsSync(join(dir, MARK))) console.log(`${answers.id} has a folder of its own in web/${dir}.`);
  else {
    await writeShop({ ...answers, ...url }, { [MARK]: `${JSON.stringify(answers)}\n` });
    console.log(`web/${dir} is written from the answers for ${answers.name}.`);
  }
}
