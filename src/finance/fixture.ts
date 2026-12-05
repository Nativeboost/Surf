import type { Deposit, Pool } from './ledger';

// Synthetic labels are deliberately not chain addresses or transaction hashes.
export function fixture(now = Date.now()) {
  const pools: Pool[] = ['TRON', 'ETHEREUM', 'BNB'].map((network, i) => ({
    documentId: 'demo-pool-' + i,
    poolRef: 'SURF-DEMO-' + network,
    network,
    asset: i === 1 ? 'USDC' : 'USDT',
    publicAddress: 'DEMO-POOL-' + i,
    active: true,
    rotationEnabled: i !== 2,
  }));
  const deposits: Deposit[] = ['confirmed', 'confirmed', 'confirming', 'review', 'rejected'].map(
    (status, i) => {
      const pool = pools[i % pools.length],
        id = i + 1;
      const value = (id * 5000).toString(),
        net = (id * 5000 - 50).toString();
      return {
        id,
        createdAt: new Date(now - id * 86400000).toISOString(),
        txHash: 'DEMO-TX-' + id,
        asset: pool.asset,
        network: pool.network,
        amount: String(id * 50),
        valueUsdCents: value,
        toAddress: pool.rotationEnabled ? 'DEMO-ADDRESS-' + id : pool.publicAddress!,
        entryStatus: status,
        order: { orderRef: 'DEMO-ORDER-' + id },
        paymentAddress: { treasuryWallet: pool },
        conversions:
          status !== 'confirmed'
            ? []
            : [
                {
                  reference: 'DEMO-FX-' + id,
                  grossUsdCents: value,
                  feeUsdCents: '50',
                  netUsdCents: net,
                  entryStatus: 'settled',
                  fundings: i
                    ? []
                    : [
                        {
                          reference: 'DEMO-FUND-' + id,
                          amountUsdCents: net,
                          entryStatus: 'credited',
                          transactions: [
                            {
                              reference: 'DEMO-PURCHASE-' + id,
                              merchant: 'Demo hosting',
                              amountUsdCents: '1200',
                              kind: 'purchase',
                              entryStatus: 'settled',
                            },
                          ],
                        },
                      ],
                },
              ],
      };
    }
  );
  return { pools, deposits };
}
