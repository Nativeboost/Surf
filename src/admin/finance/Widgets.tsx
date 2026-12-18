import { createContext, useContext, useEffect, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import { Box, Button, Flex, Typography } from '@strapi/design-system';
import type { issuerCatalog } from '../../finance/issuers/reports';
import type { IssuerTerms } from '../../finance/issuers/contract';
import styled from 'styled-components';

const Table = styled.table`
  width: 100%; border-collapse: collapse; font-size: .8125rem;
  color: ${p => p.theme.colors.neutral800};
  th, td { padding: .65rem .5rem; text-align: left; border-bottom: 1px solid ${p => p.theme.colors.neutral150}; }
  th { font-weight: 600; color: ${p => p.theme.colors.neutral600}; }
  td:last-child, th:last-child { text-align: right; white-space: nowrap; }
`;
const Scroll = styled.div`overflow-x: auto;`;
const amounts = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 });
const money = (n: number | string, unit: string) => amounts.format(Number(n)) + ' ' + unit;
type Source = 'sandbox' | 'demo' | 'provider' | 'strapi' | 'unconfigured' | 'tatum';
type Packet<T> = { source: Source; data: T; provider?: string; unsupported?: boolean; selectCard?: boolean };
type Issuer = ReturnType<typeof issuerCatalog>['issuers'][number];
export const SelectedIssuer = createContext<Issuer | undefined>(undefined);
function Panel<T>({ path, children }: { path: string; children: (data: T) => React.ReactNode }) {
  const { get } = useFetchClient();
  const issuer = useContext(SelectedIssuer);
  const scoped = path === 'transactions' && issuer?.transactionsScope === 'card';
  const [cardId, setCardId] = useState('');
  const [packet, setPacket] = useState<Packet<T>>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    setError(false);
    setPacket(undefined);
    if (scoped && !cardId) return;
    const query = cardId ? '?cardId=' + encodeURIComponent(cardId) : '';
    const options = { signal: controller.signal };
    async function load(): Promise<Packet<T>> {
      if (!issuer) return (await get<Packet<T>>('/surf-finance/' + path + query, options)).data;
      const url = '/surf-finance/v1/issuers/' + encodeURIComponent(issuer.id) + '/' + path;
      const { data } = await get<{ issuer: string; mode: string; report: string; data: T }>(url + query, options);
      if (data.issuer !== issuer.id || data.report !== path) throw new Error('Unexpected issuer report');
      return { source: data.mode === 'sandbox' ? 'sandbox' : 'provider', provider: issuer.name, data: data.data };
    }
    load()
      .then(data => { if (current) setPacket(data); })
      .catch(() => { if (current) setError(true); });
    return () => { current = false; controller.abort(); };
  }, [get, path, issuer, scoped, revision, cardId]);
  return <Box padding={4}>
    <Flex justifyContent="space-between" marginBottom={3} gap={2}>
      <Typography variant="pi" textColor="neutral600">
        {scoped && !cardId ? 'Выберите карту' : error ? 'Data unavailable' : !packet ? 'Loading…' : { sandbox: 'Sandbox', demo: 'Demo data', provider: 'Provider API', strapi: 'Surf · Payment ledger', unconfigured: 'Not connected', tatum: 'Tatum Mainnet' }[packet.source]}{packet?.provider && ` · ${packet.provider}`}
      </Typography>
      <Button size="S" variant="tertiary" onClick={() => setRevision(n => n + 1)} disabled={!error && !packet}>
        {error ? 'Retry' : 'Refresh'}
      </Button>
    </Flex>
    {error && <Typography textColor="danger600">Could not load this widget.</Typography>}
    {packet?.unsupported && <Typography textColor="neutral600">Этот метод недоступен у провайдера.</Typography>}
    {(scoped || packet?.selectCard) && <Panel<Card[]> path="cards">{cards =>
      <label>Карта для просмотра операций{' '}
        <select value={cardId} onChange={e => { setPacket(undefined); setCardId(e.target.value); }}>
          <option value="">Выберите карту</option>
          {cards.map(c => <option key={c.id} value={c.id}>{c.network} · {c.last4}</option>)}
        </select>
      </label>}
    </Panel>}
    {packet && !packet.unsupported && (!packet.selectCard || cardId) && children(packet.data)}
  </Box>;
}
function Grid({ headings, rows, empty }: { headings: string[]; rows: { id: string; cells: string[] }[]; empty: string }) {
  if (!rows.length) return <Typography textColor="neutral600">{empty}</Typography>;
  return <Scroll><Table><thead><tr>{headings.map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>{row.cells.map((c, i) => <td key={headings[i]}>{c}</td>)}</tr>)}</tbody>
  </Table></Scroll>;
}
export function Terms() {
  return <Panel<IssuerTerms> path="terms">{terms => <Box>
    <Grid headings={['Продукт', 'Выпуск', 'Пополнение']} empty="Тарифы недоступны."
      rows={terms.products.map(p => ({ id: p.product, cells: [
        p.product === 'virtual-card' ? 'Flex+' : 'Business',
        p.issueCents === null ? '—' : money(p.issueCents / 100, terms.currency),
        p.topUpPercent === null ? '—' : money(p.topUpPercent, '%'),
      ] }))}/>
    <p>Запросов в минуту · {terms.requestsPerMinute ?? '—'} · Карт в день · {terms.cardsPerDay === 0 ? 'без лимита' : terms.cardsPerDay ?? '—'} · Выпущено сегодня · {terms.issuedToday ?? '—'}</p>
    <p>Условия эмитента без сетевых сборов. Итоговая сумма зависит от операции.</p>
  </Box>}</Panel>;
}
type Treasury = { balance: number; currency: string; pending: number|null; active: number|null; cardBalance: number|null; issued?:number };
export function Balance() {
  return <Panel<Treasury> path="balance">{b => <Box>
    <Typography variant="alpha" textColor="neutral800">{money(b.balance, b.currency)}</Typography>
    <Grid headings={['Treasury metric', 'Value']} empty="" rows={[
      { id: 'pending', cells: ['Pending deposits', b.pending===null?'—':money(b.pending, b.currency)] },
      { id: 'active', cells: [b.issued===undefined?'Active cards':'Issued cards', String(b.issued??b.active??'—')] },
      { id: 'cards', cells: ['Balance on cards', b.cardBalance===null?'—':money(b.cardBalance, 'USD')] },
    ]}/>
  </Box>}</Panel>;
}
type Card = { id: string; network: string; last4: string; status: string; balance: number };
export function Cards() {
  return <Panel<Card[]> path="cards">{cards => <Grid headings={['Card', 'Status', 'Balance']} empty="No cards yet."
    rows={cards.map(c => ({ id: c.id, cells: [c.network.toUpperCase() + ' · ' + c.last4, c.status, money(c.balance, 'USD')] }))}/>}</Panel>;
}
type Tx = { id: string; status?:string; merchant: string; type: string; date: string; currency: string; amount: number };
export function Transactions() {
  return <Panel<Tx[]> path="transactions">{tx => <Grid headings={['Date (UTC)', 'Merchant', 'Type', 'Amount']} empty="No card transactions yet."
    rows={tx.map(t => ({ id: t.id, cells: [new Date(t.date).toISOString().slice(0, 10), t.merchant, t.status?t.type+' · '+t.status:t.type, money(t.amount, t.currency)] }))}/>}</Panel>;
}
type Deposit = { documentId: string; validAddress: boolean; network: string; asset: string; status: string; amount: number | string };
export function Deposits() {
  return <Panel<Deposit[]> path="deposits">{items => <Grid headings={['Network', 'Address format', 'Status', 'Amount']} empty="No crypto deposits recorded."
    rows={items.map(d => ({ id: d.documentId, cells: [d.network, d.validAddress ? 'Valid' : 'Invalid', d.status, money(d.amount, d.asset)] }))}/>}</Panel>;
}

export function Network() {
  return <Panel<{ height: string; checkedAt: number } | null> path="network">{block => block
    ? <Grid headings={['Ethereum Mainnet', 'Value']} empty="" rows={[
      { id: 'height', cells: ['Latest block', block.height] },
      { id: 'checked', cells: ['Checked (UTC)', new Date(block.checkedAt).toISOString()] },
    ]}/>
    : <Typography textColor="neutral600">Configure the TATUM_API_KEY Worker secret to read the latest block.</Typography>
  }</Panel>;
}

type Bin = {id:string;network:string;category:string;applePay:boolean;googlePay:boolean;threeDS:boolean};
export function Bins(){
  return <Panel<Bin[]> path="bins">{items=><Grid headings={['BIN','Сеть','Категория','Apple Pay','Google Pay','3DS']} empty="Нет доступных BIN."
    rows={items.map(b=>({id:b.id,cells:[b.id,b.network,b.category,...[b.applePay,b.googlePay,b.threeDS].map(v=>v?'Да':'Нет')]}))}/>}</Panel>;
}
