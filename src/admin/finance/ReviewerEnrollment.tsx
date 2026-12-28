import {useRef,useState} from 'react';
import {useFetchClient} from '@strapi/strapi/admin';
import {createVault,pilot,proveVault,verifyProof} from './reviewerKey';

type Manifest={pilot:string;owner:string;reviewer:number;spki:string;proof:string};
function download(name:string,value:unknown) {
  const link=document.createElement('a');
  link.download=name;
  link.href=URL.createObjectURL(new Blob([JSON.stringify(value)],{type:'application/json'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
export function saveMandate(value:unknown) { download('mandate.json',value); }

const action={padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'};
const field={display:'block',width:'100%',padding:10,borderRadius:8,border:'1px solid #8b93a5',marginTop:6};
export function ReviewerEnrollment({owner,onEnrolled}:{owner:string;onEnrolled:()=>void}) {
  const {post}=useFetchClient();
  const password=useRef<HTMLInputElement>(null);
  const repeat=useRef<HTMLInputElement>(null);
  const file=useRef<HTMLInputElement>(null);
  const [creating,setCreating]=useState(true);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  function clear() {
    for (const ref of [password,repeat,file]) if (ref.current) ref.current.value='';
  }
  async function run() {
    if (busy) return;
    const secret=password.current?.value ?? '';
    const selected=file.current?.files?.[0];
    if (secret.length<16) return setMessage('Введите пароль из 16 или более символов.');
    if (creating && secret!==repeat.current?.value) return setMessage('Пароли не совпадают.');
    if (!creating && !selected) return setMessage('Выберите сохранённый reviewer-private.json.');
    let sent=false;
    setBusy(true); setMessage(''); clear();
    try {
      if (creating) {
        download('reviewer-private.json',await createVault(secret));
        setCreating(false);
        setMessage('Выберите скачанный файл и повторно введите пароль, чтобы проверить резервную копию.');
        return;
      }
      const {spki,proof}=await proveVault(selected!,secret,owner);
      sent=true;
      const {data}=await post<Manifest>('/surf-finance/business-mandate',{spki,proof});
      if (data.pilot!==pilot || data.owner!==owner || data.reviewer!==2 || data.spki!==spki) throw Error();
      await verifyProof(owner,spki,data.proof);
      saveMandate({pilot,owner,reviewer:2,spki,proof:data.proof});
      setMessage('Мандат создан. Сохраните mandate.json.');
      onEnrolled();
    } catch {
      setMessage(sent ? 'Обновите статус и проверьте, сохранился ли мандат. Сохраните исходный ключ.' :
        creating ? 'Не удалось создать ключ. Проверьте поддержку Web Crypto в браузере.' :
          'Не удалось открыть ключ. Проверьте файл и пароль.');
    } finally {setBusy(false);}
  }
  return <div style={{display:'grid',gap:12}}>
    <strong>Мандат проверяющего · surf-account-6 · 5 USDT</strong>
    <p>Сохраните файл ключа и отдельный пароль в надёжном месте. Они понадобятся для обеих проверок. На сервер отправляются открытый ключ и подпись.</p>
    {!creating && <label>Зашифрованный ключ reviewer-private.json
      <input type="file" ref={file} disabled={busy} accept=".json,application/json" style={field}/>
    </label>}
    <label>Пароль ключа · минимум 16 символов
      <input type="password" ref={password} autoComplete="off" disabled={busy} style={field}/>
    </label>
    {creating && <label>Повторите пароль
      <input type="password" ref={repeat} autoComplete="off" disabled={busy} style={field}/>
    </label>}
    <button type="button" disabled={busy} onClick={run} style={action}>
      {busy ? 'Подождите…' : creating ? 'Создать и скачать ключ' : 'Создать mandate.json'}
    </button>
    <button type="button" disabled={busy} onClick={()=>{clear();setMessage('');setCreating(!creating);}}>
      {creating ? 'У меня уже есть ключ' : 'Вернуться к созданию ключа'}
    </button>
    <div role="status">{message}</div>
  </div>;
}
