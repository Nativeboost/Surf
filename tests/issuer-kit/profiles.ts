// Offline fixtures only. No origins, HTTP clients, secrets or production routes.
// Both protocols and all prices are synthetic.
import {
  cents,
  identifier,
  record,
  requireValue,
  type Receipt,
  type Transaction,
} from '../../src/finance/issuers/contract';
import type {
  Funding,
  Program,
  ProgramAdapter,
} from '../../src/finance/issuers/program';

export function decimalAck(packet: unknown, cardId: string): Funding {
  const reply = record(packet),
    d = record(reply.data);
  requireValue(reply.accepted === true && identifier(d.cardRef) === cardId);
  const netCents = cents(d.creditUsd),
    grossCents = cents(d.debitUsd);
  requireValue(
    netCents >= 1000 && grossCents === netCents + cents(d.chargeUsd),
  );
  return {
    op: 'fund',
    cardId,
    transferId: identifier(d.transferRef),
    state: 'pending',
    grossCents,
    netCents,
  };
}

// Test a different integration style, denominated in integer minor units.
export function minorAck(packet: unknown, cardId: string): Funding {
  const d = record(packet);
  const grossCents = d.debit,
    netCents = d.credit;
  requireValue(
    d.test === true &&
      d.currency === 'USD' &&
      identifier(d.card) === cardId &&
      typeof grossCents === 'number' &&
      Number.isSafeInteger(grossCents) &&
      typeof netCents === 'number' &&
      Number.isSafeInteger(netCents) &&
      netCents > 0 &&
      grossCents >= netCents &&
      grossCents - netCents === d.commission &&
      d.result === 'accepted',
  );
  return {
    op: 'fund',
    cardId,
    transferId: identifier(d.transfer),
    state: 'pending',
    grossCents,
    netCents,
  };
}

type Line = NonNullable<Awaited<ReturnType<ProgramAdapter['statement']>>>;
type SimTransfer = { receipt: Funding; line: Line };

