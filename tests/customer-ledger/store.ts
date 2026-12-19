// @ts-ignore -- source-only Node 22+ strip-types test harness, never executed from dist.
import { Ledger } from './ledger.ts';
import type { Event } from './ledger';
// Structural interfaces accept a dedicated pg PoolClient or a test double.
// Do not pass strapi.db.connection or any shared application database.
export type Client = { query(sql: string, params?: unknown[]): Promise<{ rows: any[] }> };
async function guard(client: Client) {
  const r=await client.query('select current_database() as db');
  if(r.rows[0]?.db!=='surf_customer_ledger_test') throw new Error('offline ledger database required');
}
export async function append(client: Client, event: Event) {
  await guard(client);
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  try {
    // A separate lock namespace; acquire BEFORE replay so waiters see prior commit.
    await client.query('select pg_advisory_xact_lock(1735082352, 20261219)');
    const history=await client.query('select payload from customer_ledger_test.events order by seq');
    const ledger=new Ledger(history.rows.map(r=>r.payload));
    const row=ledger.apply(event);
    if(row) {
      await client.query('insert into customer_ledger_test.events(event_id,payload) values($1,$2::jsonb)',[event.id,JSON.stringify(event)]);
      for(const [i,line] of row.lines.entries()) await client.query(
        'insert into customer_ledger_test.entries(event_id,ordinal,account,currency,debit,units) values($1,$2,$3,$4,$5,$6)',
        [event.id,i+1,line.account,line.currency,line.debit,line.units]);
    }
    await client.query('COMMIT'); return row;
  } catch(err) { await client.query('ROLLBACK'); throw err; }
}
// Read-model service for Strapi finance admin, not registered as a route or
// document collection. The caller must authorize super-admin before invoking it.
// Select only projections; no API accepts arbitrary SQL or a balance mutation.
export async function readModels(client: Client, adminRole: string, model: 'balances'|'journal'|'operations', after=0) {
  if(adminRole!=='strapi-super-admin') throw new Error('forbidden');
  await guard(client);
  if(!Number.isSafeInteger(after)||after<0) throw new Error('bad cursor');
  if(model==='balances') return (await client.query('select * from customer_ledger_test.balances order by account,currency limit 100')).rows;
  if(model==='journal') return (await client.query('select * from customer_ledger_test.journal where seq>$1 order by seq,ordinal limit 1000',[after])).rows;
  if(model==='operations') return (await client.query('select * from customer_ledger_test.operations where seq>$1 order by seq limit 100',[after])).rows;
  throw new Error('unknown model');
}
