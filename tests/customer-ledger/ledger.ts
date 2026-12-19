// Offline-only customer ledger. This module has no transport or production registration.
export type Currency = 'USDT' | 'USD' | 'TRX';
export type Line = { account: string; currency: Currency; debit: boolean; units: string };
type Deposit = { owner: string; network: string; token: string; tx: string; index: number; units: string; state: string };
type Load = { owner: string; issuer: string; account: string; card: string; operationKey: string; customer: string; net: string; fee: string; version: string; state: string; transfer?: string };
type Refund = { owner: string; currency: Currency; units: string; state: string; network?: string };
export type Event =
  | { kind: 'deposit'; id: string; owner: string; network: string; token: string; tx: string; index: number; units: string; confirmed: boolean }
  | { kind: 'aml'; id: string; deposit: string; final: boolean; risk: number | null; sanctions: boolean; flags: boolean; verdict: 'clear' | 'hold'; evidence: string }
  | { kind: 'sweepStart' | 'sweepDone'; id: string; deposit: string; evidence: string }
  | { kind: 'convert'; id: string; deposit: string; cents: string; evidence: string }
  | { kind: 'reserve'; id: string; owner: string; issuer: string; account: string; card: string; operationKey: string; customer: string; net: string; fee: string; version: string }
  | { kind: 'timeout'; id: string; load: string }
  | { kind: 'settle'; id: string; load: string; statement: Statement }
  | { kind: 'refundReserve'; id: string; owner: string; currency: 'USDT' | 'USD'; units: string; approval: string; network?: string }
  | { kind: 'refundDone' | 'refundFailed'; id: string; refund: string; evidence: string }
  | { kind: 'issuance'; id: string; owner: string; order: string; cents: string; evidence: string }
  | { kind: 'capital'; id: string; issuer: string; account: string; cents: string }
  | { kind: 'gasCapital' | 'gasExpense'; id: string; units: string; evidence: string };
