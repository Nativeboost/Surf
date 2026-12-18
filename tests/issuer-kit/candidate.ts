// A synthetic, fixture-only issuer. There is deliberately no network client,
// credential reader or corresponding ProviderId in the production registry.
import {
  identifier,
  record,
  requireValue,
  text,
  type IssuerAdapter,
} from '../../src/finance/issuers/contract';

type Sample = { account: unknown; cards: unknown; activity: unknown };
type Candidate = Pick<
  IssuerAdapter,
  'transactionsScope' | 'balance' | 'cards' | 'transactions' | 'inspect'
> & { id: 'candidate'; mode: 'sandbox' };

function dollars(value: unknown) {
  requireValue(typeof value === 'number' && Number.isSafeInteger(value));
  const amount = value / 100;
  requireValue(Math.round(amount * 100) === value);
  return amount;
}

function rows(value: unknown) {
  requireValue(Array.isArray(value) && value.length <= 5);
  return value.map(record);
}

// This sample format uses UTC with whole-second precision.
function timestamp(value: unknown) {
  const iso = text(value);
  requireValue(
    Number.isFinite(Date.parse(iso)) &&
      new Date(iso).toISOString() === iso.replace(/Z$/, '.000Z'),
  );
  return iso;
}

export function candidate(sample: Sample): Candidate {
  return {
    id: 'candidate',
    mode: 'sandbox',
    transactionsScope: 'card',
    async balance() {
      const account = record(sample.account);
      requireValue(account.currency === 'USD');
      return {
        currency: account.currency,
        balance: dollars(account.available_minor),
        pending: null,
        active: null,
        cardBalance: null,
      };
    },
    async cards() {
      return rows(sample.cards).map((card) => {
        requireValue(
          card.currency === 'USD' &&
            (card.scheme === 'visa' || card.scheme === 'mastercard') &&
            (card.state === 'open' || card.state === 'locked') &&
            /^\d{4}$/.test(text(card.suffix)),
        );
        return {
          id: identifier(card.ref),
          network: card.scheme,
          last4: text(card.suffix),
          status: card.state === 'locked' ? 'frozen' : 'active',
          balance: dollars(card.available_minor),
        };
      });
    },
    async transactions(cardId) {
      const page = record(sample.activity);
      requireValue(page.card === identifier(cardId));
      return rows(page.entries).map((tx) => {
        requireValue(tx.currency === 'USD');
        return {
          id: identifier(tx.ref),
          amount: dollars(tx.signed_minor),
          currency: tx.currency,
          merchant: text(tx.description),
          date: timestamp(tx.at),
          type: text(tx.kind),
        };
      });
    },
    async inspect() {
      throw new Error('Cardholder details unavailable');
    },
  };
}
