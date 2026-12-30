import {useRef,useState} from 'react';
import {useFetchClient} from '@strapi/strapi/admin';
import {createVault,proveVault} from './reviewerKey';
import {registerMandate,MandateUnconfirmed,type MandateSetup} from './reviewerMandate';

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
type Mode='create'|'backup'|'restore';
type Props={owner:string;onEnrolled:()=>void;onBusyChange?:(busy:boolean)=>void};
export function ReviewerEnrollment({owner,onEnrolled,onBusyChange}:Props) {
  const {get,post}=useFetchClient();
  const password=useRef<HTMLInputElement>(null);
  const repeat=useRef<HTMLInputElement>(null);
  const file=useRef<HTMLInputElement>(null);
  const [mode,setMode]=useState<Mode>('create');
  const creating=mode==='create';
  const restoring=mode==='restore';
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  function clear() {
    for (const ref of [password,repeat,file]) if (ref.current) ref.current.value='';
  }
  function change(next:Mode) {
    clear(); setMessage(''); setMode(next);
  }
  async function run() {
    if (busy) return;
    const secret=password.current?.value ?? '';
    const selected=file.current?.files?.[0];
    if (restoring && !selected) return setMessage('Выберите публичный файл mandate.json.');
    if (!restoring && secret.length<16) return setMessage('Введите пароль из 16 или более символов.');
    if (creating && secret!==repeat.current?.value) return setMessage('Пароли не совпадают.');
    if (!creating && !selected) return setMessage('Выберите сохранённый reviewer-private.json.');
    setBusy(true); onBusyChange?.(true); setMessage(''); clear();
    try {
      if (creating) {
        download('reviewer-private.json',await createVault(secret));
        setMode('backup');
        setMessage('Выберите скачанный файл и повторно введите пароль, чтобы проверить резервную копию.');
        return;
      }
      const input=restoring ? selected! : await proveVault(selected!,secret,owner);
      const stored=await registerMandate({
        post:(path,body)=>post(path,body),
        get:path=>get<MandateSetup>(path),
      },owner,input);
      if (!restoring) saveMandate(stored);
    } catch (error) {
      setMessage(error instanceof MandateUnconfirmed ?
        'Strapi не подтвердила регистрацию. Нажмите «Проверить статус». Сохраните исходный ключ.' :
        restoring ? 'Не удалось проверить подпись. Выберите исходный mandate.json для этого аккаунта.' :
        creating ? 'Не удалось создать ключ. Проверьте поддержку Web Crypto в браузере.' :
          'Не удалось открыть ключ. Проверьте файл и пароль.');
      return;
    } finally {setBusy(false); onBusyChange?.(false);}
    onEnrolled();
  }
  return <div style={{display:'grid',gap:12}}>
    <strong>Мандат проверяющего · surf-account-6 · 5 USDT</strong>
    {!restoring && <button type="button" disabled={busy} onClick={()=>change('restore')}>
      Восстановить мандат
    </button>}
    {restoring ? <>
      <label>Публичный файл mandate.json
        <input type="file" ref={file} disabled={busy} accept=".json,application/json" style={field}/>
      </label>
      <p>В Strapi поступят только открытый ключ и подпись. Сохраните исходный закрытый ключ для проверки плательщика и перевода.</p>
    </> : <>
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
    </>}
    <button type="button" disabled={busy} onClick={run} style={action}>
      {busy ? 'Подождите…' : restoring ? 'Подтвердить восстановление' : creating ? 'Создать и скачать ключ' : 'Создать mandate.json'}
    </button>
    <button type="button" disabled={busy} onClick={()=>change(creating ? 'backup' : 'create')}>
      {creating ? 'У меня уже есть ключ' : 'Вернуться к созданию ключа'}
    </button>
    <div role="status">{message}</div>
  </div>;
}
