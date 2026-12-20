import type { Deposit, Pool } from './ledger';
import { isTopUp, quoteTopUp, tariffs, type PaymentPurpose } from './top-up';

export function fixture(now = Date.now()) {
  const pools: Pool[] = ['TRON', 'ETHEREUM', 'BNB'].map((network, i) => ({
    documentId: 'demo-pool-' + i,
    poolRef: 'SURF-DEMO-' + network,
    network,
    asset: 'USDT',
    publicAddress: 'DEMO-POOL-' + i,
    active: true,
    rotationEnabled: i !== 2,
  }));
  const examples: [PaymentPurpose, number, string][] = [
    ['virtual_top_up_v1', 1000, 'confirmed'],
    ['apple_google_top_up_v1', 1000, 'confirmed'],
    ['card_purchase', 49, 'confirmed'],
    ['card_purchase', 59, 'confirmed'],
    ['virtual_top_up_v1', 250, 'confirming'],
  ];
  const deposits: Deposit[] = examples.map(([paymentPurpose, amount, status], i) => {
    const id = i + 1,
      pool = pools[i % pools.length],
      value = BigInt(amount) * 100n;
    const quote = isTopUp(paymentPurpose) ? quoteTopUp(value, tariffs[paymentPurpose].retailBps, tariffs[paymentPurpose].costBps) : null;
    return {
      id,
      createdAt: new Date(now - id * 86400000).toISOString(),
      txHash: 'DEMO-TX-' + id,
      asset: 'USDT',
      network: pool.network,
      amount: String(amount),
      valueUsdCents: String(value),
      toAddress: pool.rotationEnabled ? 'DEMO-ADDRESS-' + id : pool.publicAddress!,
      entryStatus: status,
      paymentPurpose,
      topUpFeeBps: isTopUp(paymentPurpose) ? tariffs[paymentPurpose].retailBps : null,
      order: { orderRef: 'DEMO-ORDER-' + id },
      paymentAddress: { treasuryWallet: pool },
      conversions:
        status === 'confirmed' && quote
          ? [
              {
                reference: 'DEMO-LOAD-' + id,
                grossUsdCents: String(value),
                feeUsdCents: String(quote.fee),
                netUsdCents: String(quote.card),
                entryStatus: 'settled',
                fundings: [
                  {
                    reference: 'DEMO-FUND-' + id,
                    amountUsdCents: String(quote.card),
                    entryStatus: 'credited',
                    transactions: i
                      ? []
                      : [
                          {
                            reference: 'DEMO-PURCHASE-1',
                            merchant: 'Demo hosting',
                            amountUsdCents: '1200',
                            kind: 'purchase',
                            entryStatus: 'settled',
                          },
                        ],
                  },
                ],
              },
            ]
          : [],
    };
  });
  return { pools, deposits };
}
