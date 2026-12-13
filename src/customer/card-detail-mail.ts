import nodemailer from 'nodemailer';

export async function sendCardDetailCode(to: string, code: string, expiresAt: number, last4: string) {
  const raw = process.env.SURF_CARD_SMTP_URL;
  const from = process.env.SURF_CARD_MAIL_FROM;
  if (!raw || !from) throw new Error('Card email delivery unavailable');
  const url = new URL(raw);
  if (!['smtps:','smtp:'].includes(url.protocol) || !url.username || !url.password)
    throw new Error('Card email delivery unavailable');
  const secure = url.protocol === 'smtps:';
  const transport = nodemailer.createTransport({
    host:url.hostname,port:Number(url.port || (secure ? 465 : 587)),secure,requireTLS:true,
    auth:{user:decodeURIComponent(url.username),pass:decodeURIComponent(url.password)},
    socketTimeout:10000,connectionTimeout:8000,greetingTimeout:8000,logger:false,debug:false,
  });
  try {
    await transport.sendMail({to,from,subject:'View your Surf Card details',
      text:'Enter '+code+' to view the details of your card ending in '+last4+'. This code expires at '+new Date(expiresAt).toUTCString()+'.'});
  } finally { transport.close(); }
}
