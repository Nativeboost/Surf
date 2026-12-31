// Isolated contract test. No provider or live credentials.
const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { createHash,generateKeyPairSync,randomUUID,sign,verify } = require('node:crypto');
const ts = require('typescript');
const reviewer={id:1,email:'operator@example.invalid',roles:[{code:'strapi-super-admin'}]};
const otherAdmin={id:3,email:'other-admin@example.invalid',roles:[{code:'strapi-super-admin'}]};
const former={id:2,email:'support@surf.cards',roles:[{code:'surf-business-aml-reviewer-my6pqw25'}]};
const reviewerDigest=createHash('sha256').update(reviewer.email).digest('hex');
function load(name, dependencies) {
  let source = readFileSync('src/finance/'+name+'.ts','utf8');
  if(name==='manual-aml-evidence'){
    // Substitute only the pinned digest in this in-memory fixture. No production override.
    const original='9920e93a254b753e3043bdec945677517c83e5278e763b021d563660f4d1d589';
    assert.equal(source.split(original).length,2);
    source=source.replace(original,reviewerDigest);
  }
  const {outputText} = ts.transpileModule(source,{compilerOptions:{
    module: ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }});
  const api={};
  Function('exports','require','process',outputText)(api, path=>{
    if (path.startsWith('node:')) return require(path);
    return dependencies[path] ?? {};
  },{env,cwd:()=>process.cwd()});
  return api;
}
const env={SURF_BUSINESS_PILOT_SUBJECT:'surf-account-6',
  SURF_BUSINESS_PILOT_EMAIL:'pilot@example.invalid',SCORECHAIN_MODE:'off'};
