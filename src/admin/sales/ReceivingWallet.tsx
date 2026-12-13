import { useEffect, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';

type Status={configured:boolean;verified:boolean;readerConfigured:boolean;addresses?:Record<string,string>;treasury?:string};
function saveBackup(base64:string) {
  const blob=new Blob([atob(base64)],{type:'application/json'});
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');link.href=url;link.download='surf-receiving-keystore.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

export default function ReceivingWallet() {
  const {get,post}=useFetchClient();
  const [status,setStatus]=useState<Status>();
  const [revision,refresh]=useState(0);
  const [password,setPassword]=useState('');
  const [repeat,setRepeat]=useState('');
  const [treasury,setTreasury]=useState('');
  const [limit,setLimit]=useState('');
  const [file,setFile]=useState<File|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    const ctrl=new AbortController();
    get<Status>('/surf-finance/receiving-wallet',{signal:ctrl.signal}).then(r=>{if(!ctrl.signal.aborted)setStatus(r.data);})
      .catch(()=>{if(!ctrl.signal.aborted)setMessage('Не удалось загрузить настройки кошелька.');});
    return ()=>ctrl.abort();
  },[get,revision]);
  async function run(action:'create'|'backup'|'verify') {
    if(busy)return;
    if(action==='create' && password!==repeat) {setMessage('Пароли не совпадают.');return;}
    setBusy(true);setMessage('');
    try {
      let body:Record<string,unknown>={};
      if(action==='create')body={treasury:treasury.trim(),password,feeLimit:Number(limit)*1000000};
      if(action==='verify'){
        if(!file || file.size>65536)throw Error('Выберите сохранённый файл кошелька.');
        body={password,backup:btoa(await file.text())};
      }
      const {data}=await post<{backup?:string}>('/surf-finance/receiving-wallet/'+action,body);
      if(data.backup)saveBackup(data.backup);
      setPassword('');setRepeat('');setFile(null);refresh(x=>x+1);
    } catch(e) {
      const server=(e as {response?:{data?:{error?:{message?:string}}}}).response?.data?.error?.message;
      setMessage(server || 'Операция не выполнена. Проверьте данные и повторите попытку.');
    } finally {setBusy(false);}
  }
  return <details className="sf-card"><summary>Кошелёк приёма · Trust Wallet Core</summary>
    {message && <p role="alert">{message}</p>}
    {status && <>
      {status.configured && <><p>Казначейство TRON <code>{status.treasury}</code></p>
        <p>Адреса кошелька приёма</p>{Object.entries(status.addresses ?? {}).map(([chain,address])=><div key={chain}>{chain} <code>{address}</code></div>)}
        <button disabled={busy} onClick={()=>run('backup')}>Скачать зашифрованную копию</button></>}
      {!status.verified && <form className="sc-gift" onSubmit={e=>{e.preventDefault();run(status.configured?'verify':'create');}}>
        {!status.configured && <><label>Сохранённый адрес казначейства TRON<input value={treasury} onChange={e=>setTreasury(e.target.value)} required /></label>
          <label>Лимит комиссии за перевод, TRX<input type="number" required min="0" max="100" step="0.000001" value={limit} onChange={e=>setLimit(e.target.value)}/></label>
          <small>При нулевом лимите перевод в казначейство подписывается отдельно. Для автосбора задайте лимит и обеспечьте адрес заказа ресурсами TRON.</small></>}
        {status.configured && <label>Сохранённый файл кошелька<input type="file" accept=".json" required onChange={e=>setFile(e.target.files?.[0] ?? null)}/></label>}
        <label>Пароль резервной копии<input type="password" autoComplete={status.configured?'current-password':'new-password'} required minLength={16} maxLength={256}
          value={password} onChange={e=>setPassword(e.target.value)}/></label>
        {!status.configured && <label>Повторите пароль<input type="password" autoComplete="new-password" required value={repeat} onChange={e=>setRepeat(e.target.value)}/></label>}
        <button disabled={busy} type="submit">{status.configured?'Проверить резервную копию':'Создать кошелёк и скачать копию'}</button>
      </form>}
      {status.verified && <p>Резервная копия проверена.</p>}
      {!status.readerConfigured && <p>Для живых платежей подключите ключ Tatum Mainnet (TATUM_API_KEY) к Worker.</p>}
    </>}
  </details>;
}
