import { useEffect, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import { ArrowClockwise, Pencil, Plus } from '@strapi/icons';
import { useTheme } from 'styled-components';
import type { Product } from '../../finance/issuers/contract';
import type { PlanResult } from '../../finance/issuers/management';
import {
  allowance,
  blankProfile,
  eligible,
  labels,
  planningPath,
  products,
  type Assignments,
  type Plan,
  type Profile,
} from '../../finance/issuers/planning';
import { ProfileEditor, units } from './ProfileEditor';
import './issuers.css';

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
});
const money = (cents: number) => usd.format(cents / 100);
const percent = (bps: number) => (bps / 100).toLocaleString('ru-RU') + '%';
function message(err: unknown) {
  const { status, message } = err as { status?: number; message?: string };
  if (status === 403) return 'Доступ только для суперадминистраторов.';
  if ((status === 400 || status === 409) && message) return message;
  return 'Не удалось получить ответ Strapi. Обновите данные и попробуйте ещё раз.';
}

function ProductCard({
  plan,
  product,
  id,
  change,
  disabled,
}: {
  plan: Plan;
  product: Product;
  id: string | null;
  change: (value: string | null) => void;
  disabled: boolean;
}) {
  const options = plan.profiles.filter((p) => eligible(p, product));
  const issuer = options.find((p) => p.id === id);
  const terms = issuer?.terms[product];
  return (
    <section className="im-panel">
      <div className="im-title">
        <span className={'im-card ' + product} aria-hidden="true" />
        <h3>{labels[product]}</h3>
        {product === 'apple-google-pay' && (
          <small>Apple Pay и Google Pay</small>
        )}
      </div>
      <select
        aria-label={'Эмитент для ' + labels[product]}
        disabled={disabled || (!id && !options.length)}
        value={id ?? ''}
        onChange={(e) => change(e.target.value || null)}
      >
        <option value="">Не назначен</option>
        {options.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {issuer && terms ? (
        <dl>
          <div>
            <dt>Эмитент</dt>
            <dd>
              {percent(terms.costBps)}
              {terms.fixedCents > 0 ? ' + ' + money(terms.fixedCents) : ''}
            </dd>
          </div>
          <div>
            <dt>Клиент</dt>
            <dd>{percent(terms.retailBps)}</dd>
          </div>
          <div>
            <dt>Осталось на сегодня</dt>
            <dd>{money(allowance(plan, issuer, product).remainingCents)}</dd>
          </div>
        </dl>
      ) : (
        <p>
          {!options.length && product === 'apple-google-pay'
            ? 'Для Business отметьте поддержку обоих кошельков в настройках эмитента.'
            : 'Выберите эмитента, чтобы увидеть комиссии и доступный лимит.'}
        </p>
      )}
    </section>
  );
}

function Registry({
  plan,
  edit,
  disabled,
}: {
  plan: Plan;
  edit: (p: Profile) => void;
  disabled: boolean;
}) {
  return (
    <section className="im-panel im-registry">
      <div className="im-row">
        <h2>
          Список эмитентов <small>{plan.profiles.length}</small>
        </h2>
        <small>Лимиты обновляются в 00:00 UTC</small>
      </div>
      {!plan.profiles.length ? (
        <p>
          Добавьте первого эмитента, задайте комиссии и назначьте его на один
          или оба продукта.
        </p>
      ) : (
        plan.profiles.map((p) => {
          const names = products.filter((k) => plan.assignments[k] === p.id);
          const { usedCents } = allowance(plan, p, 'virtual-card');
          return (
            <div className="im-item" key={p.id}>
              <div>
                <h3>{p.name}</h3>
                <small>
                  {!p.active
                    ? 'Приостановлен'
                    : p.wallets
                      ? 'Apple Pay и Google Pay'
                      : 'Только Flex+'}
                </small>
              </div>
              <div className="im-tools">
                {names.length ? (
                  names.map((k) => (
                    <span className={'im-tag ' + k} key={k}>
                      {labels[k]}
                    </span>
                  ))
                ) : (
                  <small>Без назначения</small>
                )}
              </div>
              <div className="im-limit">
                <small>Использовано за день</small>
                <strong>
                  {money(usedCents)} <small>из</small> {money(p.dailyCents)}
                </strong>
                <progress
                  value={Math.min(usedCents, p.dailyCents)}
                  max={p.dailyCents || 1}
                  aria-label={'Лимит ' + p.name}
                />
              </div>
              <button
                disabled={disabled}
                aria-label={'Изменить ' + p.name}
                onClick={() => edit(p)}
              >
                <Pencil />
                Изменить
              </button>
            </div>
          );
        })
      )}
    </section>
  );
}

function Workspace({ initial }: { initial: Plan }) {
  const { post } = useFetchClient();
  const [plan, setPlan] = useState(initial);
  const [chosen, setChosen] = useState<Assignments>(initial.assignments);
  const [editing, edit] = useState<Profile>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const [calculator, setCalculator] = useState(false);
  const [notice, notify] = useState('');
  const [preview, setPreview] = useState<PlanResult['quote']>();
  const [product, choose] = useState<Product>(
    products.find((p) => initial.assignments[p]) ?? products[0],
  );
  const [input, setInput] = useState('100');
  const dirty = products.some((p) => plan.assignments[p] !== chosen[p]);
  const assigned = products.filter((p) => !!plan.assignments[p]);
  function clear() {
    fail('');
    notify('');
    setPreview(undefined);
    setCalculator(false);
  }
  async function submit(
    action: 'save' | 'assign' | 'preview' | 'record',
    data: unknown,
  ) {
    if (busy) return;
    setBusy(true);
    clear();
    setCalculator(action === 'record' || action === 'preview');
    try {
      const { data: result } = await post<PlanResult>(planningPath, {
        action,
        data,
        revision: plan.revision,
      });
      setPlan(result.plan);
      setChosen(result.plan.assignments);
      edit(undefined);
      if (action === 'preview') setPreview(result.quote);
      if (action === 'record')
        notify(
          'В тестовом лимите учтено ' + money(result.quote!.grossCents) + '.',
        );
      if (action === 'save') notify('Настройки эмитента сохранены.');
      if (action === 'assign') {
        notify('Тестовые назначения сохранены.');
        if (!result.plan.assignments[product])
          choose(
            products.find((p) => result.plan.assignments[p]) ?? products[0],
          );
      }
    } catch (err) {
      fail(message(err));
    } finally {
      setBusy(false);
    }
  }
  function simulate(record: boolean) {
    try {
      const customerCents = units(input, 1_000_000);
      if (!customerCents) throw new Error('Введите сумму больше нуля.');
      void submit(record ? 'record' : 'preview', {
        product,
        customerCents,
        day: plan.day,
      });
    } catch (e) {
      setCalculator(true);
      fail((e as Error).message);
    }
  }
  function open(profile: Profile) {
    clear();
    edit(profile);
  }
  const feedback = (
    <>
      {!editing && error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </>
  );
  return (
    <>
      <header className="im-row">
        <div>
          <div className="im-title">
            <h1>Эмитенты</h1>
            <span className="im-mode">Симуляция</span>
          </div>
          <p>
            Тесты проходят без связи с эмитентами и списаний. Карты и тарифы
            клиентов остаются прежними.
          </p>
        </div>
        <div className="im-tools">
          <button
            className="im-icon"
            disabled={busy || dirty}
            onClick={() => window.location.reload()}
            title="Обновить данные"
            aria-label="Обновить данные"
          >
            <ArrowClockwise />
          </button>
          <button
            disabled={busy || dirty}
            className="im-primary"
            onClick={() => open(blankProfile())}
          >
            <Plus />
            Добавить эмитента
          </button>
        </div>
      </header>
      {!calculator && feedback}
      <div className="im-row im-assign">
        <h2>Назначения</h2>
        <div className="im-tools">
          {dirty && (
            <button
              disabled={busy}
              onClick={() => {
                clear();
                setChosen(plan.assignments);
              }}
            >
              Отменить
            </button>
          )}
          <button
            className={dirty ? 'im-primary' : ''}
            disabled={!dirty || busy}
            onClick={() => submit('assign', chosen)}
          >
            Сохранить назначения
          </button>
        </div>
      </div>
      <div className="im-grid">
        {products.map((p) => (
          <ProductCard
            key={p}
            plan={plan}
            product={p}
            id={chosen[p]}
            disabled={busy}
            change={(id) => {
              clear();
              setChosen({ ...chosen, [p]: id });
            }}
          />
        ))}
      </div>
      {chosen['virtual-card'] &&
        chosen['virtual-card'] === chosen['apple-google-pay'] && (
          <p>Оба продукта используют общий дневной лимит эмитента.</p>
        )}
      <Registry plan={plan} edit={open} disabled={busy || dirty} />
      <section className="im-panel">
        <h2>Проверка пополнения</h2>
        {!assigned.length ? (
          <p>Сохраните назначение, чтобы проверить комиссии и дневной лимит.</p>
        ) : (
          <>
            <p>
              За один раз можно проверить до 10 000 USD. Расчёт не расходует
              лимит.
            </p>
            <form
              className="im-tools im-test"
              onSubmit={(e) => {
                e.preventDefault();
                simulate(false);
              }}
            >
              <label>
                Продукт
                <select
                  disabled={busy || dirty}
                  value={product}
                  onChange={(e) => {
                    clear();
                    choose(e.target.value as Product);
                  }}
                >
                  {assigned.map((p) => (
                    <option key={p} value={p}>
                      {labels[p]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Сумма клиента, USD
                <input
                  disabled={busy || dirty}
                  value={input}
                  required
                  inputMode="decimal"
                  onChange={(e) => {
                    clear();
                    setInput(e.target.value);
                  }}
                />
              </label>
              <button className="im-primary" disabled={busy || dirty}>
                Рассчитать
              </button>
            </form>
            {calculator && feedback}
            {preview && (
              <div className="im-quote" aria-live="polite">
                <h3>
                  {labels[preview.product]} · {preview.issuer}
                </h3>
                <dl>
                  {[
                    ['Комиссия клиента', preview.retailFeeCents],
                    ['На карту', preview.netCents],
                    ['Комиссия эмитента', preview.feeCents],
                    ['Доход Surf', preview.marginCents],
                    ['Расход лимита', preview.grossCents],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{money(Number(value))}</dd>
                    </div>
                  ))}
                </dl>
                <div className="im-row">
                  <p>
                    {preview.fits
                      ? 'Останется после теста ' +
                        money(preview.remainingCents - preview.grossCents)
                      : 'Превышен дневной лимит. Доступно ' +
                        money(preview.remainingCents)}
                  </p>
                  <button
                    type="button"
                    disabled={busy || !preview.fits}
                    onClick={() => simulate(true)}
                  >
                    Учесть в тестовом лимите
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
      {editing && (
        <ProfileEditor
          profile={editing}
          busy={busy}
          error={error}
          save={(p) => submit('save', p)}
          close={() => {
            fail('');
            edit(undefined);
          }}
        />
      )}
    </>
  );
}

export default function IssuersPage() {
  const { get } = useFetchClient();
  const [initial, start] = useState<Plan>();
  const [error, fail] = useState('');
  const theme = useTheme();
  useEffect(() => {
    const controller = new AbortController();
    get<PlanResult>(planningPath, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) start(data.plan);
      })
      .catch((err) => {
        if (!controller.signal.aborted) fail(message(err));
      });
    return () => controller.abort();
  }, [get]);
  return (
    <main
      className="im-page"
      data-dark={
        (
          theme as { colors?: { neutral0?: string } }
        ).colors?.neutral0?.toLowerCase() === '#212134'
      }
    >
      <div className="im-content">
        {error ? (
          <p role="alert">{error}</p>
        ) : initial ? (
          <Workspace initial={initial} />
        ) : (
          <p>Загрузка эмитентов…</p>
        )}
      </div>
    </main>
  );
}
