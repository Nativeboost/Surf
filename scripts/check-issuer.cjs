// Run after npm run build. Default mode uses local fixtures, even on a configured server.
const { readProvider } = require('../dist/src/finance/provider.js');
async function main() {
  const args = process.argv.slice(2);
  if (
    args.length > 1 ||
    (args.length && !['--live', '--sandbox'].includes(args[0]))
  )
    throw new Error('Usage: npm run issuer:check [-- --live|--sandbox]');
  const mode = args[0]?.slice(2) ?? 'demo';
  if (mode !== 'demo' && mode !== process.env.SURF_PROVIDER_MODE)
    throw new Error(
      'Check mode must match the configured provider environment',
    );
  let sampleCard;
  for (const resource of ['balance', 'cards', 'transactions', 'bins']) {
    const packet = await readProvider(
      resource,
      mode === 'demo',
      resource === 'transactions' ? sampleCard : undefined,
    );
    if (resource === 'cards' && packet.provider === 'izipay')
      sampleCard = packet.data[0]?.id;
    const result = packet.unsupported
      ? 'unsupported'
      : packet.selectCard && !sampleCard
        ? 'needs a test card'
        : Array.isArray(packet.data)
          ? packet.data.length + ' rows'
          : 'ok';
    console.log(resource, packet.provider ?? 'offline', packet.source, result);
  }
  if (mode === 'demo') {
    const {
      issuerOperations,
      runIssuerSandbox,
    } = require('../dist/src/finance/issuer-sandbox.js');
    for (const [op] of issuerOperations) {
      const history =
        op === 'unfreeze' ? [{ op: 'freeze', cardId: 'demo-6048' }] : [];
      const { request, status } = runIssuerSandbox({
        history,
        action: { op, cardId: 'demo-6048', amount: '1000' },
      });
      console.log('demo', request.method, request.path, status);
    }
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
