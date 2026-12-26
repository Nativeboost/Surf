// Run only in the operator environment. No command-line PII, raw card data, transfers or writes.
const { Client } = require('pg');
const { reportingCardsFor } = require('../dist/src/finance/issuers/izipay');
const { emailIdentity } = require('../dist/src/customer/email-code');

async function readSnapshot(connectionString, fn) {
  if (!connectionString) throw new Error('Missing read-only database');
  const db = new Client({ connectionString, connectionTimeoutMillis: 7000, application_name:'surf-pilot-audit' });
  await db.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL statement_timeout = '5s'");
    return await fn(db);
  } finally {
    try { await db.query('ROLLBACK'); } finally { await db.end(); }
  }
}

async function resolveOwner(db, email) {
  const { rows } = await db.query('SELECT id, confirmed, blocked FROM up_users WHERE lower(email) = $1 LIMIT 2', [email]);
  if (rows.length !== 1 || rows[0].confirmed !== true || rows[0].blocked !== false ||
      !Number.isSafeInteger(rows[0].id) || rows[0].id < 1) throw new Error('Identity not verified');
  return 'surf-account-' + rows[0].id;
}

async function auditOwner(db, owner, email, issuer) {
  const { rows } = await db.query(`
    SELECT 'sponsored' AS source, reference, card_id, last_4, (NOT frozen) AS active
      FROM surf_flex_pilot_cards WHERE owner_subject = $1 AND state = 'issued'
    UNION ALL
    SELECT 'paid', reference, substring(issuer_card_id from 8), issuer_last_4,
           (issuer_status = 'active' AND customer_email = $2 AND issuer_network = 'mastercard')
      FROM surf_live_tron_deposits
     WHERE customer_ref = $1 AND checkout_kind = 'paid_izipay' AND issuer_provider = 'izipay'
       AND issuer_card_id LIKE 'izipay:%' AND issuer_state = 'issued' AND payment_state = 'confirmed'
  `, [owner,email]);
  const { rows: [counts] } = await db.query(`
    SELECT (SELECT count(*)::int FROM surf_sandbox_card_sales WHERE account_subject = $1 AND checkout_mode='simulation') AS simulations,
           (SELECT count(*)::int FROM surf_sandbox_card_sales WHERE account_subject = $1 AND checkout_mode='tron_nile') AS nile,
           (SELECT count(*)::int FROM surf_simulated_card_topups WHERE account_subject = $1) AS simulated_topups,
           (SELECT count(*)::int FROM surf_card_activations WHERE customer_ref = $1 AND provider_mode='simulation') AS test_grants,
           (SELECT count(*)::int FROM surf_live_tron_deposits WHERE customer_ref = $1) AS real_network_orders,
           (SELECT count(*)::int FROM surf_flex_pilot_cards WHERE owner_subject = $1) AS pilot_records
  `, [owner]);
  const matches = rows.filter(row => row.active && /^\d{4}$/.test(row.last_4) &&
    issuer.some(card => card.active && card.ref && card.ref === row.reference &&
      card.id === row.card_id && card.last4 === row.last_4));
  const unique = issuer.length === 1 && rows.length === 1 && matches.length === 1;
  return { ...counts, issuer_cards:issuer.length, surf_cards:rows.length,
    single_active_match:unique ? matches[0].source : null };
}

async function audit(env) {
  const first = emailIdentity(env.SURF_AUDIT_EXISTING_EMAIL);
  const second = emailIdentity(env.SURF_BUSINESS_PILOT_EMAIL);
  if (!first || !second || first === second) throw new Error('Two verified identities required');
  const owners = await readSnapshot(env.SURF_AUDIT_IDENTITY_URL, async db =>
    [await resolveOwner(db,first), await resolveOwner(db,second)]);
  const existing = await reportingCardsFor(first);
  const invited = await reportingCardsFor(second);
  return readSnapshot(env.SURF_AUDIT_CMS_URL, async db => ({
    existing: await auditOwner(db, owners[0], first, existing),
    business: await auditOwner(db, owners[1], second, invited),
    business_subject_matches: Boolean(env.SURF_BUSINESS_PILOT_SUBJECT && owners[1] === env.SURF_BUSINESS_PILOT_SUBJECT),
  }));
}

module.exports = { audit };
if (require.main === module) {
  if (process.argv.length !== 3 || process.argv[2] !== '--read-only') {
    console.error('Usage: node scripts/pilot-audit.cjs --read-only');
    process.exitCode = 2;
  } else {
    audit(process.env).then(result => console.log(JSON.stringify(result, null, 2))).catch(() => {
      console.error('Audit incomplete. Check verified identities, reporting access and read-only databases.');
      process.exitCode = 1;
    });
  }
}
