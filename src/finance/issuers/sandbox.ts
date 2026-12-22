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
export const dashboardActor = 'izipay-staging-dashboard';
import { adapterFor, providerId, registration } from './registry';
import { identifier, type Command, type Receipt } from './contract';
import {
  checkProgram,
  programScope,
  quoteLoad,
  sourceKey,
  verifySettlement,
  type LoadPlan,
  type LoadSource,
  type Program,
} from './program';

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

// The HTTP entry points always resolve an allowlisted adapter. Program
// onboarding uses a separate server-only entry, never an HTTP parameter.
export function submitSandbox(
  app: Core.Strapi,
  input: Record<string, unknown>,
  actor = 'system',
) {
  return submit(app, input, actor);
}

export function programSandbox(app: Core.Strapi, profile: Program) {
  const program = {
    ...profile,
    tariff: { ...profile.tariff },
    ...programScope(profile),
  };
  return {
    submit: (input: Record<string, unknown>, source?: LoadSource) =>
      submit(app, input, 'sandbox-program', program, source),
    reconcile: (id: number) => reconcile(app, id, 'sandbox-program', program),
  };
}

async function submit(
  app: Core.Strapi,
  input: Record<string, unknown>,
  actor: string,
  program?: Program & ReturnType<typeof programScope>,
  source?: LoadSource,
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
  const request = parse(
    program && input.op === 'fund'
      ? { ...input, grossCents: input.customerCents }
      : input,
    key,
  );
  const provider = program?.provider ?? providerId(process.env.SURF_PROVIDER);
  const adapter =
    program?.adapter ?? adapterFor(providerId(provider), 'sandbox');
  if (program && programScope(program).programKey !== program.programKey)
    throw new SandboxError(409, 'Program changed');
  if (
    (!program && !registration(providerId(provider)).allowAdminTestCommands) ||
    !adapter.submitTest ||
    adapter.mode !== 'sandbox'
  )
    throw new SandboxError(403, 'Unsupported operation');
  const incoming =
    program && request.op === 'fund'
      ? sourceKey(
          source,
          program.programKey,
          request.cardId,
          request.grossCents,
        )
      : null;
  const fingerprint = hash(
    JSON.stringify(
      program
        ? [provider, program.programKey, request, incoming]
        : [provider, request],
    ),
  );
  const targetLock =
    request.op === 'issue' ? null : hash(provider + ':' + request.cardId);
  const store = app.db.query(table);

  // Commit the reservation BEFORE touching the provider. Unique constraints
  // serialize simultaneous workers and keep timeouts locked across restarts.
  const load = () => store.findOne({ where: { operationKey: key } });
  let row = await load();
  if (!row) {
    adapter.validateTestConfig?.();
    let fundingPlan: LoadPlan | undefined;
    if (program) {
      checkProgram(program);
      if (request.op === 'issue') {
        if (request.product !== program.product)
          throw new SandboxError(409, 'Program mismatch');
      } else {
        const binding = await store.findOne({
          where: {
            bindingKey: targetLock!,
            programKey: program.programKey,
            provider,
          },
        });
        if (
          !binding ||
          binding.receipt?.state !== 'issued' ||
          binding.receipt.cardId !== request.cardId
        )
          throw new SandboxError(409, 'Card is not bound to this program');
        if (request.op === 'fund') {
          try {
            fundingPlan = {
              cardId: request.cardId,
              ...quoteLoad(request.grossCents, program.tariff),
            };
          } catch {
            throw new SandboxError(400, 'Invalid program quote');
          }
        }
      }
    }
    const command: Command = fundingPlan
      ? {
          op: 'fund',
          cardId: fundingPlan.cardId,
          grossCents: fundingPlan.grossCents,
          netCents: fundingPlan.netCents,
        }
      : request;
    try {
      const data = {
        operationKey: key,
        fingerprint,
        provider,
        targetLock,
        commandKind: command.op,
        ...(actor === dashboardActor && { dashboard: true }),
        ...(actor === dashboardActor && command.op === 'fund' && { dashboardCardLock: targetLock }),
        ...(program && {
          programKey: program.programKey,
          sourceKey: incoming,
          fundingPlan,
        }),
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
                program && {
                  issuer: program.adapter.id,
                  maxCents: program.maxExposureCents,
                },
              );
              return created;
            })
          : await store.create({ data });
      try {
        const receipt = await adapter.submitTest({ ...command }, key);
        if (command.op === 'fund') {
          if (
            receipt.op !== 'fund' ||
            receipt.cardId !== command.cardId ||
            receipt.grossCents !== command.grossCents ||
            (fundingPlan &&
              receipt.netCents !== null &&
              receipt.netCents !== fundingPlan.netCents &&
              receipt.state !== 'failed')
          )
            throw new SandboxError(409, 'Conflicting provider amount');
          return await recordFunding(
            app,
            { ...data, id: reserved.id, targetLock: targetLock! },
            // A program POST only acknowledges. Status + statement close it.
            fundingReceipt(receipt, !!program),
            actor,
          );
        }
        if (receipt.op !== command.op)
          throw new SandboxError(409, 'Conflicting issuer response');
        const cardId = identifier(receipt.cardId);
        if (
          command.op === 'issue'
            ? !['issued', 'failed', 'pending'].includes(receipt.state)
            : cardId !== command.cardId ||
              receipt.state !== (command.op === 'freeze' ? 'frozen' : 'active')
        )
          throw new SandboxError(409, 'Conflicting issuer action');
        const safe = {
          op: receipt.op,
          cardId,
          state: receipt.state,
        } as Receipt;
        const bindingKey =
          program && safe.op === 'issue' && safe.state === 'issued'
            ? hash(provider + ':' + cardId)
            : null;
        await store.update({
          where: { id: reserved.id },
          data: { receipt: safe, targetLock: null, bindingKey },
        });
        return safe;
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
        if (
          incoming &&
          (await store.findOne({ where: { sourceKey: incoming } }))
        )
          throw new SandboxError(409, 'Funding source already used');
        if (targetLock && (await store.findOne({ where: { targetLock } })))
          throw new SandboxError(
            409,
            'Another operation on this card needs reconciliation',
          );
        if (actor === dashboardActor && targetLock &&
          (await store.findOne({ where: { dashboardCardLock: targetLock } })))
          throw new SandboxError(409, 'Wait for the previous top-up notification');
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
    return reconcile(app, row.id, actor, program);
  return prior;
}

// Persist only the canonical receipt, never opaque upstream objects.
function fundingReceipt(
  r: Extract<Receipt, { op: 'fund' }>,
  ack = false,
): Extract<Receipt, { op: 'fund' }> {
  const { cardId, transferId, state, grossCents, netCents } = r;
  return {
    op: 'fund',
    cardId,
    transferId,
    grossCents,
    state: ack && state !== 'review' ? 'pending' : state,
    netCents: ack ? null : netCents,
  };
}

export function reconcileSandbox(
  app: Core.Strapi,
  id: number,
  actor = 'system',
) {
  return reconcile(app, id, actor);
}

// A paused program may still reconcile. No retry can supply its own remote ID.
async function reconcile(
  app: Core.Strapi,
  id: number,
  actor: string,
  program?: Program & ReturnType<typeof programScope>,
) {
  if (process.env.SURF_PROVIDER_MODE !== 'sandbox')
    throw new SandboxError(403, 'Sandbox only');
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new SandboxError(400, 'Invalid operation');
  const row = await app.db.query(table).findOne({ where: { id } });
  const scope = program && programScope(program);
  if (program && scope?.programKey !== program.programKey)
    throw new SandboxError(409, 'Program changed');
  if (!row || (row.commandKind && row.commandKind !== 'fund'))
    throw new SandboxError(409, 'No transfer to reconcile');
  if (
    row.provider !== (scope?.provider ?? process.env.SURF_PROVIDER) ||
    (row.programKey ?? null) !== (scope?.programKey ?? null)
  )
    throw new SandboxError(409, 'Different issuer or program');
  const adapter =
    program?.adapter ?? adapterFor(providerId(row.provider), 'sandbox');
  if (adapter.mode !== 'sandbox' || !adapter.fundingStatus)
    throw new SandboxError(403, 'Unsupported operation');
  const plan: LoadPlan | null = row.fundingPlan;
  if (program && !plan) throw new SandboxError(409, 'Missing quote');
  let prior = row.receipt as Receipt | null;
  if (!prior && program && plan && program.adapter.findTransfer) {
    const link = await program.adapter.findTransfer(row.operationKey);
    if (
      !link ||
      link.environment !== 'sandbox' ||
      link.account !== program.adapter.account ||
      link.issuer !== adapter.id ||
      link.operationKey !== row.operationKey ||
      link.cardId !== plan.cardId
    )
      throw new SandboxError(409, 'No verified transfer');
    prior = await recordFunding(
      app,
      row,
      {
        op: 'fund',
        cardId: plan.cardId,
        grossCents: plan.grossCents,
        transferId: identifier(link.transferId),
        netCents: null,
        state: 'pending',
      },
      actor,
    );
  }
  if (!prior || prior.op !== 'fund')
    throw new SandboxError(409, 'No transfer to reconcile');
  if (prior.state === 'credited' || prior.state === 'failed') return prior;
  if (
    !row.targetLock ||
    hash(row.provider + ':' + prior.cardId) !== row.targetLock
  )
    throw new SandboxError(409, 'Conflicting card');
  const result = await adapter.fundingStatus(prior.cardId, prior.transferId);
  if (
    result.op !== 'fund' ||
    result.transferId !== prior.transferId ||
    result.cardId !== prior.cardId ||
    result.grossCents !== prior.grossCents
  )
    throw new SandboxError(409, 'Conflicting transfer');
  const receipt = fundingReceipt(result);
  if (program && plan)
    await verifySettlement(program.adapter, row.operationKey, plan, receipt);
  return recordFunding(app, row, receipt, actor);
}
