import { useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { portfolioApi } from './portfolioApi.js'
import styles from './HomeTabs.module.css'

const tabs = ['Overview', 'Transactions']
const dateFormat = new Intl.DateTimeFormat('en-US', { month:'short', day:'numeric', year:'numeric' })
const timeFormat = new Intl.DateTimeFormat('en-GB', { hour:'2-digit', minute:'2-digit' })
const keyOf = card => card.saleReference + '/' + card.cardNumber

function EmptyHistory({ message }) {
  return <div className={styles.empty}>
    <Icon name="history" size={28}/>
    <h3>No transactions yet</h3>
    <p>{message}</p>
  </div>
}

function TopUps({ selected, labels, currency, hidden }) {
  const [cursors, setCursors] = useState([])
  const before = cursors.at(-1)
  const { currentData, isError, refetch, isFetching } = portfolioApi.useFundingHistoryQuery({
    ...(selected && { saleReference:selected.saleReference, cardNumber:selected.cardNumber }),
    ...(before && { before }),
  })
  if (isError) return <div className={styles.empty} role="alert">
    Could not load transactions. <button type="button" onClick={refetch}>Retry</button>
  </div>
  if (!currentData) return <p role="status" className={styles.empty}>Loading transactions…</p>
  const { items, nextBefore } = currentData
  return <>
    {items.length ? <ul className={styles.rows} aria-label="Card top-ups" aria-busy={isFetching}>
      {items.map(item => {
        const date = new Date(item.createdAt)
        return <li key={item.reference}>
          <span className={styles.symbol}><Icon name="deposit" size={20}/></span>
          <span className={styles.description}><b>Top up</b>
            <span>{labels.get(keyOf(item)) || 'Card ' + item.cardNumber}</span>
          </span>
          <time dateTime={item.createdAt}>{dateFormat.format(date)} <span>{timeFormat.format(date)}</span></time>
          <strong>{hidden ? '••••••' : '+$' + currency(item.creditedCents)}</strong>
        </li>
      })}
    </ul> : <EmptyHistory message="Completed top-ups will appear here."/>}
    {(before || nextBefore) && <footer className={styles.pager}>
      <button type="button" disabled={!before} onClick={() => setCursors(cursors.slice(0,-1))}>Newer</button>
      <span aria-live="polite">Page {cursors.length + 1}</span>
      <button type="button" disabled={!nextBefore} onClick={() => setCursors([...cursors,nextBefore])}>Older</button>
    </footer>}
  </>
}

function Transactions({ cards, planFor, currency, hidden, invoices, invoiceStatus }) {
  const [filter, setFilter] = useState('')
  if (invoices) return <section className={styles.history} aria-label="Transaction history">
    <header><div><h2>Transactions</h2><p>Recent card orders and top-ups</p></div></header>
    {invoices.length ? <ul className={styles.rows}>
      {invoices.map(item => {
        const date = new Date(item.openedAt)
        const topup = item.purpose === 'topup'
        const credit = item.state === 'topup_credited' && Number.isSafeInteger(item.creditCents)
        return <li key={item.reference}>
          <span className={styles.symbol}><Icon name={topup ? 'deposit' : 'card'} size={20}/></span>
          <span className={styles.description}>
            <a href={'/dashboard/cards?invoice=' + encodeURIComponent(item.reference)}>
              {planFor(item).title} · {topup ? 'Top-up' : 'Issuance fee'}
            </a>
            <span>{invoiceStatus(item.state, item.issuerBlock)}</span>
          </span>
          <time dateTime={item.openedAt}>{Number.isFinite(+date) && dateFormat.format(date)}</time>
          <strong className={styles.invoiceAmount}>{hidden ? '••••••' : currency(item.totalCents) + ' USDT'}
            {!hidden && credit && <small>+${currency(item.creditCents)} on card</small>}
          </strong>
        </li>
      })}
    </ul> : <EmptyHistory message="Card orders and top-ups will appear here."/>}
  </section>
  const selected = cards.find(card => keyOf(card) === filter)
  const counts = new Map()
  const labels = new Map()
  for (const card of cards) {
    const title = planFor(card).title
    const label = card.nickname ? card.nickname + ' · ' + title : title
    counts.set(label, (counts.get(label) ?? 0) + 1)
    labels.set(keyOf(card), label)
  }
  for (const card of cards) {
    const label = labels.get(keyOf(card))
    if (counts.get(label) > 1) {
      labels.set(keyOf(card), label + ' · ' + card.saleReference.slice(-6) + ' / ' + card.cardNumber)
    }
  }
  return <section className={styles.history} aria-label="Transaction history">
    <header>
      <div><h2>Transactions</h2><p>Sandbox · Card top-ups</p></div>
      {cards.length > 1 && <select aria-label="Filter by card" value={selected ? filter : ''} onChange={e => setFilter(e.target.value)}>
        <option value="">All cards</option>
        {Array.from(labels, ([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>}
    </header>
    {cards.length
      ? <TopUps key={selected ? filter : 'all'} selected={selected} labels={labels} currency={currency} hidden={hidden}/>
      : <EmptyHistory message="No sandbox top-ups to show."/>}
  </section>
}

export default function HomeTabs({ active, select, warm, children, ...history }) {
  const bar = useRef(null)
  function onKeyDown(event) {
    const index = { ArrowRight:1-active, ArrowLeft:1-active, Home:0, End:1 }[event.key]
    if (index === undefined) return
    event.preventDefault()
    bar.current.children[index].focus()
    if (active !== index) select(index)
  }
  return <>
    <div ref={bar} role="tablist" aria-label="Dashboard" className={styles.tabs} onKeyDown={onKeyDown}>
      {tabs.map((label,index) => <button type="button" role="tab" key={label}
        id={'home-tab-' + index} aria-controls={'home-panel-' + index}
        aria-selected={active === index} tabIndex={active === index ? 0 : -1}
        onPointerEnter={index ? warm : undefined}
        onClick={() => { if (active !== index) select(index) }}>
        <Icon name={index ? 'transactions' : 'overview'} size={17}/>{label}
      </button>)}
    </div>
    {tabs.map((label,index) => <div role="tabpanel" key={label} id={'home-panel-' + index}
      aria-labelledby={'home-tab-' + index} hidden={active !== index}>
      {active === index && (index ? <Transactions {...history}/> : children)}
    </div>)}
  </>
}
