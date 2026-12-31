function invoiceStatus(state, issuerBlock) {
  if (state === 'issuer_review') {
    if (issuerBlock === 'card_type_closed') return 'Payment received. The issuer has stopped issuing new Business cards.';
    if (issuerBlock === 'issuer_forbidden') return 'Payment received. The issuer blocked this card request.';
    return 'Payment received · Card issuance unconfirmed';
  }
  if (state === 'topup_pending') return 'Payment settled · Waiting for card top-up';
  if (state === 'topup_credited') return 'Top-up credited';
  if (state === 'topup_review') return 'Top-up under review';
  const messages = {
    allocating:'Preparing your payment address', awaiting:'Waiting for payment confirmation',
    checking:'Checking final blocks', received:'Transfer received · Verifying payment',
    aml_pending:'Transfer received · Verifying payment', treasury_pending:'Payment verified · Waiting for settlement',
    payment_received:'Payment received', paid:'Payment confirmed · Active · Sandbox',
    issuer_pending:'Payment settled · Waiting for card issuance', issuing:'Payment settled · Issuing card',
    issuer_failed:'Card issuance failed · Refund under review',
    issued:'Payment settled · Card issued', review:'Payment under review', refunded:'Refund confirmed',
    simulated_active:'Payment received · Test card active', expired:'Invoice expired',
  };
  return messages[state] ?? 'Checking order status';
}

function issueOrders(account, cents, slug = 'apple-google-pay') {
  return account?.livePurchases?.filter(p => p.productSlug === slug && p.purpose === 'issue' &&
    p.totalCents === cents && /^live-[0-9a-f]{32}$/.test(p.reference)) ?? [];
}

function openIssueOrders(account, cents, slug) {
  return issueOrders(account,cents,slug).filter(p =>
    ['allocating','awaiting','checking','received','aml_pending','treasury_pending','issuer_pending',
      'issuing','issuer_review','issuer_failed','review','payment_received','issued'].includes(p.state));
}

function businessStatus(order) {
  if (order.state === 'aml_pending' && order.productSlug === 'apple-google-pay' &&
      order.purpose !== 'topup' && order.totalCents === 500)
    return '5.00 USDT received · Verifying payment (manual review)';
  return invoiceStatus(order.state,order.issuerBlock);
}

// The issuer may return a decision while the public state remains issuer_review.
const invoiceVersion = invoice => invoice.reference + invoice.state + (invoice.issuerBlock ?? '');

const transferNotice = 'Surf holds your transfer until review is complete. Refunds are not automatic.';

function BusinessTransfer({React, C, invoice, seconds}) {
  const h = React.createElement;
  const [copy, setCopy] = React.useState('');
  React.useEffect(() => {
    if (copy !== 'Copied') return;
    const timer = setTimeout(() => setCopy(''),2500);
    return () => clearTimeout(timer);
  }, [copy]);
  const copyAddress = async () => {
    if (Date.parse(invoice.expiresAt) <= Date.now()) return;
    try {
      await navigator.clipboard.writeText(invoice.address);
      setCopy('Copied');
    } catch {
      setCopy('Select the address to copy it manually.');
    }
  };
  const time = [Math.floor(seconds / 60),seconds % 60].map(n=>String(n).padStart(2,'0')).join(':');
  return h('div',{className:C.invoiceBody,style:{display:'flex',flexWrap:'wrap',justifyContent:'center'}},
    h('div',{className:C.qrPreview,style:{background:'white',height:'auto',padding:0}},
      h('img',{src:invoice.qr,width:192,height:192,style:{width:192},alt:'Invoice QR'})),
    h('div',{style:{minWidth:0,flex:'1 1 248px'}},
      h('div',{className:C.invoiceMeta},
        h('strong',null,'TRC-20 address'),
        h('span',null,'Expires in ',h('strong',{role:'timer',style:{fontVariantNumeric:'tabular-nums',color:'#5238b4'}},time))),
      h('div',{className:C.addressBox,style:{padding:'6px 6px 6px 12px',gap:8}},
        h('code',{dir:'ltr',style:{minWidth:0,overflowWrap:'anywhere',lineHeight:1.45,userSelect:'all'}},
          invoice.address.slice(0,17),h('wbr'),invoice.address.slice(17)),
        h('button',{type:'button',onClick:copyAddress,'aria-live':'polite',
          style:{minHeight:44,minWidth:72,borderRadius:8,color:'#5238b4',background:'#f3f1ff'}},
          copy === 'Copied' ? copy : 'Copy')),
      copy && copy !== 'Copied' && h('p',{role:'alert',className:C.paymentNote},copy),
      h('p',{className:C.transferNote},'Send exactly 5.00 USDT. Pay the network fee separately.'),
      h('p',{className:C.paymentNote,style:{fontSize:13,marginTop:6}},transferNotice)));
}

