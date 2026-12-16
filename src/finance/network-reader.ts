const chains = {
  ETHEREUM: ['ethereum',1,6], BNB: ['bsc',56,18],
  ARBITRUM: ['arbitrum-one',42161,6], SOLANA: ['solana',0,6]
} as const;
const topic='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const tokenProgram='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const hex=(n:number)=>'0x'+n.toString(16);
const key=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const evm=/^0x[0-9a-f]{40}$/;
function ensure(ok:unknown) { if (!ok) throw Error('Invalid network configuration or RPC response'); }
export function receivers() {
  const raw=JSON.parse(process.env.SURF_USDT_PILOT || '[]');
  return Object.entries(chains).flatMap(([network,[,,decimals]])=>{
    const list=Array.isArray(raw)?raw: [];
    return list.filter(c=>c?.network===network).map(c=>{
      const sol=network==='SOLANA';
      const address=sol?c.address:String(c.address).toLowerCase();
      const token=sol?c.token:String(c.token).toLowerCase();
      ensure(c.verified===true && address!==token && (sol ?
        key.test(address)&&key.test(token)&&key.test(c.tokenAccount)&&address!==c.tokenAccount :
        evm.test(address)&&evm.test(token)&&!/^0x0+$/.test(address)));
      return {network,address,token,decimals,tokenAccount:sol?c.tokenAccount:null};
    });
  });
}
type Target=ReturnType<typeof receivers>[number];
function client(c:Target) {
  const [host,id]=chains[c.network as keyof typeof chains];
  async function rpc(method:string,params:any[]=[]) {
    const api=process.env.TATUM_API_KEY;
    if(!api) throw Error('Missing Tatum key');
    const r=await fetch('https://'+host+'-mainnet.gateway.tatum.io/',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
      headers:{'content-type':'application/json','x-api-key':api},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})
    });
    const data:any=await r.json();
    ensure(r.ok && !data.error && data.id===1 && data.result!=null);
    return data.result;
  }
  return {rpc,id};
}
const commitment={commitment:'finalized'};
export async function preflight(c:Target) {
  const {rpc,id}=client(c);
  if(!id) {
    ensure(await rpc('getGenesisHash')==='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d');
    const a=(await rpc('getAccountInfo',[c.tokenAccount,{...commitment,encoding:'jsonParsed'}])).value;
    const info=a.data.parsed.info;
    ensure(a.owner===tokenProgram && info.owner===c.address && info.mint===c.token &&
      info.state==='initialized' && info.tokenAmount.decimals===6 && info.tokenAmount.amount==='0');
    // Provisioning the empty token account itself creates a signature.
    const last=await rpc('getSignaturesForAddress',[c.tokenAccount,{...commitment,limit:1}]);
    ensure(last.length===1 && keySignature.test(last[0].signature));
    return last[0].signature as string;
  }
  ensure(Number(await rpc('eth_chainId'))===id);
  const call=(data:string)=>rpc('eth_call',[{to:c.token,data},'latest']);
  ensure(Number(BigInt(await call('0x313ce567')))===c.decimals);
  ensure(BigInt(await call('0x70a08231'+c.address.slice(2).padStart(64,'0')))===0n);
  ensure(await rpc('eth_getCode',[c.address,'latest'])==='0x');
  await rpc('eth_getBlockByNumber',['finalized',false]);
  return String(BigInt(await rpc('eth_blockNumber')));
}
const keySignature=/^[1-9A-HJ-NP-Za-km-z]{80,90}$/;
type Receipt={id:string,index:number,units:string,at:number};
export function classify(rows:Receipt[],cents:number,decimals:number,start:number,end:number) {
  if(!rows.length) return 'awaiting';
  const [r]=rows;
  return rows.length===1 && r.at>=start && r.at<=end &&
    BigInt(r.units)===BigInt(cents)*10n**BigInt(decimals-2)?'verified':'review';
}
export async function scan(c:Target & {cursor:string}) {
  const {rpc,id}=client(c);
  const rows:Receipt[]=[];
  if(!id) {
    ensure(await rpc('getGenesisHash')==='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d');
    const list=await rpc('getSignaturesForAddress',[c.tokenAccount,{...commitment,until:c.cursor,limit:4}]);
    ensure(Array.isArray(list));
    for(const entry of list) {
      if(entry.err) continue;
      ensure(keySignature.test(entry.signature));
      const tx=await rpc('getTransaction',[entry.signature,{...commitment,encoding:'jsonParsed',maxSupportedTransactionVersion:0}]);
      ensure(tx.meta.err===null && tx.transaction.signatures[0]===entry.signature && tx.blockTime>0);
      const index=tx.transaction.message.accountKeys.findIndex((a:any)=>a.pubkey===c.tokenAccount);
      const balance=(items:any[])=>items.find(b=>b.accountIndex===index && b.owner===c.address &&
        b.mint===c.token && b.programId===tokenProgram && b.uiTokenAmount.decimals===6).uiTokenAmount.amount;
      const delta=BigInt(balance(tx.meta.postTokenBalances))-BigInt(balance(tx.meta.preTokenBalances));
      const ix=[...tx.transaction.message.instructions,...(tx.meta.innerInstructions||[]).flatMap((g:any)=>g.instructions)]
        .filter(i=>i.programId===tokenProgram && ['transfer','transferChecked'].includes(i.parsed?.type) &&
          i.parsed.info.destination===c.tokenAccount);
      const info=ix[0]?.parsed.info;
      const valid=ix.length===1 && delta>0n && BigInt(info.amount??info.tokenAmount.amount)===delta;
      rows.push({id:entry.signature,index,units:String(delta),at:valid?tx.blockTime*1000:0});
    }
    return {rows,cursor:c.cursor,overflow:list.length>=4};
  }
  ensure(Number(await rpc('eth_chainId'))===id);
  const start=Number(c.cursor)+1;
  const end=Math.min(start+999,Number((await rpc('eth_getBlockByNumber',['finalized',false])).number));
  ensure(Number.isSafeInteger(end) && Number.isSafeInteger(start));
  if(end<start) return {rows,cursor:c.cursor,overflow:false};
  const to='0x'+c.address.slice(2).padStart(64,'0');
  const logs=await rpc('eth_getLogs',[{address:c.token,topics:[topic,null,to],fromBlock:hex(start),toBlock:hex(end)}]);
  ensure(Array.isArray(logs));
  for(const log of logs.slice(0,3)) {
    const hash=log.transactionHash;
    ensure(/^0x[0-9a-f]{64}$/i.test(hash) && !log.removed && log.address.toLowerCase()===c.token &&
      log.topics.length===3 && log.topics[0]===topic && log.topics[2].toLowerCase()===to &&
      /^0x[0-9a-f]{64}$/i.test(log.data) && Number(log.blockNumber)>=start && Number(log.blockNumber)<=end);
    const receipt=await rpc('eth_getTransactionReceipt',[hash]);
    const block=await rpc('eth_getBlockByNumber',[log.blockNumber,false]);
    ensure(receipt.status==='0x1' && receipt.transactionHash===hash && receipt.blockHash===log.blockHash &&
      block.hash===log.blockHash && Number(block.timestamp)>0 && receipt.logs.some((l:any)=>
        l.logIndex===log.logIndex && l.address===log.address && l.data===log.data &&
        JSON.stringify(l.topics)===JSON.stringify(log.topics)));
    rows.push({id:hash,index:Number(log.logIndex),units:String(BigInt(log.data)),at:Number(block.timestamp)*1000});
  }
  return {rows,cursor:String(end),overflow:logs.length>3};
}

export function paymentUri(c:Target,cents:number) {
  const [,id,decimals]=chains[c.network as keyof typeof chains];
  ensure(Number.isSafeInteger(cents) && cents>0 && c.decimals===decimals);
  if(!id) return 'solana:'+c.address+'?amount='+(cents/100).toFixed(2)+'&spl-token='+c.token;
  return 'ethereum:'+c.token+'@'+id+'/transfer?address='+c.address+
    '&uint256='+String(BigInt(cents)*10n**BigInt(decimals-2));
}
