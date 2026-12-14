import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classify,receivers,scan,preflight} from '../src/finance/network-reader.ts';
process.env.TATUM_API_KEY='mock';
const address='0x'+'1'.repeat(40), token='0x'+'2'.repeat(40);
const sol={network:'SOLANA',address:'A'.repeat(44),token:'B'.repeat(44),tokenAccount:'C'.repeat(44),verified:true};
process.env.SURF_USDT_PILOT=JSON.stringify(['ETHEREUM','BNB','ARBITRUM'].map(network=>({network,address,token,verified:true})).concat(sol));
function mock(fn){
  global.fetch=async (url,{body})=>{
    const {method,params}=JSON.parse(body);
    return {ok:true,json:async()=>({id:1,result:fn(method,params)})};
  };
}
for(const c of receivers()){
  const unit=10n**BigInt(c.decimals);
  const payment={units:String(48n*unit),at:1000};
  test(c.network+' fixed amount and exceptions',()=>{
    const check=(r,cents=4800)=>classify(r,cents,c.decimals,900,1100);
    assert.equal(check([payment]),'verified');
    assert.equal(check([]),'awaiting');
    for(const delta of [-1n,1n]) assert.equal(check([{...payment,units:String(48n*unit+delta)}]),'review');
    assert.equal(check([{...payment,units:String(26n*unit/10n)}],100),'review');
    assert.equal(check([payment,payment]),'review');
    for(const at of [899,1101]) assert.equal(check([{...payment,at}]),'review');
  });
  if(c.network==='SOLANA') continue;
  test(c.network+' finalized receipt and wrong chain/token',async()=>{
    const id={ETHEREUM:1,BNB:56,ARBITRUM:42161}[c.network];
    const log={address:token,topics:['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',null,'0x'+address.slice(2).padStart(64,'0')],
      data:'0x'+(48n*unit).toString(16).padStart(64,'0'),blockNumber:'0x2',blockHash:'hash',transactionHash:'0x'+'4'.repeat(64),logIndex:'0x0'};
    const responses={eth_chainId:id,eth_getBlockByNumber:{hash:'hash',number:'0x2',timestamp:'0x1'},eth_getLogs:[log],
      eth_getTransactionReceipt:{status:'0x1',transactionHash:log.transactionHash,blockHash:'hash',logs:[log]}};
    mock(m=>responses[m]);
    const read=()=>scan({...c,cursor:'1'});
    assert.equal((await read()).rows[0].units,payment.units);
    responses.eth_getTransactionReceipt.status='0x0';
    await assert.rejects(read);
    responses.eth_getTransactionReceipt.status='0x1';
    log.address=address;
    await assert.rejects(read);
    responses.eth_chainId=123;
    await assert.rejects(()=>preflight(c));
  });
}
test('Solana finalized SPL credit and mint mismatch',async()=>{
  const signature='B'.repeat(88);
  const balance=amount=>({accountIndex:0,owner:sol.address,mint:sol.token,programId:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',uiTokenAmount:{amount,decimals:6}});
  const post=balance('48000000');
  const results={getGenesisHash:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',getSignaturesForAddress:[{signature}],
    getTransaction:{blockTime:1,meta:{err:null,preTokenBalances:[balance('0')],postTokenBalances:[post]},
    transaction:{signatures:[signature],message:{accountKeys:[{pubkey:sol.tokenAccount}],instructions:[
      {programId:post.programId,parsed:{type:'transfer',info:{destination:sol.tokenAccount,amount:'48000000'}}}]}}}};
  mock(m=>results[m]);
  const read=()=>scan({...sol,cursor:'old'});
  assert.equal((await read()).rows[0].units,'48000000');
  post.mint='foreign';
  await assert.rejects(read);
});
import {paymentUri} from '../src/finance/network-reader.ts';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
test('exact USDT wallet requests',()=>{
  const [eth,bnb,arb,spl]=receivers();
  for(const [c,id,units] of [[eth,1,'48000000'],[bnb,56,'48000000000000000000'],[arb,42161,'48000000']])
    assert.equal(paymentUri(c,4800),'ethereum:'+token+'@'+id+'/transfer?address='+address+'&uint256='+units);
  assert.equal(paymentUri(spl,4800),'solana:'+sol.address+'?amount=48.00&spl-token='+sol.token);
});
test('checkout hides expired addresses and warns for all networks',()=>{
  const src=readFileSync('frontend/src/pages/account-view.mjs','utf8');
  const checkout=src.slice(src.indexOf('  function checkout()'),src.indexOf("  if (page==='cards' && query.get('test')"));
  const h=(...args)=>args;
  for(const network of ['TRON','ETHEREUM','BNB','ARBITRUM','SOLANA']){
    const invoice={mode:network==='TRON'?'tron_mainnet':'network_pilot',network,totalCents:4800,state:'awaiting',address:'unique-recipient',expiresAt:new Date(Date.now()+60000).toISOString()};
    const render=()=>JSON.stringify(vm.runInNewContext(checkout+';checkout()',{invoice,invoiceId:'id',account:{catalog:[]},buy:'',query:new URLSearchParams(),clock:Date.now(),Networks:[],React:{},C:{},planFor:()=>({}),area:h,h,row:h,act:h,link:h,summary:()=>null,shop:'',currency:n=>(n/100).toFixed(2)}));
    assert.match(render(),/Send exactly 48.00 USDT/);
    assert.match(render(),/unique-recipient/);
    invoice.expiresAt=new Date(0).toISOString();
    assert.doesNotMatch(render(),/unique-recipient/);
  }
});
