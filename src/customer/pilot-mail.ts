import { createCipheriv, createHash, randomBytes } from 'node:crypto';

function configured(to: string) {
  return Boolean(to && to === process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() &&
    /^surf-account-[1-9]\d*$/.test(process.env.SURF_BUSINESS_PILOT_SUBJECT ?? '') &&
    /^[a-f0-9]{64}$/.test(process.env.SURF_PILOT_MAIL_KEY ?? ''));
}

export function pilotMailVerified(to: string) {
  return configured(to) && process.env.SURF_PILOT_MAIL_VERIFIED === createHash('sha256').update(to).digest('hex');
}

type Message = {kind: 'check' | 'ready'} | {kind: 'wallet' | 'details'; code: string; last4: string; expiresAt: number};

export async function pilotMailRequest(to: string, message: Message) {
  if (!configured(to) || (message.kind !== 'check' && !pilotMailVerified(to))) return false;
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', Buffer.from(process.env.SURF_PILOT_MAIL_KEY!, 'hex'), iv);
    cipher.setAAD(Buffer.from('surf-pilot-mail/v1'));
    const clear = JSON.stringify({...message,to,time:Date.now()});
    const body = Buffer.concat([iv,cipher.update(clear),cipher.final(),cipher.getAuthTag()]);
    const response = await fetch('http://surf-card-mail.internal/v1/code', {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{'Content-Type':'application/octet-stream'}, body:new Uint8Array(body),
    });
    await response.body?.cancel();
    return response.status === 204;
  } catch { return false; }
}

export async function cardMailReady(to: string) {
  if (process.env.SURF_CARD_SMTP_URL?.trim()) return Boolean(process.env.SURF_CARD_MAIL_FROM?.trim());
  return pilotMailVerified(to) && pilotMailRequest(to, {kind:'ready'});
}
