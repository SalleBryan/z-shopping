// Before a site is built on Amplify: takes the code of the version its shop is
// on, which SHOP_COMMIT names (infra/scripts/set_up_shop.py sets it). Amplify
// only ever fetches the newest code of the branch, and that reaches a shop when
// it is updated, not when it is merged. When that code cannot be had the build
// stops, and the site stays as it is.
import { execFileSync } from 'node:child_process';

const { SHOP_COMMIT: wanted } = process.env;
const run = (command, ...args) => execFileSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32' });
const here = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

if (wanted) {
  if (!/^[0-9a-f]{40}$/.test(wanted)) throw new Error(`SHOP_COMMIT must be the full name of a commit, not '${wanted}'`);
  if (here() !== wanted) {
    run('git', 'fetch', '--quiet', '--depth=1', 'origin', wanted);
    run('git', 'checkout', '--quiet', '--detach', wanted);
    // Its packages may differ from those just installed.
    run('pnpm', 'install', '--frozen-lockfile');
  }
  console.log(`Building the code of ${wanted.slice(0, 7)}.`);
}
