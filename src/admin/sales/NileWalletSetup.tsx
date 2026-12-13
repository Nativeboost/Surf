import { useCallback, useEffect, useRef, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import type { Sale } from './SalesPage';

type PublicAccount = {
  account: string;
  firstAddress: string;
  reference: string;
};
type CheckoutView = {
  invoiceCode: string;
  network: string;
  asset: string;
  totalCents: number;
  state: string;
  address: string | null;
  qr?: string;
};

async function verifyInvoice(sale: Sale, view: CheckoutView) {
  if (
    view.invoiceCode !== 'SC-' + sale.reference ||
    view.network !== 'TRON_NILE' ||
    view.asset !== 'USDT' ||
    view.totalCents !== sale.totalCents ||
    sale.checkoutMode !== 'tron_nile'
  )
    throw new Error('Реквизиты клиентского счёта не совпали с заказом Strapi.');
  if (view.state !== 'awaiting')
    return 'Счёт уже закрыт. Для новой проверки создайте тестовый заказ.';
  if (
    !view.qr?.startsWith('data:image/svg+xml;base64,') ||
    view.address !== sale.testDestination
  )
    throw new Error('Адрес счёта не совпал с адресом заказа.');
  const image = new Image();
  image.src = view.qr;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Браузер не смог проверить изображение QR.');
  ctx.drawImage(image, 0, 0, 256, 256);
  const { default: jsQR } = await import('jsqr');
  const decoded = jsQR(ctx.getImageData(0, 0, 256, 256).data, 256, 256);
  if (decoded?.data !== sale.testDestination)
    throw new Error('Содержимое QR не совпало с адресом заказа.');
  return 'QR проверен. Закодированный адрес совпадает с адресом заказа Strapi.';
}

export function NileWalletSetup({
  connected,
  onInvoice,
}: {
  connected: boolean;
  onInvoice: (sale: Sale, message: string) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const active = useRef(false);
  const [descriptor, setDescriptor] = useState<PublicAccount>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const { post } = useFetchClient();
  const connect = useCallback(
    async (publicAccount: PublicAccount) => {
      if (active.current) return;
      setDescriptor(publicAccount);
      active.current = true;
      setBusy(true);
      setFailure('');
      const { account, firstAddress, reference } = publicAccount;
      try {
        const { data } = await post<{ sale: Sale; view: CheckoutView }>(
          '/surf-finance/sales/nile-first-invoice',
          { account, firstAddress, reference },
        );
        onInvoice(data.sale, await verifyInvoice(data.sale, data.view));
      } catch (e) {
        const httpError = e as {
          response?: { data?: { error?: { message?: string } } };
        };
        setFailure(
          httpError.response?.data?.error?.message ||
            (e instanceof Error ? e.message : 'Не удалось проверить счёт.'),
        );
      } finally {
        active.current = false;
        setBusy(false);
      }
    },
    [post, onInvoice],
  );
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      const value = event.data;
      if (
        !frame.current ||
        event.source !== frame.current.contentWindow ||
        event.origin !== 'null' ||
        value?.type !== 'surf-nile-public-account' ||
        typeof value.account !== 'string' ||
        !/^xpub[1-9A-HJ-NP-Za-km-z]{107}$/.test(value.account) ||
        typeof value.firstAddress !== 'string' ||
        !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value.firstAddress) ||
        typeof value.reference !== 'string' ||
        !/^[0-9a-f-]{36}$/.test(value.reference)
      )
        return;
      void connect({
        account: value.account,
        firstAddress: value.firstAddress,
        reference: value.reference,
      });
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [connect]);
  return (
    <div>
      {!descriptor && (
        <iframe
          ref={frame}
          title="Локальная настройка кошелька TRON Nile"
          className="sc-wallet-frame"
          sandbox="allow-scripts allow-forms allow-downloads"
          referrerPolicy="no-referrer"
          src={'/surf-nile-wallet/setup' + (connected ? '#restore' : '')}
        />
      )}
      {busy && (
        <p role="status">Проверяем счёт Apple &amp; Google Pay и его QR…</p>
      )}
      {failure && (
        <div role="alert">
          <p>{failure}</p>
          <button
            type="button"
            onClick={() => descriptor && void connect(descriptor)}
          >
            Повторить проверку
          </button>
        </div>
      )}
    </div>
  );
}
