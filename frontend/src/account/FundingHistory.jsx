import { useState } from 'react'
import { portfolioApi } from './portfolioApi.js'

export default function FundingHistory({ card, cards, renderRows, currency, timeline = false }) {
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
  const activations = (card ? [card] : cards).filter(item => item.activeSince).map(item => ({
    id: item.saleReference + '/' + item.cardNumber, label: 'Card activated', date: item.activeSince, amount: '—',
  }))
  return <>
    {timeline
      ? renderRows(currentData.nextBefore ? rows : [...rows, ...activations].sort((a, b) => Date.parse(b.date) - Date.parse(a.date)), null)
      : renderRows(rows)}
    {before && <button onClick={() => setCursors(cursors.slice(0, -1))}>Newer top-ups</button>}
    {currentData.nextBefore && <button onClick={() => setCursors([...cursors, currentData.nextBefore])}>Older top-ups</button>}
    {!timeline && !before && renderRows(activations, 'Card activations')}
  </>
}
