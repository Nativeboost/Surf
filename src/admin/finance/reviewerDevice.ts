import {createVault,openVault,pilot,reviewerId} from './reviewerKey';

type SigningInput={
  domain?:'manual_business_topup_v1';
  owner:string;spki?:string;scope:string;decision:'pass'|'hold';password:string;
  files:[File,File,File];backup?:File;
};
const hex64=/^[a-f0-9]{64}$/;
const publicKey=/^[A-Za-z0-9+/]{122}==$/;
const table='encryptedKeys';
const walletName=/^surf-receiving-keystore.*\.json$/i;
const publicName=/^mandate.*\.json$/i;

async function sha256(data:BufferSource) {
  const digest=await crypto.subtle.digest('SHA-256',data);
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}

async function fingerprint(file:File) {
  if (!(file instanceof File) || !file.size || file.size>50*1024*1024 ||
    walletName.test(file.name) || publicName.test(file.name) || /^reviewer-private.*\.json$/i.test(file.name))
    throw Error('Проверьте файл отчёта.');
  return sha256(await file.arrayBuffer());
}

function database() {
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('surf-reviewer',1);
    req.onupgradeneeded=()=>req.result.createObjectStore(table);
    let blocked=false;
    req.onblocked=()=>{blocked=true;reject(Error());};
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{if (blocked) req.result.close(); else resolve(req.result);};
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

function backupFile(text:string,name='reviewer-private.json') {
  return new File([text],name,{type:'application/json'});
}

async function replacementName(spki:string) {
  const digest=await sha256(new TextEncoder().encode(spki));
  return 'reviewer-private-'+digest.slice(0,16)+'.json';
}

type BoundKey={owner:string;spki:string;backup?:File};
type KeyProblem='missing'|'storage'|'invalid'|'mismatch'|'wallet'|'public'|'insecure';
type KeySource={status:'device'|'backup';file:File}|{status:KeyProblem};

async function localVault(owner:string,{spki,candidate}:{spki?:string;candidate?:string}={}) {
  const id=JSON.stringify(spki===undefined ? [pilot,reviewerId,owner] : [pilot,reviewerId,owner,spki]);
  const db=await database();
  try {return await slot(db,id,candidate);}
  finally {db.close();}
}

// Inspect only the requested source. A public match alone never authorizes signing.
async function boundSource({owner,spki,backup}:BoundKey):Promise<KeySource> {
  if (!globalThis.isSecureContext) return {status:'insecure'};
  if (!hex64.test(owner) || !publicKey.test(spki)) return {status:'invalid'};
  let text:string|undefined;
  let replacement=false;
  if (backup) {
    if (walletName.test(backup.name)) return {status:'wallet'};
    if (publicName.test(backup.name)) return {status:'public'};
    if (!backup.size || backup.size>4096) return {status:'invalid'};
    replacement=/^reviewer-private-[a-f0-9]{16}(?: \(\d+\))?\.json$/i.test(backup.name);
    try {text=await backup.text();} catch {return {status:'invalid'};}
  } else {
    try {
      // Fall back to the original slot only when no matching replacement exists.
      text=await localVault(owner,{spki});
      replacement=text!==undefined;
      if (!replacement) text=await localVault(owner);
    } catch {return {status:'storage'};}
    if (text===undefined) return {status:'missing'};
  }
  try {
    if (typeof text!=='string' || text.length>4096) return {status:'invalid'};
    const raw=JSON.parse(text);
    const {version,salt,iv,sealed}=raw;
    if (version!==1 || typeof raw.spki!=='string' ||
        ![salt,iv,sealed].every(v=>typeof v==='string' && v.length>0 && btoa(atob(v))===v) ||
        atob(salt).length!==16 || atob(iv).length!==12 || atob(sealed).length<=16) return {status:'invalid'};
    // Older offline backups omit owner. Device slots always require it.
    if (raw.spki!==spki || (raw.owner!==owner && !(backup && raw.owner===undefined)))
      return {status:'mismatch'};
    const name=replacement ? await replacementName(spki) : undefined;
    return {status:backup?'backup':'device',file:backupFile(JSON.stringify({version,salt,iv,spki,sealed,owner}),name)};
  } catch {return {status:'invalid'};}
}

export async function inspectReviewerKey(input:BoundKey) {
  return (await boundSource(input)).status;
}

// No storage writes, enrollment, report or network request. openVault verifies
// local possession against the public key. Never expose its signing handle.
export async function checkReviewerKey(input:BoundKey,password:string,saveCopy?:(file:File)=>void) {
  const source=await boundSource(input);
  if (!('file' in source)) return source.status;
  if (password.length<16) return 'short' as const;
  try {await openVault(source.file,password,input.owner);}
  catch (error) {
    switch (error instanceof Error && error.message) {
      case 'vault-locked': return 'locked' as const;
      case 'vault-browser': return 'browser' as const;
      case 'vault-import': return 'importFailed' as const;
      case 'vault-proof': return 'proofFailed' as const;
      default: return 'invalid' as const;
    }
  }
  if (saveCopy) saveCopy(source.file);
  return 'verified' as const;
}

async function deviceKey({owner,spki,password,backup}:Pick<SigningInput,'owner'|'spki'|'password'|'backup'>) {
  if (!globalThis.isSecureContext || !hex64.test(owner) || password.length<16) throw Error();
  if (spki!==undefined) {
    const source=await boundSource({owner,spki,backup});
    if (!('file' in source)) throw Error('Проверьте ключ проверяющего.');
    const signer=await openVault(source.file,password,owner);
    if (backup) {
      // Cache only into an empty slot. A stale record or disabled storage
      // must never replace a verified file as the source for this decision.
      try {
        await localVault(owner,{candidate:await source.file.text(),
          spki:source.file.name==='reviewer-private.json' ? undefined : spki});
      } catch { /* use the file for this stage */ }
    }
    return {signer,newBackup:undefined};
  }
  if (backup) throw Error();
  let saved=await localVault(owner);
  if (saved===undefined) {
    const vault=await createVault(password);
    await localVault(owner,{candidate:JSON.stringify({...vault,owner})});
    saved=await localVault(owner);
  }
  if (!saved || typeof saved!=='string' || JSON.parse(saved).owner!==owner) throw Error('Ключ не сохранён.');
  const local=backupFile(saved);
  return {signer:await openVault(local,password,owner),newBackup:local};
}

// Use the same encrypted key slot as both later review stages. There is
// no decision, report or signing handle in the registration result.
export async function enrollOnDevice(owner:string,password:string) {
  const {signer,newBackup}=await deviceKey({owner,password});
  if (!newBackup) throw Error();
  return {spki:signer.spki,proof:signer.proof,backup:newBackup};
}

// Prepare a separate encrypted key for one paid case. The old device slot
// remains available until the new public key has been independently bound.
export async function prepareReplacement(owner:string,oldSpki:string,password:string,reference:string,incidentId:string) {
  if (!globalThis.isSecureContext || typeof owner!=='string' || !hex64.test(owner) ||
      typeof password!=='string' || password.length<16 || typeof oldSpki!=='string' || !publicKey.test(oldSpki) ||
      typeof reference!=='string' || !/^live-[a-f0-9]{32}$/.test(reference) ||
      typeof incidentId!=='string' || !/^KR-[A-F0-9]{24}$/.test(incidentId)) throw Error();
  const previous=await crypto.subtle.importKey('spki',Uint8Array.from(atob(oldSpki),c=>c.charCodeAt(0)),
    {name:'ECDSA',namedCurve:'P-256'},true,['verify']);
  if (btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('spki',previous))))!==oldSpki)
    throw Error();
  const vault=await createVault(password);
  const {spki}=vault;
  if (spki===oldSpki) throw Error();
  const candidate=JSON.stringify({...vault,owner});
  if (await localVault(owner,{spki,candidate})!==undefined || await localVault(owner,{spki})!==candidate)
    throw Error('Новый ключ не сохранён.');
  const backup=backupFile(candidate,await replacementName(spki));
  const signer=await openVault(backup,password,owner);
  const rotationProof=await signer.sign(JSON.stringify([
    'surf-business-reviewer-rotation-v1',owner,reference,incidentId,oldSpki,spki,
  ]));
  return {spki,proof:signer.proof,rotationProof,backup};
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
  const signature=await signer.sign(JSON.stringify([params.domain??'manual_business_v1',scope,at,decision,sanctions,source,assessment]));
  return {spki,proof,report:{scope,at,decision,sanctions,source,assessment,signature},newBackup};
}
