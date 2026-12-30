import {pilot,reviewerId,verifyProof} from './reviewerKey';

type Proof = {spki:string;proof:string};
export type MandateSetup = {
  checks?:{assigned:boolean;pinned:boolean;manual:boolean}|null;
  registration?:{role:'operator_reviewer'|'operator'};
  conflict?:boolean;
  proposal?:unknown;
};
export function canReview(setup?:MandateSetup) {
  return setup?.registration?.role==='operator_reviewer' && !setup.conflict &&
    setup.checks?.assigned===true && setup.checks.pinned===true && setup.checks.manual===true;
}
type Client = {
  post:(path:string,body:Proof)=>Promise<unknown>;
  get:(path:string)=>Promise<{data:MandateSetup}>;
};

export async function verifyMandate(value:unknown,owner:string) {
  if (!value || typeof value!=='object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',')!=='owner,pilot,proof,reviewer,spki') throw Error();
  const grant=value as Record<string,unknown>;
  const {spki,proof}=grant;
  if (grant.pilot!==pilot || grant.reviewer!==reviewerId || grant.owner!==owner ||
      typeof owner!=='string' || !/^[a-f0-9]{64}$/.test(owner) ||
      typeof spki!=='string' || spki.length>200 ||
      typeof proof!=='string' || !/^[A-Za-z0-9+/]{86}==$/.test(proof)) throw Error();
  await verifyProof(owner,spki,proof);
  return {pilot,owner,reviewer:reviewerId,spki,proof};
}

async function bounded<T>(request:Promise<T>,ms:number) {
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {
    return await Promise.race([request,new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(Error()),ms);
    })]);
  } finally {clearTimeout(timer);}
}

export class MandateUnconfirmed extends Error {}

export async function registerMandate(client:Client,owner:string,input:File|Proof,timeoutMs=45000) {
  const restore=input instanceof File;
  if (restore ? (!input.size || input.size>4096) : Object.keys(input).sort().join(',')!=='proof,spki') throw Error();
  const local=await verifyMandate(restore ? JSON.parse(await input.text()) :
    {pilot,owner,reviewer:reviewerId,...input},owner);

  // A lost response can follow a commit. Never replay the write automatically.
  try {
    await bounded(client.post('/surf-finance/business-mandate',{spki:local.spki,proof:local.proof}),timeoutMs);
  } catch (error) {
    const failure=error as {response?:{status?:number};status?:number};
    const status=failure?.response?.status ?? failure?.status;
    if (status && status>=400 && status<500 && status!==408) throw new MandateUnconfirmed();
  }
  try {
    const {data}=await bounded(client.get('/surf-finance/business-review-setup'),timeoutMs);
    if (!canReview(data)) throw Error();
    const stored=await verifyMandate(data.proposal,owner);
    // A previously saved ECDSA signature for the same key can differ.
    if (stored.spki!==local.spki) throw Error();
    return stored;
  } catch { throw new MandateUnconfirmed(); }
}
