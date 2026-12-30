// Browser-only vault format shared with tools/business-review.html.
export const pilot = 'surf-business-pilot-tron-5-v1';
export const reviewerId = 1;
const curve = {name:'ECDSA',namedCurve:'P-256'};
const algorithm = {name:'ECDSA',hash:'SHA-256'};
const bytes = (s:string)=>new TextEncoder().encode(s);
const base64 = (buf:ArrayBuffer)=>btoa(String.fromCharCode(...new Uint8Array(buf)));
function decode(value:unknown) {
  if (typeof value!=='string' || !value) throw Error();
  const raw=Uint8Array.from(atob(value),c=>c.charCodeAt(0));
  if (base64(raw.buffer)!==value) throw Error();
  return raw;
}
async function wrappingKey(password:string,salt:BufferSource) {
  if (!globalThis.isSecureContext || password.length<16) throw Error();
  const key=await crypto.subtle.importKey('raw',bytes(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},
    key,{name:'AES-GCM',length:256},false,['wrapKey','unwrapKey']);
}

export async function createVault(password:string) {
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const wrap=await wrappingKey(password,salt);
  const pair=await crypto.subtle.generateKey(curve,true,['sign','verify']);
  const spki=base64(await crypto.subtle.exportKey('spki',pair.publicKey));
  const sealed=await crypto.subtle.wrapKey('pkcs8',pair.privateKey,wrap,
    {name:'AES-GCM',iv,additionalData:bytes(spki)});
  return {version:1,salt:base64(salt.buffer),iv:base64(iv.buffer),spki,sealed:base64(sealed)};
}

function statement(owner:string,spki:string) {
  if (!/^[a-f0-9]{64}$/.test(owner)) throw Error();
  return bytes(JSON.stringify([pilot,owner,reviewerId,spki]));
}

export async function verifyProof(owner:string,spki:string,proof:string) {
  const pub=await crypto.subtle.importKey('spki',decode(spki),curve,true,['verify']);
  if (base64(await crypto.subtle.exportKey('spki',pub))!==spki ||
      !await crypto.subtle.verify(algorithm,pub,decode(proof),statement(owner,spki))) throw Error();
}

export async function openVault(file:File,password:string,owner:string) {
  if (!file || file.size>4096) throw Error();
  const vault=JSON.parse(await file.text());
  if (vault.version!==1 || typeof vault.spki!=='string') throw Error();
  const spki:string=vault.spki;
  const salt=decode(vault.salt),iv=decode(vault.iv);
  if (salt.length!==16 || iv.length!==12) throw Error();
  const sealed=decode(vault.sealed);
  if (sealed.length<=16) throw Error();
  // Keep the original password bytes and run exactly one unlock. Only
  // authenticated decryption can produce the ambiguous password/file error.
  const wrap=await wrappingKey(password,salt).catch(()=>{throw Error('vault-browser');});
  let key:CryptoKey;
  try {
    key=await crypto.subtle.unwrapKey('pkcs8',sealed,wrap,
      {name:'AES-GCM',iv,additionalData:bytes(spki)},curve,false,['sign']);
  } catch (error) {
    const name=(error as {name?:string})?.name;
    throw Error(name==='OperationError' ? 'vault-locked' : name==='DataError' ? 'vault-import' : 'vault-browser');
  }
  const proof=base64(await crypto.subtle.sign(algorithm,key,statement(owner,spki))
    .catch(()=>{throw Error('vault-browser');}));
  try {await verifyProof(owner,spki,proof);}
  catch {throw Error('vault-proof');}
  return {spki,proof,sign:async (payload:string)=>{
    const data=bytes(payload);
    const signature=await crypto.subtle.sign(algorithm,key,data);
    const pub=await crypto.subtle.importKey('spki',decode(spki),curve,false,['verify']);
    if (!await crypto.subtle.verify(algorithm,pub,signature,data)) throw Error();
    return base64(signature);
  }};
}

export async function proveVault(file:File,password:string,owner:string) {
  const {spki,proof}=await openVault(file,password,owner);
  return {spki,proof};
}
