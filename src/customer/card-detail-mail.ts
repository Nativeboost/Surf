import { pilotMailRequest } from './pilot-mail';
import nodemailer from 'nodemailer';

function createPool(raw: string) {
  const url = new URL(raw);
  if (!['smtps:','smtp:'].includes(url.protocol) || !url.username || !url.password)
    throw new Error('Card email delivery unavailable');
  const secure = url.protocol === 'smtps:';
  return nodemailer.createTransport({
    pool:true,maxConnections:3,maxMessages:50,
    host:url.hostname,port:Number(url.port || (secure ? 465 : 587)),secure,requireTLS:true,
    auth:{user:decodeURIComponent(url.username),pass:decodeURIComponent(url.password)},
    socketTimeout:10000,connectionTimeout:8000,greetingTimeout:8000,logger:false,debug:false,
  });
}

let pool: { raw: string; transport: ReturnType<typeof createPool> } | undefined;

export async function sendCardDetailCode(to: string, code: string, expiresAt: number, last4: string, wallet = false) {
  const raw = process.env.SURF_CARD_SMTP_URL;
  const from = process.env.SURF_CARD_MAIL_FROM;
  if (!raw?.trim()) {
    if (await pilotMailRequest(to, {kind:wallet ? 'wallet' : 'details',code,expiresAt,last4})) return;
    throw new Error('Card email delivery unavailable');
  }
  if (!from) throw new Error('Card email delivery unavailable');
  if (pool?.raw !== raw) {
    const transport = createPool(raw);
    pool?.transport.close();
    pool = { raw, transport };
  }
  await pool.transport.sendMail({to,from,subject:wallet ? 'Set up Apple Pay for your Surf Card' : 'View your Surf Card details',
    text:'Enter '+code+(wallet ? ' in Surf Card to prepare Apple Pay and view your card ending in ' : ' to view the details of your card ending in ')+last4+'. This code expires at '+new Date(expiresAt).toUTCString()+'.'});
}
