import {
  identifier,
  type IssuerAdapter,
  type Mode,
  type ProviderId,
  type Resource,
} from './contract';
import {
  adapterFor,
  defaultIssuer,
  providerForProduct,
  providerId,
  registeredIssuers,
  registration,
} from './registry';

export type Report = Resource | 'terms' | 'gatewayBalance';
const reports: readonly Report[] = [
  'balance',
  'cards',
  'transactions',
  'bins',
  'terms',
  'gatewayBalance',
];
const version = 'v1' as const;

export class IssuerError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

// This configuration can only grant scoped GETs. It is separate from the
// product routes, customer access, test commands and webhook authentication.
function settings() {
  const mode = process.env.SURF_PROVIDER_MODE ?? 'demo';
  if (mode !== 'live' && mode !== 'sandbox' && mode !== 'demo')
    throw new IssuerError(503, 'invalid_configuration');
  try {
    const primary = defaultIssuer();
    const extra = process.env.SURF_REPORTING_ISSUERS?.trim();
    const enabled = new Set([
      primary,
      ...(extra ? extra.split(',').map((s) => providerId(s.trim())) : []),
    ]);
    return { mode: mode as Mode | 'demo', primary, enabled };
  } catch {
    throw new IssuerError(503, 'invalid_configuration');
  }
}

function supported(adapter: IssuerAdapter) {
  return reports.filter((name) => typeof adapter[name] === 'function');
}

function configuredIssuer(
  id: ProviderId,
  { mode, enabled }: ReturnType<typeof settings>,
) {
  if (mode === 'demo') return { status: 'demo' as const };
  if (!enabled.has(id)) return { status: 'disabled' as const };
  if (!registration(id)[mode]) return { status: 'unsupported_mode' as const };
  const adapter = adapterFor(id, mode);
  if (!adapter.reportingConfigured())
    return { status: 'missing_credentials' as const };
  return { status: 'configured' as const, adapter };
}

// Explicit projection only. Never serialize factories, credential names, secrets
// or upstream data. Listing the registry performs no external requests.
export function issuerCatalog() {
  const config = settings();
  const { mode, primary } = config;
  const issuers = registeredIssuers.map((id) => {
    const def = registration(id);
    const live = def.live ? adapterFor(id, 'live') : undefined;
    const sandbox = def.sandbox ? adapterFor(id, 'sandbox') : undefined;
    const current = mode === 'sandbox' ? sandbox : live;
    const status = configuredIssuer(id, config).status;
    return {
      id,
      name: def.name,
      documentation: def.documentation,
      products: def.products,
      modes: [...(live ? ['live'] : []), ...(sandbox ? ['sandbox'] : [])],
      reporting: status,
      reports: current ? supported(current) : [],
      transactionsScope: current?.transactionsScope ?? null,
      testCommandsSupported: Boolean(
        def.allowAdminTestCommands && sandbox?.submitTest,
      ),
      testCommandsEnabled: Boolean(
        def.allowAdminTestCommands &&
        sandbox?.submitTest &&
        status === 'configured' &&
        mode === 'sandbox' &&
        process.env.SURF_PROVIDER === id &&
        process.env.SURF_ISSUER_SANDBOX_COMMANDS === 'true',
      ),
      signedTestWebhooks: Boolean(
        sandbox?.verifyTestNotice && def.webhookSecret,
      ),
      liveWrites: false as const,
    };
  });
  return {
    apiVersion: version,
    mode,
    defaultIssuer: primary,
    routes: {
      'virtual-card': providerForProduct('virtual-card'),
      'apple-google-pay': providerForProduct('apple-google-pay'),
    },
    issuers,
  };
}

// One dispatcher for existing widgets and the typed HTTP API. Keep the
// existing widget's select-card and unsupported signals for old clients.
export async function readReport(
  adapter: Omit<IssuerAdapter, 'id'>,
  resource: Report,
  cardId?: string,
) {
  switch (resource) {
    case 'balance':
      return { data: await adapter.balance() };
    case 'cards':
      return { data: await adapter.cards() };
    case 'bins':
      return adapter.bins
        ? { data: await adapter.bins() }
        : { unsupported: true, data: [] };
    case 'gatewayBalance':
      return adapter.gatewayBalance
        ? { data: await adapter.gatewayBalance() }
        : { unsupported: true, data: [] };
    case 'terms':
      return adapter.terms
        ? { data: await adapter.terms() }
        : { unsupported: true, data: [] };
    case 'transactions': {
      const selectCard = adapter.transactionsScope === 'card';
      if (selectCard && !cardId) return { selectCard, data: [] };
      return {
        selectCard,
        data: await adapter.transactions(selectCard ? cardId : undefined),
      };
    }
    default:
      throw new IssuerError(404, 'unknown_report');
  }
}

export async function issuerReport(
  issuer: string,
  resource: string,
  query: Record<string, unknown> = {},
) {
  if (!registeredIssuers.some((id) => id === issuer))
    throw new IssuerError(404, 'unknown_issuer');
  const report = reports.find((name) => name === resource);
  if (!report) throw new IssuerError(404, 'unknown_report');
  const config = settings();
  const id = providerId(issuer);
  const selected = configuredIssuer(id, config);
  if (!selected.adapter)
    throw new IssuerError(
      selected.status === 'missing_credentials' ? 503 : 403,
      selected.status,
    );
  const { adapter } = selected;
  if (!supported(adapter).includes(report))
    throw new IssuerError(422, 'unsupported_report');
  const perCard =
    report === 'transactions' && adapter.transactionsScope === 'card';
  if (Object.keys(query).some((key) => !perCard || key !== 'cardId'))
    throw new IssuerError(400, 'unexpected_parameter');
  let cardId: string | undefined;
  if (perCard) {
    try {
      cardId = identifier(query.cardId);
    } catch {
      throw new IssuerError(400, 'invalid_card_id');
    }
  }
  try {
    const { data } = await readReport(adapter, report, cardId);
    return {
      apiVersion: version,
      issuer: id,
      mode: adapter.mode,
      report,
      data,
    };
  } catch {
    throw new IssuerError(502, 'issuer_unavailable');
  }
}
