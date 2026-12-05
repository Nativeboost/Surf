// Run after npm run build. Default mode uses local fixtures, even on a configured server.
const { readProvider } = require('../dist/src/finance/provider.js');
async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== '--live'))
    throw new Error('Usage: npm run issuer:check [-- --live]');
  const live = args[0] === '--live';
  if (live && (process.env.SURF_PROVIDER_MODE !== 'live' || !process.env.SURF_PROVIDER_TOKEN))
    throw new Error('Live checks require live mode and a server-side issuer token');
  for (const resource of ['balance', 'cards', 'transactions', 'bins']) {
    const packet = await readProvider(resource, !live);
    console.log(
      resource,
      packet.source,
      Array.isArray(packet.data) ? packet.data.length + ' rows' : 'ok'
    );
  }
  if (!live) {
    const {issuerOperations, runIssuerSandbox} = require('../dist/src/finance/issuer-sandbox.js');
    for (const [op] of issuerOperations) {
      const history=op==='unfreeze'?[{op:'freeze',cardId:'demo-6048'}]:[];
      const {request,status}=runIssuerSandbox({history,action:{op,cardId:'demo-6048',amount:'1000'}});
      console.log('demo',request.method,request.path,status);
    }
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