const utils={errors:{ForbiddenError:Error,ValidationError:Error}};
const binding={businessKeyStatus:()=>({businessKeyBound:true}),paidKeyAllows:()=>true};
const evidence=load('manual-aml-evidence',{'./issuers/paid-key':binding,'./custody':{mainnets:{TRON:{tokens:{USDT:'test-contract'}}}}});
assert.equal(evidence.pilotReviewerEmailHash,reviewerDigest);
assert.equal(evidence.pilotReviewerId,reviewer.id);
const receiving={'./receiving-wallet':{receivingConfig:async()=>({treasury:'fixture-treasury'})}};
const invoices=load('business-invoice',{});
const manual=load('manual-aml',{'./issuers/paid-key':binding,'./business-invoice':invoices,'@strapi/utils':utils,'./manual-aml-evidence':evidence,...receiving});
const {reviewSetup,createBusinessMandate}=load('business-review-setup',{
  '@strapi/utils':utils,
  './business-invoice':invoices,
  './manual-aml':manual,
  './manual-aml-evidence':evidence,
  './issuers/paid-key':binding,
  ...receiving,
  './paid-card-policy':{issuanceConfig:()=>null,paidWebhookSecret:()=>true,topUpLimits:()=>true},
});
function app(row,order=false) {
  const slots=new Map();
  return {store:()=>({get:async({key})=>slots.get(key),set:async({key,value})=>slots.set(key,value)}),
  db:{dialect:{client:'postgres'},transaction:fn=>fn({trx:{raw:async()=>{}}}),query(name){
    if(name==='strapi::core-store')return {count:async({where})=>{
      const key=where.key.slice('core_surf-business-aml_'.length);
      assert.match(key,/^((pilot-enrollment|payer)-v1-surf-account-6|signing-(access|rotation|activated)-v1-live-[0-9a-f]{32})$/);
      assert.deepEqual(where,{key:'core_surf-business-aml_'+key,environment:null,tag:null});
      return slots.get(key)==null ? 0 : 1;
    }};
    if(name==='api::live-deposit.live-deposit')return {findOne:async()=>order};
    if(name==='api::flex-pilot-card.flex-pilot-card')return {count:async()=>0};
    assert.equal(name,'admin::user');
    return {findOne:async ({where})=>{
      assert.deepEqual(where,{id:reviewer.id,isActive:true,blocked:false});
      return row;
    }};
  }}};
}
const owner=createHash('sha256').update('surf-account-6\npilot@example.invalid').digest('hex');
function prove({privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),id=reviewer.id,subject=owner) {
  const spki=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const proof=sign('sha256',Buffer.from(JSON.stringify([evidence.pilotScope,subject,id,spki])),
    {key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
  return {spki,proof};
}
test('a single signed review enrolls the device but cannot unlock payment without an independent matching pin',async()=>{
  const buyer={subject:env.SURF_BUSINESS_PILOT_SUBJECT,email:env.SURF_BUSINESS_PILOT_EMAIL};
  const wallet='fixture-treasury';
  for (const decision of ['hold','pass']) {
    const actor={...reviewer};
    const db=app(actor);
    const key=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
    const grant=prove(key);
    const {intake}=await reviewSetup(db,actor);
    assert.equal(intake.facts.treasury,wallet);
    assert.equal(intake.facts.owner,owner);
    assert.equal(intake.facts.stage,'payer');
    assert.equal(intake.facts.units,'5000000');
    assert.equal(intake.scope,evidence.scopeOf(intake.facts));
    assert.equal((await reviewSetup(db,otherAdmin)).intake,undefined);
    const signed=(at=Date.now(),scope=intake.scope)=>{
      const fields={scope,at,decision,sanctions:'b'.repeat(64),source:'c'.repeat(64),assessment:'d'.repeat(64)};
      const signature=sign('sha256',Buffer.from(JSON.stringify([evidence.manualProvider,...Object.values(fields)])),
        {key:key.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
      return {...fields,signature};
    };
    const report=signed();
    const payload={...grant,report};
    const admit=(to=wallet)=>manual.manualAdmission(db,buyer,to);
    await assert.rejects(createBusinessMandate(db,otherAdmin,payload));
    await assert.rejects(createBusinessMandate(app(reviewer,true),actor,payload));
    for (const bad of [
      {...payload,privateKey:'forbidden'}, {...prove(),report},
      {...grant,report:signed(Date.now()+3600000)}, {...grant,report:signed(Date.now()-86400001)},
      {...grant,report:signed(Date.now(),'f'.repeat(64))},
      {...grant,report:{...report,assessment:report.source}},
      {...grant,report:{...report,decision:decision==='pass'?'hold':'pass'}},
    ]) await assert.rejects(createBusinessMandate(db,actor,bad));
    assert.equal((await reviewSetup(db,otherAdmin)).proposal,undefined);
    assert.equal(await manual.payerReview(db,buyer.subject),undefined);
    const proposal=await createBusinessMandate(db,actor,payload);
    assert.deepEqual(proposal,{pilot:evidence.pilotScope,reviewer:reviewer.id,owner,...grant});
    const staged=await reviewSetup(db,otherAdmin);
    assert.equal(staged.awaitingBinding,true);
    assert.equal(staged.checks.enrolled,false);
    assert.ok(!JSON.stringify(staged).includes(report.signature));
    assert.equal((await reviewSetup(db,actor)).intake,undefined);
    await assert.rejects(createBusinessMandate(db,actor,payload));
    assert.equal(await admit(),null);
    env.SURF_BUSINESS_AML_MANDATE=JSON.stringify({...proposal,...prove()});
    assert.equal((await reviewSetup(db,actor)).conflict,true);
    assert.equal(await admit(),null);
    env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(proposal);
    assert.equal((await reviewSetup(db,actor)).device.spki,grant.spki);
    assert.equal((await reviewSetup(db,otherAdmin)).device,undefined);
    assert.equal(await admit('other-treasury'),null);
    assert.equal(await manual.manualAdmission(db,{...buyer,subject:'surf-account-1'},wallet),null);
    assert.deepEqual(await admit(),decision==='pass'?report:null);
    actor.roles=[];
    assert.equal(await admit(),null);
    delete env.SURF_BUSINESS_AML_MANDATE;
    assert.equal(await admit(),null);
    assert.deepEqual(await manual.payerReview(db,buyer.subject),report);
  }
});
test('only the pinned operator can propose a key. Registration is not payment approval',async()=>{
  const db=app(reviewer);
  const key=prove();
  const first=await reviewSetup(db,reviewer);
  assert.equal(first.enrollmentOwner,owner);
  assert.equal(first.checks.enrolled,false);
  assert.equal(first.checks.issue,false);
  assert.deepEqual(Object.keys(await reviewSetup(db,otherAdmin)),['checks']);
  assert.equal(manual.pilotReviewer(reviewer),true);
  assert.equal(manual.pilotReviewer({...reviewer,email:' OPERATOR@EXAMPLE.INVALID '}),true);
  for(const actor of [former,otherAdmin,{...reviewer,id:otherAdmin.id},
      {...reviewer,email:otherAdmin.email},{...reviewer,email:env.SURF_BUSINESS_PILOT_EMAIL},
      {...reviewer,roles:[]},{...reviewer,roles:[...reviewer.roles,...former.roles]}]){
    assert.equal(manual.pilotReviewer(actor),false);
    await assert.rejects(createBusinessMandate(db,actor,key));
  }
  await assert.rejects(createBusinessMandate(app(null),reviewer,key));
  await assert.rejects(createBusinessMandate(app(reviewer,true),reviewer,key));
  await assert.rejects(createBusinessMandate(db,reviewer,{...key,reviewer:reviewer.id}));
  await assert.rejects(createBusinessMandate(db,reviewer,{...key,proof:prove().proof}));
  const proposed=await createBusinessMandate(db,reviewer,key);
  assert.deepEqual(proposed,{owner,reviewer:reviewer.id,pilot:evidence.pilotScope,...key});
  assert.deepEqual(await createBusinessMandate(db,reviewer,key),proposed);
  await assert.rejects(createBusinessMandate(db,reviewer,prove()));
  assert.equal(evidence.mandate(),null);
  assert.equal(await manual.payerReview(db,'surf-account-6'),undefined);
  assert.deepEqual((await reviewSetup(db,otherAdmin)).proposal,proposed);
  assert.equal((await reviewSetup(db,reviewer)).signer,undefined);
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(proposed);
  const enrolled=await reviewSetup(db,reviewer);
  assert.ok(enrolled.checks.enrolled);
  assert.ok(enrolled.signer.includes(key.spki));
  assert.ok(enrolled.signer.includes(owner));
  assert.ok(!enrolled.signer.includes(env.SURF_BUSINESS_PILOT_EMAIL));
  assert.equal((await reviewSetup(db,otherAdmin)).signer,undefined);
  await assert.rejects(createBusinessMandate(db,reviewer,key));
  env.SURF_BUSINESS_AML_MANDATE='{';
  assert.equal((await reviewSetup(db,reviewer)).conflict,true);
  await assert.rejects(createBusinessMandate(app(reviewer),reviewer,key));
  delete env.SURF_BUSINESS_AML_MANDATE;
});
test('the pinned operator cannot also be the buyer, even with a valid proof for the same account',async()=>{
  const db=app(reviewer);
  const customer=env.SURF_BUSINESS_PILOT_EMAIL;
  const self=invoices.buyerDigest({subject:env.SURF_BUSINESS_PILOT_SUBJECT,email:reviewer.email});
  const proof=prove(undefined,reviewer.id,self);
  env.SURF_BUSINESS_PILOT_EMAIL=reviewer.email;
  try {
    assert.equal(evidence.readMandate({...proof,owner:self,reviewer:reviewer.id,pilot:evidence.pilotScope}),null);
    const state=await reviewSetup(db,reviewer);
    assert.equal(state.checks.pinned,false);
    assert.equal(state.enrollmentOwner,undefined);
    await assert.rejects(createBusinessMandate(db,reviewer,proof));
  } finally {env.SURF_BUSINESS_PILOT_EMAIL=customer;}
});
test('a valid proof for the former account cannot migrate, unlock or replace an existing registration',async()=>{
  const db=app(reviewer);
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const proof=prove(pair,former.id);
  const prior={owner,reviewer:former.id,pilot:evidence.pilotScope,...proof};
  assert.ok(verify('sha256',Buffer.from(JSON.stringify([prior.pilot,owner,former.id,prior.spki])),
    {key:pair.publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(prior.proof,'base64')));
  assert.equal(evidence.readMandate(prior),null);
  assert.equal(evidence.readMandate({...prior,reviewer:reviewer.id}),null);
  await assert.rejects(createBusinessMandate(db,reviewer,proof));
  await assert.rejects(createBusinessMandate(db,former,proof));
  const key='pilot-enrollment-v1-surf-account-6';
  await db.store().set({key,value:prior});
  for(const config of [undefined,prior]){
    if(config)env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(config);
    try {
      const status=await reviewSetup(db,reviewer);
      assert.equal(status.conflict,true);
      assert.equal(status.checks.enrolled,false);
      assert.equal(status.device,undefined);
      assert.equal(status.proposal,undefined);
      await assert.rejects(createBusinessMandate(db,reviewer,prove(pair)));
      assert.deepEqual(await db.store().get({key}),prior);
    } finally {delete env.SURF_BUSINESS_AML_MANDATE;}
  }
});

test('an unconfirmed, unreadable or duplicate enrollment cannot be announced or overwritten',async()=>{
  const db=app(reviewer);
  const query=db.db.query;
  const store=db.store;
  db.store=()=>({...store(),set:async()=>{}});
  await assert.rejects(createBusinessMandate(db,reviewer,prove()));
  db.store=store;
  db.db.query=name=>name==='strapi::core-store' ? {count:async()=>1} : query(name);
  assert.equal((await reviewSetup(db,otherAdmin)).conflict,true);
  await assert.rejects(createBusinessMandate(db,reviewer,prove()));
  db.db.query=query;
  const proof=prove();
  await createBusinessMandate(db,reviewer,proof);
  db.db.query=name=>name==='strapi::core-store' ? {count:async()=>2} : query(name);
  for(const actor of [reviewer,otherAdmin]){
    const status=await reviewSetup(db,actor);
    assert.equal(status.conflict,true);
    assert.equal(status.proposal,undefined);
    assert.equal(status.checks.enrolled,false);
  }
  await assert.rejects(createBusinessMandate(db,reviewer,proof));
});

test('policy and pilot scopes are explicit, distinct, and reject mixed data',()=>{
  const {spki,proof}=prove();
  const pilot={owner,reviewer:reviewer.id,spki,proof,pilot:evidence.pilotScope};
  const policy='a'.repeat(64);
  const original={owner,reviewer:reviewer.id,spki,policy};
  const legacy=evidence.admissionFacts(evidence.readMandate(original),'test');
  assert.equal(JSON.stringify(legacy),JSON.stringify({provider:'manual_business_v1',stage:'payer',owner,policy,reviewer:reviewer.id,
    product:'apple-google-pay',quantity:1,network:'TRON-mainnet',contract:'test-contract',units:'5000000',treasury:'test'}));
  const scoped=evidence.admissionFacts(evidence.readMandate(pilot),'test');
  assert.ok(!('policy' in scoped));
  assert.notEqual(evidence.scopeOf(scoped),evidence.scopeOf(legacy));
  for(const bad of [{...pilot,policy},{...pilot,owner:policy},{...pilot,reviewer:former.id},{...pilot,proof:prove().proof},
    {...pilot,pilot:'other'},{...pilot,spki:prove().spki},{owner,reviewer:reviewer.id,spki}])assert.equal(evidence.readMandate(bad),null);
});
function matches(row,where={}) {
  return Object.entries(where).every(([key,value])=>{
    if(key==='$or')return value.some(clause=>matches(row,clause));
    if(key==='$and')return value.every(clause=>matches(row,clause));
    const actual=row[key];
    if(value instanceof Date)return +actual===+value;
    if(value==null)return actual==null;
    if(typeof value!=='object')return actual===value;
    return Object.entries(value).every(([op,arg])=>{
      if(op==='$in')return arg.includes(actual);
      if(op==='$null')return (actual==null)===arg;
      if(op==='$lte')return actual!=null && actual<=arg;
      if(op==='$ne')return actual!==arg;
      assert.fail('Unsupported query operator '+op);
    });
  });
}

function checkoutFixture() {
  const buyer={subject:'surf-account-6',email:'pilot@example.invalid'};
  const terms={slug:'apple-google-pay',quantity:1,quotedCents:500};
  const cfg={maxFeeCents:1000};
  const policy={issuanceConfig:()=>cfg,paidWebhookSecret:()=>true,topUpLimits:()=>true,
    businessProduct:terms.slug,paidCheckout:'paid_izipay',paidTopUp:'izipay_topup',
    pilotProduct:()=>terms.slug,paidCheckoutConfig:()=>null,pilotIssueCents:500,hasManagedIntake:k=>k==='paid_izipay',
    businessSubsidyLimit:()=>500,businessRetailBps:350,liveOrders:'api::live-deposit.live-deposit'};
  const clock={xpub:'fixture',treasury:'fixture-treasury'};
  const offer={issueCents:900,bps:200};
  const state={rows:[],events:[],history:{},quote:offer,checks:0,claim:null,allowLease:true,senderChecks:0,
    get row(){return this.rows.at(-1);},
    set row(value){this.rows[this.rows.length-1]=value;}};
  const transferKey=(id,index)=>'tron-mainnet:'+id+':'+index;
  const actor={...reviewer};
  const modules={'@strapi/utils':utils,'./business-invoice':invoices,
    './issuers/paid-key':binding,'./manual-aml-evidence':evidence,'./paid-card-policy':policy,
    './receiving-wallet':{receivingConfig:async()=>clock,
      walletStatus:async()=>({configured:true,verified:true,feeLimit:100,treasury:clock.treasury})},
    './customer-ledger':{assertLedgerReady:async()=>true,receiptLedgerReady:async()=>true},
    './amlbot':{retiredBusinessProvider:'amlbot_business_v1'},
    '../customer/pilot-mail':{cardMailReady:async()=>true},
    './top-up-settings':{listTopUpTariffs:async()=>[{purpose:'apple_google_top_up_v1',retailBps:350}]},
    './issuers/izipay':{izipayPaidCard:()=>({businessOffer:async()=>state.quote})},
    './nile':{addressHex:address=>(address===clock.treasury?'2':'3').repeat(40)},
    './tron-mainnet':{checkMainnetReader:async()=>{},request:async(path,body)=>{
      state.resourceReads=(state.resourceReads??0)+1;
      state.resourcePath=path;
      state.resourceBody=body;
      return state.resources ?? {address:body.address,balance:100};
    },transferHistory:async(address,at)=>{
      state.checks++;assert.match(address,/^fixture-1\d$/);assert.equal(at,0);
      return {overflow:false,ids:new Set(state.history[address])};
    },mainnetTransfers:async address=>{
      assert.ok(state.rows.some(row=>row.address===address));
      if(state.networkError)throw Error('offline');
      return {overflow:false,transfers:address===state.transferAddress?[state.transfer]:[]};
    },checkTatumSender:async from=>{
      assert.equal(from,state.transfer.from);state.senderChecks++;
      return state.senderStatus ?? 'not_listed';
    }},
    './tron-public-address':{deriveTronAddress:async(key,i)=>({address:key+'-'+i})},
    './customer-invoice':{invoiceQr:addr=>'testQR-'+addr},
    './payment-events':{recordEvent:async()=>{},transferClaims:'claims',transferKey,txHash:/^[a-f0-9]{64}$/,events:'events',
      transition:async(app,id,event,{where,data},details,claim)=>{
        const row=state.rows.find(item=>item.id===id);
        if(!row || !matches(row,where))return {count:0};
        if(claim) {
          assert.equal(state.claim,null);
          state.claim={orderReference:claim.reference,orderSlot:claim.reference+':'+claim.kind,
            transferKey:transferKey(claim.id,claim.index)};
        }
        Object.assign(row,data);
        const {reference,paymentState,txId,transferIndex,receivedUnits,receivedAt}=row;
        state.events.push({documentId:randomUUID().replaceAll('-',''),reference,eventKind:event,createdAt:new Date().toISOString(),
          details:{paymentState,txId,transferIndex,receivedUnits,receivedAt:receivedAt?.toISOString(),...details}});
        return {count:1};
      }},
    './scorechain':{scorechainPolicy:()=>({state:'off'})}};
  modules['./custody']={mainnets:{TRON:{tokens:{USDT:'test-contract'}}}};
  modules['./manual-topup-evidence']=load('manual-topup-evidence',modules);
  const review=modules['./manual-aml']=load('manual-aml',modules);
  modules['./manual-topup']=load('manual-topup',modules);
  modules['./live-card-topup']={};
  const deposit=load('live-deposit',modules);
  modules['./business-collection-status']=load('business-collection-status',modules);
  const setup=load('business-review-setup',{...modules,'./live-deposit':deposit});
  const db=app(actor);
  const query=db.db.query;
  db.config={get:()=>['isolated-fixture']};
  const findMany=async({orderBy,where,limit})=>{
    const rows=state.rows.filter(row=>matches(row,where));
    if(orderBy?.id==='desc')rows.sort((a,b)=>b.id-a.id);
    if(orderBy?.addressIndex==='desc')rows.sort((a,b)=>b.addressIndex-a.addressIndex);
    return rows.slice(0,limit).map(row=>({...row}));
  };
  db.db.query=name=>{
    if(name===policy.liveOrders)return {
      findMany,
      findOne:async params=>(await findMany(params))[0] ?? (params.orderBy?.addressIndex ? {addressIndex:9} : null),
      create:async({data})=>{
        assert.ok(!state.rows.some(row=>row.reference===data.reference || row.address===data.address ||
          row.addressIndex===data.addressIndex || row.openOrderKey===data.openOrderKey));
        assert.equal(data.paymentState,'allocating');
        assert.equal(data.amlStatus,'required');
        state.rows.push({...data,id:91+state.rows.length});
        return {...state.row};
      },
      updateMany:async({where,data})=>{
        if(!state.allowLease)return {count:0};
        const rows=state.rows.filter(row=>matches(row,where));
        rows.forEach(row=>Object.assign(row,data));
        return {count:rows.length};
      },
    };
    if(name==='events'||name==='claims'){
      const rows=name==='events'?state.events:[state.claim,...(state.extraClaims??[])].filter(Boolean);
      return {
        count:async({where})=>rows.filter(r=>matches(r,where)).length,
        findOne:async({where})=>rows.find(row=>matches(row,where))??null,
        findMany:async({where,limit,select})=>rows.filter(row=>matches(row,where)).slice(0,limit)
          .map(row=>select?Object.fromEntries(select.map(key=>[key,row[key]])):row),
      };
    }
    if(name==='api::card-product.card-product')return {findOne:async()=>({name:'Business',priceUsd:99})};
    if(name==='api::flex-pilot-card.flex-pilot-card')return {count:async()=>0,findOne:async()=>null};
    if(name==='api::nile-receiver.nile-receiver'||name==='api::treasury-wallet.treasury-wallet')
      return {count:async()=>0,findOne:async()=>({id:1})};
    return query(name);
  };
  const make=(actor=reviewer,input=terms)=>setup.issueBusinessInvoice(db,actor,input);
  const pay=(user=buyer,params=terms)=>deposit.createLiveDeposit(db,user,{...params,nonce:'b'.repeat(32)});
  const view=user=>deposit.liveInvoice(db,user??buyer,state.row.reference);
  const expire=async()=>{
    const row=state.row;
    assert.equal(row.paymentState,'awaiting');
    row.openedAt=new Date(Date.now()-46*60_000);
    row.expiresAt=new Date(+row.openedAt+30*60_000);
    await deposit.checkLiveDeposit(db,{...row});
    assert.equal(row.paymentState,'expired');
    assert.equal(row.openOrderKey,null);
    return row;
  };
  const observe=async(row=state.row)=>{
    state.transferAddress=row.address;
    state.transfer={id:row.id.toString(16).padStart(64,'a'),index:3,units:5000000n,from:'1'.repeat(40),at:Date.now()};
    await deposit.checkLiveDeposit(db,{...row});
  };
  const pin=async(pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'}))=>{
    const grant=await setup.createBusinessMandate(db,reviewer,prove(pair));
    env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(grant);
    return {pair,grant};
  };
  // Restore the precise legacy state of an invoice opened before enrollment
  // became mandatory. Never remove a real grant or change a signed decision.
  const legacy=async()=>{
    delete env.SURF_BUSINESS_AML_MANDATE;
    await db.store().set({key:'pilot-enrollment-v1-'+buyer.subject,value:null});
  };
  return {db,actor,review,buyer,deposit,setup,modules,terms,clock,offer,state,make,pay,view,expire,observe,pin,legacy};
}

function withPilot(title,run){
  test(title,async()=>{
    env.SURF_IZIPAY_BUSINESS_KEY_PIN='v1:fixture:'+owner;
    env.TATUM_API_KEY='isolated-fixture';
    try {await run(checkoutFixture());}
    finally {
      delete env.SURF_BUSINESS_AML_MANDATE;
      delete env.SURF_IZIPAY_BUSINESS_KEY_PIN;
      delete env.TATUM_API_KEY;
      delete env.SURF_BUSINESS_DIRECT_ISSUE;
    }
  });
}

function signedReport(pair,scope,decision='pass',assessment='d',at=Date.now(),domain=evidence.manualProvider){
  const fields={scope,at,decision,sanctions:'b'.repeat(64),source:'c'.repeat(64),assessment:assessment.repeat(64)};
  const signature=sign('sha256',Buffer.from(JSON.stringify([domain,...Object.values(fields)])),
    {key:pair.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
  return {...fields,signature};
}

withPilot('only the exact staffed reservation and fresh issuer terms allow the customer to open payment',
  async({db,actor,review,buyer,deposit,setup,terms,clock,offer,state,make,pay,view,pin})=>{
  assert.equal((await setup.reviewSetup(db,reviewer)).canReserve,true);
  assert.equal((await setup.reviewSetup(db,otherAdmin)).canReserve,undefined);
  await assert.rejects(setup.reviewSetup(db,former));
  for(const unauthorised of [former,otherAdmin,{...reviewer,email:otherAdmin.email},
      {...reviewer,id:otherAdmin.id},{...reviewer,roles:[]}])await assert.rejects(make(unauthorised));
  for(const change of [{quantity:2},{quotedCents:1},{slug:'virtual-card'},{subject:buyer.subject},{address:'fake'}])
    await assert.rejects(make(reviewer,{...terms,...change}));
  await assert.rejects(pay());
  state.quote=null;
  await assert.rejects(make());
  state.quote=offer;
  state.history['fixture-10']=['used'];
  await assert.rejects(make());
  assert.equal(await invoices.reservedInvoice(db),null);
  state.history={};
  const summary=await make();
  assert.match(summary.reference,/^live-[0-9a-f]{32}$/);
  assert.deepEqual(summary,{reference:summary.reference,network:'TRON',asset:'USDT',amountCents:500});
  assert.deepEqual(await make(),summary);
  assert.equal(state.checks,2);
  const stored=await invoices.reservedInvoice(db);
  assert.equal(stored.owner,owner);
  assert.equal(stored.operator,reviewer.id);
  assert.equal(stored.addressIndex,10);
  assert.equal(stored.destinationHash,invoices.digest('fixture-10'));
  assert.ok(!JSON.stringify(stored).includes('fixture-10'));
  assert.equal((await setup.reviewSetup(db,reviewer)).canOpen,undefined);
  assert.equal((await setup.reviewSetup(db,reviewer)).enrollmentOwner,owner);
  assert.equal(await deposit.businessPilotPrice(db,buyer),null);
  await assert.rejects(pay());
  await assert.rejects(make(reviewer,{...terms,reference:summary.reference}));
  const {grant}=await pin();
  const operator=await setup.reviewSetup(db,reviewer);
  assert.equal(operator.issuerTopUpBps,200);
  assert.equal(operator.canOpen,true);
  assert.equal(operator.registration.role,'operator_reviewer');
  assert.equal(operator.device.spki,grant.spki);
  assert.equal((await setup.reviewSetup(db,otherAdmin)).canOpen,undefined);
  await assert.rejects(make(otherAdmin,{...terms,reference:summary.reference}));
  await assert.rejects(setup.reviewSetup(db,buyer));
  await assert.rejects(make(buyer,{...terms,reference:summary.reference}));
  const pending=await setup.reviewSetup(db,otherAdmin);
  assert.equal(pending.registration.role,'operator');
  assert.deepEqual(pending.invoice,summary);
  assert.equal(pending.signer,undefined);
  assert.equal(pending.device,undefined);
  assert.equal(pending.enrollmentOwner,undefined);
  assert.equal((await review.customerReview(db,{...buyer,email:'other@example.invalid'}))?.reference,undefined);
  await assert.rejects(pay({...buyer,email:'other@example.invalid'}));
  await assert.rejects(pay({...buyer,subject:'surf-account-7'}));
  await assert.rejects(pay(buyer,{...terms,quotedCents:499}));
  await assert.rejects(make(reviewer,{...terms,reference:'live-'+'0'.repeat(32)}));
  await assert.rejects(make({...reviewer,email:otherAdmin.email},{...terms,reference:summary.reference}));
  await assert.rejects(make(former,{...terms,reference:summary.reference}));
  actor.roles=[];
  assert.equal((await setup.reviewSetup(db,reviewer)).canOpen,undefined);
  await assert.rejects(pay());
  actor.roles=reviewer.roles;
  clock.xpub='changed';
  await assert.rejects(pay());
  clock.xpub='fixture';
  state.quote={...offer,issueCents:901};
  await assert.rejects(pay());
  state.quote=null;
  await assert.rejects(pay());
  state.quote=offer;
  env.SURF_BUSINESS_AML_MANDATE='{';
  await assert.rejects(pay());
  delete env.SURF_BUSINESS_AML_MANDATE;
  await assert.rejects(pay());
  assert.equal(state.row,undefined);
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(grant);
  assert.equal(await deposit.businessPilotPrice(db,buyer),5);
  state.allowLease=false;
  assert.deepEqual(await pay(),{reference:summary.reference});
  assert.deepEqual(await pay(),{reference:summary.reference});
  assert.equal(state.row.address,'fixture-10');
  assert.equal(state.row.paymentState,'allocating');
  assert.equal(state.row.amlProvider,evidence.manualProvider);
  assert.equal(state.row.amlStatus,'required');
  assert.deepEqual(state.row.amlDetails,{manual:{intake:'reserved_tron_5_v1'}});
  assert.equal(state.row.issuerState,'not_requested');
  assert.equal(state.row.expiresAt-state.row.openedAt,1800000);
  assert.equal(state.row.surfSubsidyCents,400);
  assert.equal((await view()).address,null);
  state.allowLease=true;
  await deposit.checkLiveDeposit(db,{...state.row});
  const ready=await view();
  assert.equal(ready.state,'awaiting');
  assert.equal(ready.address,'fixture-10');
  assert.equal(ready.qr,'testQR-fixture-10');
  assert.equal(await view({...buyer,subject:'surf-account-7'}),null);
  assert.ok(!(await view({...buyer,email:'other@example.invalid'}))?.qr);
  const row=state.row;
  for(const change of [{address:'changed'},{addressIndex:11},{totalCents:501},{treasuryAddress:'other'},
    {paymentReviewReason:'receipt_conflict'},{amlDetails:{manual:{}}},{expiresAt:new Date(Date.now()-1)}]){
    state.row={...row,...change};
    const hidden=await view();
    assert.equal(hidden.address,null);
    assert.equal(hidden.qr,undefined);
  }
  state.row=row;
  actor.roles=[];
  assert.equal((await view()).address,null);
  assert.equal(evidence.manualCleared(row),false);
});

withPilot('signing access incidents preserve the registration, receipt, deadlines and decision requirements',
  async({make,pin,pay,observe,db,setup,review,state,actor})=>{
  const {reference}=await make();
  const {grant,pair}=await pin();
  const keyId=invoices.digest(grant.spki).slice(0,16);
  const input={reference,keyId};
  const request=(body=input,who=reviewer)=>setup.requestSigningRecovery(db,who,body);
  await assert.rejects(request());
  await pay();
  await assert.rejects(request());
  await observe();
  const before=JSON.stringify([state.rows,state.claim,state.events,env.SURF_BUSINESS_AML_MANDATE]);
  for (const who of [otherAdmin,former,{...reviewer,roles:[]}]) await assert.rejects(request(input,who));
  actor.roles=[];
  await assert.rejects(request());
  actor.roles=reviewer.roles;
  for (const bad of [null,{},[],{...input,reference:'live-'+'e'.repeat(32)},
    {...input,keyId:'bad'},{...input,password:'reject'},{...input,decision:'pass'},{...input,...prove()}])
    await assert.rejects(request(bad));
  const current=env.SURF_BUSINESS_AML_MANDATE;
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify({...grant,...prove()});
  await assert.rejects(request());
  env.SURF_BUSINESS_AML_MANDATE=current;
  assert.equal((await setup.reviewSetup(db,reviewer)).signingIncident,undefined);
  const record=await request();
  assert.match(record.id,/^KR-[0-9A-F]{24}$/);
  assert.ok(Number.isFinite(Date.parse(record.openedAt)));
  assert.deepEqual(Object.keys(record).sort(),['id','keyId','openedAt','reference']);
  assert.deepEqual(await request(),record);
  assert.deepEqual((await setup.reviewSetup(db,otherAdmin)).signingIncident,record);
  const restored=await setup.reviewSetup(db,reviewer);
  assert.deepEqual(restored.signingIncident,record);
  assert.deepEqual(restored.proposal,grant);
  assert.equal(restored.payment.state,'aml_pending');
  assert.equal(await review.payerReview(db,'surf-account-6'),undefined);
  assert.equal(evidence.manualCleared(state.row),false);
  assert.equal(JSON.stringify([state.rows,state.claim,state.events,env.SURF_BUSINESS_AML_MANDATE]),before);
  const stage=await review.businessReview(db,reviewer);
  assert.equal(stage.state,'payer');
  await assert.rejects(setup.createBusinessMandate(db,reviewer,prove()));
  await assert.rejects(review.submitBusinessReview(db,reviewer,record));
  await review.submitBusinessReview(db,reviewer,signedReport(pair,stage.scope,'hold'));
  await assert.rejects(request());
  assert.equal((await review.businessReview(db,reviewer)).state,'hold');
});

function replacement(grant,reference,incidentId){
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const {spki,proof}=prove(pair);
  const message=['surf-business-reviewer-rotation-v1',owner,reference,incidentId,grant.spki,spki];
  const rotationProof=sign('sha256',Buffer.from(JSON.stringify(message)),
    {key:pair.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
  const prepare={reference,incidentId,action:'prepare',spki,proof,rotationProof};
  return {pair,prepare,activate:{action:'activate',reference,incidentId,spki}};
}

withPilot('an unpaid, unbound, unauthenticated or mismatched request cannot change a signing key',
  async({make,pin,pay,observe,db,setup,state,actor})=>{
  const {reference}=await make();
  const {grant}=await pin();
  const request=(body,who=reviewer)=>setup.rotateSigningKey(db,who,body);
  const fake=replacement(grant,reference,'KR-'+'4'.repeat(24));
  await pay();
  await assert.rejects(request(fake.prepare));
  await observe();
  await assert.rejects(request(fake.prepare));
  const record=await setup.requestSigningRecovery(db,reviewer,{reference,keyId:invoices.digest(grant.spki).slice(0,16)});
  const {prepare,activate}=replacement(grant,reference,record.id);
  for(const who of [otherAdmin,former,{...reviewer,roles:[]}])await assert.rejects(request(prepare,who));
  actor.roles=[];
  await assert.rejects(request(prepare));
  actor.roles=reviewer.roles;
  for (const bad of [null,{},[],activate,{...prepare,reference:'live-'+'e'.repeat(32)},
    {...prepare,incidentId:fake.prepare.incidentId},{...fake.prepare,incidentId:record.id},
    {...prepare,rotationProof:prepare.proof},{...prepare,...prove()},{...prepare,password:'reject'},
    {...prepare,decision:'pass'},{...prepare,proof:grant.proof},{...prepare,spki:grant.spki},
    {...prepare,action:'activate'}]) await assert.rejects(request(bad));
  for (const patch of [{receivedUnits:'1'},{receivedAt:new Date(+state.row.receivedAt+1)},
    {refundTxId:'refund'},{issuerAttemptAt:new Date()},{additionalPaymentReview:true},
    {paymentState:'review'},{amlStatus:'review'},{sweepState:'waiting_gas'}]){
    const current=state.row;
    state.row={...current,...patch};
    await assert.rejects(request(prepare));
    state.row=current;
  }
  const q=db.db.query;
  db.db.query=name=>name==='strapi::core-store' ? {count:async args=>
    args.where.key.includes('_payer-v1-')?1:q(name).count(args)}:q(name);
  await assert.rejects(request(prepare));
  db.db.query=q;
  const panel=await setup.reviewSetup(db,reviewer);
  assert.equal(panel.canRotate,true);
  assert.equal(panel.rotation,undefined);
  assert.deepEqual(panel.proposal,grant);
});

withPilot('rotation requires the independent pin, preserves the paid receipt and still needs two decisions',
  async({make,pin,pay,observe,db,setup,review,state})=>{
  const {reference}=await make();
  const {grant,pair:old}=await pin();
  await pay();
  await observe();
  const before=JSON.stringify([state.rows,state.claim,state.events]);
  const snap=()=>setup.reviewSetup(db,reviewer);
  const inspect=()=>review.businessReview(db,reviewer);
  const submit=report=>review.submitBusinessReview(db,reviewer,report);
  const rotate=(body,who=reviewer)=>setup.rotateSigningKey(db,who,body);
  const record=await setup.requestSigningRecovery(db,reviewer,{reference,keyId:invoices.digest(grant.spki).slice(0,16)});
  const {pair,prepare,activate}=replacement(grant,reference,record.id);
  const pending=await rotate(prepare);
  assert.equal(pending.ready,false);
  assert.deepEqual(await rotate(prepare),pending);
  assert.deepEqual((await snap()).rotation,pending);
  assert.equal((await setup.reviewSetup(db,otherAdmin)).rotation,undefined);
  await assert.rejects(rotate(replacement(grant,reference,record.id).prepare));
  await assert.rejects(rotate(activate));
  const payer=await inspect();
  await assert.rejects(submit(signedReport(pair,payer.scope)));
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify({...grant,...prove()});
  assert.equal((await snap()).conflict,true);
  await assert.rejects(rotate(activate));
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(pending.replacement);
  const ready=await snap();
  assert.equal(ready.rotation.ready,true);
  assert.equal(ready.checks.enrolled,false);
  assert.equal(ready.device,undefined);
  assert.equal((await inspect()).state,'hold');
  await assert.rejects(rotate(activate,otherAdmin));
  await assert.rejects(rotate({...activate,spki:prove().spki}));
  const result=await rotate(activate);
  assert.equal(result.activated,true);
  assert.equal(result.keyId,pending.keyId);
  await assert.rejects(rotate(activate));
  const panel=await snap();
  assert.equal(panel.checks.enrolled,true);
  assert.equal(panel.rotation,undefined);
  assert.equal(panel.registration.keyId,pending.keyId);
  assert.equal(panel.signingIncident.id,record.id);
  assert.deepEqual(panel.proposal,pending.replacement);
  const history=await db.store().get({key:'signing-rotation-v1-'+reference});
  assert.deepEqual(history.previous,grant);
  assert.deepEqual(history.replacement,pending.replacement);
  assert.equal(JSON.stringify([state.rows,state.claim,state.events]),before);
  assert.equal(await review.payerReview(db,'surf-account-6'),undefined);
  assert.equal(evidence.manualCleared(state.row),false);
  assert.equal((await inspect()).state,'payer');
  await assert.rejects(submit(signedReport(old,payer.scope)));
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(grant);
  assert.equal((await snap()).conflict,true);
  await assert.rejects(submit(signedReport(old,payer.scope)));
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(pending.replacement);
  await submit(signedReport(pair,payer.scope));
  const transfer=await inspect();
  assert.equal(transfer.state,'transfer');
  assert.equal(evidence.manualCleared(state.row),false);
  await assert.rejects(submit(signedReport(old,transfer.scope,'pass','e')));
  await submit(signedReport(pair,transfer.scope,'pass','e'));
  assert.equal(evidence.manualCleared(state.row),true);
  assert.equal(state.row.issuerState,'not_requested');
});

for(const decision of ['pass','hold'])withPilot('a prepared key cannot supersede a signed '+decision,
  async({make,pin,pay,observe,db,setup,review})=>{
  const {reference}=await make();
  const {grant,pair}=await pin();
  await pay();
  await observe();
  const record=await setup.requestSigningRecovery(db,reviewer,{reference,keyId:invoices.digest(grant.spki).slice(0,16)});
  const {prepare,activate}=replacement(grant,reference,record.id);
  const pending=await setup.rotateSigningKey(db,reviewer,prepare);
  const payer=await review.businessReview(db,reviewer);
  const signed=signedReport(pair,payer.scope,decision);
  await review.submitBusinessReview(db,reviewer,signed);
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(pending.replacement);
  await assert.rejects(setup.rotateSigningKey(db,reviewer,activate));
  assert.deepEqual(await review.payerReview(db,'surf-account-6'),signed);
  assert.deepEqual(await db.store().get({key:'pilot-enrollment-v1-surf-account-6'}),grant);
});

withPilot('returning after expiry opens one new held invoice and keeps the old address private',
  async({make,pay,expire,view,deposit,db,buyer,state,observe,setup,review,pin})=>{
  await make();
  await pin();
  const first=await pay();
  state.row.expiresAt=new Date(Date.now()-60_000);
  state.row.openedAt=new Date(+state.row.expiresAt-30*60_000);
  await deposit.checkLiveDeposit(db,{...state.row});
  assert.equal((await view()).state,'checking');
  assert.deepEqual(await pay(),first);
  state.row.nextCheckAt=new Date();
  const old=await expire();
  assert.equal(await deposit.businessPilotPrice(db,buyer),5);
  assert.equal((await invoices.reservedInvoice(db)).reference,old.reference);
  const replacement=await pay();
  assert.notEqual(replacement.reference,old.reference);
  assert.deepEqual(await pay(),replacement);
  assert.equal(state.rows.length,2);
  assert.equal(old.paymentState,'expired');
  assert.equal(old.openOrderKey,null);
  assert.equal(old.amlDetails.manual.supersededBy,replacement.reference);
  const previous=await deposit.liveInvoice(db,buyer,old.reference);
  assert.equal(previous.address,null);
  assert.equal(previous.qr,undefined);
  const current=await view();
  assert.equal(current.reference,replacement.reference);
  assert.equal(current.totalCents,500);
  assert.equal(current.address,'fixture-11');
  assert.equal(current.qr,'testQR-fixture-11');
  assert.equal(current.state,'awaiting');
  assert.equal(state.row.openOrderKey,buyer.subject);
  assert.equal(state.row.amlStatus,'required');
  assert.equal(state.row.issuerState,'not_requested');
  assert.deepEqual((await deposit.recentLiveDeposits(db,buyer)).map(item=>item.state),['awaiting','expired']);
  await observe();
  assert.equal(state.claim.orderReference,current.reference);
  assert.equal(state.row.amlStatus,'pending');
  assert.equal(state.row.issuerState,'not_requested');
  assert.equal((await deposit.businessPilotPrice(db,buyer)),null);
  assert.equal((await review.businessReview(db,reviewer)).facts.stage,'payer');
});

withPilot('operator renewal leaves the window closed and a late receipt blocks the replacement',
  async({make,pay,terms,expire,view,db,state,observe,setup,review,offer,pin})=>{
  const {reference}=await make();
  await pin();
  const request={...terms,renew:reference};
  await pay();
  await assert.rejects(make(reviewer,request));
  const old=await expire();
  assert.equal((await setup.reviewSetup(db,reviewer)).canRenew,true);
  await assert.rejects(make(former,request));
  await assert.rejects(make(otherAdmin,request));
  await assert.rejects(make({...reviewer,email:otherAdmin.email},request));
  await assert.rejects(make(reviewer,{...request,renew:'live-'+'0'.repeat(32)}));
  await assert.rejects(make(reviewer,{...request,quotedCents:501}));
  const next=await make(reviewer,request);
  assert.deepEqual(next,{reference:next.reference,network:'TRON',asset:'USDT',amountCents:500});
  assert.notEqual(next.reference,reference);
  assert.equal((await invoices.reservedInvoice(db)).reference,next.reference);
  assert.equal(state.rows.length,1);
  assert.equal(old.amlDetails.manual.supersededBy,next.reference);
  assert.equal(old.paymentState,'expired');
  assert.equal((await view()).address,null);
  const staged=await setup.reviewSetup(db,reviewer);
  assert.equal(staged.canOpen,true);
  assert.equal(staged.quoteReady,true);
  assert.equal(staged.payment,undefined);
  assert.equal(staged.canRenew,undefined);
  assert.equal((await setup.reviewSetup(db,otherAdmin)).quoteReady,undefined);
  state.quote=null;
  assert.equal((await setup.reviewSetup(db,reviewer)).quoteReady,undefined);
  state.quote=offer;
  state.history[old.address]=['late'];
  await assert.rejects(pay());
  assert.equal(state.rows.length,1);
  state.history={};
  assert.deepEqual(await pay(),{reference:next.reference});
  assert.equal((await view()).qr,'testQR-fixture-11');
  assert.equal(state.rows.length,2);
  old.nextCheckAt=new Date();
  await observe(old);
  assert.equal(old.paymentState,'review');
  assert.equal(old.paymentReviewReason,'late_transfer');
  assert.equal(state.claim,null);
  assert.equal(state.row.paymentState,'awaiting');
  const hidden=await view();
  assert.equal(hidden.state,'review');
  assert.equal(hidden.address,null);
  assert.equal(hidden.qr,undefined);
  await observe();
  assert.equal(state.row.amlStatus,'pending');
  assert.equal(await review.reviewableReceipt(db,state.row),false);
  assert.equal((await setup.reviewSetup(db,reviewer)).conflict,true);
  assert.equal(evidence.manualCleared(state.row),false);
  assert.equal(state.row.issuerState,'not_requested');
});

withPilot('renewal rejects the settlement grace period, nonempty history, claims and any review or signed evidence',
  async({make,pay,terms,expire,buyer,state,db,clock,pin})=>{
  await make();
  await pin();
  await pay();
  const old=await expire();
  const blocked=async()=>{
    await assert.rejects(pay());
    await assert.rejects(make(reviewer,{...terms,renew:old.reference}));
    assert.equal((await invoices.reservedInvoice(db)).reference,old.reference);
    assert.equal(state.rows.length,1);
    assert.equal(state.row.amlDetails.manual.supersededBy,undefined);
  };
  await assert.rejects(pay({...buyer,email:'other@example.invalid'}));
  await assert.rejects(pay({...buyer,subject:'surf-account-7'}));
  clock.treasury='other';
  await blocked();
  clock.treasury='fixture-treasury';
  state.history['fixture-10']=['late'];
  await blocked();
  state.history={'fixture-11':['already-used']};
  await blocked();
  state.history={};
  state.claim={orderReference:old.reference,orderSlot:old.reference+':deposit',transferKey:'claimed'};
  await blocked();
  state.claim=null;
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const admission=signedReport(pair,'f'.repeat(64));
  for(const change of [
    {expiresAt:new Date(Date.now()-60_000),openedAt:new Date(Date.now()-31*60_000)},
    {paymentState:'awaiting'},{paymentState:'review'},{amlStatus:'review'},
    {customerEmail:'other@example.invalid'},{customerRef:'surf-account-7'},
    {paymentReviewReason:'late_transfer'},{additionalPaymentReview:true},
    {txId:'a'.repeat(64)},{receivedUnits:'5000000'},{issuerState:'issued'},
    {amlDetails:{manual:{...old.amlDetails.manual,admission}}},
  ]) {
    state.row={...old,...change};
    await blocked();
  }
  state.row=old;
  assert.notEqual((await pay()).reference,old.reference);
});

withPilot('a previous enrollment, hold, or missing Worker binding cannot silently switch to unsigned intake',
  async({make,db,setup,pay,state})=>{
  await make();
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const proof=prove(pair);
  const grant=await setup.createBusinessMandate(db,reviewer,proof);
  assert.equal((await setup.reviewSetup(db,reviewer)).canOpen,undefined);
  await assert.rejects(pay());
  const scope=evidence.scopeOf(evidence.admissionFacts(evidence.readMandate(grant),'fixture-treasury'));
  const report=signedReport(pair,scope,'hold');
  await setup.createBusinessMandate(db,reviewer,{...proof,report});
  await assert.rejects(pay());
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(grant);
  await assert.rejects(pay());
  assert.equal(state.row,undefined);
});

withPilot('a missing binding during address preparation defers the opening and keeps an existing receipt locked',
  async({make,pay,pin,setup,db,state,view,review,deposit,buyer,observe})=>{
  await make();
  const {grant,pair}=await pin();
  state.allowLease=false;
  await pay();
  state.allowLease=true;
  delete env.SURF_BUSINESS_AML_MANDATE;
  await deposit.checkLiveDeposit(db,{...state.row});
  assert.equal(state.row.paymentState,'allocating');
  assert.equal((await view()).address,null);
  assert.equal((await setup.reviewSetup(db,reviewer)).awaitingBinding,true);
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(grant);
  state.row.nextCheckAt=new Date(0);
  await deposit.checkLiveDeposit(db,{...state.row});
  assert.equal((await view()).state,'awaiting');
  await observe();
  const {scope}=await review.businessReview(db,reviewer);
  delete env.SURF_BUSINESS_AML_MANDATE;
  const offline=await setup.reviewSetup(db,reviewer);
  assert.equal(offline.awaitingBinding,true);
  assert.equal(offline.intake,undefined);
  const report=signedReport(pair,scope);
  await assert.rejects(setup.createBusinessMandate(db,reviewer,{...prove(pair),report}));
  await assert.rejects(review.submitBusinessReview(db,reviewer,report));
  assert.equal(await review.payerReview(db,buyer.subject),undefined);
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(grant);
  assert.equal((await review.businessReview(db,reviewer)).state,'payer');
});

withPilot('a key can be registered on an unpaid legacy window without opening, extending or approving it',
  async({make,pay,pin,legacy,setup,db,state,view,review})=>{
  await make();
  await pin();
  await pay();
  await legacy();
  const before=structuredClone(state.row);
  assert.equal((await view()).address,null);
  const registration=await setup.reviewSetup(db,reviewer);
  assert.equal(registration.enrollmentOwner,owner);
  assert.equal(registration.intake,undefined);
  state.claim={orderReference:before.reference};
  await assert.rejects(setup.createBusinessMandate(db,reviewer,prove()));
  state.claim=null;
  const {grant}=await pin();
  assert.equal((await review.businessReview(db,reviewer)).state,'awaiting_transfer');
  assert.equal((await view()).qr,'testQR-fixture-10');
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify({...grant,...prove()});
  assert.equal((await view()).address,null);
  assert.equal((await setup.reviewSetup(db,reviewer)).checks.enrolled,false);
  assert.deepEqual(state.row,before);
});

withPilot('both reviews show the same verified receipt, without disclosing extra data or re-screening',
  async({db,state,make,pin,pay,observe,review,view})=>{
  await make();
  const {pair}=await pin();
  await pay();
  await observe();
  const inspect=()=>review.businessReview(db,reviewer);
  const submit=report=>review.submitBusinessReview(db,reviewer,report);
  const event=state.events.find(e=>e.eventKind==='aml_queued');
  event.details.privateProviderData='do not expose';
  const payer=await inspect();
  const expected={reference:state.row.reference,address:state.row.address,txId:state.transfer.id,
    index:state.transfer.index,receivedAt:state.transfer.at,sender:'41'+state.transfer.from,
    units:'5000000',tatumSender:'not_listed',screenedAt:Date.parse(event.createdAt),
    screeningEventId:event.documentId,transferKey:state.claim.transferKey};
  assert.deepEqual(payer.receipt,expected);
  assert.equal(payer.receipt.transferKey,`tron-mainnet:${state.transfer.id}:${state.transfer.index}`);
  assert.equal(payer.scope,evidence.scopeOf(payer.facts));
  assert.equal((await view()).receipt,undefined);
  const report=signedReport(pair,payer.scope);
  await assert.rejects(submit({...report,receipt:expected}));
  state.networkError=true;
  assert.equal((await inspect()).receipt,null);
  await assert.rejects(submit(report));
  state.networkError=false;
  const original=event.details;
  for(const changed of [{tatumSender:'unavailable'},{tatumSender:'flagged'},{tatumSender:undefined},
    {txId:'a'.repeat(64)},{transferIndex:0},{overflow:true},{receivedUnits:'1'},{receivedAt:null},
    {transfers:[]},{transfers:[...original.transfers,...original.transfers]},
    {transfers:[{...original.transfers[0],at:state.transfer.at-1}]}]){
    event.details={...original,...changed};
    assert.equal((await inspect()).receipt,null);
    await assert.rejects(submit(report));
  }
  event.details=original;
  const events=state.events;
  for(const changed of [[],[event,event],[event,{...event,eventKind:'tatum_sender_hold'}],
    [{...event,documentId:undefined}],[{...event,documentId:'invalid'}],
    [{...event,createdAt:'invalid'}],[{...event,reference:'other-invoice'}]]){
    state.events=changed;
    assert.equal((await inspect()).receipt,null);
    await assert.rejects(submit(report));
  }
  state.events=events;
  const claim=state.claim;
  for(const changed of [null,{...claim,orderReference:'other'},{...claim,orderSlot:'other:deposit'},
    {...claim,transferKey:'tron-mainnet:'+state.transfer.id+':0'}]){
    state.claim=changed;
    assert.equal((await inspect()).state,'hold');
    await assert.rejects(submit(report));
  }
  state.claim=claim;
  for(const conflict of [claim,{...claim,orderSlot:'other:deposit',orderReference:'other'},
    {...claim,transferKey:'tron-mainnet:'+state.transfer.id+':0'}]){
    state.extraClaims=[conflict];
    assert.equal((await inspect()).state,'hold');
    await assert.rejects(submit(report));
  }
  state.extraClaims=[];
  state.transfer.index++;
  assert.equal((await inspect()).receipt,null);
  await assert.rejects(submit(report));
  state.transfer.index--;
  await submit(report);
  const transfer=await inspect();
  assert.deepEqual(transfer.receipt,{...expected,payerReports:{sanctions:report.sanctions,source:report.source}});
  assert.equal(transfer.scope,evidence.scopeOf(transfer.facts));
  assert.equal(transfer.facts.sender,expected.sender);
  const key='payer-v1-surf-account-6';
  await db.store().set({key,value:{...report,source:'a'.repeat(64)}});
  assert.equal((await inspect()).state,'hold');
  await db.store().set({key,value:report});
  state.events=[];
  assert.equal((await inspect()).receipt,null);
  await assert.rejects(submit(signedReport(pair,transfer.scope,'pass','e')));
  assert.equal(state.row.amlStatus,'pending');
  assert.equal(state.senderChecks,1);
  assert.equal((await submit(signedReport(pair,transfer.scope,'hold','e'))).state,'hold');
  assert.equal(state.row.issuerState,'not_requested');
});

withPilot('a pre-bound reviewer can handle a renewed Business receipt only after two verified reports',
  async({db,buyer,state,make,pay,pin,legacy,view,review,deposit,setup,expire,observe,terms,actor})=>{
  await make();
  await pin();
  await pay();
  await legacy();
  const previous=await expire();
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  assert.equal((await setup.reviewSetup(db,reviewer)).enrollmentOwner,owner);
  assert.equal((await setup.reviewSetup(db,reviewer)).registration.keyId,null);
  const grant=await setup.createBusinessMandate(db,reviewer,prove(pair));
  const keyId=createHash('sha256').update(grant.spki).digest('hex').slice(0,16);
  for(const [who,role] of [[otherAdmin,'operator'],[reviewer,'operator_reviewer']]){
    const status=await setup.reviewSetup(db,who);
    assert.equal(status.registration.role,role);
    assert.ok(Number.isFinite(Date.parse(status.registration.checkedAt)));
    assert.equal(status.registration.keyId,keyId);
    assert.equal(status.invoice.reference,previous.reference);
    assert.deepEqual(status.proposal,grant);
    assert.equal(status.awaitingBinding,true);
    assert.equal(status.checks.enrolled,false);
    assert.equal(status.canRenew,undefined);
  }
  const quote=()=>deposit.businessPilotPrice(db,buyer);
  assert.equal(await quote(),null);
  await assert.rejects(pay());
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify({...grant,...prove()});
  assert.equal(await quote(),null);
  await assert.rejects(pay());
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(grant);
  assert.equal(await quote(),5);
  const next=await make(reviewer,{...terms,renew:previous.reference});
  assert.notEqual(next.reference,previous.reference);
  assert.equal(state.rows.length,1);
  assert.equal((await setup.reviewSetup(db,reviewer)).quoteReady,true);
  assert.equal((await review.businessReview(db,reviewer)).state,'awaiting_transfer');
  actor.roles=[];
  assert.equal(await quote(),null);
  actor.roles=reviewer.roles;
  state.history[previous.address]=['late'];
  await assert.rejects(pay());
  state.history={};
  assert.equal((await pay()).reference,next.reference);
  assert.equal((await view()).qr,'testQR-fixture-11');
  const inspect=()=>review.businessReview(db,reviewer);
  const submit=report=>review.submitBusinessReview(db,reviewer,report);
  assert.equal((await inspect()).facts,undefined);
  await observe();
  const payer=await inspect();
  assert.equal(payer.state,'payer');
  assert.equal(payer.facts.reviewer,reviewer.id);
  for(const other of [otherAdmin,former,{...reviewer,email:otherAdmin.email},{...reviewer,roles:[]}]){
    await assert.rejects(review.businessReview(db,other));
    await assert.rejects(review.submitBusinessReview(db,other,signedReport(pair,payer.scope)));
  }
  assert.equal(await review.payerReview(db,buyer.subject),undefined);
  await assert.rejects(submit(signedReport(pair,payer.scope,'pass','d',state.transfer.at-1)));
  await submit(signedReport(pair,payer.scope));
  assert.equal(evidence.manualCleared(state.row),false);
  const transfer=await inspect();
  assert.equal(transfer.state,'transfer');
  assert.equal(transfer.facts.reviewer,reviewer.id);
  await assert.rejects(review.submitBusinessReview(db,otherAdmin,signedReport(pair,transfer.scope,'pass','e')));
  assert.equal(evidence.manualCleared(state.row),false);
  assert.equal(transfer.facts.reference,next.reference);
  assert.equal(transfer.facts.txId,state.transfer.id);
  await submit(signedReport(pair,transfer.scope,'pass','e'));
  assert.equal(evidence.manualCleared(state.row),true);
  assert.equal(state.row.issuerState,'not_requested');
  assert.equal(previous.paymentState,'expired');
  state.resources={};
  const funding=async(who=reviewer)=>(await setup.reviewSetup(db,who)).trxFundingAddress;
  assert.equal(await funding(),undefined);
  state.row.sweepState='waiting_gas';
  assert.equal(await review.signedReceiptReady(db,state.row),true);
  assert.equal(await funding(),'fixture-11');
  assert.equal(await funding(otherAdmin),undefined);
  state.resources=undefined;
  assert.equal(await funding(),undefined);
  state.resources={};
  state.row.sweepState='broadcast';
  assert.equal(await funding(),undefined);
});

withPilot('receipt verification alone cannot solicit funds or allocate another order',
  async({db,make,setup,state,pin,pay,observe,view,review})=>{
  env.SURF_BUSINESS_DIRECT_ISSUE='verify';
  assert.equal((await setup.reviewSetup(db,reviewer)).canReserve,undefined);
  await assert.rejects(make());
  env.SURF_BUSINESS_DIRECT_ISSUE='true';
  await make();
  await pin();
  const order=await pay();
  assert.ok((await view()).address);
  env.SURF_BUSINESS_DIRECT_ISSUE='verify';
  assert.equal((await view()).address,null);
  assert.deepEqual(await pay(),order);
  assert.equal(state.rows.length,1);
});

withPilot('direct Business skips gas lookup without skipping the two signed decisions',
  async({db,make,setup,state,pin,pay,observe,review})=>{
  await make();
  const {pair}=await pin();
  await pay();
  await observe();
  env.SURF_BUSINESS_DIRECT_ISSUE='true';
  state.resources={};
  const reads=state.resourceReads;
  const inspect=async(actor=reviewer)=>{
    const result=await setup.reviewSetup(db,actor);
    assert.equal(result.collection,undefined);
    assert.equal(result.trxFundingAddress,undefined);
    assert.equal(state.resourceReads,reads);
    return result;
  };
  await assert.rejects(inspect(former));
  assert.equal((await inspect(otherAdmin)).signer,undefined);
  for(const [stage,assessment] of [['payer','d'],['transfer','e']]){
    const pending=await inspect();
    assert.equal(pending.payment.state,'aml_pending');
    assert.equal(pending.reviewComplete,undefined);
    assert.ok(pending.signer);
    const current=await review.businessReview(db,reviewer);
    assert.equal(current.state,stage);
    await review.submitBusinessReview(db,reviewer,signedReport(pair,current.scope,'pass',assessment));
  }
  assert.equal(evidence.manualCleared(state.row),true);
  state.row.sweepState='waiting_gas';
  assert.equal(await review.signedReceiptReady(db,state.row),true);
  state.extraClaims=[{orderReference:state.row.reference,orderSlot:state.row.reference+':treasury',
    transferKey:'tron-mainnet:'+'a'.repeat(64)+':0'}];
  assert.equal(await review.signedReceiptReady(db,state.row),false);
  state.extraClaims=[];
  for(const delta of [{signedSweep:{}},{sweepState:'broadcast'},{issuerAttempts:1},
    {additionalPaymentReview:true},{refundTxId:'f'.repeat(64)},{paymentReviewReason:'receipt_conflict'}])
    assert.equal(await review.signedReceiptReady(db,{...state.row,...delta}),false);
  const event=state.events.find(e=>e.eventKind==='aml_queued');
  event.details.tatumSender='flagged';
  assert.equal(await review.signedReceiptReady(db,state.row),false);
  event.details.tatumSender='not_listed';
  assert.equal(await review.signedReceiptReady(db,state.row),true);
  const before=structuredClone(state.row);
  const signed=await inspect();
  assert.equal(signed.reviewComplete,true);
  assert.equal(signed.payment.state,'received');
  assert.equal(signed.verificationPending,true);
  env.SURF_BUSINESS_DIRECT_ISSUE='verify';
  state.row={...before,paymentState:'confirmed',sweepState:'custody'};
  const paused=await inspect();
  assert.equal(paused.payment.state,'issuer_pending');
  assert.equal(paused.issuePaused,true);
  assert.equal(paused.verificationPending,false);
  state.row=structuredClone(before);
  assert.equal(signed.signer,undefined);
  assert.equal(signed.device,undefined);
  assert.equal(signed.payment.qrReady,false);
  assert.deepEqual(state.row,before);
  assert.equal(state.row.issuerState,'not_requested');
  state.row.amlDetails.manual.transfer.signature='invalid';
  assert.equal((await inspect()).reviewComplete,undefined);
  state.row=before;
  env.SURF_BUSINESS_DIRECT_ISSUE='false';
  assert.equal((await setup.reviewSetup(db,reviewer)).trxFundingAddress,state.row.address);
});

withPilot('TRX on the receiving address never gates the quote, new QR or unpaid renewal',
  async({db,make,setup,state,pin,pay,expire,view,buyer,deposit,terms})=>{
  state.resources={};
  const {reference}=await make();
  await pin();
  const status=await setup.reviewSetup(db,reviewer);
  assert.equal(status.collection,'inactive');
  assert.equal(status.trxFundingAddress,undefined);
  assert.equal(status.canOpen,true);
  assert.equal(await deposit.businessPilotPrice(db,buyer),5);
  assert.deepEqual(await make(reviewer,{...terms,reference}),{reference});
  assert.equal((await view()).qr,'testQR-fixture-10');
  assert.equal((await setup.reviewSetup(db,reviewer)).trxFundingAddress,undefined);
  await expire();
  assert.equal(await deposit.businessPilotPrice(db,buyer),5);
  assert.notEqual((await pay()).reference,reference);
  assert.equal((await view()).qr,'testQR-fixture-11');
  assert.equal(state.rows.length,2);
});

withPilot('the reserving operator gets only a read-only TRX status for the current destination',
  async({db,make,setup,state,clock})=>{
  await make();
  const check=async(actor=reviewer)=>(await setup.reviewSetup(db,actor)).collection;
  await assert.rejects(check(former));
  assert.equal(await check(otherAdmin),undefined);
  assert.equal((await setup.reviewSetup(db,otherAdmin)).collectionLimitSun,undefined);
  assert.equal(await check({...reviewer,email:otherAdmin.email}),undefined);
  assert.equal(state.resourceReads,undefined);
  assert.equal(await check(),'funded');
  assert.equal(state.resourcePath,'walletsolidity/getaccount');
  assert.deepEqual(state.resourceBody,{address:'fixture-10',visible:true});
  state.resources={};
  const inactive=await setup.reviewSetup(db,reviewer);
  assert.equal(inactive.collection,'inactive');
  assert.equal(inactive.collectionLimitSun,100);
  assert.equal(inactive.collectionBalanceSun,0);
  assert.doesNotMatch(JSON.stringify(inactive),/fixture-10/);
  state.resources={address:'fixture-10',balance:99};
  const low=await setup.reviewSetup(db,reviewer);
  assert.equal(low.collection,'low');
  assert.equal(low.collectionLimitSun-low.collectionBalanceSun,1);
  state.resources={address:'fixture-11',balance:101};
  const unknown=await setup.reviewSetup(db,reviewer);
  assert.equal(unknown.collection,'unknown');
  assert.equal(unknown.collectionLimitSun,undefined);
  assert.equal(unknown.collectionBalanceSun,undefined);
  clock.xpub='wrong';
  assert.equal(await check(),'unknown');
  assert.equal(state.resourceReads,4);
  assert.equal(state.rows.length,0);
});

withPilot('a flagged sender cannot enter the normal review or settlement queue',
  async({make,pay,state,observe,view,db,setup,pin})=>{
  await make();
  await pin();
  await pay();
  state.senderStatus='flagged';
  await observe();
  assert.equal(state.senderChecks,1);
  assert.equal(state.row.amlStatus,'review');
  assert.equal(state.row.paymentState,'review');
  assert.equal(state.row.sweepState,'review');
  assert.equal(state.row.issuerState,'not_requested');
  assert.equal((await view()).address,null);
  assert.equal((await setup.reviewSetup(db,reviewer)).intake,undefined);
  assert.equal(evidence.manualCleared(state.row),false);
});

withPilot('a signed hold after receipt is final even after binding the reviewer key',
  async({make,pay,observe,review,db,setup,state,pin,legacy})=>{
  await make();
  await pin();
  await pay();
  await legacy();
  await observe();
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const proof=prove(pair);
  const {intake}=await setup.reviewSetup(db,reviewer);
  const send=decision=>setup.createBusinessMandate(db,reviewer,{...proof,report:signedReport(pair,intake.scope,decision)});
  const grant=await send('hold');
  await assert.rejects(send('pass'));
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(grant);
  assert.equal((await review.businessReview(db,reviewer)).state,'hold');
  assert.equal(state.row.amlStatus,'review');
  assert.equal(state.row.paymentState,'review');
  assert.equal(state.row.sweepState,'review');
  assert.equal(state.row.issuerState,'not_requested');
  assert.equal(evidence.manualCleared(state.row),false);
});

withPilot('the confirmed held deposit needs a signed payer decision, pinned key and separate signed transfer',
  async({make,db,review,setup,terms,state,view,observe,pin,legacy})=>{
  const {reference}=await make();
  await pin();
  const open=()=>make(reviewer,{...terms,reference});
  assert.deepEqual(await open(),{reference});
  assert.deepEqual(await open(),{reference});
  assert.equal(state.row.reference,reference);
  assert.equal((await view()).state,'awaiting');
  const operator=await setup.reviewSetup(db,reviewer);
  assert.equal(operator.canOpen,undefined);
  assert.equal(operator.payment.qrReady,true);
  assert.equal(operator.payment.state,'awaiting');
  assert.doesNotMatch(JSON.stringify(operator),/fixture-10|testQR/);
  await legacy();
  const waiting=await setup.reviewSetup(db,reviewer);
  assert.equal(waiting.canOpen,undefined);
  assert.equal(waiting.intake,undefined);
  assert.equal(waiting.waitingForReceipt,true);
  await observe();
  const row=state.row;
  assert.equal(state.senderChecks,1);
  assert.equal(row.paymentState,'received');
  assert.equal(row.amlStatus,'pending');
  assert.equal(row.sweepState,'waiting');
  assert.equal(row.nextCheckAt,null);
  assert.equal(row.issuerState,'not_requested');
  assert.equal(state.claim.orderSlot,reference+':deposit');
  assert.equal((await view()).state,'aml_pending');
  assert.equal((await setup.reviewSetup(db,reviewer)).payment.qrReady,false);
  assert.equal((await view()).address,null);
  assert.equal(evidence.manualCleared(row),false);
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const proof=prove(pair);
  const {intake}=await setup.reviewSetup(db,reviewer);
  assert.equal(intake.facts.stage,'payer');
  assert.equal((await setup.reviewSetup(db,otherAdmin)).intake,undefined);
  const submitPayer=report=>setup.createBusinessMandate(db,reviewer,{...proof,report});
  const payer=signedReport(pair,intake.scope);
  await assert.rejects(submitPayer(signedReport(pair,intake.scope,'pass','d',state.transfer.at-1)));
  const originalClaim=state.claim;
  state.claim=null;
  assert.equal((await setup.reviewSetup(db,reviewer)).intake,undefined);
  await assert.rejects(submitPayer(payer));
  state.claim=originalClaim;
  await assert.rejects(submitPayer({...payer,decision:'hold'}));
  const grant=await submitPayer(payer);
  await assert.rejects(submitPayer(payer));
  assert.equal((await setup.reviewSetup(db,reviewer)).awaitingBinding,true);
  const inspect=()=>review.businessReview(db,reviewer);
  const submit=report=>review.submitBusinessReview(db,reviewer,report);
  assert.equal((await inspect()).state,'unassigned');
  assert.equal(evidence.manualCleared(row),false);
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(grant);
  const stage=await inspect();
  assert.equal(stage.state,'transfer');
  assert.equal(stage.facts.reference,reference);
  assert.equal(stage.facts.txId,row.txId);
  assert.equal(stage.facts.index,row.transferIndex);
  assert.equal(stage.facts.sender,'41'+state.transfer.from);
  assert.equal(stage.facts.prior,invoices.digest(payer.signature));
  assert.equal(evidence.manualCleared(row),false);
  await assert.rejects(submit(payer));
  await assert.rejects(submit(signedReport(pair,stage.scope)));
  const final=signedReport(pair,stage.scope,'pass','e');
  state.transfer.index++;
  await assert.rejects(submit(final));
  state.transfer.index--;
  await assert.rejects(submit({...final,assessment:'a'.repeat(64)}));
  assert.equal(row.amlStatus,'pending');
  assert.equal((await submit(final)).state,'transfer_verified');
  assert.equal(row.amlStatus,'clear');
  assert.equal(evidence.manualCleared(row),true);
  assert.equal(row.issuerState,'not_requested');
  await assert.rejects(submit(final));
  for(const change of [{txId:'0'.repeat(64)},{customerRef:'surf-account-7'},{additionalPaymentReview:true},
    {amlDetails:{manual:{...row.amlDetails.manual,admission:undefined}}}])
    assert.equal(evidence.manualCleared({...row,...change}),false);
  delete env.SURF_BUSINESS_AML_MANDATE;
  assert.equal(evidence.manualCleared(row),false);
});

withPilot('Business top-ups require a new signed case, a matching active card and treasury settlement before POST',
  async({db,make,terms,pin,review,state,observe,modules,buyer,deposit,view})=>{
  const {reference}=await make(), {pair}=await pin();
  await make(reviewer,{...terms,reference});
  await observe();
  const issueReport=async assessment=>{
    const report=signedReport(pair,(await review.businessReview(db,reviewer)).scope,'pass',assessment);
    await review.submitBusinessReview(db,reviewer,report);
    return report;
  };
  const old=await issueReport('d');
  await issueReport('e');
  const issue=state.row;
  assert.ok(evidence.manualCleared(issue));
  Object.assign(issue,{issuerState:'issued',issuerCardId:'izipay:fixture',issuerLast4:'1234',issuerNetwork:'mastercard',
    issuerStatus:'active',openOrderKey:null,paymentState:'confirmed',sweepState:'custody'});
  state.extraClaims=[state.claim];
  state.claim=null;
  const policy=modules['./paid-card-policy'], top=modules['./manual-topup'];
  const {topupProvider}=modules['./manual-topup-evidence'];
  const checks=load('amlbot',modules);
  const treasury=load('paid-card-policy',{...modules,'./amlbot':checks});
  Object.assign(policy,{businessWalletRequired:()=>false,liveTopUpConfig:()=>({maxCents:50000,dailyBudgetCents:200000}),
    hasManagedIntake:k=>k==='izipay_topup'||k==='paid_izipay',minTopUpCents:500,orderReference:/^live-[a-f0-9]{32}$/});
  const trx=()=>({where(){return this},whereRaw(){return this},whereNotNull(){return this},sum:async()=>[{used:0}],
    forUpdate(){return this},first:async()=>({id:state.row.id})});
  trx.raw=async()=>{};
  db.db.transaction=fn=>fn({trx});db.db.connection=trx;
  modules['./issuers/izipay'].izipayPaidTopUp=()=>({terms:async()=>({bps:200,networkCents:150,liquidityCents:10000})});
  modules['./issuers/registry']={cardRoute:()=>({id:'fixture'})};
  modules['./top-up']=load('top-up',{});
  const funding=load('live-card-topup',modules);
  Object.assign(modules['./live-card-topup'],funding);
  const input={nonce:'c'.repeat(32),cardReference:reference,grossCents:1234,creditCents:1191};
  const buy=()=>deposit.createLiveDeposit(db,buyer,input,'izipay_topup');
  issue.issuerStatus='frozen';
  await assert.rejects(buy());
  issue.issuerStatus='active';
  assert.equal(funding.canOfferLiveTopUp(db,{...buyer,email:'else@example.invalid'},terms.slug),false);
  assert.equal(await top.manualTopupCard(db,buyer,'live-'+'a'.repeat(32)),null);
  const loadOrder=await buy();
  assert.notEqual(loadOrder.reference,reference);
  assert.deepEqual(await buy(),loadOrder);
  const row=state.row;
  assert.equal(row.amlProvider,topupProvider);
  await deposit.checkLiveDeposit(db,{...row});
  assert.equal((await view()).state,'awaiting');
  issue.issuerCardId='izipay:other';
  assert.equal((await view()).address,null);
  issue.issuerCardId='izipay:fixture';
  state.transferAddress=row.address;
  state.transfer={id:'a'.repeat(64),index:5,units:12340000n,from:'1'.repeat(40),at:Date.now()};
  await deposit.checkLiveDeposit(db,{...row});
  assert.equal(state.senderChecks,2);
  assert.equal(row.amlStatus,'pending');
  assert.equal(row.nextCheckAt,null);
  const inspect=()=>top.businessTopupReview(db,reviewer);
  const submit=(report,actor=reviewer)=>top.submitBusinessTopupReview(db,actor,report);
  const signStage=(stage,assessment,decision='pass')=>signedReport(pair,stage.scope,decision,assessment,Date.now(),topupProvider);
  await assert.rejects(top.businessTopupReview(db,otherAdmin));
  await assert.rejects(submit(old));
  const payer=await inspect();
  assert.equal(payer.state,'payer');
  const first=signStage(payer,'d');
  await assert.rejects(submit(first,otherAdmin));
  await assert.rejects(submit(signedReport(pair,payer.scope)));
  const event=state.events.find(e=>e.reference===row.reference&&e.eventKind==='aml_queued');
  event.details.tatumSender='flagged';
  await assert.rejects(submit(first));
  event.details.tatumSender='not_listed';
  const claim=state.claim;
  state.claim=null;
  await assert.rejects(submit(first));
  state.claim=claim;
  assert.equal((await submit(first)).state,'payer_verified');
  assert.equal(row.amlStatus,'pending');
  assert.equal(checks.amlCleared({...row,amlStatus:'clear'}),false);
  await assert.rejects(submit(first));
  const transfer=await inspect();
  assert.equal(transfer.state,'transfer');
  const approval=signStage(transfer,'e');
  await assert.rejects(submit(signStage(transfer,'d')));
  const before=structuredClone(row);
  assert.equal((await submit(signStage(transfer,'e','hold'))).state,'hold');
  assert.equal(checks.amlCleared(row),false);
  await assert.rejects(submit(approval));
  Object.assign(row,before);
  assert.equal((await submit(approval)).state,'transfer_verified');
  await assert.rejects(submit(approval));
  assert.equal(checks.amlCleared(row),true);
  for(const delta of [{reference},{reference:'live-'+'7'.repeat(32)},{topupCardReference:'live-'+'8'.repeat(32)},
    {customerEmail:'other@example.invalid'},{topupGrossCents:row.topupGrossCents+1},{additionalPaymentReview:true},
    {txId:'1'.repeat(64)},{transferIndex:6},{productSlug:'virtual-card'},{amlProvider:evidence.manualProvider},
    {checkoutKind:'paid_izipay'},{amlStatus:'pending'},{receivedUnits:'5000000'}])
    assert.equal(checks.amlCleared({...row,...delta}),false,JSON.stringify(delta));
  const settled={...row,paymentState:'confirmed',paidAt:new Date(),sweepState:'confirmed',
    treasuryTxId:'9'.repeat(64),treasuryTransferIndex:0};
  assert.ok(treasury.verifiedTreasuryPayment(settled));
  let posts=0;
  const gateway=load('issuers/izipay',{'../manual-topup-evidence':modules['./manual-topup-evidence'],
    '../manual-aml-evidence':evidence,'../amlbot':checks,'../paid-card-policy':treasury,'../scorechain':modules['./scorechain'],
    './paid-key':{paidKeySource:()=>'IZIPAY_FLEX_PILOT'},'./contract':{...load('issuers/contract',{}),
      requestJson:async(url,headers,raw)=>{
        assert.equal(headers['X-Idempotency-Key'],row.reference);
        posts++;
        return {success:true,data:{card_id:'fixture',funded_from:'balance',amount_usd:JSON.parse(raw).amount,topup_id:'receipt'}};
      }}});
  const config={IZIPAY_FLEX_PILOT_KEY:'izpk_live_fixture',SURF_BUSINESS_PILOT_ENABLED:'true',SURF_PAID_IZIPAY_TOPUP_ENABLED:'true'};
  Object.assign(env,config);
  try {
    const post=(proof,id='fixture',ref=row.reference,amount=row.topupGrossCents)=>gateway.izipayPaidTopUp(proof).submit(id,amount,ref);
    await assert.rejects(post(row));
    await assert.rejects(post({...settled,sweepState:'custody'}));
    await assert.rejects(post({...settled,treasuryTxId:null}));
    await assert.rejects(post(settled,'wrong'));
    await assert.rejects(post(settled,'fixture',reference));
    await assert.rejects(post(settled,'fixture',row.reference,row.topupGrossCents+1));
    env.SURF_PAID_IZIPAY_TOPUP_ENABLED='false';
    await assert.rejects(post(settled));
    env.SURF_PAID_IZIPAY_TOPUP_ENABLED='true';
    assert.equal(posts,0);
    assert.equal(await post(settled),'receipt');
    assert.equal(posts,1);
  } finally {for(const key of Object.keys(config))delete env[key];}
});

test('only the active, pinned operator receives enrollment and signing privileges',async()=>{
  const owner=createHash('sha256').update('surf-account-6\npilot@example.invalid').digest('hex');
  const result=await reviewSetup(app(reviewer),reviewer);
  assert.equal(result.checks.enrolled,false);
  assert.equal(result.checks.issue,false);
  assert.equal(result.enrollmentOwner,owner);
  assert.equal(result.signer,undefined);
  assert.ok(!JSON.stringify(result).includes(env.SURF_BUSINESS_PILOT_EMAIL));
  const status=await reviewSetup(app(reviewer),otherAdmin);
  assert.deepEqual(Object.keys(status),['checks']);
  assert.deepEqual(status.checks,result.checks);
  for (const row of [null,former,otherAdmin,{...reviewer,email:otherAdmin.email},{...reviewer,roles:[]}]){
    const stale=await reviewSetup(app(row),reviewer);
    assert.equal(stale.checks.assigned,false);
    assert.equal(stale.enrollmentOwner,undefined);
    assert.equal(stale.intake,undefined);
    assert.equal(stale.signer,undefined);
    await assert.rejects(createBusinessMandate(app(row),reviewer,prove()));
  }
  assert.equal((await reviewSetup(app(reviewer),{...reviewer,id:otherAdmin.id})).enrollmentOwner,undefined);
  await assert.rejects(reviewSetup(app(reviewer),former));
  await assert.rejects(reviewSetup(app(reviewer),{...reviewer,roles:[]}));
  env.SURF_BUSINESS_PILOT_SUBJECT='surf-account-999';
  assert.equal((await reviewSetup(app(reviewer),reviewer)).enrollmentOwner,undefined);
  env.SURF_BUSINESS_PILOT_SUBJECT='surf-account-6';
  env.SCORECHAIN_MODE=undefined;
  assert.equal((await reviewSetup(app(reviewer),reviewer)).enrollmentOwner,undefined);
});
