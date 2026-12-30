// Documents stay on the reviewer's device. The existing signature covers their
// exact UTF-8 bytes, not a re-rendered version of the review screen.
export type ReviewReceipt = {
  reference:string; address:string; txId:string; index:number; sender:string;
  receivedAt:number; units:'5000000'; tatumSender:'not_listed'; screenedAt:number;
};
export type Findings = {
  sanctionsRef:string; sourceRef:string; rationale:string;
  sanctionsChecked:boolean; sourceChecked:boolean; riskChecked:boolean;
};
export const initialFindings:Findings = {
  sanctionsRef:'',sourceRef:'',rationale:'',sanctionsChecked:false,sourceChecked:false,riskChecked:false,
};
export type Decision = ''|'pass'|'hold';
type Case = {
  facts:Record<string,unknown>; scope:string; receipt:ReviewReceipt;
  reference:string; generatedAt:number;
};

export function matchesReceipt({facts:f,receipt:r,reference,generatedAt}:Case, now:number) {
  return !!r && (f.stage==='payer' || f.stage==='transfer') && r.reference===reference &&
    typeof reference==='string' && /^live-[a-f0-9]{32}$/.test(reference) &&
    typeof r.txId==='string' && /^[a-f0-9]{64}$/.test(r.txId) &&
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

const clean=(s:string)=>s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
const date=(n:number)=>new Date(n).toISOString();
export function readyToSign(v:Findings,decision:Decision) {
  if (!clean(v.rationale)) return false;
  return decision==='hold' || (decision==='pass' && v.sanctionsChecked && v.sourceChecked &&
    v.riskChecked && !!clean(v.sanctionsRef) && !!clean(v.sourceRef));
}

// Use identical language in the checkbox and the signed review.
export function reviewStatements(transfer:boolean) {
  return {
    sanctions:transfer ?
      'Санкционные риски участников перевода проверены, неразрешённых совпадений нет.' :
      'Личность плательщика проверена по применимым санкционным спискам, неразрешённых совпадений нет.',
    source:transfer ?
      'Связь отправителя с плательщиком и источник этого перевода подтверждены.' :
      'Личность, право распоряжения средствами и их происхождение подтверждены.',
    risk:transfer ?
      'Проверены прямые и косвенные риски перевода. Нерешённых вопросов нет.' :
      'Риски плательщика оценены. Нерешённых вопросов нет.',
  };
}

export function buildReports(packet:Case,v:Findings,decision:Decision,now=Date.now()) {
  const {facts:f,receipt:r,scope,generatedAt}=packet;
  if (!matchesReceipt(packet,now)) throw Error('Платёж не подтверждён или срок проверки истёк.');
  if (decision && !readyToSign(v,decision)) throw Error('Проверка не завершена.');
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
  const labels=reviewStatements(transfer);
  const sanctions=checked(v.sanctionsChecked,labels.sanctions);
  const source=checked(v.sourceChecked,labels.source);
  const risk=checked(v.riskChecked,labels.risk);
  const docs=[
    ['Санкционная проверка',
      'Tatum · GET /v3/security/address/{address} · запись Surf от '+date(r.screenedAt),
      'Адрес отправителя не найден в проверенных списках (not_listed).',
      'Проверка адреса не устанавливает личность и не оценивает риск всей транзакции.',
      'Материалы проверки в защищённом досье — '+(clean(v.sanctionsRef)||'не указаны'),sanctions],
    ['Источник средств',
      'Подтверждённое событие Transfer сверено с данными счёта. Сумма и получатель совпадают.',
      'Данные сети не устанавливают владельца кошелька и происхождение средств.',
      'Материалы проверки в защищённом досье — '+(clean(v.sourceRef)||'не указаны'),source],
    ['Оценка рисков и решение',...(transfer ? ['Отпечаток предыдущей подписи '+f.prior] : []),
      sanctions,source,risk,'Обоснование — '+(clean(v.rationale)||'не указано'),'Решение — '+result],
  ];
  return docs.map(([title,...lines])=>({title,text:[title,...common,'',...lines,''].join('\n')}));
}

export function reportFiles(docs:ReturnType<typeof buildReports>):[File,File,File] {
  const file=(i:number)=>new File([docs[i].text],docs[i].title+'.txt',{type:'text/plain;charset=utf-8'});
  return [file(0),file(1),file(2)];
}
