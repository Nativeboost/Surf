import {useRef,useState} from 'react';
import {useFetchClient} from '@strapi/strapi/admin';
import {proveVault} from './reviewerKey';
import {enrollOnDevice} from './reviewerDevice';
import {registerMandate,MandateUnconfirmed,type MandateSetup} from './reviewerMandate';

function download(name:string,file:Blob) {
  const link=document.createElement('a');
  link.download=name;
  link.href=URL.createObjectURL(file);
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
export function saveMandate(value:unknown) {
  download('mandate.json',new Blob([JSON.stringify(value)],{type:'application/json'}));
}

const action={padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'};
const field={display:'block',width:'100%',padding:10,borderRadius:8,border:'1px solid #8b93a5',marginTop:6};
type Mode='device'|'backup'|'restore';
type Props={owner:string;onEnrolled:()=>void;onBusyChange?:(busy:boolean)=>void};
export function ReviewerEnrollment({owner,onEnrolled,onBusyChange}:Props) {
  const {get,post}=useFetchClient();
  const password=useRef<HTMLInputElement>(null);
  const repeat=useRef<HTMLInputElement>(null);
  const file=useRef<HTMLInputElement>(null);
  const [mode,setMode]=useState<Mode>('device');
  const device=mode==='device';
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
    if (!device && !selected) return setMessage(restoring ? 'Выберите mandate.json.' : 'Выберите reviewer-private.json.');
    if (!restoring && secret.length<16) return setMessage('Введите пароль из 16 или более символов.');
    if (device && secret!==repeat.current?.value) return setMessage('Пароли не совпадают.');
    setBusy(true); onBusyChange?.(true); setMessage(''); clear();
    try {
      let input:File|{spki:string;proof:string};
      if (device) {
        const {spki,proof,backup}=await enrollOnDevice(owner,secret);
        download('reviewer-private.json',backup);
        input={spki,proof};
      } else {
        input=restoring ? selected! : await proveVault(selected!,secret,owner);
      }
      await registerMandate({
        post:(path,body)=>post(path,body),
        get:path=>get<MandateSetup>(path),
      },owner,input);
    } catch (error) {
      setMessage(error instanceof MandateUnconfirmed ?
        'Сервер не подтвердил подключение. Проверьте статус. Сохраните исходный ключ.' :
        restoring ? 'Не удалось проверить подпись. Выберите исходный mandate.json для этого аккаунта.' :
        device ? 'Не удалось открыть ключ на устройстве. Проверьте пароль подписи и доступ браузера к хранилищу.' :
          'Не удалось открыть ключ. Проверьте файл и пароль.');
      return;
    } finally {setBusy(false); onBusyChange?.(false);}
    onEnrolled();
  }
  return <div style={{display:'grid',gap:12}}>
    {device ? <p>Используйте доверенное устройство. Браузер откроет сохранённый ключ или создаст новый. Зашифрованная копия скачается автоматически. Сохраните её отдельно от пароля. Пересылать файлы не нужно.</p> :
      <label>{restoring ? 'Публичный файл mandate.json' : 'Зашифрованный ключ reviewer-private.json'}
        <input type="file" ref={file} disabled={busy} accept=".json,application/json" style={field}/>
      </label>}
    {!restoring && <label>Пароль для подписи · минимум 16 символов
      <input type="password" ref={password} autoComplete="off" disabled={busy} style={field}/>
    </label>}
    {device && <label>Повторите пароль
      <input type="password" ref={repeat} autoComplete="off" disabled={busy} style={field}/>
    </label>}
    <small>В Strapi поступят только открытый ключ и подпись. Подключение устройства не одобряет платёж.</small>
    <button type="button" disabled={busy} onClick={run} style={action}>
      {busy ? 'Подождите…' : restoring ? 'Подтвердить восстановление' : device ? 'Подключить устройство' : 'Использовать ключ'}
    </button>
    <div role="status">{message}</div>
    {device ? <details>
      <summary>У меня уже есть файл</summary>
      <div style={{display:'flex',gap:16,flexWrap:'wrap',marginTop:12}}>
        <button type="button" disabled={busy} onClick={()=>change('backup')}>Использовать резервную копию</button>
        <button type="button" disabled={busy} onClick={()=>change('restore')}>Восстановить мандат</button>
      </div>
    </details> : <button type="button" disabled={busy} onClick={()=>change('device')}>Назад</button>}
  </div>;
}
