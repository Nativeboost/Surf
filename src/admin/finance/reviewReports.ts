// Documents stay on the reviewer's device. The existing signature covers their
// exact UTF-8 bytes, not a re-rendered version of the review screen.
export type ReviewReceipt = {
  reference:string; address:string; txId:string; index:number; sender:string;
  receivedAt:number; units:'5000000'; tatumSender:'not_listed'; screenedAt:number;
  screeningEventId:string; transferKey:string;
  payerReports?:{sanctions:string;source:string};
};
export type Findings = {
  sanctionsRef:string; sourceRef:string; rationale:string; holdReason?:string;
  sanctionsChecked:boolean; sourceChecked:boolean; riskChecked:boolean;
  sourceObservation?:{record:string; ownership:string; origin:string};
};
export const initialFindings:Findings = {
  sanctionsRef:'',sourceRef:'',rationale:'',sanctionsChecked:false,sourceChecked:false,riskChecked:false,
};
export type Decision = ''|'pass'|'hold';
type Case = {
  subject?:string;
  facts:Record<string,unknown>; scope:string; receipt:ReviewReceipt;
  reference:string; generatedAt:number;
};
export type EvidenceKey = 'sanctionsRef'|'sourceRef';
const hex=(s:unknown)=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);

export function matchesReceipt({facts:f,receipt:r,reference,generatedAt}:Case, now:number) {
  return !!r && (f.stage==='payer' || f.stage==='transfer') && r.reference===reference &&
    typeof reference==='string' && /^live-[a-f0-9]{32}$/.test(reference) &&
    hex(r.txId) && r.transferKey==='tron-mainnet:'+r.txId+':'+r.index &&
    typeof r.screeningEventId==='string' && /^[a-f0-9]{32}$/.test(r.screeningEventId) &&
    (f.stage==='payer' ? r.payerReports===undefined :
      !!r.payerReports && hex(r.payerReports.sanctions) && hex(r.payerReports.source) &&
      r.payerReports.sanctions!==r.payerReports.source) &&
    typeof r.sender==='string' && /^41[a-f0-9]{40}$/.test(r.sender) && !/^410{40}$/.test(r.sender) &&
    typeof r.address==='string' && /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(r.address) && r.address!==f.treasury &&
    Number.isSafeInteger(r.index) && r.index>=0 && r.units==='5000000' && r.units===f.units &&
    r.tatumSender==='not_listed' && Number.isSafeInteger(r.screenedAt) &&
    Number.isSafeInteger(r.receivedAt) && r.receivedAt>0 && r.screenedAt>=r.receivedAt &&
    Number.isSafeInteger(generatedAt) && r.screenedAt<=generatedAt && generatedAt<=now &&
    now-r.receivedAt<86_400_000 &&
    (f.stage==='payer' || (['reference','address','txId','index','sender','receivedAt'] as const)
      .every(key=>r[key]===f[key]));
}

// Only the enrolled Business pilot receives the reserved, server-verified
// receipt. The caller also checks the canonical facts against the device and
// their scope digest. A policy-bound mandate keeps its own evidence rules.
export function usesPilotAddressScreening(packet:Case|undefined,now=Date.now()) {
  if (!packet || packet.subject!=='surf-account-6' || !hex(packet.scope) || !matchesReceipt(packet,now)) return false;
  const f=packet.facts;
  return f.provider==='manual_business_v1' && f.pilot==='surf-business-pilot-tron-5-v1' &&
    !('policy' in f) && hex(f.owner) && f.reviewer===1 && f.product==='apple-google-pay' &&
    f.quantity===1 && f.network==='TRON-mainnet' && f.contract==='TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' &&
    (f.stage==='payer' || hex(f.prior));
}

