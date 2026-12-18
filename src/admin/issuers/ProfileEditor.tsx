import { useEffect, useRef, useState } from 'react';
import { Cross } from '@strapi/icons';
import { labels, products, type Profile } from '../../finance/issuers/planning';
import type { Product } from '../../finance/issuers/contract';

export function units(raw: string, max = 999_999_999) {
  const match = /^(\d{1,7})(?:[,.](\d{1,2}))?$/.exec(raw.trim());
  if (!match) throw new Error('Введите число с точностью до сотых.');
  const value =
    Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (value > max)
    throw new Error(
      'Максимальное значение — ' + (max / 100).toLocaleString('ru-RU') + '.',
    );
  return value;
}

function Amount({
  name,
  label,
  value,
  optional = false,
}: {
  name: string;
  label: string;
  value: number | null;
  optional?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        type="text"
        name={name}
        inputMode="decimal"
        defaultValue={
          value === null ? '' : String(value / 100).replace('.', ',')
        }
        required={!optional}
        placeholder={optional ? 'Общий лимит' : '0'}
        autoComplete="off"
      />
    </label>
  );
}

function readForm(profile: Profile, form: HTMLFormElement): Profile {
  const raw = new FormData(form);
  const value = (key: string) => String(raw.get(key) ?? '').trim();
  const read = (key: string, max?: number) => {
    try {
      return units(value(key), max);
    } catch (e) {
      (form.elements.namedItem(key) as HTMLInputElement).focus();
      throw e;
    }
  };
  const terms = (p: Product) => ({
    costBps: read(p + '-cost', 9999),
    retailBps: read(p + '-retail', 9999),
    fixedCents: read(p + '-fixed', 1_000_000),
    dailyCents: value(p + '-daily') ? read(p + '-daily') : null,
  });
  return {
    id: profile.id,
    name: value('issuerName'),
    dailyCents: read('daily'),
    active: raw.has('active'),
    wallets: raw.has('wallets'),
    terms: {
      'virtual-card': terms('virtual-card'),
      'apple-google-pay': terms('apple-google-pay'),
    },
  };
}

export function ProfileEditor({
  profile,
  close,
  save,
  busy,
  error,
}: {
  profile: Profile;
  close: () => void;
  save: (p: Profile) => void;
  busy: boolean;
  error: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [invalid, setInvalid] = useState('');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLInputElement>('input')?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="issuer-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            setInvalid('');
            save(readForm(profile, e.currentTarget));
          } catch (err) {
            setInvalid((err as Error).message);
          }
        }}
      >
        <div className="im-row">
          <h2 id="issuer-title">
            {profile.id ? 'Настройки эмитента' : 'Новый эмитент'}
          </h2>
          <button
            type="button"
            className="im-icon"
            disabled={busy}
            onClick={close}
            aria-label="Закрыть"
          >
            <Cross />
          </button>
        </div>
        <fieldset disabled={busy}>
          <div className="im-grid">
            <label>
              Название
              <input
                name="issuerName"
                defaultValue={profile.name}
                placeholder="Название эмитента"
                maxLength={64}
                required
                autoComplete="off"
              />
            </label>
            <Amount
              name="daily"
              value={profile.dailyCents}
              label="Общий лимит в день, USD"
            />
          </div>
          <div className="im-options">
            <label>
              <input
                type="checkbox"
                name="active"
                defaultChecked={profile.active}
              />
              Доступен для назначения
            </label>
            <label>
              <input
                type="checkbox"
                name="wallets"
                defaultChecked={profile.wallets}
              />
              Поддерживает Apple Pay и Google Pay
            </label>
          </div>
          <h3>Условия пополнения</h3>
          <p>
            Оба процента считаются от суммы клиента. Фиксированная плата
            прибавляется к комиссии эмитента.
          </p>
          {products.map((p) => {
            const t = profile.terms[p];
            return (
              <fieldset key={p} className="im-prices">
                <legend>{labels[p]}</legend>
                <Amount
                  name={p + '-cost'}
                  value={t.costBps}
                  label="Эмитент, %"
                />
                <Amount
                  name={p + '-fixed'}
                  value={t.fixedCents}
                  label="Доплата, USD"
                />
                <Amount
                  name={p + '-retail'}
                  value={t.retailBps}
                  label="Клиент, %"
                />
                <Amount
                  name={p + '-daily'}
                  value={t.dailyCents}
                  label="Лимит в день, USD"
                  optional
                />
              </fieldset>
            );
          })}
          <p>
            Оставьте лимит продукта пустым, чтобы использовать общий. Ноль
            блокирует пополнения. Из лимита вычитаются сумма на карту и комиссия
            эмитента.
          </p>
        </fieldset>
        {(invalid || error) && <p role="alert">{invalid || error}</p>}
        <footer className="im-tools">
          <button type="button" onClick={close} disabled={busy}>
            Отмена
          </button>
          <button className="im-primary" disabled={busy}>
            {profile.id ? 'Сохранить изменения' : 'Создать эмитента'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
