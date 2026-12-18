import type { Core } from '@strapi/strapi';
import { createHash } from 'node:crypto';
import { adapterFor, providerId } from './registry';
import { type Command, type Receipt } from './contract';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const table = 'api::issuer-operation.issuer-operation';
export class SandboxError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Never accept an email, API endpoint, environment or provider from the client.
function parse(input: Record<string, unknown>, key: string): Command {
  const { op, product, cardId, grossCents } = input;
  if (
    op === 'issue' &&
    (product === 'virtual-card' || product === 'apple-google-pay')
  )
    return {
      op,
      product,
      reference: 'test-' + key.slice(0, 32),
      email: 'surf-' + key.slice(0, 16) + '@example.test',
    };
  if (typeof cardId === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(cardId)) {
    if (op === 'freeze' || op === 'unfreeze') return { op, cardId };
    if (
      op === 'fund' &&
      typeof grossCents === 'number' &&
      Number.isSafeInteger(grossCents) &&
      grossCents >= 500 &&
      grossCents <= 1000000
    )
      return { op, cardId, grossCents };
  }
  throw new SandboxError(400, 'Invalid test command');
}

export async function submitSandbox(
  app: Core.Strapi,
  input: Record<string, unknown>,
) {
  if (
    process.env.SURF_PROVIDER_MODE !== 'sandbox' ||
    process.env.SURF_ISSUER_SANDBOX_COMMANDS !== 'true'
  )
    throw new SandboxError(403, 'Sandbox commands disabled');
  const { operationId } = input;
  if (typeof operationId !== 'string' || !/^[a-f0-9]{32}$/.test(operationId))
    throw new SandboxError(400, 'Expected a new 128-bit operation ID');
  const key = hash('surf:sandbox:' + operationId);
  const command = parse(input, key);
  const provider = providerId(process.env.SURF_PROVIDER);
  const adapter = adapterFor(provider, 'sandbox');
  if (!adapter.submitTest || adapter.mode !== 'sandbox')
    throw new SandboxError(403, 'Unsupported operation');
  const fingerprint = hash(JSON.stringify([provider, command]));
  const targetLock =
    command.op === 'issue' ? null : hash(provider + ':' + command.cardId);
  const store = app.db.query(table);

  // Commit the reservation BEFORE touching the provider. Unique constraints
  // serialize simultaneous workers and keep timeouts locked across restarts.
  const load = () => store.findOne({ where: { operationKey: key } });
  let row = await load();
  if (!row) {
    adapter.validateTestConfig?.();
    try {
      const reserved = await store.create({
        data: { operationKey: key, fingerprint, provider, targetLock },
      });
      let receipt: Receipt;
      try {
        receipt = await adapter.submitTest(command, key);
      } catch {
        throw new SandboxError(
          409,
          'Outcome unknown. Reconcile before another attempt.',
        );
      }
      const hold =
        receipt.op === 'fund' &&
        (receipt.state === 'pending' || receipt.state === 'review');
      await store.update({
        where: { id: reserved.id },
        data: { receipt, targetLock: hold ? targetLock : null },
      });
      return receipt;
    } catch (error) {
      if (error instanceof SandboxError) throw error;
      row = await load();
      if (!row) {
        if (targetLock && (await store.findOne({ where: { targetLock } })))
          throw new SandboxError(
            409,
            'Another operation on this card needs reconciliation',
          );
        throw error;
      }
    }
  }
  if (row.fingerprint !== fingerprint)
    throw new SandboxError(409, 'Operation ID already used');
  const prior = row.receipt as Receipt | null;
  if (!prior)
    throw new SandboxError(409, 'Already submitted. Check with the issuer.');
  if (
    prior.op === 'fund' &&
    prior.state === 'pending' &&
    adapter.fundingStatus
  ) {
    // Reconciliation is GET-only, even after the provider's replay window.
    const receipt = await adapter.fundingStatus(prior.cardId, prior.transferId);
    if (receipt.grossCents !== prior.grossCents)
      throw new SandboxError(409, 'Conflicting provider amount');
    if (receipt.state === 'credited' || receipt.state === 'failed') {
      const changed = await store.updateMany({
        where: { id: row.id, targetLock },
        data: { receipt, targetLock: null },
      });
      if (changed.count !== 1)
        throw new SandboxError(409, 'Check the latest status');
    }
    return receipt;
  }
  return prior;
}
