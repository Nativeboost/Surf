import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Core } from '@strapi/strapi';

async function buildWalletPage() {
  const directory = join(process.cwd(), 'resources', 'nile-wallet');
  const [template, script, glue, wasm] = await Promise.all([
    readFile(join(directory, 'setup.html'), 'utf8'),
    readFile(join(directory, 'setup.js'), 'utf8'),
    readFile(
      require.resolve('@trustwallet/wallet-core/dist/lib/wallet-core.js'),
      'utf8',
    ),
    readFile(
      require.resolve('@trustwallet/wallet-core/dist/lib/wallet-core.wasm'),
    ),
  ]);
  const program = script.replace('/* EMBED_WALLET_CORE */', () => glue);
  const hash = createHash('sha256').update(program).digest('base64');
  return {
    html: template
      .replace('WASM_BASE64', () => wasm.toString('base64'))
      .replace('WALLET_SCRIPT', () => program),
    policy: `default-src 'none'; script-src 'sha256-${hash}' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
  };
}
const middleware: Core.MiddlewareFactory = () => {
  let cached: ReturnType<typeof buildWalletPage> | undefined;
  return async (ctx, next) => {
    if (ctx.path !== '/surf-nile-wallet/setup') return next();
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') {
      ctx.status = 405;
      return;
    }
    cached ??= buildWalletPage().catch((error) => {
      cached = undefined;
      throw error;
    });
    const page = await cached;
    ctx.set('Content-Security-Policy', page.policy);
    ctx.set('Cache-Control', 'private, no-store, no-transform');
    ctx.set('X-Content-Type-Options', 'nosniff');
    ctx.set('Referrer-Policy', 'no-referrer');
    ctx.type = 'html';
    ctx.body = page.html;
  };
};
export default middleware;