export type Statement = { issuer: string; account: string; cardId: string; operationKey: string; transferId: string; environment: 'sandbox'; currency: 'USD'; state: 'credited' | 'failed'; debitCents: number; creditCents: number; feeCents: number };
export type Row = { event: Event; lines: Line[] };
const check = (v: unknown, msg: string) => { if (!v) throw new Error(msg); };
const key = (s: string) => { check(typeof s === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s), 'invalid identifier'); return s; };
const amt = (s: string, zero = false) => { check(typeof s === 'string' && /^(0|[1-9][0-9]{0,29})$/.test(s), 'invalid amount'); const n = BigInt(s); check(zero || n > 0n, 'zero amount'); return n; };
const mapKey = (...parts: string[]) => parts.map(key).join(':');
const asset = (name: string, ...scope: string[]) => ['A',name,...scope.map(key)].join(':');
const liability = (name: string, owner: string, ...scope: string[]) => ['L',name,key(owner),...scope.map(key)].join(':');
const available = (owner: string) => liability('available',owner);
const canonical = (x: unknown): string => {
  if (x === null || typeof x !== 'object') { const v = JSON.stringify(x); if (v === undefined) throw new Error('invalid event'); return v; }
  if (Array.isArray(x)) return '['+x.map(canonical).join(',')+']';
  return '{'+Object.entries(x).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
};
export class Ledger {
  private rows: Row[] = [];
  private ids = new Map<string,string>();
  private balances = new Map<string,bigint>();
  private deposits = new Map<string,Deposit>();
  private sources = new Set<string>();
  private loads = new Map<string,Load>();
  private operationKeys = new Set<string>();
  private transfers = new Set<string>();
  private refunds = new Map<string,Refund>();
  constructor(history: Event[] = []) { for (const e of history) this.apply(e); }
  history(): Row[] { return structuredClone(this.rows); }
  balance(account: string, currency: Currency): string { return String(this.balances.get(currency+':'+account) ?? 0n); }
  customer(owner: string) {
    key(owner);
    return (['USDT','USD'] as const).map(currency=>({currency, available:this.balance(available(owner),currency), amlHold:this.balance(liability('aml',owner),currency), reserved:this.balance(liability('reserved',owner),currency), refundPending:this.balance(liability('refund',owner),currency)}));
  }
  // Clone/replay first; invalid events cannot partially change the original state.
  apply(event: Event): Row | null {
    const raw = canonical(event);
    const existing = this.ids.get(key(event.id));
    if (existing !== undefined) { check(existing === raw,'idempotency conflict'); return null; }
    const draft = Object.create(Ledger.prototype) as Ledger;
    Object.assign(draft, {
      rows: this.rows.slice(), ids: new Map(this.ids), balances: new Map(this.balances),
      deposits: structuredClone(this.deposits), sources: new Set(this.sources),
      loads: structuredClone(this.loads), operationKeys: new Set(this.operationKeys),
      transfers: new Set(this.transfers), refunds: structuredClone(this.refunds)
    });
    const row = draft.post(structuredClone(event));
    Object.assign(this,draft);
    return structuredClone(row);
  }
  private post(e: Event): Row {
    const lines: Line[] = [];
    const pair = (currency: Currency, dr: string, cr: string, n: bigint) => {
      if (n === 0n) return;
      check(n > 0n && dr !== cr,'invalid posting');
      lines.push({account:dr,currency,debit:true,units:String(n)},{account:cr,currency,debit:false,units:String(n)});
    };
    const deposit = (id: string) => { const d=this.deposits.get(id); if (!d) throw new Error('unknown deposit'); return d; };
    const load = (id: string) => { const d=this.loads.get(id); if (!d) throw new Error('unknown load'); return d; };
    switch(e.kind) {
      case 'deposit': {
        check(e.confirmed === true,'unconfirmed chain receipt');
        check(['TRON','ETHEREUM','BSC','ARBITRUM','SOLANA'].includes(e.network),'unsupported fixture network');
        // Test token and tx aliases only, explicitly not mainnet addresses.
        check(e.token === 'fixture-USDT' && /^fixture-[a-zA-Z0-9_-]+$/.test(e.tx),'synthetic receipt required');
        check(Number.isSafeInteger(e.index) && e.index >= 0,'invalid transfer index');
        const source=mapKey(e.network,e.token,e.tx,String(e.index));
        check(!this.sources.has(source),'duplicate chain transfer'); this.sources.add(source);
        pair('USDT',asset('deposit',e.network),liability('aml',e.owner),amt(e.units));
        this.deposits.set(e.id,{owner:key(e.owner),network:e.network,token:e.token,tx:e.tx,index:e.index,units:e.units,state:'hold'}); break;
      }
      case 'aml': {
        const d=deposit(e.deposit); key(e.evidence); check(d.state === 'hold','not AML pending');
        if (e.final === true && e.verdict === 'clear' && e.sanctions === false && e.flags === false && typeof e.risk === 'number' && Number.isFinite(e.risk) && e.risk >= 0 && e.risk < 60) {
          // Available only after custody reaches treasury. AML approval alone cannot fund.
          d.state='approved';
        } break;
      }
      case 'sweepStart': {
        const d=deposit(e.deposit); key(e.evidence); check(d.state==='approved','AML not cleared');
        pair('USDT',asset('transit',d.network),asset('deposit',d.network),amt(d.units)); d.state='sweeping'; break;
      }
      case 'sweepDone': {
        const d=deposit(e.deposit); key(e.evidence); check(d.state==='sweeping','not in transit');
        pair('USDT',asset('treasury',d.network),asset('transit',d.network),amt(d.units));
        pair('USDT',liability('aml',d.owner),available(d.owner),amt(d.units)); d.state='treasury'; break;
      }
      case 'convert': {
        const d=deposit(e.deposit); key(e.evidence); check(d.state==='treasury','not in treasury');
        const n=amt(d.units), cents=amt(e.cents);
        check(n===cents*10000n,'fixture conversion requires exact 1:1; no token dust');
        // Two balanced legs per currency; FX clearing cancels within each currency.
        pair('USDT','X:fx',asset('treasury',d.network),n);
        pair('USDT',available(d.owner),'X:fx',n);
        pair('USD',asset('cash'),'X:fx',cents);
        pair('USD','X:fx',available(d.owner),cents); d.state='converted'; break;
      }
      case 'issuance': key(e.order); key(e.evidence); check(!this.operationKeys.has('issue:'+e.order),'duplicate issuance'); this.operationKeys.add('issue:'+e.order); pair('USD',available(e.owner),'R:issuance',amt(e.cents)); break;
      case 'capital': pair('USD',asset('issuer',e.issuer,e.account),'E:capital',amt(e.cents)); break;
      case 'gasCapital': key(e.evidence); pair('TRX',asset('gas'),'E:capital',amt(e.units)); break;
      case 'gasExpense': key(e.evidence); pair('TRX','D:gas',asset('gas'),amt(e.units)); break;
      case 'reserve': {
        const c=amt(e.customer), n=amt(e.net), f=amt(e.fee,true);
        check(c>=n+f,'negative fixture margin'); key(e.version); key(e.card);
        const op=mapKey(e.issuer,e.account,e.operationKey); check(!this.operationKeys.has(op),'duplicate issuer operation');
        check(![...this.loads.values()].some(l=>l.issuer===e.issuer&&l.account===e.account&&l.card===e.card&&['reserved','review'].includes(l.state)),'card locked');
        this.operationKeys.add(op);
        pair('USD',available(e.owner),liability('reserved',e.owner),c);
        pair('USD',asset('issuerReserved',e.issuer,e.account),asset('issuer',e.issuer,e.account),n+f);
        this.loads.set(e.id,{owner:e.owner,issuer:e.issuer,account:e.account,card:e.card,operationKey:e.operationKey,customer:e.customer,net:e.net,fee:e.fee,version:e.version,state:'reserved'}); break;
      }
      case 'timeout': { const l=load(e.load); check(l.state==='reserved'||l.state==='review','terminal load'); l.state='review'; break; }
      case 'settle': {
        const l=load(e.load), s=e.statement; check(['reserved','review'].includes(l.state),'terminal load');
        check(s.environment==='sandbox'&&s.currency==='USD'&&s.issuer===l.issuer&&s.account===l.account&&s.cardId===l.card&&s.operationKey===l.operationKey,'statement mismatch');
        const scoped=mapKey(s.issuer,s.account,s.transferId); check(!this.transfers.has(scoped),'duplicate transfer');
        check([s.debitCents,s.creditCents,s.feeCents].every(v=>Number.isSafeInteger(v)&&v>=0),'bad statement amounts');
        const n=amt(l.net), f=amt(l.fee,true), c=amt(l.customer), debit=n+f;
        if(s.state==='credited') {
          check(BigInt(s.debitCents)===debit&&BigInt(s.creditCents)===n&&BigInt(s.feeCents)===f,'statement amount mismatch');
          pair('USD',liability('reserved',l.owner),liability('card',l.owner,l.issuer,l.account,l.card),n);
          pair('USD',liability('reserved',l.owner),'R:topup',c-n);
          pair('USD',asset('card',l.issuer,l.account,l.card),asset('issuerReserved',l.issuer,l.account),n);
          pair('USD','D:issuer',asset('issuerReserved',l.issuer,l.account),f);
        } else {
          check(s.state==='failed'&&s.debitCents===0&&s.creditCents===0&&s.feeCents===0,'failure not verified');
          pair('USD',liability('reserved',l.owner),available(l.owner),c);
          pair('USD',asset('issuer',l.issuer,l.account),asset('issuerReserved',l.issuer,l.account),debit);
        }
        this.transfers.add(scoped); l.state=s.state; l.transfer=s.transferId; break;
      }
      case 'refundReserve': {
        key(e.approval); check(e.currency==='USD'||e.currency==='USDT','unsupported refund asset');
        pair(e.currency,available(e.owner),liability('refund',e.owner),amt(e.units));
        const a=e.currency==='USD'?asset('cash'):asset('treasury',key(e.network!));
        pair(e.currency,asset('refundReserved',e.id),a,amt(e.units));
        this.refunds.set(e.id,{owner:e.owner,currency:e.currency,units:e.units,state:'pending',network:e.network}); break;
      }
      case 'refundDone': case 'refundFailed': {
        const r=this.refunds.get(e.refund); if(!r||r.state!=='pending') throw new Error('refund not pending');
        key(e.evidence);
        const a=r.currency==='USD'?asset('cash'):asset('treasury',key(r.network!));
        if(e.kind==='refundDone') pair(r.currency,liability('refund',r.owner),asset('refundReserved',e.refund),amt(r.units));
        else {
          pair(r.currency,liability('refund',r.owner),available(r.owner),amt(r.units));
          pair(r.currency,a,asset('refundReserved',e.refund),amt(r.units));
        }
        r.state=e.kind==='refundDone'?'done':'failed'; break;
      }
      default: throw new Error('unsupported event');
    }
    for(const l of lines) {
      const k=l.currency+':'+l.account, sign=l.account.startsWith('L:')||l.account.startsWith('R:')||l.account.startsWith('E:') ? -1n : 1n;
      this.balances.set(k,(this.balances.get(k)??0n)+(l.debit?1n:-1n)*sign*amt(l.units));
    }
    for(const [k,b] of this.balances) check(b>=0n,'insufficient balance: '+k);
    this.ids.set(e.id,canonical(e)); const row={event:e,lines}; this.rows.push(row); return row;
  }
}