const clean=(s:string)=>s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
const date=(n:number)=>new Date(n).toISOString();
// The receipt has already been checked against the order and saved screening.
// Keep this independent of the reviewer's findings, edits and decision.
export function draftRationale(packet:Case,now=Date.now()) {
  if (!matchesReceipt(packet,now)) return '';
  const {receipt:r,facts}=packet;
  const transfer=facts.stage==='transfer';
  const at=(ms:number)=>date(ms).slice(0,19).replace('T',' ')+' UTC';
  return [
    transfer ? 'Перевод.' : 'Плательщик.',
    at(r.receivedAt)+' на адрес счёта Business поступило 5 USDT в сети TRON Mainnet (TRC-20).',
    'Сумма и получатель совпадают со счётом.',
    'TXID '+r.txId+', событие '+r.index+'.',
    'По записи Surf от '+at(r.screenedAt)+' Tatum не нашёл адрес отправителя в проверенных списках (not_listed).',
    transfer ? 'Связь отправителя с плательщиком и риски перевода оцениваются отдельно.' :
      usesPilotAddressScreening(packet,now) ? 'Связь плательщика со счётом и происхождение средств проверяются отдельно.' :
      'Личность плательщика и происхождение средств проверяются отдельно по досье.',
  ].join(' ');
}

