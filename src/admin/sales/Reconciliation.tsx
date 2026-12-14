import LiveSales from './LiveSales';
import '../finance/finance.css';
import './sales.css';
import './reconciliation.css';

export default function Reconciliation(){
  return <main className="sf-page sc-sales sc-recon">
    <h1>Reconciliation</h1>
    <p>Сверка платежей за выпуск карт · USDT в сети TRON</p>
    <LiveSales reconciliation />
  </main>;
}
