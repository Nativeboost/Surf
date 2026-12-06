import { useState } from 'react'
import { portfolioApi } from './portfolioApi.js'

export default function FundingHistory({ card, cards, renderRows, currency }) {
  const [cursors, setCursors] = useState([])
  const before = cursors.at(-1)
  const { currentData, isError, refetch } = portfolioApi.useFundingHistoryQuery({
    ...(card && { saleReference: card.saleReference, cardNumber: card.cardNumber }),
    ...(before && { before }),
  })
  if (isError) return <p role="alert">Could not load activity. <button onClick={refetch}>Retry</button></p>
  if (!currentData) return <p role="status">Loading activity…</p>
  const rows = currentData.items.map(row => ({
    id: row.reference, label: 'Top up', date: row.createdAt, amount: '+$' + currency(row.creditedCents),
  }))
  const activations = (card ? [card] : cards).map(item => ({
    id: item.saleReference + '/' + item.cardNumber, label: 'Card activated', date: item.activeSince, amount: '—',
  }))
  return <>
    {renderRows(rows)}
    {before && <button onClick={() => setCursors(cursors.slice(0, -1))}>Newer top-ups</button>}
    {currentData.nextBefore && <button onClick={() => setCursors([...cursors, currentData.nextBefore])}>Older top-ups</button>}
    {!before && renderRows(activations, 'Card activations')}
  </>
}