const fingerprintPattern=/^SHA-256:[a-f0-9]{64}$/;
// This identifies an original file in the protected dossier. The reviewer
// still needs to inspect its contents and confirm the finding separately.
export async function evidenceFingerprint(file:File) {
  if (!file.size || file.size>52428800 || /^(reviewer-private|surf-receiving-keystore|mandate|Surf-live-).*\.json$/i.test(file.name))
    throw Error('Выберите исходный документ до 50 МБ.');
  const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return 'SHA-256:'+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

// Keep only file fingerprints for a refresh in this tab. The payer scope
// alone is insufficient to distinguish a replacement invoice.
export function evidenceSession(packet:Case,spki:string|undefined,now:number) {
  if (!matchesReceipt(packet,now)) return null;
  const {receipt:r,scope,facts}=packet;
  const key='surf-review-file-v1:'+JSON.stringify([scope,spki,facts.stage,r.reference,r.screeningEventId,r.transferKey]);
  function read(k:EvidenceKey) {
    try {
      const saved=sessionStorage.getItem(key+k);
      if (saved && fingerprintPattern.test(saved)) return saved;
    } catch { /* Storage is optional on locked-down devices. */ }
    return '';
  }
  function save(k:EvidenceKey,value:string) {
    try {
      if (fingerprintPattern.test(value)) sessionStorage.setItem(key+k,value);
      else sessionStorage.removeItem(key+k);
    } catch { /* The active review stays usable without storage. */ }
  }
  return {read,save};
}

// A reviewer may describe a record they inspected in the protected dossier.
// The description is signed in the local source report and never cached.
// These checks catch missing or reused facts, not the truth of a finding.
const traceOrDeclaration=/txid|tatum|not_listed|татум|со слов|самодеклараци|self.declar|kr-[a-f0-9]{24}|live-[a-f0-9]{32}/i;
const bareAnswer=/^(?:проверено|подтверждено|да|нет|ок|ok|yes|no|approved|свои средства|собственные средства|вс[её] в порядке)[.!]?$/i;
function observationError(v:Findings,packet:Case|undefined,now:number) {
  const note=v.sourceObservation;
  if (!note) return '';
  if (packet?.facts.stage!=='payer' || !usesPilotAddressScreening(packet,now) || clean(v.sourceRef))
    return 'Выберите один способ подтверждения источника средств для плательщика.';
  const seen=new Set(Object.values(reviewStatements(false,true)).map(s=>s.toLowerCase()));
  for (const [key,label] of [['record','какую запись из защищённого досье вы изучили'],
    ['ownership','как запись связывает плательщика со средствами'],
    ['origin','какие операции подтверждают происхождение средств']] as const) {
    const raw=note[key];
    const text=typeof raw==='string' ? clean(raw).toLowerCase() : '';
    if (!/\p{L}/u.test(text) || text.length>600 || seen.has(text) || traceOrDeclaration.test(text) ||
        bareAnswer.test(text) || text.includes('@') || /^\p{L}+[-_:]?\d+$|\d{8,}|[a-f0-9]{32,}/u.test(text) ||
        text===packet.receipt.address.toLowerCase())
      return 'Опишите без личных данных, '+label+'.';
    seen.add(text);
  }
  return '';
}

export function evidenceError(v:Findings,packet?:Case,now=Date.now()) {
  const r=packet?.receipt;
  const refs=[clean(v.sanctionsRef),clean(v.sourceRef)];
  const reserved=[r?.txId,r?.transferKey,r?.reference,r?.screeningEventId,r?.sender,r?.address,
    r?.payerReports?.sanctions,r?.payerReports?.source,packet?.scope,packet?.facts.prior]
    .map(value=>typeof value==='string'?value.toLowerCase():undefined);
  const normalized=refs.map(ref=>ref.toLowerCase().replace(/^sha-256:/,''));
  if (normalized.some(ref=>/^kr-[a-f0-9]{24}$/.test(ref)))
    return 'Номер обращения о восстановлении подписи не подтверждает происхождение средств. Выберите запись из досье.';
  if (normalized.some(ref=>reserved.includes(ref)))
    return 'Данные платежа и подписи уже добавлены. Выберите отдельное подтверждение из досье.';
  if (normalized[0] && normalized[0]===normalized[1]) return 'Для двух проверок выберите разные документы.';
  if (refs.some(ref=>/^sha-256:/i.test(ref) && !fingerprintPattern.test(ref))) return 'Ошибка отпечатка документа.';
  if (packet?.facts.stage==='payer' && usesPilotAddressScreening(packet,now) &&
      !fingerprintPattern.test(refs[1]) && (bareAnswer.test(refs[1]) || /^(?:tatum|татум|txid|not_listed)$/i.test(refs[1])))
    return 'Укажите номер записи о происхождении средств в защищённом досье.';
  return observationError(v,packet,now);
}

export function missingForApproval(v:Findings,packet?:Case,now=Date.now()) {
  const addressReview=usesPilotAddressScreening(packet,now);
  // Only the server-verified transfer for this pilot includes the source report
  // from its signed payer decision. A typed reference cannot supply that link.
  const signedSource=addressReview && packet?.facts.stage==='transfer' && packet.receipt.payerReports?.source;
  const missing:string[]=[];
  if (!addressReview && !clean(v.sanctionsRef)) missing.push('документ или номер санкционной проверки');
  if (v.sourceObservation) {
    const issue=observationError(v,packet,now);
    if (issue) missing.push(issue);
  } else if (!signedSource && !clean(v.sourceRef)) missing.push(addressReview ?
    'документ, номер записи или описание проверки источника средств по досье' : 'документ или номер проверки источника средств');
  if (!v.sanctionsChecked) missing.push(addressReview ? 'сверка адреса и применимых ограничений' : 'отметка о санкционной проверке');
  if (!v.sourceChecked) missing.push(signedSource ? 'проверка связи отправителя с плательщиком и источника перевода' :
    'отметка об источнике средств');
  if (!v.riskChecked) missing.push('отметка об оценке рисков');
  if (!clean(v.rationale)) missing.push('обоснование решения');
  return missing;
}

export function readyToSign(v:Findings,decision:Decision,packet?:Case,now=Date.now()) {
  if (packet && !matchesReceipt(packet,now)) return false;
  // The factual summary alone cannot explain why the reviewer stopped a case.
  if (decision==='hold') return !!clean(v.holdReason||'');
  return decision==='pass' && !missingForApproval(v,packet,now).length && !evidenceError(v,packet,now);
}

// Use identical language in the checkbox and the signed review.
export function reviewStatements(transfer:boolean,addressReview=false) {
  return {
    sanctions:addressReview ?
      'Адрес отправителя и результат Tatum сверены. Применимые санкционные ограничения проверены, нерешённых вопросов нет.' :
      transfer ?
      'Санкционные риски участников перевода проверены, неразрешённых совпадений нет.' :
      'Личность плательщика проверена по применимым санкционным спискам, неразрешённых совпадений нет.',
    source:transfer ?
      'Связь отправителя с плательщиком и источник этого перевода подтверждены.' :
      addressReview ? 'Связь плательщика со счётом, право распоряжаться средствами и их происхождение подтверждены.' :
      'Личность, право распоряжения средствами и их происхождение подтверждены.',
    risk:transfer ?
      'Проверены прямые и косвенные риски перевода. Нерешённых вопросов нет.' :
      'Риски плательщика оценены. Нерешённых вопросов нет.',
  };
}

export function buildReports(packet:Case,v:Findings,decision:Decision,now=Date.now()) {
  const {facts:f,receipt:r,scope,generatedAt}=packet;
  if (!matchesReceipt(packet,now)) throw Error('Платёж не подтверждён или срок проверки истёк.');
  if (decision && !readyToSign(v,decision,packet,now)) throw Error('Проверка не завершена.');
  const addressReview=usesPilotAddressScreening(packet,now);
  const transfer=f.stage==='transfer';
  const stage=transfer ? 'Перевод' : 'Плательщик';
  const result=decision==='pass' ? 'Одобрить' : decision==='hold' ? 'Приостановить' : 'Не выбрано';
  const common=[
    'Surf Card · Business · '+stage+' · '+date(generatedAt),
    'Аккаунт surf-account-6 · Проверяющий Strapi #'+f.reviewer,
    'Счёт '+r.reference,
    '5,000000 USDT · TRON Mainnet · TRC-20 · '+f.contract,
    'TXID '+r.txId+' · Событие '+r.index,
    'Поступление '+date(r.receivedAt),
    'Отправитель (hex) '+r.sender,
    'Адрес счёта '+r.address,
    'Отпечаток этапа '+scope,
  ];
  const checked=(yes:boolean,text:string)=>yes ? 'Проверяющий подтверждает. '+text : 'Требуется проверка';
  const labels=reviewStatements(transfer,addressReview);
  const sanctions=checked(v.sanctionsChecked,labels.sanctions);
  const source=checked(v.sourceChecked,labels.source);
  const risk=checked(v.riskChecked,labels.risk);
  const note=addressReview && !transfer && v.sourceObservation;
  const docs=[
    [addressReview ? 'Проверка адреса отправителя' : 'Санкционная проверка',
      'Запись Surf о проверке адреса в Tatum · '+r.screeningEventId,
      ...(r.payerReports ? ['Подписанный отчёт по плательщику · SHA-256 '+r.payerReports.sanctions] : []),
      'Tatum · GET /v3/security/address/{address} · запись Surf от '+date(r.screenedAt),
      'Адрес отправителя не найден в проверенных списках (not_listed).',
      'Проверка адреса не устанавливает личность и не оценивает риск всей транзакции.',
      addressReview ? 'Основание отчёта — запись Tatum для адреса из подтверждённого события Transfer.' :
        'Материалы проверки в защищённом досье — '+(clean(v.sanctionsRef)||'не указаны'),sanctions],
    ['Источник средств',
      'Запись Surf о поступлении TRON · '+r.transferKey,
      ...(r.payerReports ? ['Подписанный отчёт по плательщику · SHA-256 '+r.payerReports.source] : []),
      'Подтверждённое событие Transfer сверено с данными счёта. Сумма и получатель совпадают.',
      'Данные сети не устанавливают владельца кошелька и происхождение средств.',
      ...(note ? [
        'Проверка по защищённому досье',
        'Просмотренная запись — '+clean(note.record),
        'Связь плательщика со средствами — '+clean(note.ownership),
        'Происхождение средств — '+clean(note.origin),
      ] : [addressReview && transfer && r.payerReports && !clean(v.sourceRef) ?
        'Основание проверки источника средств — подписанный отчёт по плательщику для этого счёта.' :
        'Материалы проверки в защищённом досье — '+(clean(v.sourceRef)||'не указаны')]),source],
    ['Оценка рисков и решение',...(transfer ? ['Отпечаток предыдущей подписи '+f.prior] : []),
      sanctions,source,risk,'Обоснование — '+(clean(v.rationale)||'не указано'),
      ...(decision==='hold' ? ['Причина приостановки — '+clean(v.holdReason||'')] : []),
      'Решение — '+result],
  ];
  return docs.map(([title,...lines])=>({title,text:[title,...common,'',...lines,''].join('\n')}));
}

export function reportFiles(docs:ReturnType<typeof buildReports>):[File,File,File] {
  const file=(i:number)=>new File([docs[i].text],docs[i].title+'.txt',{type:'text/plain;charset=utf-8'});
  return [file(0),file(1),file(2)];
}
