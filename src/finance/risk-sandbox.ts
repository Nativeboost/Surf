// No database, provider credentials or monetary actions. Only fixed fixtures.
export const listedTron = 'TASWbk6X1wiTku5TMmMQYqYFvshVEtfJy8';

export function riskSandbox(reply: unknown, confirmed = true, amlBotScore = 12) {
  const r = reply as {http?:number; result?:string; amlClearance?:boolean} | null;
  const valid = r?.http === 200 && r.amlClearance === false;
  const signal = valid && r?.result === 'match' ? 'match'
    : valid && r?.result === 'no_match' ? 'no_match' : 'unavailable';
  // A negative result on the listed fixture is a failed control, never clearance.
  const reason = signal === 'match' ? 'scorechain_sanctions'
    : !confirmed ? 'unconfirmed' : !Number.isFinite(amlBotScore) || amlBotScore < 0 || amlBotScore >= 60
    ? 'amlbot_review' : signal === 'no_match' ? 'control_missed' : 'scorechain_unavailable';
  return {
    sandbox:true, sender:listedTron, tatumConfirmed:confirmed, amlBotScore,
    signal, reason, amlStatus:'review', paymentState:'review', sweepState:'review',
    nextCheckAt:null, amlClearance:false, passed:signal === 'match' && confirmed && amlBotScore === 12,
  };
}
