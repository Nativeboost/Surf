import type { Core } from '@strapi/strapi';
import {
  hash,
  operations as table,
  withJournal,
  openReserve,
  recordFunding,
  SandboxError,
} from './journal';
export { SandboxError } from './journal';
import { adapterFor, providerId } from './registry';
import { type Command, type Receipt } from './contract';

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
  actor = 'system',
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
      const data = {
        operationKey: key,
        fingerprint,
        provider,
        targetLock,
        commandKind: command.op,
      };
      const reserved =
        command.op === 'fund'
          ? await withJournal(app, async (trx, day) => {
              const existing = await load();
              if (existing)
                throw new SandboxError(409, 'Check the latest status');
              const created = await store.create({ data });
              await openReserve(
                app,
                trx,
                day,
                key,
                provider,
                command.grossCents,
                actor,
              );
              return created;
            })
          : await store.create({ data });
      try {
        const receipt = await adapter.submitTest(command, key);
        if (command.op === 'fund') {
          if (
            receipt.op !== 'fund' ||
            receipt.cardId !== command.cardId ||
            receipt.grossCents !== command.grossCents
          )
            throw new SandboxError(409, 'Conflicting provider amount');
          return await recordFunding(
            app,
            { ...data, id: reserved.id, targetLock: targetLock! },
            receipt,
            actor,
          );
        }
        if (receipt.op !== command.op)
          throw new SandboxError(409, 'Conflicting issuer response');
        await store.update({
          where: { id: reserved.id },
          data: { receipt, targetLock: null },
        });
        return receipt;
      } catch {
        throw new SandboxError(
          409,
          'Outcome unknown. Reconcile before another attempt.',
        );
      }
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
    (prior.state === 'pending' || prior.state === 'review')
  )
    return reconcileSandbox(app, row.id, actor);
  return prior;
}

// A transfer reference comes only from an authenticated issuer response.
// A reconciliation can read a status even when new sandbox commands are paused.
export async function reconcileSandbox(
  app: Core.Strapi,
  id: number,
  actor = 'system',
) {
  if (process.env.SURF_PROVIDER_MODE !== 'sandbox')
    throw new SandboxError(403, 'Sandbox only');
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new SandboxError(400, 'Invalid operation');
  const row = await app.db.query(table).findOne({ where: { id } });
  const prior = row?.receipt as Receipt | null;
  if (!row || !prior || prior.op !== 'fund')
    throw new SandboxError(409, 'No transfer to reconcile');
  const provider = providerId(row.provider);
  if (provider !== process.env.SURF_PROVIDER)
    throw new SandboxError(409, 'Different issuer');
  if (prior.state === 'credited' || prior.state === 'failed') return prior;
  if (!row.targetLock || hash(provider + ':' + prior.cardId) !== row.targetLock)
    throw new SandboxError(409, 'Conflicting card');
  const adapter = adapterFor(provider, 'sandbox');
  if (adapter.mode !== 'sandbox' || !adapter.fundingStatus)
    throw new SandboxError(403, 'Unsupported operation');
  const result = await adapter.fundingStatus(prior.cardId, prior.transferId);
  if (
    result.op !== 'fund' ||
    result.transferId !== prior.transferId ||
    result.cardId !== prior.cardId ||
    result.grossCents !== prior.grossCents
  )
    throw new SandboxError(409, 'Conflicting transfer');
  return recordFunding(app, row, result, actor);
}
