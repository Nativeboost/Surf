import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { quoteLoad } from './program';
import {
  allowance,
  eligible,
  products,
  labels,
  type Plan,
  type Profile,
  type Terms,
} from './planning';

export const plans = 'api::issuer-plan.issuer-plan';

export class PlanError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function fields(raw: unknown, keys: string[]): Record<string, unknown> {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).length !== keys.length ||
    !keys.every((k) => Object.hasOwn(raw, k))
  )
    throw new PlanError('Проверьте состав полей.');
  return raw as Record<string, unknown>;
}

function amount(raw: unknown, max = 999_999_999) {
  if (
    typeof raw !== 'number' ||
    !Number.isSafeInteger(raw) ||
    raw < 0 ||
    raw > max
  )
    throw new PlanError('Проверьте сумму или процент.');
  return raw;
}

function terms(raw: unknown): Terms {
  const t = fields(raw, ['retailBps', 'costBps', 'fixedCents', 'dailyCents']);
  const retailBps = amount(t.retailBps, 9999),
    costBps = amount(t.costBps, 9999),
    fixedCents = amount(t.fixedCents, 1_000_000);
  // Both percentages use the gross customer amount. Even the largest permitted
  // receipt must cover issuer fees. Check smaller receipts individually too.
  if ((retailBps - costBps) * 100 < fixedCents)
    throw new PlanError(
      'Комиссия клиента должна покрывать расходы эмитента хотя бы при пополнении на 10 000 USD.',
    );
  return {
    retailBps,
    costBps,
    fixedCents,
    dailyCents: t.dailyCents === null ? null : amount(t.dailyCents),
  };
}

function saveProfile(plan: Plan, raw: unknown) {
  const p = fields(raw, [
    'id',
    'name',
    'dailyCents',
    'wallets',
    'active',
    'terms',
  ]);
  if (
    typeof p.name !== 'string' ||
    typeof p.id !== 'string' ||
    typeof p.wallets !== 'boolean' ||
    typeof p.active !== 'boolean'
  )
    throw new PlanError('Проверьте данные эмитента.');
  const name = p.name.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&+'’()_-]{0,63}$/u.test(name))
    throw new PlanError(
      'Укажите название до 64 символов. Начните с буквы или цифры.',
    );
  const index = plan.profiles.findIndex((i) => i.id === p.id);
  if (p.id && index < 0) throw new PlanError('Эмитент не найден.');
  if (
    plan.profiles.some(
      (i) => i.id !== p.id && i.name.toLowerCase() === name.toLowerCase(),
    )
  )
    throw new PlanError('Эмитент с таким названием уже есть.');
  const prices = fields(p.terms, products);
  const profile: Profile = {
    id: p.id || randomUUID(),
    name,
    dailyCents: amount(p.dailyCents),
    wallets: p.wallets,
    active: p.active,
    terms: {
      'virtual-card': terms(prices['virtual-card']),
      'apple-google-pay': terms(prices['apple-google-pay']),
    },
  };
  for (const product of products) {
    if (plan.assignments[product] === profile.id && !eligible(profile, product))
      throw new PlanError(
        'Сначала снимите назначение на ' + labels[product] + '.',
      );
  }
  if (index < 0) plan.profiles.push(profile);
  else plan.profiles[index] = profile;
}

function assign(plan: Plan, raw: unknown) {
  const ids = fields(raw, products);
  for (const product of products) {
    const id = ids[product];
    if (id === null) {
      plan.assignments[product] = null;
      continue;
    }
    const profile = plan.profiles.find((i) => i.id === id);
    if (!profile || !eligible(profile, product))
      throw new PlanError(
        'Выберите доступного эмитента для ' + labels[product] + '.',
      );
    plan.assignments[product] = profile.id;
  }
}

function simulate(plan: Plan, raw: unknown, record: boolean) {
  const input = fields(raw, ['day', 'product', 'customerCents']);
  const product = products.find((p) => p === input.product);
  if (!product) throw new PlanError('Выберите продукт.');
  if (input.day !== plan.day)
    throw new PlanError('Начался новый день UTC. Обновите данные.', 409);
  const profile = plan.profiles.find((i) => i.id === plan.assignments[product]);
  if (!profile || !eligible(profile, product))
    throw new PlanError('Назначьте эмитента для ' + labels[product] + '.');
  const cents = amount(input.customerCents, 1_000_000);
  if (!cents) throw new PlanError('Сумма должна быть больше нуля.');
  let quote: ReturnType<typeof quoteLoad>;
  try {
    quote = quoteLoad(cents, {
      ...profile.terms[product],
      version: 'plan-' + plan.revision,
      basis: 'gross',
      minimumNetCents: 1,
    });
  } catch {
    throw new PlanError(
      'Сумма слишком мала для выбранных комиссий. Увеличьте сумму или измените тариф.',
    );
  }
  const { remainingCents } = allowance(plan, profile, product);
  const fits = quote.grossCents <= remainingCents;
  if (record) {
    if (!fits) throw new PlanError('Недостаточно дневного лимита.');
    const spent = (plan.usage[profile.id] ??= {
      'virtual-card': 0,
      'apple-google-pay': 0,
    });
    spent[product] += quote.grossCents;
  }
  return { ...quote, product, issuer: profile.name, remainingCents, fits };
}

export type PlanResult = { plan: Plan; quote?: ReturnType<typeof simulate> };

export function protectPlans(app: Core.Strapi) {
  // Forbid Content Manager reads and writes even if a role is granted later.
  app.documents.use(async (ctx, next) => {
    if (ctx.uid === plans)
      throw new errors.ForbiddenError('Private issuer plans');
    return next();
  });
}

export async function managePlans(
  app: Core.Strapi,
  actor: string,
  command?: unknown,
): Promise<PlanResult> {
  // Low-volume admin snapshots retain prior terms and the editor. The version
  // guards both stale forms and repeated clicks. Usage belongs to the issuer ID,
  // even after a rename, reassignment or limit reduction.
  return app.db.transaction(async ({ trx }) => {
    if (app.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082352, 2)');
    const day = new Date().toISOString().slice(0, 10);
    const latest = await app.db
      .query(plans)
      .findOne({ orderBy: { revision: 'desc' } });
    const plan: Plan = latest
      ? latest.snapshot
      : {
          revision: 0,
          day,
          profiles: [],
          assignments: { 'virtual-card': null, 'apple-google-pay': null },
          usage: {},
        };
    if (plan.day !== day) {
      plan.day = day;
      plan.usage = {};
    }
    if (command === undefined) return { plan };
    const { revision, action, data } = fields(command, [
      'revision',
      'action',
      'data',
    ]);
    if (revision !== plan.revision)
      throw new PlanError(
        'Данные изменились. Обновите страницу и повторите действие.',
        409,
      );
    let quote;
    switch (action) {
      case 'save':
        saveProfile(plan, data);
        break;
      case 'assign':
        assign(plan, data);
        break;
      case 'preview':
        return { plan, quote: simulate(plan, data, false) };
      case 'record':
        quote = simulate(plan, data, true);
        break;
      default:
        throw new PlanError('Неизвестное действие.');
    }
    plan.revision++;
    await app.db
      .query(plans)
      .create({
        data: { actor, action, revision: plan.revision, snapshot: plan },
      });
    return { plan, quote };
  });
}