const mobileQuery = () => window.matchMedia('(max-width: 767px)');
function subscribeMobile(listener) {
  const query = mobileQuery();
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

const cardSuffix = (card, fallback) => /^\d{4}$/.test(card.last4) ? String(card.last4) : fallback;

function IssuedBalance({React, reference, api, hidden, buttonClass}) {
  const h = React.createElement;
  const [balance, setBalance] = React.useState(null);
  const [revision, setRevision] = React.useState(0);
  React.useEffect(() => {
    let request;
    async function refresh(force = false) {
      if (document.hidden || request) return;
      request = new AbortController();
      const {signal} = request;
      try {
        const result = await api('card-balance', {reference,...(force === true ? {refresh:true} : {})}, signal);
        if (!signal.aborted) setBalance(result);
      } catch {
        if (!signal.aborted) setBalance(previous => previous?.asOf ? {...previous, state:'stale'} : {state:'unavailable'});
      } finally {
        request = null;
      }
    }
    refresh(revision > 0);
    const timer = setInterval(refresh,45_000);
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('focus',refresh);
    return () => {
      request?.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange',refresh);
      window.removeEventListener('focus',refresh);
    };
  }, [api, reference, revision]);
  if (hidden) return h('p',null,'Card balance · ••••••');
  if (!balance) return h('p',null,'Checking card balance…');
  const refresh = h('button',{type:'button',className:buttonClass,onClick:()=>setRevision(value=>value+1)},'Refresh balance');
  if (!Number.isSafeInteger(balance.balanceCents)) return h(React.Fragment,null,h('p',null,'Card balance temporarily unavailable'),refresh);
  const amount = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
  const label = balance.state === 'current' && Date.now() - Date.parse(balance.asOf) <= 120_000
    ? (balance.status === 'frozen' ? 'Card balance · Frozen' : 'Available on card') : 'Last confirmed card balance';
  return h(React.Fragment,null,h('p',null,label,' · ',amount.format(balance.balanceCents / 100)),
    balance.pendingCents > 0 && h('p',null,'Top-up pending · ',amount.format(balance.pendingCents / 100)),refresh);
}

function IssuedCard({React, card, title, api, styles, artwork, hidden, fundingLink, refresh}) {
  const h = React.createElement;
  const [challenge, setChallenge] = React.useState(null);
  const [wallet, setWallet] = React.useState(false);
  const [walletUntil, setWalletUntil] = React.useState(0);
  const [prepared, setPrepared] = React.useState(false);
  const [code, setCode] = React.useState('');
  const [details, setDetails] = React.useState(null);
  const [message, setMessage] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const request = React.useRef(null);
  const clear = React.useCallback(() => {
    request.current?.abort();
    request.current = null;
    setBusy(false); setChallenge(null); setCode(''); setDetails(null); setMessage(''); setWallet(false);
  }, []);
  React.useEffect(() => {
    // Switching to email on mobile must not discard a pending challenge.
    const onVisibility = () => {
      if (!document.hidden) return;
      if (challenge && !details && !request.current) setCode('');
      else clear();
    };
    document.addEventListener('visibilitychange',onVisibility);
    window.addEventListener('pagehide',clear);
    return () => {
      request.current?.abort();
      document.removeEventListener('visibilitychange',onVisibility);
      window.removeEventListener('pagehide',clear);
    };
  }, [clear, challenge, details]);
  React.useEffect(() => {
    if (!walletUntil) return;
    const timer = setTimeout(() => setWalletUntil(0), Math.max(0, walletUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [walletUntil]);
  React.useEffect(() => {
    if (!details) return;
    const timer = setTimeout(clear,30000);
    return () => clearTimeout(timer);
  }, [details,clear]);
  async function submit(event, prepare = wallet) {
    event.preventDefault();
    if (request.current || document.hidden) return;
    const ac = new AbortController();
    request.current = ac;
    setBusy(true); setMessage('');
    try {
      const demo = card.providerMode === 'simulation';
      const data = await api(demo ? 'test-card-details' : challenge ? 'card-details' : 'card-code',
        {reference:card.reference,...(prepare ? {prepareWallet:true} : {}),...(challenge ? {challenge,code} : {})},ac.signal);
      if (ac.signal.aborted || document.hidden) return;
      if (challenge || demo) {
        if (prepare) {
          if (!Number.isSafeInteger(data.walletUntil) || data.walletUntil <= Date.now()) throw new Error('Unavailable');
          setWalletUntil(data.walletUntil); setPrepared(true);
        }
        setDetails(data); setChallenge(null); setCode('');
      } else { setWallet(prepare); setChallenge(data.challenge); }
    } catch (error) {
      if (!ac.signal.aborted) {
        setCode('');
        setMessage(prepare ? 'Apple Pay setup could not be confirmed. Check your email code. If a setup is pending, wait 10 minutes before trying again.' :
          challenge && error.status === 422 ? 'Check the code or request a new one.' : 'Card details are unavailable. Please try again.');
      }
    } finally {
      if (request.current === ac) { request.current = null; setBusy(false); }
    }
  }
  async function acknowledge() {
    if (request.current || document.hidden) return;
    clear();
    const ac = new AbortController();
    request.current = ac;
    setBusy(true);
    try {
      const result = await api('wallet-acknowledge', {reference:card.reference}, ac.signal);
      if (result.acknowledged && !ac.signal.aborted) { setWalletUntil(0); refresh(); }
    } catch {
      if (!ac.signal.aborted) setMessage('Could not save your confirmation. Try again.');
    } finally {
      if (request.current === ac) { request.current = null; setBusy(false); }
    }
  }
  return h('article',{'data-tour':'issued',className:styles.methodCard},
    h('div',{className:styles.issuedHeading},artwork,
      h('div',null,h('h3',null,title),h('p',null,String(card.network || 'Card').toUpperCase()+' •••• '+cardSuffix(card,'••••')+' · '+card.status))),
    card.canReadBalance && h(IssuedBalance,{React,reference:card.reference,api,hidden,buttonClass:styles.changeMethodBtn}),
    fundingLink,
    walletUntil > 0 && !card.walletAcknowledged && h('p',{role:'status'},'Open Apple Wallet → + → Debit or Credit Card. Enter the card manually by ',
      new Date(walletUntil).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}),
      '. Check your cardholder email for the issuer’s code. Enter it only in Wallet.'),
    card.status === 'active' && card.canPrepareWallet && !card.walletAcknowledged && !challenge && h('div',{className:styles.walletSetup},
      !walletUntil && h('p',null,prepared || card.walletPrepared
        ? 'Confirm once your card appears in Apple Wallet.'
        : card.walletRequiredForTopUp && !card.canTopUp
          ? 'Add your card to Apple Wallet before your first top-up.'
          : 'Set up Apple Pay whenever you’re ready.'),
      (prepared || card.walletPrepared) && h('button',{type:'button',className:styles.walletConfirm,
        disabled:busy,onClick:acknowledge},'I’ve added this card to Apple Wallet')),
    card.providerMode === 'simulation' && h('p',null,card.origin === 'gift' ? 'Gift · Test card' : 'Test card', ' · Demo details only'),
    details ? h('div',null,h('p',null,'Card number ',h('strong',null,details.pan.match(/.{1,4}/g).join(' '))),
      h('p',null,'Valid until ',h('strong',null,String(details.expMonth).padStart(2,'0')+' / '+details.expYear)),
      h('p',null,'CVV ',h('strong',null,details.cvv))) :
      card.status === 'active' && h('form',{onSubmit:submit},
        !challenge && card.canPrepareWallet && !card.walletAcknowledged && !walletUntil && h('button',{type:'button',className:styles.changeMethodBtn,disabled:busy,
          onClick:event=>submit(event,true)},prepared || card.walletPrepared ? 'Restart Apple Pay setup' : 'Set up Apple Pay'),
        challenge && h('label',null,wallet ? 'Enter the Surf Card email code to start a 10-minute Apple Pay setup window' : 'Code sent to your email',h('input',{type:'text',inputMode:'numeric',autoComplete:'one-time-code',
          pattern:'[0-9]{6}',maxLength:6,required:true,value:code,onChange:e=>setCode(e.target.value.replace(/[^0-9]/g,''))})),
        h('button',{type:'submit',className:styles.changeMethodBtn,disabled:busy || Boolean(challenge && code.length!==6)},
          busy?'Please wait…':challenge?(wallet?'Verify and start setup':'Verify and show details'):'Show card details')),
    (details || challenge || busy) && h('button',{type:'button',className:styles.backBtn,onClick:clear},details?'Hide details':'Cancel'),
    message && h('p',{role:'alert'},message));
}

export default function SurfDashboardRoute({ React, Shell, Icon, H, F = H, C, Catalog, Networks, useIdentity, useLocation, page, portfolio, Link, navigate, onAccountChanged, FundingHistory, FirstCardPanel, HomeTabs, cardOptions = [], showCardOffer = true, hideBalancesByDefault = false, dismissCardOffer, warmHistory, CardArtwork, readOnlyFunding = false }) {
  const h = React.createElement;
  // The legacy Worker embeds this module as text. Pass the storefront plans through bindings.
  // Issued cards and older invoices may have only the original product name.
  function planFor(card) {
    const name = card.productName ?? card.name;
    let slug = card.slug ?? card.productSlug;
    if (!slug && (name === 'Virtual Card' || name === 'Flex' || name === 'Flex+')) slug = 'virtual-card';
    if (!slug && name === 'Apple & Google Pay') slug = 'apple-google-pay';
    return cardOptions.find(plan => slug ? plan.slug === slug : plan.title === name) ?? {slug, title:name};
  }
  const hasWallet = card => planFor(card).slug === 'apple-google-pay';
  function cardLabel(card) {
    const plan = planFor(card);
    if (!CardArtwork || !['virtual-card','apple-google-pay'].includes(plan.slug)) return plan.title;
    // The artwork is decorative. Keep the plan in the accessible name of each control.
    return h(React.Fragment,null,'Virtual',h('span',{className:F.srOnly},' · '+plan.title));
  }
  // Sandbox card details use an all-zero demo number. Issued cards provide their own masked data.
  const cardArt = (card, className, {issued = false, preview = false} = {}) => CardArtwork
    ? h(CardArtwork,{variant:hasWallet(card)?'wallet':'virtual',className,preview,
        last4:issued ? card.last4 : cardSuffix(card,'0000'),
        network:issued ? card.network : card.network ?? 'mastercard'})
    : h('img',{className,src:hasWallet(card)?'/images/card-wallet.webp':'/images/card-virtual.webp',alt:''});
  const { accessToken, user, withAccessToken } = useIdentity();
  const legacyToken = withAccessToken ? null : accessToken;
  const loc = useLocation();
  const query = new URLSearchParams(loc.search);
  const shop = '/dashboard/cards';
  const addMoney = Link ? '/dashboard/add-money' : shop + '?step=network';
  const fundLink = card => (Link ? addMoney + '?' : shop + '?') + new URLSearchParams({fund:cardKey(card)});
  const liveFundLink = card => (Link ? addMoney + '?' : addMoney + '&') + new URLSearchParams({'live-fund':card.reference});
  const login = '/dashboard/email-code?next=dashboard';
  const [legacyAccount, setAccount] = React.useState(null);
  const account = portfolio ? portfolio.currentData : legacyAccount;
  const managed = Boolean(portfolio);
  const sandbox = account?.sandboxFlexCheckout === true && !account.liveOnly;
  const mounted = React.useRef(false);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [invoice, setInvoice] = React.useState(null);
  const [opening, setOpening] = React.useState(null);
  const [invoiceCheckedAt, setInvoiceCheckedAt] = React.useState(0);
  const refreshInvoice = React.useRef(null);
  const [actionError, setError] = React.useState('');
  const [addressUnavailable, setAddressUnavailable] = React.useState(false);
  const error = actionError || (portfolio?.isError && (account ? 'Could not refresh. Showing the last known balance.' : 'Could not load your account.'));
  const [busy, setBusy] = React.useState(false);
  const [amount, setAmount] = React.useState('');
  const [topupQuote, setTopupQuote] = React.useState(null);
  const [clock, setClock] = React.useState(Date.now);
  const [reload, setReload] = React.useState(0);
  const lock = React.useRef(false);
  const settled = React.useRef(null);
  const invoiceId = query.get('invoice');
  const buy = query.get('buy');
  React.useEffect(() => {
    setAddressUnavailable(false);
  }, [loc.search, user.id, account?.paidBusinessPriceUsd]);
  const funding = page === 'add-money' || query.has('fund') || query.has('live-fund') || query.get('step') === 'network';
  const currency = cents => (cents / 100).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
  const cardKey = card => card.saleReference + '/' + card.cardNumber;
  const routeLink = (href, className, ...children) => Link && !href.startsWith('#')
    ? h(Link,{to:href,className},...children) : h('a',{href,className},...children);
  const link = (text, href, className) => routeLink(href,className,text);
  const go = href => { if (mounted.current) navigate ? navigate(href) : location.assign(href); };
  const retry = () => { portfolio?.refetch(); setReload(x=>x+1); };
  const api = React.useCallback(async (action, body = {}, signal) => {
    const send = async token => {
      const response = await fetch('/dashboard/account-api/' + action, {
        method:'POST', cache:'no-store', credentials:'same-origin', signal,
        headers:{'Content-Type':'application/json',Authorization:'Bearer ' + token},body:JSON.stringify(body)
      });
      if (response.status === 401) {
        if (!withAccessToken) location.assign(login);
        throw Object.assign(new Error('Please sign in again.'), {status:401});
      }
      return response;
    };
    const res = withAccessToken ? await withAccessToken(send) : await send(legacyToken);
    if (!res.ok) throw Object.assign(new Error(res.status === 404 ? 'This card or invoice is unavailable in this account.' :
      res.status === 422 ? 'The amount, rate or invoice has changed. Refresh and try again.' : 'Could not load your account. Please try again.'), {status:res.status});
    return res.json();
  }, [withAccessToken, legacyToken]);
  React.useEffect(() => {
    if (managed) return;
    const ac = new AbortController();
    setAccount(null); setError(''); setAmount('');
    api('portfolio', {}, ac.signal).then(data => { if (!ac.signal.aborted) setAccount(data); })
      .catch(e => { if (!ac.signal.aborted) setError(e.message); });
    return () => ac.abort();
  }, [api, user.id, reload, loc.search, page, managed]);
  React.useEffect(() => {
    setInvoice(null);
    if (!invoiceId || page !== 'cards') return;
    const ac = new AbortController();
    let poll, previousState, reading, terminal = false;
    function update() {
      // A manual check joins the current poll so the button waits for its result.
      if (reading || terminal || ac.signal.aborted || document.hidden) return reading;
      clearTimeout(poll);
      reading = readInvoice().finally(() => { reading = null; });
      return reading;
    }
    async function readInvoice() {
      let delay = 10000;
      try {
        const data = await api('view', {reference:invoiceId}, ac.signal);
        if (ac.signal.aborted) return;
        const now = Date.now();
        setClock(now); setInvoiceCheckedAt(now); setInvoice(data); setError('');
        terminal = !['allocating','awaiting','checking','received','aml_pending','treasury_pending','issuer_pending','issuing','issuer_review','issuer_failed','review','topup_pending','topup_review'].includes(data.state);
        if (['received','aml_pending','treasury_pending','issuer_pending','issuing','issuer_review','issuer_failed','review','topup_pending','topup_review'].includes(data.state)) delay = 30000;
        const changed = data.state === 'paid' || (previousState !== undefined && data.state !== previousState &&
          ['review','issuer_failed','issuer_review','refunded','topup_credited'].includes(data.state));
        previousState = data.state;
        if (changed && settled.current !== invoiceVersion(data)) {
          settled.current = invoiceVersion(data);
          onAccountChanged?.();
        }
      } catch(e) {
        if (!ac.signal.aborted) { setInvoiceCheckedAt(0); setError(e.message); }
        delay = 15000;
      } finally {
        if (!ac.signal.aborted && !terminal && !document.hidden) poll = setTimeout(update,delay);
      }
    }
    function visibility() {
      clearTimeout(poll);
      if (document.hidden) setInvoiceCheckedAt(0);
      else update();
    }
    refreshInvoice.current = update;
    update();
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('pageshow',update);
    window.addEventListener('online',update);
    return () => {
      refreshInvoice.current = null; ac.abort(); clearTimeout(poll);
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('pageshow',update);
      window.removeEventListener('online',update);
    };
  }, [api, invoiceId, page, reload, onAccountChanged]);
  // The invoice and portfolio are separate reads. A receipt must refresh
  // Cards and Home even when it was already present on the first invoice read.
  React.useEffect(() => {
    if (!managed || !account?.liveOnly || !invoiceId || invoice?.reference !== invoiceId ||
        invoice.mode !== 'tron_mainnet' || invoice.productSlug !== 'apple-google-pay' ||
        invoice.purpose === 'topup' || invoice.totalCents !== 500 ||
        !['received','aml_pending','treasury_pending','issuer_pending','issuing','issuer_review','issuer_failed'].includes(invoice.state) ||
        settled.current === invoiceVersion(invoice) ||
        issueOrders(account,500).some(p=>invoiceVersion(p)===invoiceVersion(invoice))) return;
    settled.current = invoiceVersion(invoice);
    onAccountChanged?.();
  }, [account,invoice,invoiceId,managed,onAccountChanged]);
  React.useEffect(() => {
    if (!account || !['issued','simulated_active'].includes(invoice?.state) || invoice.reference !== invoiceId ||
        account.liveCards?.some(card => card.reference === invoiceId) || settled.current === invoiceId+'issued') return;
    settled.current = invoiceId+'issued';
    if (managed) onAccountChanged?.();
    else setReload(value=>value+1);
  }, [account,invoice,invoiceId,managed,onAccountChanged]);
  React.useEffect(() => {
    if (invoice?.state !== 'awaiting') return;
    const timer = setInterval(() => setClock(Date.now()),1000);
    return () => clearInterval(timer);
  }, [invoice?.state]);
  React.useEffect(() => {
    if (loc.hash === '#owned-cards' && account?.cards.length) {
      document.getElementById('owned-cards')?.scrollIntoView({block:'start'});
    }
  }, [loc.hash, account]);
  async function run(work) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await work(); } catch(e) { setError(e.message); }
    finally {lock.current = false; setBusy(false);}
  }
  async function submitOnce(action, body, previousReference) {
    // Retain the same nonce across a lost response or reload. Different users
    // and operations cannot share a pending attempt. A confirmed expiry
    // starts a new attempt, even if the previous response was lost.
    const key = 'surf.pending.' + user.id + '.' + action + '.' + JSON.stringify(body) +
      (previousReference ? '.' + previousReference : '');
    const nonce = sessionStorage.getItem(key) || crypto.randomUUID().replaceAll('-','');
    sessionStorage.setItem(key,nonce);
    let result;
    try {
      result = await api(action,{...body,nonce});
    } catch (e) {
      if (!mounted.current || (e.status && e.status < 500 && e.status !== 422)) throw e;
      if (action === 'live-tron' && ['apple-google-pay','virtual-card'].includes(body.slug) && body.quantity === 1) {
        // A previous attempt may have reserved an address even if this retry
        // was rejected. Only the authenticated invoice view supplies the QR.
        const snapshot = managed ? await portfolio.refetch() : {data:await api('portfolio')};
        if (!mounted.current || snapshot.isError || !snapshot.data) throw e;
        if (!managed) setAccount(snapshot.data);
        const matches = openIssueOrders(snapshot.data,body.quotedCents,body.slug);
        if (matches.length > 1) throw new Error('Open your existing payment in Cards.');
        if (!matches.length) {
          if (body.slug === 'apple-google-pay' && e.status === 422 && snapshot.data.liveOnly && snapshot.data.paidBusinessPriceUsd == null &&
              snapshot.data.businessInvitation?.priceUsd === body.quotedCents / 100) {
            setAddressUnavailable(true);
            return null;
          }
          throw e;
        }
        result = {reference:matches[0].reference};
      } else if (managed && e.status === 422 && ['fund','live-tron','live-fund'].includes(action)) {
        await portfolio.refetch();
        throw new Error('Review the current amount and fee before confirming again.');
      } else if (managed && action === 'fund') {
        const status = await api('portfolio',{view:'fund-status',nonce});
        if (!status.receipt) throw e;
        result = status.receipt;
      } else throw e;
    }
    if (action === 'live-tron' && !/^live-[0-9a-f]{32}$/.test(result?.reference))
      throw new Error('Could not verify your invoice. Check your orders in Cards.');
    sessionStorage.removeItem(key);
    return result;
  }
  const act = (text, fn, cls = H.quickBtn, disabled = false) => h('button',{type:'button',className:cls,disabled:busy || disabled,onClick:()=>run(fn)},text);
  const clsBtn = C.cardOption__btn+' '+C['cardOption__btn--purple'];
  const header = (title, sub, beforeTitle) => h('header',{className:C.header},beforeTitle,
    h('h1',{className:C.title},title,hideBalancesByDefault && funding && !query.has('live-fund') && account.cards.length > 0 && balanceToggle()),
    sub && h('p',{className:C.subtitle},sub));
  const area = (title,...nodes) => h('section',{className:C.methodCard},h('h2',{className:C.methodCard__title},title),...nodes);
  const row = (label,value) => h('div',{className:C.invoiceMeta},h('span',null,label),h('strong',null,value));
  const summary = (card, sub, valueLabel, value, note, footer) => h('aside',{className:C.summaryCard},
    h('div',{className:C.summaryCard__visual},cardArt(card,undefined,{preview:true})),
    h('h2',{className:C.summaryCard__title},planFor(card).title),h('p',{className:C.summaryCard__meta},sub),
    h('div',{className:C.summaryCard__fee},h('span',null,valueLabel),h('strong',null,value)),
    note && h('p',{className:C.summaryCard__note},note),
    footer);
  const iconLink = (text,name,href) => routeLink(href,H.actionCircle,h('span',{className:H.actionCircle__icon},h(Icon,{name,size:22})),h('span',null,text));
  const [shownCard, setShownCard] = React.useState(null);
  React.useEffect(() => {
    if (!shownCard) return;
    const hide = () => setShownCard(null);
    const timer = setTimeout(hide, 30000);
    document.addEventListener('visibilitychange',hide);
    return () => {clearTimeout(timer);document.removeEventListener('visibilitychange',hide);};
  }, [shownCard]);
  React.useEffect(() => {
    if (invoice?.state === 'paid' && invoiceId && page === 'cards') {
      if (navigate) navigate('/dashboard',{replace:true});
      else window.location.replace('/dashboard');
    }
  }, [invoice?.state,invoiceId,page,navigate]);
  const mobile = React.useSyncExternalStore(subscribeMobile, () => mobileQuery().matches, () => false);
  const [hiddenAmounts, setHiddenAmounts] = React.useState(hideBalancesByDefault);
  React.useEffect(() => { setHiddenAmounts(hideBalancesByDefault); }, [hideBalancesByDefault]);
  function balanceToggle() {
    const label = hiddenAmounts ? 'Show balances' : 'Hide balances';
    return h('button',{type:'button',className:H.eye,'aria-label':label,title:label,
      'aria-pressed':hiddenAmounts,onClick:()=>setHiddenAmounts(hidden=>!hidden)},h(Icon,{name:'eye',size:16}));
  }
  const [carouselIndex, setCarouselIndex] = React.useState(0);
  const [hoverCard, setHoverCard] = React.useState(null);
  const [openCard, setOpenCard] = React.useState(undefined);
  const [legacyActivity, setLegacyActivity] = React.useState(false);
  const showActivity = HomeTabs ? loc.hash === '#transactions' : legacyActivity;
  function selectHomeTab(index) {
    setShownCard(null);
    setHoverCard(null);
    if (HomeTabs) go(index ? '/dashboard#transactions' : '/dashboard');
    else setLegacyActivity(Boolean(index));
  }
  const transactions = card => [
    ...(account.fundingHistory ?? []).filter(r => r.saleReference === card.saleReference && r.cardNumber === card.cardNumber)
      .map(r => ({id:r.reference, label:'Top up', date:r.createdAt, amount:'+$'+currency(r.creditedCents)})),
    {id:cardKey(card), label:'Card activated', date:card.activeSince, amount:'—'},
  ];
  const [activityCard, setActivityCard] = React.useState(null);
  function activityRows(items, heading = 'Last transactions') {
    if (!heading && !items.length) return h('p',{className:H.cardActivityEmpty},'No activity yet.');
    return h('div',{className:H.txSection},heading && h('div',{className:H.txSection__head},h('h3',null,heading)),
      items.map(item => h('div',{key:item.id,className:H.txRow},
        h('div',null,h('p',{className:H.txRow__title},item.label),h('p',{className:H.txRow__date},new Date(item.date).toLocaleDateString())),
        h('span',{className:H.txRow__amount},item.amount))));
  }
  function requisites(card) {
    const revealed = shownCard === cardKey(card);
    const field = (title,value) => h('div',null,h('p',{className:H.requisiteBox__label},title),h('p',{className:H.requisiteBox__value},value));
    return h('section',{className:H.requisiteBox,'aria-label':'Card details'},
      h('div',{className:H.requisiteBox__head},h('h3',null,'Card details'),
        h('button',{type:'button',className:H.showBtn,'aria-pressed':revealed,onClick:()=>setShownCard(revealed?null:cardKey(card))},revealed?'Hide':'Show')),
      card.nickname && field('CARD NAME',card.nickname),
      field('CARD NUMBER',(revealed?'0000 0000 0000 ':'•••• •••• •••• ')+cardSuffix(card,'0000')),
      h('div',{className:H.requisiteBox__row},field('VALID UNTIL',revealed?'12 / 30':'•• / ••'),field('CVV',revealed?'000':'•••')),
      h('small',{className:H.demoNote},'Sandbox · Demo details only'));
  }
  function cardTerms(card) {
    const term = (label,value) => h('div',null,h('dt',null,label),h('dd',null,value));
    return h('dl',{className:H.termsList},term('Top up fee',card.retailBps == null ? '—' : card.retailBps/100+'%'),
      term('Card maintenance','$0'),term('1 transaction limit','—'),term('Daily limit','—'));
  }
  function cardActions(card, activityControl) {
    const frozen = card.status === 'frozen';
    const label = (name, text) => mobile
      ? h(React.Fragment,null,h(Icon,{name,size:18}),h('span',null,text)) : text;
    const topUpLabel = label('plus','Top up');
    const topUp = frozen ? h('button',{type:'button',disabled:true,className:H.quickBtn},topUpLabel)
      : routeLink(fundLink(card),H.quickBtn,topUpLabel);
    const deactivate = h('button',{type:'button',disabled:true,title:'Available after issuer connection',
      className:H.quickBtn+' '+H['quickBtn--danger']},label('deactivate','Deactivate'));
    const freeze = act(label(frozen?'check':'freeze',frozen?'Activate card':'Freeze card'), async () => {
      const status = frozen ? 'active' : 'frozen';
      const result = await api('card-status',{saleReference:card.saleReference,cardNumber:card.cardNumber,status});
      if (result.status !== status) throw new Error('Could not confirm card status. Refresh your cards.');
      onAccountChanged?.();
      retry();
    }, H.quickBtn, !card.status);
    if (mobile) return h('details',{key:cardKey(card),className:H.cardActionPanel},
      h('summary',null,'Card detail',h(Icon,{name:'chevron',size:16})),
      h('div',{className:H.mobileActionRow},deactivate,topUp,freeze),cardTerms(card));
    return h(React.Fragment,null,
      hasWallet(card) && h('div',{className:H.walletBox},h('p',{className:H.walletBox__title},'Add to Wallet'),
        h('p',{className:H.walletBox__links},h('span',null,'Apple Wallet'),' · ',h('span',null,'Google Wallet')),
        h('p',{className:H.walletBox__hint},'Wallet provisioning becomes available when the issuer is connected.'),
        h('button',{type:'button',disabled:true,title:'Available after issuer connection',className:H.walletBox__btn},'Get code')),
      h('div',{className:H.quickActions},topUp,freeze,activityControl,deactivate),cardTerms(card));
  }
  function cardDetails(card) {
    const activityId = 'surf-activity-'+cardKey(card).replace('/','-');
    const activityControl = FundingHistory
      ? h('button',{type:'button',className:H.quickBtn,'aria-expanded':activityCard===cardKey(card),
        onClick:()=>setActivityCard(activityCard===cardKey(card)?null:cardKey(card))},'Activity')
      : link('Activity','#'+activityId,H.quickBtn);
    return h('div',{className:H.cardDetails},requisites(card),cardActions(card,activityControl),
      mobile && activityControl,
      h('div',{id:activityId},FundingHistory ? activityCard===cardKey(card) && h(FundingHistory,{key:cardKey(card),card,currency,renderRows:activityRows}) : activityRows(transactions(card))));
  }
  function cardList(cards, catalog = false) {
    function renderRow(card) {
        const key=cardKey(card), expanded=key===openCard;
        const editable = catalog && Boolean(CardArtwork);
        const toggle = h('button',{type:'button',className:H.rowToggle,'aria-expanded':expanded || (!catalog && hoverCard===key),onClick:()=>{
          setHoverCard(null);
          setShownCard(null);
          if (!expanded) warmHistory?.({saleReference:card.saleReference,cardNumber:card.cardNumber});
          setOpenCard(expanded?null:key);
        }},catalog ? cardLabel(card) : planFor(card).title);
        return h('div',{key,className:H.cardRow,
          onPointerEnter:event=>{ if (!catalog && !openCard && event.pointerType==='mouse') setHoverCard(key); },
          onPointerLeave:()=>setHoverCard(null)},
          h('div',{className:H.cardRow__header},
            h('div',{className:H.cardRow__left},cardArt(card,H.rowArt),
              h('div',null,
                editable ? h('div',{className:H.rowTitle},toggle,nameButton(card)) : toggle,
                h('p',{className:H.cardRow__meta},catalog
                  ? card.status !== 'frozen' && link('Add money',fundLink(card),H.rowFund)
                  : 'Sandbox · ',h('span',{className:card.status === 'frozen' ? H.frozenBadge : H.activeBadge},card.status === 'frozen' ? 'Frozen' : '• Active')))),
            h('div',{className:H.cardRow__right},h('div',null,h('p',{className:H.cardRow__balance},hiddenAmounts?'••••••':'$'+currency(card.balanceCents)),h('p',{className:H.cardRow__balanceLabel},'Balance')),h(Icon,{name:'chevron',size:18}))),
          editable && editingName===key && nameEditor(card),
          expanded ? cardDetails(card) : !catalog && hoverCard===key && requisites(card));
    }
    const group = (title, items) => items.length > 0 && h('div',{className:H.ownedGroup},
      h('h2',{className:H.cardsPanel__title},title,catalog && hideBalancesByDefault && !account.liveCards?.length && items.includes(cards[0]) && balanceToggle()),
      h('div',{className:H.cardsList},items.map(renderRow)));
    return h('section',{id:'owned-cards',className:catalog?H.ownedCatalog:H.cardsPanel,'aria-label':'Your cards'},
      catalog ? group(account.liveCards?.length ? 'Active sandbox cards' : 'Active cards',cards.filter(card=>card.status!=='frozen')) : group(account.liveCards?.length ? 'Sandbox cards' : 'Cards',cards),
      catalog && group(account.liveCards?.length ? 'Frozen sandbox cards' : 'Frozen cards',cards.filter(card=>card.status==='frozen')));

  }
  function mobileCards(cards) {
    const current = cards[Math.min(carouselIndex,cards.length - 1)];
    const currentKey = cardKey(current);
    function selectIndex(index) {
      setCarouselIndex(index);
      setShownCard(previous => previous === cardKey(cards[index]) ? previous : null);
    }
    function renderCard(card, index) {
      const key = cardKey(card);
      const identifier = [card.status === 'frozen' && 'Frozen', card.nickname].filter(Boolean).join(' · ');
      const flipped = shownCard === key && currentKey === key;
      const descriptionId = 'card-back-' + index;
      const detail = (title, value) => h('span',{className:H.flipField},
        h('span',null,title),h('b',null,value));
      return h('button',{key,type:'button',className:H.carouselCard,
        'data-wallet':hasWallet(card) || undefined,'aria-pressed':flipped,
        'aria-label':planFor(card).title+' · Card '+card.cardNumber+' · Card details',
        'aria-describedby':flipped ? descriptionId : undefined,
        onClick:event=>{
          const tile = event.currentTarget;
          const rail = tile.parentElement;
          rail.scrollTo({left:tile.offsetLeft - rail.firstElementChild.offsetLeft,behavior:'instant'});
          selectIndex(index);
          setShownCard(flipped ? null : key);
        }},
        h('span',{className:H.flipBody},
          h('span',{className:H.flipFront,'aria-hidden':flipped},
            CardArtwork ? cardArt(card,H.carouselArt) : h(React.Fragment,null,
              h('span',{className:H.flipBrand},h('img',{src:'/images/surf-card-mark.png',alt:''}), h('span',null,h('b',null,'Surf'),' Card')),
              h('span',{className:H.carouselName},planFor(card).title)),
            h('strong',{className:H.flipBalance},hiddenAmounts?'••••••':'$'+currency(card.balanceCents)),
            identifier && h('span',{className:H.flipIdentifier},identifier)),
          h('span',{className:H.flipBack,'aria-hidden':!flipped,id:descriptionId},
            flipped && h(React.Fragment,null,
              detail('Card number','0000 0000 0000 '+cardSuffix(card,'0000')),
              h('span',{className:H.flipPair},detail('Valid until','12 / 30'),detail('CVV','000')),
              h('span',{className:H.flipNote},'Sandbox · Demo details only')))));
    }
    return h('section',{id:'owned-cards',className:H.mobileCards,'aria-label':'Your cards'},
      h('header',null,h('h2',null,account.liveCards?.length ? 'Sandbox cards' : 'My cards'),routeLink(shop,H.newCard,h(Icon,{name:'plus',title:'Get a new card'}))),
      h('div',{className:H.carousel,onScroll:event=>{
        const rail = event.currentTarget;
        const pitch = rail.children[1]?.offsetLeft - rail.children[0].offsetLeft;
        if (pitch) selectIndex(Math.max(0, Math.min(cards.length - 1, Math.round(rail.scrollLeft / pitch))));
      }},cards.map(renderCard)),
      hasWallet(current) && h('div',{className:H.mobileWallet},
        h('button',{type:'button',disabled:true,className:H.walletBadge,'aria-describedby':'wallet-availability'},
          h('img',{src:'/images/add-to-apple-wallet.png',alt:'Add to Apple Wallet',width:357,height:61})),
        h('small',{id:'wallet-availability'},'Unavailable in sandbox')),
      cardActions(current),
      h('section',{className:H.cardActivity,'aria-labelledby':'selected-card-history'},
        h('h2',{id:'selected-card-history'},'Active'),
        FundingHistory ? h(FundingHistory,{key:currentKey,card:current,currency,renderRows:activityRows,timeline:true}) : activityRows(transactions(current),null)));
  }
  function issuedCard(card) {
    return h(IssuedCard,{key:user.id+'/'+card.reference+'/'+card.status,React,card,
      title:hasWallet(card) && account.liveOnly ? 'Business · Virtual' : cardLabel(card),api,styles:C,hidden:hiddenAmounts,
      refresh:()=>{ if (managed) onAccountChanged?.(); else retry(); },
      fundingLink:card.canTopUp && card.status === 'active' && link('Add money',liveFundLink(card),C.changeMethodBtn),
      artwork:CardArtwork && cardArt(card,C.issuedArt,{issued:true})});
  }
  function liveCards() {
    return account?.liveCards?.length ? h('section',{className:H.cardsPanel,'aria-label':'My cards'},
      h('h2',{className:H.cardsPanel__title},'My cards',hideBalancesByDefault && (page==='cards' || !account.cards.length) && balanceToggle()),
      account.liveCards.map(issuedCard)) : null;
  }
  function pendingOrderFunds() {
    const funds = account.orderFunds;
    if (!funds) return null;
    const display = units => {
      const amount = BigInt(units);
      const decimals = String(amount % 1_000_000n).padStart(6,'0').replace(/0+$/,'');
      return (amount / 1_000_000n).toLocaleString('en-US') + (decimals ? '.' + decimals : '') + ' USDT';
    };
    return [['Deposit under review or in transit',funds.receivingUsdtMicro],['Card order funded',funds.treasuryUsdtMicro]]
      .filter(([,units]) => typeof units === 'string' && /^[1-9]\d*$/.test(units))
      .map(([label,units]) => h('p',{key:label},label,' · ',hiddenAmounts ? '••••••' : display(units)));
  }
  function home() {
    const cards=account.cards;
    const firstCard = !cards.length && !account.liveCards?.length;
    const balance = currency(account.balanceCents);
    const warm = () => { if (cards.length) warmHistory?.({}); };
    const tabs = HomeTabs ? {invoices:sandbox ? null : (account.livePurchases ?? []),
      invoiceStatus,active:showActivity ? 1 : 0,select:selectHomeTab,warm,cards,planFor,currency,hidden:hiddenAmounts} : null;
    if (HomeTabs && showActivity) return h(HomeTabs,tabs);
    return h(HomeTabs || React.Fragment,tabs,
      mobile && showCardOffer && !account.liveOnly && h('div',{className:H.cardOffer},
        firstCard
          ? routeLink(shop,H.compareCards,h(Icon,{name:'card',size:19}),'Compare cards and fees',h(Icon,{name:'arrow',size:16}))
          : routeLink(shop,H.moreWays,h('div',null,h('strong',null,'More ways to pay'),h('p',null,'Get a new card for your next plan.'),h('b',null,'Get a card →')),h(Icon,{name:'card',size:32})),
        dismissCardOffer && h('button',{type:'button',className:H.dismissOffer,'aria-label':'Dismiss new card offer',onClick:dismissCardOffer},h(Icon,{name:'close',size:16}))),
      h('section',{className:H.balanceCard,'aria-label':account.liveCards?.length ? 'Sandbox balance' : 'Total Balance',hidden:!cards.length && Boolean(account.liveCards?.length)},
        h('p',{className:H.balanceCard__label},account.liveCards?.length?'Sandbox balance':'Total Balance',(mobile || hideBalancesByDefault) && balanceToggle()),
        h('p',{className:H.balanceCard__amount,'data-tour':'balance'},
          hiddenAmounts ? '••••••' : h(React.Fragment,null,(mobile?'$':'')+balance.slice(0,-3),h('span',{className:H.balanceCents},balance.slice(-3))),
          !mobile && h('span',null,' USD')),
        h('p',{className:H.balanceCard__sub},(mobile?(firstCard?'USD · ':'USD · Across '):'')+cards.length+' '+(cards.length===1?'card':'cards')),
        h('div',{className:H.balanceCard__actions,'data-tour':'actions'},iconLink('Get a card','issueCard',shop),iconLink('Add money','deposit',addMoney),
          h('button',{type:'button',className:H.actionCircle,onPointerEnter:warm,onFocus:warm,onClick:()=>{
            selectHomeTab(showActivity ? 0 : 1);
            if (HomeTabs) document.getElementById('home-tab-1')?.focus();
          }},h('span',{className:H.actionCircle__icon},h(Icon,{name:'history',size:22})),h('span',null,'Activity')))),
      legacyActivity && (cards.length
        ? activityRows(cards.flatMap(transactions).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)))
        : h('p',null,'No transactions yet.')),
      !legacyActivity && pendingOrderFunds(),
      !legacyActivity && liveCards(),
      legacyActivity ? null : cards.length ? (mobile ? mobileCards(cards) : cardList(cards)) : account.liveCards?.length ? null : FirstCardPanel ? h(FirstCardPanel) : h('section',{className:H.emptyState},h('img',{src:'/images/cta-cards-overlay.png',alt:'Surf Card virtual and physical cards',className:H.emptyState__cards}),
        h('h2',{className:H.emptyState__title},'Get your first card'),h('p',{className:H.emptyState__text},link('Get a card to start paying with Surf Card.',shop,H.quickBtn))));
  }
  const [editingName, setEditingName] = React.useState(null);
  const [draftName, setDraftName] = React.useState('');
  function nameButton(card) {
    const key = cardKey(card);
    const editing = editingName === key;
    const label = 'Rename '+planFor(card).title;
    return h('button',{type:'button',className:F.pencil,disabled:busy,
      'aria-label':label,'aria-expanded':editing,title:card.nickname || label,
      onClick:()=>{
        setDraftName(card.nickname || '');
        setEditingName(editing ? null : key);
      }},h(Icon,{name:'pencil',size:16}));
  }
  function nameEditor(card) {
    return h('form',{className:F.editor,'aria-label':'Rename '+planFor(card).title,onSubmit:event=>{
      event.preventDefault();
      if (busy) return;
      run(async ()=>{
        const nickname = draftName.trim();
        if (nickname === (card.nickname || '')) { setEditingName(null); return; }
        await api('card-name',{saleReference:card.saleReference,cardNumber:card.cardNumber,nickname});
        onAccountChanged?.(); retry(); setEditingName(null);
      });
    }}, h('input',{type:'text','aria-label':'Card name',placeholder:'Card name',autoFocus:true,
      value:draftName,maxLength:40,disabled:busy,onChange:event=>setDraftName(event.target.value),
      onKeyDown:event=>{if(event.key==='Escape' && !busy)setEditingName(null)}}),
      h('button',{type:'submit',disabled:busy},'Save'),
      h('button',{type:'button',disabled:busy,onClick:()=>setEditingName(null)},'Cancel'));
  }
  function fundingCard(card, selected = false) {
    const plan = planFor(card).title;
    const name = card.nickname || cardLabel(card);
    const editing = editingName === cardKey(card);
    const canSwitch = account.cards.length > 1;
    const detail = card.retailBps == null ? 'Fee unavailable' : (card.retailBps / 100) + '% top-up fee';
    const status = ['active','frozen'].includes(card.status) &&
      h('span',{className:F.status,'data-status':card.status}, card.status === 'active' ? 'Active' : 'Frozen');
    return h(selected ? 'aside' : 'li', {
      className:F.card, key:cardKey(card), 'aria-label':selected ? 'Selected card' : undefined,
    },
      h('div',{className:F.face},cardArt(card)),
      h('div',{className:F.caption},
        h('div',{className:F.title},
          selected ? h('strong',null,name) : routeLink(fundLink(card),F.choice,name),
          !editing && nameButton(card)),
        h('strong',{className:F.balance},h('span',{className:F.srOnly},'Card balance '),
          hiddenAmounts ? '••••••' : '$'+currency(card.balanceCents)),
        h('div',{className:F.meta},status,h('span',null,plan),
          !selected && h('span',null,detail))),
      selected
        ? routeLink(canSwitch ? addMoney : shop+'#owned-cards',F.change,
            h(Icon,{name:canSwitch?'swap':'card',size:16}),canSwitch?'Change card':'My cards')
        : h('span',{className:F.arrow,'aria-hidden':true},h(Icon,{name:'arrow',size:18})),
      editing && nameEditor(card));
  }
  function liveTopup(card) {
    const value = amount;
    const maximum = card.maxTopUpCents ?? 2147483647;
    const parts = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim());
    const cents = parts ? Number(parts[1])*100 + Number((parts[2] || '').padEnd(2,'0')) : 0;
    const valid = Number.isSafeInteger(cents) && cents >= 500 && cents <= maximum;
    const quote = topupQuote?.cardReference === card.reference && topupQuote.customerCents === cents ? topupQuote : null;
    const input = {cardReference:card.reference,grossCents:cents};
    return h('div',{className:F.page},header('Add money','USDT · TRON mainnet'),
      h('section',{className:F.panel,'aria-label':'Top up a live card'},
        h('p',null,planFor(card).title,' · •••• ',card.last4),
        h('label',{className:F.field},h('span',null,'Amount in USDT'),
          h('input',{className:F.input,type:'text',inputMode:'decimal',value,placeholder:'0.00',disabled:busy,
            'aria-invalid':amount && !valid ? 'true' : undefined,'aria-describedby':card.maxTopUpCents ? 'live-limit' : undefined,
            onChange:event=>{ setAmount(event.target.value); setTopupQuote(null); }})),
        card.maxTopUpCents && h('small',{id:'live-limit',className:F.limit},'5–'+currency(maximum)+' USDT'+(account.liveOnly?' · '+(hasWallet(card)?'3.5':'3')+'% fee':'')),
        amount && !valid && h('p',{role:'status',className:F.error},cents > maximum ? 'Amount exceeds the top-up limit.' : 'Enter at least 5 USDT with up to two decimal places.'),
        quote ? h(React.Fragment,null,
          h('dl',{className:F.breakdown},row('Top-up fee',currency(quote.feeCents)+' USDT'),row('Credit to card','$'+currency(quote.creditCents))),
          act('Create USDT invoice',async()=>{
            try {
              const result = await submitOnce('live-fund',{...input,creditCents:quote.creditCents});
              onAccountChanged?.();
              go(shop+'?invoice='+encodeURIComponent(result.reference));
            } catch (e) { setTopupQuote(null); throw e; }
          },F.confirm || clsBtn,readOnlyFunding)) :
          act('Review top-up',async()=>setTopupQuote(await api('live-fund-quote',input)),F.confirm || clsBtn,!valid || readOnlyFunding)));
  }
  function topup() {
    const issued = (account.liveCards ?? []).filter(card => card.canTopUp);
    const target = query.get('live-fund');
    if (target) {
      const card = issued.find(item => item.reference === target);
      if (card) return liveTopup(card);
      return h('div',{className:F.page},header('Add money','This card is unavailable for top-up.'),link('View my cards',shop,H.quickBtn));
    }
    if (!query.has('fund') && issued.length) return h('div',{className:F.page},header('Add money','Choose a card to top up.'),
      h('ul',{className:F.choices},issued.map(card=>h('li',{key:card.reference},
        link(planFor(card).title+' · •••• '+card.last4,liveFundLink(card),F.choice))),
        account.cards.map(card=>fundingCard(card))));
    const cards=account.cards;
    const card = query.has('fund') ? cards.find(c=>cardKey(c)===query.get('fund')) : cards.length===1 ? cards[0] : null;
    if (!card) {
      const needsWallet = account.liveCards?.some(item=>item.canPrepareWallet && item.walletRequiredForTopUp && !item.walletAcknowledged);
      const message = needsWallet ? 'Add your card to Apple Wallet and confirm in Cards first.' : cards.length ? 'Choose a card to top up.' : account.liveCards?.length ? 'Top-ups are not available for these cards yet.' : 'Choose a card before adding money.';
      const choices = cards.length
        ? h('ul',{className:F.choices,'aria-label':'Choose a card to top up'},cards.map(c => fundingCard(c)))
        : account.liveCards?.length ? link('View my cards',shop,H.quickBtn) : FirstCardPanel ? h(FirstCardPanel) : link('Get a new card',shop+'?step=plans',H.quickBtn);
      return h('div',{className:F.page},header('Add money',message),choices);
    }
    const selected = fundingCard(card,true);
    if (card.status === 'frozen') return h('div',{className:F.page},header('Add money'),
      h('div',{className:F.transfer},selected,area('Card frozen',link('Manage card',shop+'#owned-cards',H.quickBtn))));
    const parts = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(amount.trim());
    const cents = parts ? Number(parts[1])*100 + Number((parts[2] || '').padEnd(2,'0')) : 0;
    let amountError = '';
    if (amount && !parts) amountError = 'Use a dot or comma and up to two decimal places, for example 10.50 or 10,50.';
    else if (parts && (cents < 1 || cents > 2147483647)) amountError = 'Enter an amount between 0.01 and 21,474,836.47 USDT.';
    const valid = Boolean(parts) && !amountError && card.retailBps!=null;
    const fee = valid ? Math.floor((cents*card.retailBps+5000)/10000) : 0;
    return h('div',{className:F.page},header('Add money','Simulation only. No money will move.'),
      h('div',{className:F.transfer},selected,
        h('section',{className:F.panel,'aria-label':'Top up with USDT'},
          h('label',{className:F.field},
            h('span',null,'Amount in USDT'),
            h('input',{className:F.input || 'surf-funding-amount',type:'text',inputMode:'decimal',placeholder:'0.00',
              value:amount,disabled:busy,onChange:e=>setAmount(e.target.value),'data-long':amount.length > 7 || undefined,
              'aria-invalid':Boolean(amountError),'aria-describedby':amountError?'funding-amount-error':undefined}),
            h('span',{className:F.token,'aria-hidden':true},h('img',{src:'/images/USDT.svg',width:24,height:24,alt:''}),'USDT')),
          amountError && h('p',{className:F.error,id:'funding-amount-error',role:'status'},amountError),
          h('div',{className:F.presets,role:'group','aria-label':'Quick amounts in USDT'},
            [50,100,250,500].map(value=>h('button',{key:value,type:'button',disabled:busy,
              'aria-pressed':!amountError && cents===value*100,onClick:()=>setAmount(String(value))},String(value)))),
          h('dl',{className:F.breakdown,'aria-live':'polite','aria-atomic':true},
            h('div',null,h('dt',null,'Top-up fee'),h('dd',null,card.retailBps == null ? 'Unavailable' : (card.retailBps/100)+'%'+(valid?' · $'+currency(fee):''))),
            h('div',null,h('dt',null,'Credit to card'),h('dd',null,valid?'$'+currency(cents-fee):'—'))),
          act(readOnlyFunding?'Design preview only':busy?'Processing…':'Confirm simulated top up',async()=>{
            const saved=await submitOnce('fund',{saleReference:card.saleReference,cardNumber:card.cardNumber,grossCents:cents,retailBps:card.retailBps});
            onAccountChanged?.();
            go((Link ? addMoney : shop)+'?funded='+encodeURIComponent(saved.reference));
          },F.confirm || clsBtn,readOnlyFunding || !valid || cents<=fee))));
  }
  // Use the signed-in catalog for display during a rolling CMS update.
  // A list price is never accepted as a live quote.
  function pendingPrice(product) {
    if (!account?.liveOnly || !product) return null;
    if (product.slug === 'apple-google-pay') return account.businessInvitation?.priceUsd;
    if (product.slug !== 'virtual-card') return null;
    if (account.pendingFlexPriceUsd != null) return account.pendingFlexPriceUsd;
    const listed = account.businessInvitation && account.catalog.some(p=>p.slug==='apple-google-pay');
    const price = Number(product.priceUsd);
    return listed && Number.isFinite(price) && price > 0 ? price : null;
  }
  const expiredBusiness = Boolean(invoiceId && invoice?.reference === invoiceId && invoice.mode === 'tron_mainnet' &&
    invoice.state === 'expired' && invoice.productSlug === 'apple-google-pay' && invoice.purpose !== 'topup' &&
    invoice.quantity === 1 && invoice.totalCents === 500 && invoice.network === 'TRON' && invoice.asset === 'USDT');
  const checkPrices = portfolio?.refetch;
  const businessOrders = account?.liveOnly ? openIssueOrders(account,500) : [];
  const businessOrder = businessOrders.length === 1 ? businessOrders[0] : null;
  const watchOrder = !!businessOrder && businessOrder.state !== 'issued' && !funding &&
    (page==='home' || (page==='cards' && (invoiceId ? expiredBusiness : !buy || buy==='apple-google-pay')));
  const refreshOfferOnReturn = page==='cards' && account?.liveOnly && (invoiceId ? expiredBusiness : !!buy);
  const waitingForQuote = account?.liveOnly && account.businessInvitation?.priceUsd > 0 &&
    account.paidBusinessPriceUsd == null;
  React.useEffect(() => {
    if (!checkPrices || !(watchOrder || refreshOfferOnReturn)) return;
    const refresh = () => { if (!document.hidden) checkPrices(); };
    refresh();
    const pollQuote = waitingForQuote && (expiredBusiness || buy==='apple-google-pay');
    const timer = watchOrder || pollQuote ? setInterval(refresh,watchOrder ? 30000 : 60000) : null;
    document.addEventListener('visibilitychange',refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange',refresh); };
  }, [buy,expiredBusiness,checkPrices,watchOrder,refreshOfferOnReturn,waitingForQuote]);
  // Only the plan button starts a direct order. Visiting a URL, refreshing
  // the portfolio or mounting a component never opens a payment window.
  function openPlan(slug, price) {
    return run(async()=>{
      const business = slug === 'apple-google-pay';
      const cents = Math.round(price * 100);
      if ((!business && slug !== 'virtual-card') || !Number.isSafeInteger(cents) || cents<=0) return;
      const route = location.href;
      const fallback = shop+'?'+new URLSearchParams({buy:slug,quantity:'1'});
      const priceFor = data => business ? data?.paidBusinessPriceUsd : data?.paidFlexPriceUsd;
      setOpening({slug,cents});
      try {
        let current = account;
        if (managed && (portfolio.isError || portfolio.isFetching ||
            (priceFor(account)==null && !openIssueOrders(account,cents,slug).length))) {
          const fresh = await portfolio.refetch();
          if (!mounted.current || location.href !== route) return;
          if (fresh.isError || !fresh.data) throw new Error('Could not check your order. Please try again.');
          current = fresh.data;
        }
        const open = openIssueOrders(current,cents,slug);
        if (open.length>1) throw new Error('Open your existing payment in Cards.');
        if (open.length===1) return go(shop+'?invoice='+open[0].reference);
        // A list price or invitation is never a quote. Only post the
        // precise price shown on the plan the customer just selected.
        if (!current.catalog.some(p=>p.slug===slug) || priceFor(current)!==price ||
            (business && !current.liveOnly)) return go(fallback);
        const last = issueOrders(current,cents,slug)[0];
        const previous = last?.state==='expired' ? last.reference : undefined;
        const saved = await submitOnce('live-tron',{slug,quantity:1,quotedCents:cents},previous);
        if (!mounted.current || location.href !== route) return;
        if (!saved) return go(fallback);
        onAccountChanged?.();
        go(shop+'?invoice='+saved.reference);
      } finally {
        if (mounted.current) setOpening(null);
      }
    });
  }

  function checkout() {
    if (invoiceId && (!invoice || (invoice.mode === 'tron_mainnet' && invoice.reference !== invoiceId)))
      return h('p',{role:'status'},'Loading invoice…');
    const product = account.catalog.find(p=>p.slug===buy);
    if (!invoiceId && !product) return link('Choose a card',shop,H.quickBtn);
    const rawQuantity = query.get('quantity') ?? '1';
    const quantity = /^\d{1,3}$/.test(rawQuantity) ? Number(rawQuantity) : 0;
    if (!invoiceId && (quantity < 1 || quantity > 100)) return h(React.Fragment,null,
      header('Choose your card quantity'),
      h('p',{role:'alert'},'Choose a whole number of cards from 1 to 100.'),
      link('Back to card plans',shop+'?step=plans',C.backBtn));
    const flex = buy === 'virtual-card';
    const offer = flex ? account.paidFlexPriceUsd : buy === 'apple-google-pay' && account.liveOnly ? account.paidBusinessPriceUsd : null;
    const paidPlan = offer != null;
    const preview = pendingPrice(product);
    const pending = !invoiceId && !paidPlan && !sandbox && quantity === 1 && Number.isFinite(preview) && preview > 0;
    if (!sandbox && (invoiceId ? invoice.mode !== 'tron_mainnet' : !paidPlan && !pending))
      return h(React.Fragment,null,header('Checkout unavailable'),
        h('p',{role:'status'},'Payments are not available for this order. No transfer is required.'),
        link('Back to cards',shop,C.backBtn));
    if (!invoiceId && paidPlan && quantity !== 1) return h(React.Fragment,null,
      header('Order one card at a time'),h('p',null,'Each card has its own payment address.'),
      link('Continue with one card',shop+'?'+new URLSearchParams({buy,quantity:'1'}),C.backBtn));
    const units=invoice?.quantity ?? quantity;
    const total=invoice ? invoice.totalCents : Math.round(Number(product.priceUsd)*100)*units;
    const seconds=invoice ? Math.max(0,Math.ceil((Date.parse(invoice.expiresAt)-clock)/1000)) : 0;
    const topupInvoice = invoice?.purpose === 'topup';
    const sim=invoice?.mode==='simulation';
    const live = invoice?.mode==='tron_mainnet';
    const liveCents = Math.round(Number(offer)*100);
    const paid = paidPlan && quantity === 1 && Number.isSafeInteger(liveCents) && liveCents > 0;
    if (!invoiceId && paidPlan && !paid) return h(React.Fragment,null,
      header('Card unavailable'),link('Back to cards',shop,C.backBtn));
    const displayCents = pending ? Math.round(preview*100) : liveCents;
    const mainnet = {id:'live-tron',asset:'USDT',network:'TRON mainnet · TRC-20',badge:currency(invoice?.totalCents ?? displayCents)+' USDT',color:'#26a17b',symbol:'₮'};
    const createInvoice = async (mode, quotedCents, previousReference) => {
      const route = location.href;
      const order = previousReference ? {slug:'apple-google-pay',quantity:1} : {slug:buy,quantity};
      const d=await submitOnce(mode,{...order,...(mode==='live-tron'?{quotedCents}:{})},previousReference);
      if (!mounted.current || location.href !== route || (mode === 'live-tron' && d === null)) return;
      if (mode === 'live-tron') onAccountChanged?.();
      go(shop+'?invoice='+encodeURIComponent(d.reference));
    };
    const receive = mode => {
      if (pending || (mode === 'live-tron' && !paid)) return;
      return createInvoice(mode,liveCents);
    };
    const simulation = {id:'simulation', asset:'USDT',network:'Simulation · No transfer',color:'#26a17b',symbol:'₮'};
    const methods = Networks.map(method => method.id==='usdt-trc20' ? {...method, network:'TRC-20 · TRON Nile testnet',badge:'Testnet'} :
      method.network==='Polygon' ? {...method,network:'Arbitrum One'} : method);
    function methodTile(method, selected = false) {
      const mode=method.id==='live-tron'?'live-tron':method.id==='simulation'?'create':method.id==='usdt-trc20'?'nile':null;
      const attrs=selected ? {} : {type:'button',disabled:busy || !mode || pending,onClick:pending ? undefined : ()=>run(()=>receive(mode)),title:mode?undefined:'Unavailable in sandbox'};
      return h(selected?'div':'button',{...attrs,key:method.id,className:C.networkBtn+(selected?' '+C['networkBtn--selected']:'')},
        h('span',{className:C.networkBtn__left},h('span',{className:C.coinBadge,style:{background:method.color}},method.symbol),
          h('span',null,h('span',{className:C.networkBtn__asset},method.asset,method.badge && h('span',{className:C.lowFees},method.badge)),
            h('span',{className:C.networkBtn__net},method.network))),
        h('span',{className:C.radioCircle+(selected?' '+C['radioCircle--active']:'')}));
    }
    const method=live ? mainnet : sim ? simulation : methods[0];
    const businessPayment = !invoice && buy === 'apple-google-pay' && (paid || pending);
    const businessInvoice = live && !topupInvoice && hasWallet(invoice);
    const issuanceReview = businessInvoice && invoice.state === 'issuer_review';
    const issuedBusiness = businessInvoice && invoice.state === 'issued';
    // Issuance and card availability are independent. An issued card can be
    // frozen, or the portfolio may not yet include this invoice's card.
    const issued = issuedBusiness && account.liveOnly && !portfolio?.isError &&
      account.liveCards?.find(card => card.reference === invoiceId && /^live-[0-9a-f]{32}$/.test(card.reference) &&
        hasWallet(card) && card.network === 'mastercard' && cardSuffix(card,null) && !card.providerMode);
    const active = issued?.status === 'active';
    // Only a server-confirmed expiry is renewable. A timer hitting zero
    // means the server still needs to check for an incoming transfer.
    const checking = !!portfolio?.isFetching;
    const refreshOffer = () => managed ? checkPrices() : retry();
    const orders = openIssueOrders(account,expiredBusiness ? 500 : displayCents)
      .filter(order => order.reference !== invoiceId);
    const existing = orders.length === 1 && orders[0];
    const resume = orders.length > 1 ? link('View orders in Cards',shop,C.payAction) : existing &&
      link(existing.state === 'awaiting' ? 'Resume payment' : 'View order',shop+'?invoice='+existing.reference,C.payAction);
    const latest = issueOrders(account,500)[0];
    const expired = account.liveOnly && (expiredBusiness || (businessPayment && displayCents === 500 && latest?.state === 'expired'));
    // Portfolio reads also run on focus and on a timer. Only a click should
    // put the status button into a waiting state. RTK joins an in-flight read.
    const checkStatus = () => act(busy ? 'Checking…' : 'Check status',refreshOffer,C.payAction);
    const renew = expired && !resume && latest?.state === 'expired' && account.paidBusinessPriceUsd === 5 &&
      !portfolio?.isError && account.catalog.some(p=>p.slug === 'apple-google-pay') &&
      act(busy ? 'Creating invoice…' : 'New invoice · 5.00 USDT',()=>createInvoice(mainnet.id,500,latest.reference),C.payAction,checking);
    const waitingForRenewal = expired && !resume && !renew;
    const checkedAt = portfolio?.fulfilledTimeStamp;
    const lastCheck = time => time ? ' Last checked at '+new Date(time).toLocaleTimeString('en-US',{hour12:false})+'.' : '';
    const finalCheck = time => h('span',{className:C.paymentNote},
      h('strong',null,invoiceStatus('checking')),
      'Payment window closed. Do not send funds. We check automatically. Renewal takes at least 15 minutes after expiry.',
      time ? h('small',null,lastCheck(time)) : null);
    const expiryNote = h(React.Fragment,null,
      'Your previous invoice expired. Do not send funds to the old address.',
      waitingForRenewal && h('small',null,
        portfolio?.isError ? 'Could not check for a new invoice. Please try again.' :
        busy ? 'Checking for a new invoice…' :
        h(React.Fragment,null,'A new invoice is not available yet.',lastCheck(checkedAt),
          waitingForQuote && checkPrices && ' We check availability automatically.')));
    const help = link('Contact support','/dashboard/support',C.backBtn);
    let body;
    if (businessPayment) {
      // Only a click requests an invoice. The server validates eligibility
      // and the exact displayed price atomically with the reservation.
      const review = pending && displayCents === 500 && account.businessReview;
      const canRequest = review?.state === 'available' && !portfolio?.isError;
      const continuePayment = () => {
        setAddressUnavailable(false);
        if (!account.liveOnly || quantity !== 1 || !Number.isSafeInteger(displayCents) || displayCents <= 0 ||
            (pending && account.businessInvitation?.accountRef !== 'surf-account-'+user.id))
          throw new Error('Check your card offer before requesting an address.');
        return createInvoice(mainnet.id,displayCents);
      };
      const requestReview = async () => {
        const result = await api('business-review',{slug:buy,quantity:1,quotedCents:displayCents});
        if (!mounted.current) return;
        await refreshOffer();
        if (!['paused','requested','reserved'].includes(result?.state)) throw new Error('Could not confirm your request.');
      };
      // A paused queue, an open review or a missing quote cannot be
      // advanced by posting another invoice. Refresh the offer instead.
      const paused = review?.state === 'paused';
      const reserved = review?.state === 'reserved' &&
        account.businessInvitation?.accountRef === 'surf-account-'+user.id && /^live-[a-f0-9]{32}$/.test(review.reference);
      const status = reserved ? h(React.Fragment,null,
          'Invoice reserved. Checking payment availability.', h('br'),
          h('span',{style:{overflowWrap:'anywhere'}},review.reference)) :
        paused ? 'Account verification is paused. Contact support to continue.' :
        review?.state === 'requested' ? 'Account verification is in progress. We’ll unlock payment when it’s complete.' :
        review?.state === 'preparing' ? 'Checking card availability. No payment is due yet.' :
        review?.state === 'support' ? 'Contact support before sending funds.' :
        addressUnavailable && !canRequest && !expired ? 'Payment is unavailable. No invoice was created.' : null;
      const action = resume || renew || (pending || portfolio?.isError || expired
          ? review?.state === 'support' ? link('Contact support','/dashboard/support',C.payAction)
            : canRequest ? act(busy ? 'Submitting…' : 'Request review',requestReview,C.payAction,checking)
            : review || portfolio?.isError || addressUnavailable || expired
              ? checkStatus()
            : act(busy ? 'Requesting address…' : checking ? 'Checking…' : 'Get payment address',continuePayment,C.payAction,checking)
          : act(busy?'Creating invoice…':'Pay '+mainnet.badge,()=>receive(mainnet.id),C.payAction,checking));
      body=h('section',{className:C.methodCard,'aria-label':'Choose payment method'},
        h('h2',{className:C.methodCard__title},'Choose payment method'),
        h('label',{className:C.networkBtn+' '+C.paymentOption+' '+C['networkBtn--selected']},
          h('span',{className:C.networkBtn__left},
            h('span',{className:C.coinBadge,style:{background:mainnet.color},'aria-hidden':true},mainnet.symbol),
            h('span',null,h('span',{className:C.networkBtn__asset},mainnet.badge),
              h('span',{className:C.networkBtn__net},mainnet.network))),
          h('input',{type:'radio',name:'paymentMethod',value:mainnet.id,checked:true,readOnly:true})),
        expired && !resume && h('p',{className:C.paymentNote,role:'status'},expiryNote),
        existing ? h('p',{className:C.paymentNote,role:'status'},
          existing.state==='checking' ? finalCheck(checkedAt) : businessStatus(existing)) :
          pending && status && h('p',{className:C.paymentNote,role:'status'},status),
        !existing && paid && h('p',{className:C.paymentNote},transferNotice),
        action,
        !orders.length && (paused || (waitingForRenewal && review?.state !== 'support')) && help);
    } else if (!invoice) body=h('section',{className:C.methodCard,'aria-label':'Choose payment method'},
      h('h2',{className:C.methodCard__title},'Choose payment method'),
      h('p',{className:C.methodCard__sub},paid || pending ? planFor(product).title+' · 1 card' : 'Choose the asset and network for your invoice.'),
      h('div',{className:C.networkGrid},(paid || pending ? [mainnet] : [simulation,...methods]).map(m=>methodTile(m))),
      pending ? h('p',{className:C.infoBanner,role:'status'},portfolio?.isFetching ? 'Checking availability…' : 'USDT payments are temporarily unavailable.') :
      h('p',{className:C.infoBanner},paid ? 'Send USDT on TRON. We issue your card after payment verification and settlement.' : 'Use simulated USDT or test USDT on TRON Nile. Your card activates after payment confirmation.'));
    else {
      // Hide the QR locally at expiry, even if the next TRON poll is delayed.
      const state = live && invoice.state==='awaiting' && !(seconds > 0) ? 'checking' : invoice.state;
      // A failed poll or a suspended tab must not leave stale payment details on screen.
      const currentBusiness = businessInvoice && account.liveOnly && invoice.productSlug==='apple-google-pay' &&
        /^live-[0-9a-f]{32}$/.test(invoice.reference) && invoice.totalCents===500 && invoice.quantity===1 &&
        invoice.asset==='USDT' && invoice.network==='TRON' && /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(invoice.address) &&
        /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+=*$/.test(invoice.qr) &&
        seconds <= 1800 && !document.hidden && Date.now()-invoiceCheckedAt < 30000;
      const awaiting = state==='awaiting' && (businessInvoice ? currentBusiness : Boolean(invoice.address));
      const invoiceSlug = planFor(invoice).slug ?? account.catalog.find(p => p.name === invoice.productName)?.slug;
      const selector=area('Payment method',h('p',{className:C.methodCard__sub},'The asset and network for this invoice.'),methodTile(method,true),
        awaiting && !topupInvoice && link('← Change payment method',shop+'?'+new URLSearchParams({buy:invoiceSlug ?? '',quantity:String(units)}),C.changeMethodBtn));
      const details=h('section',{className:C.methodCard},issuedBusiness && h('div',{className:C.successMark,'aria-hidden':true},'✓'),
        h('p',{className:C.invoiceAmount},currency(total)+' USDT'),
        h('p',{className:C.invoiceNet},method.network),
        awaiting && businessInvoice && h(BusinessTransfer,{key:invoice.address,React,C,invoice,seconds}),
        awaiting && !businessInvoice && h('div',{className:C.invoiceBody},h('div',{className:C.qrPreview},h('img',{src:invoice.qr,width:112,height:112,alt:'Invoice QR'})),
          h('div',null,h('p',{className:C.addressLabel},sim?'Simulation reference':'Send to this address'),
            h('div',{className:C.addressBox},h('code',null,invoice.address),act('Copy',()=>navigator.clipboard.writeText(invoice.address),'')),
            row('Exact amount',currency(total)+' USDT'),topupInvoice && row('Credit to card','$'+currency(invoice.creditCents)),row('Invoice expires in',Math.floor(seconds/3600)+'h '+Math.floor(seconds/60)%60+'m '+seconds%60+'s'))),
        awaiting && !businessInvoice && h('div',{className:C.warningBox},h('strong',null,live?'USDT on TRON mainnet':sim?'Simulated payment':'TRON Nile testnet only'),
          h('span',null,live?'Send the exact amount to this invoice address before it expires.':sim?'Use the button below to confirm the simulated payment.':'Use test USDT on the selected network only.')),
        h('div',{className:C.waitingBar,role:'status'},
          expired ? h('span',{className:C.paymentNote},expiryNote) :
          businessInvoice && state==='checking' ? finalCheck(invoiceCheckedAt) :
          businessInvoice && state==='awaiting' && !awaiting ? 'Check payment details before sending funds.' :
          businessInvoice && state==='aml_pending' && invoice.asset==='USDT' && invoice.network==='TRON' ? businessStatus(invoice) :
          state==='simulated_active'?'Payment received · Test card active':invoiceStatus(state,invoice.issuerBlock)),
        businessInvoice && ['received','aml_pending','review'].includes(state) &&
          h('p',{className:C.paymentNote},'Your transfer is on hold for review. Do not send another payment.'),
        issuanceReview && h(React.Fragment,null,
          h('p',{className:C.paymentNote},'Your payment is recorded against this order. No further payment is due. Contact support with your order number.',
            h('small',null,'Order ',h('code',{className:C.orderReference},invoice.reference)),
            invoiceCheckedAt > 0 && h('small',null,lastCheck(invoiceCheckedAt))),
          link('Contact support','/dashboard/support',C.payAction),
          act(busy ? 'Refreshing…' : 'Refresh order',()=>refreshInvoice.current?.(),C.backBtn)),
        awaiting && sim && act('Simulate USDT payment',async()=>{const d=await api('simulate',{reference:invoice.reference});setInvoice(d);settled.current=invoice.reference+'paid';onAccountChanged?.();setReload(x=>x+1);},clsBtn),
        businessInvoice && ['allocating','awaiting','checking','received','aml_pending','treasury_pending','issuer_pending','issuing'].includes(state) &&
          act(busy ? 'Checking…' : 'Check payment',()=>refreshInvoice.current?.(),C.payAction),
        expired && (resume || renew || checkStatus()),
        waitingForRenewal && help,
        issuedBusiness && !issued && act(portfolio?.isFetching ? 'Checking card…' : 'Refresh card',retry,C.payAction,portfolio?.isFetching),
        ['issued','simulated_active'].includes(state) && link('View issued cards',shop,C.backBtn),
        state==='topup_credited' && link('View card balance','/dashboard',C.backBtn),
        state==='paid' && link('Go to Home','/dashboard',C.backBtn));
      body=h('div',{className:C.invoiceCol},!businessInvoice && selector,details);
    }
    const complete = live ? ['issued','topup_credited'].includes(invoice.state) : Boolean(invoice);
    const step=(label,active)=>h('span',{className:active?C['steps--active']:undefined,'aria-current':active?'step':undefined},label);
    const businessTitle = active ? 'Your Business card is ready' :
      issued?.status === 'frozen' ? 'Your Business card is frozen' : 'Business card issued';
    return h(React.Fragment,null,h('header',{className:C.header},h('h1',{className:C.title},issuedBusiness ? businessTitle : issuanceReview ? 'Business order' : invoice ? (topupInvoice ? 'Top-up invoice' : 'Payment invoice') : 'Pay with crypto'),
      h('p',{className:C.subtitle},issuedBusiness ? 'Payment confirmed · 1 card issued' : businessInvoice || businessPayment ? 'Business · 1 card' : invoice ? (topupInvoice ? 'USDT payment details for your card top-up.' : 'Payment details for your card order.') : 'Choose the asset and network you’ll pay with.',
        hideBalancesByDefault && issuedBusiness && issued?.canReadBalance && balanceToggle()),
      h('p',{className:C.steps},step('01 Card',false),' — ',step(issuanceReview ? '02 Card issuance' : '02 Payment',!complete),' — ',step('03 Done',complete))),
      issuedBusiness ? h('div',{className:C.grid,'data-payment':true},body,issued && issuedCard(issued)) :
      h('div',{className:C.grid,'data-payment':businessInvoice || !invoice && (paid || pending) || undefined},mobile && body,summary(invoice ?? product,topupInvoice ? 'Card top-up' : units+(units===1?' card':' cards'),topupInvoice ? 'Payment amount' : live || (!invoice && (paid || pending)) ? 'Card price' : 'Issuance fee','$'+currency(!invoice && (paid || pending) ? displayCents : total),
        pending || issuanceReview ? null : topupInvoice ? 'The issuer credits your card after Surf verifies and receives the payment.' : live || (!invoice && paid) ? 'Card issuance starts after Surf verifies and receives the payment.' : 'Your card activates automatically once payment is confirmed.',link('← Back to cards',shop,C.backBtn)),!mobile && body));
  }
  const fundingNotice = query.has('funded') && account?.lastFundingReference===query.get('funded') &&
    h('div',{className:H.receiptNotice,role:'status'},
      h('span',{'aria-hidden':true},'✓'),h('div',null,h('strong',null,'Top up recorded'),
      h('p',null,'Your simulated balance is up to date. No funds were transferred.')));
  if (sandbox && page==='cards' && query.get('test')==='nile' && loc.hash) return h(Catalog);
  if (page==='cards' && !funding && !invoiceId && !buy) {
    if (opening) return h(Shell,null,header('Payment invoice',
      (opening.slug==='apple-google-pay'?'Business':'Flex+')+' · '+currency(opening.cents)+' USDT · TRON TRC-20'),
      h('div',{className:H.loadingPanel,role:'status'},
        h('span',{className:H.loadingSkeleton,'aria-hidden':true}),h('p',null,'Checking your order and preparing your payment address…')));
    if (!account && error) return h(Shell,null,header('Get a new card'),
      h('section',{className:C.methodCard},
        h('p',{role:'alert'},'Could not load your card prices.'),
        act('Retry',retry,C.payAction,portfolio?.isFetching)));
    const owned = account?.cards.length ? cardList(account.cards,true) : null;
    const invitation = account?.liveOnly && account.paidBusinessPriceUsd == null ? account.businessInvitation : null;
    const showOrder = businessOrder && !['awaiting','allocating','issued'].includes(businessOrder.state);
    const catalog = account?.catalog.map(product => {
      const business = product.slug === 'apple-google-pay';
      if (business && showOrder) return {...product,priceUsd:businessOrder.totalCents/100,
        pendingAccount:true,singleCardOrder:true};
      const price = business ? account.paidBusinessPriceUsd : account.paidFlexPriceUsd;
      if (sandbox && price == null) return product;
      // Prices shown while setup is pending must never become checkout quotes.
      const display = pendingPrice(product);
      return {...product, priceUsd:price ?? display ?? null, singleCardOrder:true,
        liveUnavailable:price == null && display == null};
    });
    // A temporarily delisted product may still have an invitation. It can
    // display the personal fee but has no checkout route or live quote.
    if (invitation && !catalog.some(product => product.slug === 'apple-google-pay')) {
      catalog.push({slug:'apple-google-pay', priceUsd:invitation.priceUsd, pendingAccount:invitation.accountRef, singleCardOrder:true});
    }
    const unavailable = !sandbox && catalog && !account.liveCards?.length && !account.livePurchases?.length &&
      !catalog.some(product => product.priceUsd != null);
    const accountRef = invitation?.accountRef || (Number.isSafeInteger(user.id) && 'surf-account-'+user.id);
    const purchaseNotice = showOrder ? h('div',{className:C.pendingOffer},
      h('p',{role:'status',className:C.paymentStatus},businessStatus(businessOrder)),
      link('View order',shop+'?invoice='+businessOrder.reference,C.checkPrice)) :
      (unavailable || invitation) && !error && h('div',{className:invitation ? C.pendingOffer : C.purchaseNotice},
      h('p',{role:'status',className:C.paymentStatus},
        portfolio?.isFetching ? 'Checking your price…' : invitation ? 'Your offer is pending. Payment is unavailable.' : 'Card orders are unavailable.',
        accountRef && h('span',null,'Account ID · '+accountRef)),
      h('div',{className:C.offerActions},
        act('Check price',retry,C.checkPrice,portfolio?.isFetching),
        routeLink('/dashboard/support',C.supportLink,'Contact support')));
    const singlePilotCard = account?.liveOnly && account.liveCards?.length > 0;
    const paidBusiness = businessOrder && ['issuing','issuer_pending','issuer_review','issuer_failed'].includes(businessOrder.state);
    const purchases = account?.livePurchases ?? [];
    const expiredOrders = account?.liveOnly ? issueOrders(account,500).filter(order => order.state === 'expired') : [];
    const currentOrders = purchases.filter(order => !expiredOrders.includes(order) && !(paidBusiness && order === businessOrder));
    const invoiceLink = order => h('p',{key:order.reference},
      link((order.purpose === 'topup' ? 'Top-up' : planFor(order).title)+' · '+currency(order.totalCents)+' USDT · '+
        (expiredOrders.includes(order) ? '…'+order.reference.slice(-8) : invoiceStatus(order.state,order.issuerBlock)),
        shop+'?invoice='+encodeURIComponent(order.reference),C.changeMethodBtn));
    const accountFooter = h('div',{'data-surf-owned':true},
      !mobile && unavailable && purchaseNotice,
      error && h('p',{role:'alert'},error,' ',act('Retry',retry)),
      fundingNotice,
      singlePilotCard && liveCards(),
      paidBusiness && h('section',{className:C.methodCard,'aria-label':'Business order'},
        h('div',{className:CardArtwork ? C.issuedHeading : undefined},
          CardArtwork && h(CardArtwork,{variant:'wallet',className:C.issuedArt,network:'mastercard'}),
          h('div',null,
            h('h1',{className:C.methodCard__title},'Business · ',h('span',{style:{whiteSpace:'nowrap'}},currency(businessOrder.totalCents)+' USDT')),
            h('p',{role:'status'},businessStatus(businessOrder)),
            h('p',null,'No further payment is due.'))),
        link('View order',shop+'?invoice='+businessOrder.reference,C.payAction),
        businessOrder.state === 'issuer_review' && link('Contact support','/dashboard/support',C.backBtn)),
      currentOrders.length > 0 && area('Live payment invoices',currentOrders.map(invoiceLink)),
      expiredOrders.length > 0 && h('details',{className:C.expiredOrders},
        h('summary',null,'Expired invoices ('+expiredOrders.length+')'),expiredOrders.map(invoiceLink)),
      !singlePilotCard && liveCards(),owned);
    if (singlePilotCard || paidBusiness) return h(Shell,null,accountFooter);
    return h(Catalog,{catalog,onCheckout:sandbox ? undefined : openPlan,
      purchaseNotice:(mobile || invitation || showOrder) && purchaseNotice,accountFooter});
  }
  let content = null;
  if (account) content = page==='cards' && (invoiceId||buy) ? checkout() : funding ? topup() : home();
  return h(Shell,null,h('div',{'data-surf-account':true},
    error && h('p',{role:'alert'},error,' ',act('Retry',retry)),
    !account && !error && h('div',{className:H.loadingPanel,role:'status'},
      h('span',{className:H.loadingSkeleton,'aria-hidden':true}),h('p',null,'Loading your account…')),
    fundingNotice,
    content));
}
