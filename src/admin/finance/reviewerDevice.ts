import {createVault,openVault,pilot,reviewerId} from './reviewerKey';

type SigningInput={
  owner:string;spki?:string;scope:string;decision:'pass'|'hold';password:string;
  files:[File,File,File];backup?:File;
};
const hex64=/^[a-f0-9]{64}$/;
const table='encryptedKeys';

async function fingerprint(file:File) {
  if (!(file instanceof File) || !file.size || file.size>50*1024*1024) throw Error('Проверьте файл отчёта.');
  const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}

function database() {
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('surf-reviewer',1);
    req.onupgradeneeded=()=>req.result.createObjectStore(table);
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>resolve(req.result);
  });
}

// Writer transactions serialize competing tabs. Never replace the first committed key.
function slot(db:IDBDatabase,id:string,candidate?:string) {
  return new Promise<string|undefined>((resolve,reject)=>{
    const tx=db.transaction(table,candidate?'readwrite':'readonly');
    tx.onabort=()=>reject(tx.error);
    const store=tx.objectStore(table);
    const get=store.get(id);
    get.onsuccess=()=>{if(get.result===undefined && candidate) store.add(candidate,id);};
    tx.oncomplete=()=>resolve(get.result);
  });
}

function backupFile(text:string) {
  return new File([text],'reviewer-private.json',{type:'application/json'});
}

async function deviceKey({owner,spki,password,backup}:Pick<SigningInput,'owner'|'spki'|'password'|'backup'>) {
  if (!globalThis.isSecureContext || !hex64.test(owner) || password.length<16) throw Error();
  const db=await database();
  const id=JSON.stringify([pilot,reviewerId,owner]);
  try {
    let saved=await slot(db,id);
    if (backup) {
      if (!spki || backup.size>4096) throw Error('Проверьте резервную копию.');
      const raw=JSON.parse(await backup.text());
      if (raw.spki!==spki || (raw.owner!==undefined && raw.owner!==owner)) throw Error('Ключ не соответствует мандату.');
      // Persist only known encrypted fields from a successfully verified backup.
      const {version,salt,iv,sealed}=raw;
      const imported=JSON.stringify({version,salt,iv,spki,sealed,owner});
      await openVault(backupFile(imported),password,owner);
      if (saved===undefined) await slot(db,id,imported);
    } else if (saved===undefined) {
      if (spki!==undefined) throw Error('Выберите резервную копию ключа проверяющего.');
      const vault=await createVault(password);
      await slot(db,id,JSON.stringify({...vault,owner}));
    }
    saved=await slot(db,id);
    if (!saved || typeof saved!=='string') throw Error('Ключ не сохранён.');
    const record=JSON.parse(saved);
    if (record.owner!==owner || (spki!==undefined && spki!==record.spki)) throw Error('Ключ не соответствует мандату.');
    const local=backupFile(saved);
    const signer=await openVault(local,password,owner);
    return {signer,newBackup:spki===undefined?local:undefined};
  } finally { db.close(); }
}

// Use the same encrypted key slot as both later review stages. There is
// no decision, report or signing handle in the registration result.
export async function enrollOnDevice(owner:string,password:string) {
  const {signer,newBackup}=await deviceKey({owner,password});
  if (!newBackup) throw Error();
  return {spki:signer.spki,proof:signer.proof,backup:newBackup};
}

export async function signOnDevice(params:SigningInput) {
  const {owner,scope,decision,password,files}=params;
  if (!globalThis.isSecureContext || !hex64.test(owner) || !hex64.test(scope) ||
      password.length<16 || !['pass','hold'].includes(decision) || files.length!==3) throw Error('Проверьте параметры подписи.');
  const [sanctions,source,assessment]=await Promise.all(files.map(fingerprint));
  if (!sanctions || !source || !assessment || new Set([sanctions,source,assessment]).size!==3)
    throw Error('Требуются три разных отчёта.');
  const {signer,newBackup}=await deviceKey(params);
  const {spki,proof}=signer;
  const at=Date.now();
  const signature=await signer.sign(JSON.stringify(['manual_business_v1',scope,at,decision,sanctions,source,assessment]));
  return {spki,proof,report:{scope,at,decision,sanctions,source,assessment,signature},newBackup};
}
