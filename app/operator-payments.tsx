import { Banknote, QrCode, Wallet } from "lucide-react";
import type { DailySales, Payment } from "@/lib/operator-payments";
import s from "./operator-payments.module.css";

const methods = {
  cash: { name: "Tunai", icon: Banknote },
  qris: { name: "QRIS", icon: QrCode },
  other: { name: "Lainnya", icon: Wallet },
};
const money = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const count = new Intl.NumberFormat("id-ID");
const percentage = new Intl.NumberFormat("id-ID", {style:"percent",maximumFractionDigits:0});

function Amount({value}:{value?: number}) {
  const label = value == null ? "—" : money.format(value);
  return <strong data-long={label.length > 12 || undefined}>{label}</strong>;
}

export function DailyPaymentSplit({sales}:{sales?:DailySales | null}) {
  const visible: Payment["method"][] = ["cash", "qris"];
  if (sales?.other) visible.push("other");
  return <div className={s.split} role="group" aria-label="Penjualan bersih hari ini per metode">
    {visible.map(method => {
      const {icon: Icon, name} = methods[method];
      return <div key={method} data-method={method}>
        <span><Icon size={17} aria-hidden="true"/>{name}</span>
        <Amount value={sales?.[method]} />
      </div>;
    })}
  </div>;
}

export function OperatorPaymentReport({rows,loading}:{rows:Payment[] | null; loading:boolean}) {
  if (!rows || loading) return <div role="status" className={s.report}>
    {loading ? "Memuat rincian pembayaran…" : "Rincian pembayaran belum tersedia. Coba muat ulang."}
  </div>;
  const total = rows.reduce((sum,p)=>sum+p.amount,0);
  const refund = rows.reduce((sum,p)=>sum+p.gross-p.amount,0);
  return <section className={s.report} aria-label="Rincian pembayaran">
    <h2>Rincian pembayaran</h2>
    <div className={s.track} aria-hidden="true">
      {total>0 && rows.map(p=><i key={p.method} data-method={p.method} style={{flexGrow:p.amount/total}}/>)}
    </div>
    {rows.map(p=>{
      const {icon:Icon, name}=methods[p.method];
      return <div className={s.line} key={p.method} data-method={p.method}>
        <span className={s.icon}><Icon size={21} aria-hidden="true"/></span>
        <div><b>{name}</b><small>{count.format(p.receipts)} struk</small></div>
        <div><Amount value={p.amount}/>{total>0 && <small>{percentage.format(p.amount/total)}</small>}</div>
      </div>;
    })}
    {refund >= .5 && <p className={s.note}>Sudah dikurangi refund {money.format(refund)}. Struk yang direfund penuh tidak dihitung.</p>}
  </section>;
}
