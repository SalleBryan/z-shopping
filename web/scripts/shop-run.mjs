// Runs an Astro command for one shop:  pnpm shop <shop> <dev|build|preview|check> [options]
// The same as setting SHOP=<shop> first, but works in every terminal.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const [shop, ...args] = process.argv.slice(2);
if (!shop || !args.length) throw new Error('Usage: pnpm shop <shop> <dev|build|preview|check> [options]');
const manifest = createRequire(import.meta.url).resolve('astro/package.json');
const cli = join(dirname(manifest), createRequire(manifest)(manifest).bin.astro);
const child = spawn(process.execPath, [cli, ...args], { stdio: 'inherit', env: { ...process.env, SHOP: shop } });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 1));
