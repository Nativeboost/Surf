// Compare independent, already-verified auditFunding result to this ledger's
// completed statement events for the SAME quiescent issuer/account.
import type { Row } from './ledger';
type Audit = { total: number; failed: number; debitCents: number; creditCents: number; feeCents: number };
export function compareAudit(rows: Row[], issuer: string, account: string, result: Audit) {
  const actual: Audit={total:0,failed:0,debitCents:0,creditCents:0,feeCents:0};
  const open=new Set<string>();
  for(const {event:e} of rows) {
    if(e.kind==='reserve'&&e.issuer===issuer&&e.account===account) open.add(e.id);
    if(e.kind==='settle'&&e.statement.issuer===issuer&&e.statement.account===account) {
      if(!open.delete(e.load)) throw new Error('orphan statement');
      actual.total++; actual.failed+=Number(e.statement.state==='failed');
      for(const k of ['debitCents','creditCents','feeCents'] as const) actual[k]+=e.statement[k];
    }
  }
  if(open.size) throw new Error('unresolved ledger funding');
  for(const k of Object.keys(actual) as (keyof Audit)[]) {
    if(!Number.isSafeInteger(actual[k])||actual[k]!==result[k]) throw new Error('audit mismatch: '+k);
  }
  return actual;
}