export function fixture(
  issuer: 'test-decimal' | 'test-minor',
  account: string,
) {
  requireValue(issuer === 'test-decimal' || issuer === 'test-minor');
  const decimal = issuer === 'test-decimal';
  const product = decimal ? 'virtual-card' : 'apple-google-pay';
  const bin = decimal ? '900001' : '900002';
  const cards = new Map<string, { frozen: boolean; cents: number }>();
  const history: (Transaction & { cardId: string })[] = [];
  const transfers = new Map<string, SimTransfer>();
  const statements = new Map<string, Line>();
  const sent = new Set<string>();
  let available = 1_000_000;
  const calls = { posts: 0, statuses: 0, finds: 0 };
  const fault = { timeout: false, premature: false };
  function card(id: string) {
    const c = cards.get(identifier(id));
    requireValue(c);
    return c;
  }

  const adapter: ProgramAdapter = {
    id: issuer,
    mode: 'sandbox',
    account,
    transactionsScope: decimal ? 'card' : 'account',
    reportingConfigured: () => true,
    async inspect() {
      throw new Error('No cardholder secrets in fixture');
    },
    async balance() {
      return {
        currency: 'USD',
        balance: available / 100,
        issued: cards.size,
        active: null,
        pending: null,
        cardBalance: [...cards.values()].reduce((n, c) => n + c.cents, 0) / 100,
      };
    },
    async bins() {
      return [
        {
          id: bin,
          network: 'mastercard',
          category: 'virtual',
          threeDS: true,
          applePay: !decimal,
          googlePay: !decimal,
        },
      ];
    },
    async cards() {
      return [...cards].slice(0, 5).map(([id, c]) => ({
        id,
        last4: '0042',
        network: 'mastercard',
        balance: c.cents / 100,
        status: c.frozen ? 'frozen' : 'active',
      }));
    },
    async transactions(id) {
      if (decimal) card(identifier(id));
      else requireValue(id === undefined);
      return history
        .filter((t) => !decimal || t.cardId === id)
        .slice(0, 5)
        .map(({ cardId, ...tx }) => tx);
    },
    async submitTest(command, key): Promise<Receipt> {
      calls.posts++;
      requireValue(/^[a-f0-9]{64}$/.test(key) && !sent.has(key));
      sent.add(key);
      if (command.op === 'issue') {
        // Only provision an empty test identity. No combined issue-and-load.
        requireValue(
          command.product === product &&
            command.email.endsWith('@example.test'),
        );
        const next = 'card_' + (cards.size + 1);
        const reply = decimal
          ? { accepted: true, cardRef: next }
          : { test: true, ref: next };
        requireValue(decimal ? reply.accepted === true : reply.test === true);
        const cardId = identifier(decimal ? reply.cardRef : reply.ref);
        cards.set(cardId, { frozen: false, cents: 0 });
        return { op: 'issue', cardId, state: 'issued' };
      }
      const { cardId } = command;
      const c = card(cardId);
      if (command.op !== 'fund') {
        const freeze = command.op === 'freeze';
        const wire = decimal
          ? {
              action: command.op,
              cardRef: cardId,
              status: freeze ? 'locked' : 'active',
            }
          : { card: cardId, locked: freeze };
        requireValue((decimal ? wire.cardRef : wire.card) === cardId);
        c.frozen = decimal ? wire.status === 'locked' : wire.locked === true;
        return {
          op: command.op,
          cardId,
          state: c.frozen ? 'frozen' : 'active',
        };
      }
      const { grossCents, netCents } = command;
      requireValue(!c.frozen && netCents && grossCents <= available);
      const transferId = 'load_' + (transfers.size + 1);
      // Independent test prices. Derive what the remote system would book
      // from its native input (requested credit or debit), not Surf's fee.
      const cost = (amount: number, bps: number) =>
        Math.floor((amount * bps + 5000) / 10000);
      const feeCents = decimal
        ? cost(netCents, 200) + 10
        : cost(grossCents, 250) + 5;
      const receipt = decimal
        ? decimalAck(
            {
              accepted: true,
              data: {
                cardRef: cardId,
                creditUsd: netCents / 100,
                chargeUsd: feeCents / 100,
                debitUsd: (netCents + feeCents) / 100,
                transferRef: transferId,
              },
            },
            cardId,
          )
        : minorAck(
            {
              test: true,
              card: cardId,
              transfer: transferId,
              currency: 'USD',
              result: 'accepted',
              debit: grossCents,
              credit: grossCents - feeCents,
              commission: feeCents,
            },
            cardId,
          );
      requireValue(
        receipt.grossCents === grossCents && receipt.netCents === netCents,
      );
      available -= grossCents;
      const line: Line = {
        issuer,
        account,
        environment: 'sandbox',
        currency: 'USD',
        operationKey: key,
        cardId,
        transferId,
        debitCents: grossCents,
        feeCents,
        creditCents: netCents,
        state: 'credited',
      };
      transfers.set(transferId, { receipt, line });
      if (fault.timeout) throw new Error('Lost acknowledgement');
      return { ...receipt, state: fault.premature ? 'credited' : 'pending' };
    },
    async findTransfer(key) {
      calls.finds++;
      const found = [...transfers.values()].find(
        (t) => t.line.operationKey === key,
      );
      return found ? { ...found.line } : null;
    },
    async fundingStatus(cardId, transferId) {
      calls.statuses++;
      const transfer = transfers.get(transferId);
      requireValue(transfer && transfer.receipt.cardId === cardId);
      return { ...transfer.receipt };
    },
    async statement(transferId) {
      const line = statements.get(transferId);
      return line ? { ...line } : null;
    },
  };
  const program: Program = {
    adapter,
    product,
    bin,
    applePay: !decimal,
    googlePay: !decimal,
    tariff: {
      version: 'fixture_v1',
      retailBps: 400,
      costBps: decimal ? 200 : 250,
      fixedCents: decimal ? 10 : 5,
      basis: decimal ? 'credit' : 'deduct',
      minimumNetCents: 1000,
    },
    maxExposureCents: 1_000_000,
  };
  function settle(
    transferId: string,
    state: 'credited' | 'failed' | 'review' = 'credited',
  ) {
    const t = transfers.get(transferId);
    requireValue(t && !statements.has(transferId));
    t.receipt.state = state;
    if (state === 'review') return;
    const line = { ...t.line, state };
    if (state === 'failed') {
      available += line.debitCents;
      line.debitCents = line.creditCents = line.feeCents = 0;
      t.receipt.netCents = null;
    } else {
      card(line.cardId).cents += line.creditCents;
      history.unshift({
        id: line.transferId,
        cardId: line.cardId,
        amount: line.creditCents / 100,
        type: 'load',
        currency: 'USD',
        status: 'settled',
        date: '2026-01-01T00:00:00Z',
        merchant: 'Test load',
      });
    }
    statements.set(transferId, line);
  }
  return { program, calls, fault, settle, statements, transfers };
}
