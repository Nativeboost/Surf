import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import type { Buyer } from '../customer/invoice';
import { transition, transferClaims, transferKey } from './payment-events';
import { receivingConfig } from './receiving-wallet';
import { mainnetTransfers } from './tron-mainnet';
import { addressHex } from './nile';
import { admissionFacts, authentic, belongs, mandate, manualCleared, manualProvider,
  reviewDay, scopeOf, transferFacts, validAdmission, type Mandate, type Report } from './manual-aml-evidence';

const uid = 'api::live-deposit.live-deposit';
// Store the decision in an owner-specific, write-once slot. A hold survives
// removal of the mandate and cannot silently switch to a different provider.
const slot = (subject: string) => 'payer-v1-' + subject;
const cases = (app: Core.Strapi) => app.store({type:'core',name:'surf-business-aml'});
export const payerReview = async (app: Core.Strapi, subject: string) =>
  await cases(app).get({key:slot(subject)}) as Report | null;
const invalid = () => new errors.ValidationError('Проверьте полномочия, подпись, срок и данные проверки.');
type Actor = { id:number; email:string };

// Never downgrade an existing obligation, retry a denied invoice via a second
// provider, or accept a second order under the same mandate.
async function existing(app: Core.Strapi, c: Mandate) {
  return app.db.query(uid).findOne({where:{$or:[{amlProvider:manualProvider},
    {customerRef:c.subject, checkoutKind:{$in:['paid_izipay','izipay_topup']}}]}});
}

function eligible(c: Mandate, treasury: string, r: Report | null) {
  return process.env.SCORECHAIN_MODE === 'off' && !process.env.SCORECHAIN_API_KEY &&
    !process.env.SCORECHAIN_MIN_SCORE && !!r && authentic(c,admissionFacts(c,treasury),r) &&
    r.decision === 'pass' && r.at + reviewDay > Date.now() + 30 * 60_000;
}

// Rechecked under the regular invoice allocation lock. No configuration
// error, network failure or previous Scorechain result selects this path.
export async function manualAdmission(app: Core.Strapi, buyer: Buyer, treasury: string) {
  const c = mandate();
  if (!c || app.db.dialect.client !== 'postgres' || buyer.subject !== c.subject ||
      buyer.email !== c.email || await existing(app,c)) return null;
  const r = await payerReview(app,c.subject);
  return eligible(c,treasury,r) ? r : null;
}

function authorize(c: Mandate, actor: Actor) {
  if (actor.id !== c.reviewer || !actor.email || actor.email.trim().toLowerCase() === c.email)
    throw new errors.ForbiddenError();
}

async function inspect(app: Core.Strapi, c: Mandate) {
  const cfg = await receivingConfig(app);
  if (!cfg) return {state:'wallet_unavailable'} as const;
  const row = await existing(app,c);
  const r = await payerReview(app,c.subject);
  if (!row) {
    if (!r) return {state:'payer', facts:admissionFacts(c,cfg.treasury)} as const;
    return {state:eligible(c,cfg.treasury,r) ? 'payer_verified' : 'hold'} as const;
  }
  if (!belongs(c,row) || !validAdmission(c,row) || row.treasuryAddress !== cfg.treasury ||
      !r || row.amlDetails.manual.admission.signature !== r.signature) return {state:'hold'} as const;
  if (manualCleared(row)) return {state:'transfer_verified'} as const;
  if (['allocating','awaiting'].includes(row.paymentState) && row.amlStatus === 'required')
    return {state:'awaiting_transfer'} as const;
  if (row.paymentState !== 'received' || row.amlStatus !== 'pending' ||
      row.sweepState !== 'waiting' || row.issuerState !== 'not_requested' || row.amlDetails.manual.transfer ||
      row.receivedUnits !== '5000000' || row.paymentReviewReason || row.treasuryTxId || row.signedSweep ||
      !await app.db.query(transferClaims).findOne({where:{orderReference:row.reference,
        orderSlot:row.reference + ':deposit',transferKey:transferKey(row.txId,row.transferIndex)}}))
    return {state:'hold'} as const;
  // Never trust a sender, amount, hash or log index pasted into the admin UI.
  const history = await mainnetTransfers(row.address,new Date(row.openedAt).toISOString());
  const t = history.transfers[0];
  if (history.overflow || history.transfers.length !== 1 || t.id !== row.txId ||
      t.index !== row.transferIndex || t.units !== 5000000n || t.at !== new Date(row.receivedAt).getTime() ||
      t.at < new Date(row.openedAt).getTime() || t.at > new Date(row.expiresAt).getTime() ||
      /^0+$/.test(t.from) || [row.address,row.treasuryAddress].some(a=>addressHex(a)===t.from))
    return {state:'hold'} as const;
  return {state:'transfer',facts:transferFacts(c,row,'41'+t.from),row} as const;
}

export async function businessReview(app: Core.Strapi, actor: Actor) {
  const c = mandate();
  if (app.db.dialect.client !== 'postgres' || !c) return {state:'unassigned'};
  authorize(c,actor);
  const result = await inspect(app,c);
  if (!result.facts) return {state:result.state};
  return {state:result.state,subject:c.subject,facts:result.facts,scope:scopeOf(result.facts)};
}

export async function submitBusinessReview(app: Core.Strapi, actor: Actor, body: unknown) {
  const c = mandate();
  if (app.db.dialect.client !== 'postgres' || !c) throw invalid();
  authorize(c,actor);
  const result = await inspect(app,c);
  const report = body as Report;
  if (!result.facts || !authentic(c,result.facts,report) || Date.now()-report.at > reviewDay) throw invalid();
  if (result.state === 'payer') {
    if (report.decision === 'pass' && !eligible(c,result.facts.treasury,report)) throw invalid();
    return app.db.transaction(async ({trx}) => {
      await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
      if (await payerReview(app,c.subject) || await existing(app,c)) throw invalid();
      await cases(app).set({key:slot(c.subject),value:report});
      return {state:report.decision === 'pass' ? 'payer_verified' : 'hold'};
    });
  }
  const {row,facts} = result;
  const pass = report.decision === 'pass';
  const amlDetails = {manual:{...row.amlDetails.manual,sender:facts.sender,transfer:report}};
  if (pass && !manualCleared({...row,amlStatus:'clear',amlDetails})) throw invalid();
  const changed = await transition(app,row.id,pass ? 'manual_aml_verified' : 'manual_aml_hold',{
    where:{id:row.id,reference:row.reference,customerRef:c.subject,customerEmail:c.email,
      checkoutKind:'paid_izipay',productSlug:'apple-google-pay',issuerProvider:'izipay',totalCents:500,
      amlProvider:manualProvider,amlStatus:'pending',paymentState:'received',sweepState:'waiting',
      issuerState:'not_requested',address:row.address,treasuryAddress:row.treasuryAddress,txId:row.txId,
      transferIndex:row.transferIndex,receivedAt:row.receivedAt,receivedUnits:'5000000',
      $or:[{additionalPaymentReview:{$null:true}},{additionalPaymentReview:false}]},
    data:{amlDetails,...(pass ? {amlStatus:'clear',nextCheckAt:new Date()} :
      {amlStatus:'review',paymentState:'review',sweepState:'review',nextCheckAt:null})},
  },{reviewer:'admin:'+actor.id,scope:report.scope,reviewedAt:report.at});
  if (changed.count !== 1) throw invalid();
  return {state:pass ? 'transfer_verified' : 'hold'};
}
