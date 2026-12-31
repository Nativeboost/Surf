import { configureStore } from '@reduxjs/toolkit'
import { createApi } from '@reduxjs/toolkit/query/react'

export const freshSeconds = 30
export const portfolioApi = createApi({
  reducerPath: 'portfolioApi',
  keepUnusedDataFor: 60,
  refetchOnMountOrArgChange: freshSeconds,
  tagTypes: ['Portfolio'],
  async baseQuery(body, { extra, signal }) {
    const request = new AbortController()
    const cancel = () => request.abort()
    if (signal.aborted) cancel()
    else signal.addEventListener('abort', cancel, { once: true })
    const timer = setTimeout(cancel, 20000)
    try {
      const response = await extra.withAccessToken(async token => {
        const read = () => fetch('/dashboard/account-api/portfolio', {
          method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: request.signal,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify(body),
        })
        let res = await read()
        // Only replay portfolio reads, with the original session and cancellation signal.
        if (res.status === 503 && (body.view === 'summary' || body.view === 'history')) {
          await res.body?.cancel()
          await new Promise(resolve => setTimeout(resolve, 1500))
          request.signal.throwIfAborted()
          res = await read()
        }
        if (!res.ok) throw Object.assign(new Error('Account data unavailable'), { status: res.status })
        return res
      })
      const data = await response.json()
      if (body.view === 'history' && !Array.isArray(data?.items)) return { error: { status: 'INVALID_RESPONSE' } }
      if (body.view === 'summary') {
        if (!Array.isArray(data?.cards) || !Array.isArray(data.catalog) || !Number.isSafeInteger(data.balanceCents)) {
          return { error: { status: 'INVALID_RESPONSE' } }
        }
        // Older servers also return a full ledger. Keep just the dashboard fields.
        const { cards, catalog, balanceCents, lastFundingReference } = data
        const invitation = data.liveOnly === true && data.paidBusinessPriceUsd == null &&
          Number.isFinite(data.businessInvitation?.priceUsd) && data.businessInvitation.priceUsd > 0 &&
          /^surf-account-[1-9]\d*$/.test(data.businessInvitation.accountRef)
          ? { priceUsd:data.businessInvitation.priceUsd, accountRef:data.businessInvitation.accountRef } : null
        const review = invitation?.priceUsd === 5 && data.businessReview
        const reference = typeof review?.reference === 'string' && /^SC-[A-F0-9]{10}$/.test(review.reference)
          ? review.reference : null
        // A reservation identifies the order. Only the invoice endpoint
        // can supply a payment address, QR or expiry.
        const reservation = review?.state === 'reserved' && review.amountCents === 500 &&
          review.network === 'TRON' && review.asset === 'USDT' &&
          typeof review.reference === 'string' && /^live-[a-f0-9]{32}$/.test(review.reference)
          ? {state:'reserved', reference:review.reference} : null
        return { data: {
          cards: cards.map(({saleReference, cardNumber, nickname, productName, slug, activeSince, status, balanceCents, retailBps}) =>
            ({saleReference, cardNumber, nickname, productName, slug, activeSince, status, balanceCents, retailBps})),
          catalog: catalog.map(({slug, name, priceUsd, retailBps}) => ({slug, name, priceUsd, retailBps})),
          balanceCents, lastFundingReference, orderFunds: data.orderFunds ?? null,
          ...(Array.isArray(data.liveCards) ? {liveCards:data.liveCards.map(({reference,productName,slug,last4,network,status,providerMode,origin,cardId,canReadBalance,canTopUp,canPrepareWallet,walletRequiredForTopUp,walletPrepared,walletAcknowledged,maxTopUpCents}) => ({reference,productName,slug,last4,network,status,providerMode,origin,cardId,canReadBalance,canTopUp,canPrepareWallet,walletRequiredForTopUp,walletPrepared,walletAcknowledged,maxTopUpCents}))} : {}),
          liveOnly: data.liveOnly === true,
          pendingFlexPriceUsd: data.liveOnly === true && data.paidFlexPriceUsd == null &&
            Number.isFinite(data.pendingFlexPriceUsd) && data.pendingFlexPriceUsd > 0 ? data.pendingFlexPriceUsd : null,
          businessInvitation: invitation,
          businessReview: review?.state === 'reserved' ? reservation ?? {state:'preparing'} :
            ['available','paused','preparing','support'].includes(review?.state) ||
            (review?.state === 'requested' && reference)
            ? {state:review.state, reference:['paused','requested'].includes(review.state) ? reference : null} : null,
          paidBusinessPriceUsd: data.liveOnly === true ? data.paidBusinessPriceUsd ?? null : null,
          paidFlexPriceUsd: data.paidFlexPriceUsd ?? null,
          sandboxFlexCheckout: data.sandboxFlexCheckout === true,
          ...(Array.isArray(data.livePurchases) ? {livePurchases:data.livePurchases.map(({reference, productName, productSlug, totalCents, state, purpose, openedAt, creditCents, issuerBlock}) =>
              ({reference, productName, productSlug, totalCents, state, purpose, openedAt, creditCents,
                ...(productSlug === 'apple-google-pay' && purpose === 'issue' && state === 'issuer_review' &&
                  ['card_type_closed', 'issuer_forbidden'].includes(issuerBlock) ? {issuerBlock} : {})})) } : {}),
        } }
      }
      return { data }
    } catch (error) {
      return { error: { status: error.status ?? 'NETWORK_ERROR' } }
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
    }
  },
  endpoints: build => ({
    claimTour: build.mutation({
      query: () => ({ view: 'claim-dashboard-tour' }),
    }),
    portfolio: build.query({
      query: () => ({ view: 'summary' }),
      providesTags: ['Portfolio'],
    }),
    fundingHistory: build.query({
      query: filters => ({ ...filters, view: 'history' }),
      providesTags: ['Portfolio'],
    }),
  }),
})

export function createAccountStore(withAccessToken) {
  return configureStore({
    reducer: { [portfolioApi.reducerPath]: portfolioApi.reducer },
    middleware: defaults => defaults({ thunk: { extraArgument: { withAccessToken } } }).concat(portfolioApi.middleware),
    devTools: false,
  })
}

export function invalidatePortfolio(store) {
  // A read started before the receipt must not overwrite the post-payment snapshot.
  for (const read of store.dispatch(portfolioApi.util.getRunningQueriesThunk())) read.abort()
  store.dispatch(portfolioApi.util.invalidateTags(['Portfolio']))
}
