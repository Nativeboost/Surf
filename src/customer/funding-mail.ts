import type { Core } from '@strapi/strapi';
import { sendLifecycleMail } from './lifecycle-mail';
import { mailFailure } from './mail-error';

export async function sendFundingReceipt(app: Core.Strapi, to: string, entry: {
  reference: string; cardNumber: number; grossCents: number; creditedCents: number; retailBps: number;
}, plan: 'Flex+' | 'Business') {
  const money = (cents: number) => (cents / 100).toFixed(2);
  const rows = [
    ['Card', plan + ' · ' + entry.cardNumber],
    ['Top-up amount', money(entry.grossCents) + ' USDT'],
    ['Fee (' + entry.retailBps / 100 + '%)', '$' + money(entry.grossCents - entry.creditedCents)],
    ['Credited', '$' + money(entry.creditedCents)],
    ['Reference', entry.reference],
  ];
  const subject = 'Surf Card · Simulated top-up receipt';
  const note = 'Simulation only. No real funds were transferred.';
  const link = 'https://surf.cards/dashboard/cards';
  try {
    await sendLifecycleMail(app, {
      to, subject,
      text: [subject, note, ...rows.map(row => row.join(' · ')), link].join('\n'),
      html: `<div style="background:#f4f6fd;padding:24px;font:15px Arial;color:#151b34"><div style="max-width:480px;margin:auto;background:white;padding:24px;border-radius:20px">
        <b style="color:#5946ea">Surf Card</b><h2>Simulated top-up</h2><p>${note}</p>
        <table style="width:100%;table-layout:fixed;font-size:14px">${rows.map(([key,value])=>`<tr><td style="width:38%;padding:10px 0;color:#56617a">${key}</td><td style="text-align:right;word-break:break-all">${value}</td></tr>`).join('')}</table>
        <p><a href="${link}">View my cards</a></p></div></div>`,
    }, 'funding');
  } catch (error) {
    app.log.warn('Simulated top-up receipt delivery failed ' + entry.reference + ' ' + mailFailure(error));
  }
}
