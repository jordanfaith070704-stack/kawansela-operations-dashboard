"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import styles from "./operator-register.module.css";

export type RegisterMenuItem = {
  id: string;
  name: string;
  price: number;
  availableCups: number | null;
};

export type RegisterToday = { cups: number; revenue: number };
type RegisterPayment = "cash" | "qris_static";

export type RegisterSale = {
  productId: string;
  quantity: number;
  paymentMethod: RegisterPayment;
  requestId: string;
  expectedUnitPrice: number;
};

export type RegisterResult =
  | { ok: true; total: number }
  | { ok: false; message: string; retryable?: boolean };

type Props = {
  menu: RegisterMenuItem[] | null;
  today?: RegisterToday | null;
  error?: string | null;
  stockNotice?: string | null;
  onReload?: () => void;
  pendingStorageKey?: string;
  timeZone?: string;
  onSubmit: (sale: RegisterSale) => Promise<RegisterResult>;
};

type SaleFeedback = {
  kind: "success" | "error";
  text: string;
};

type SaleAttempt = { sale: RegisterSale; productName: string };

const payments = { cash: "Tunai", qris_static: "QRIS" } as const;
const paymentOptions = Object.entries(payments) as Array<[RegisterPayment, string]>;
const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});
const number = new Intl.NumberFormat("id-ID");
const zoneLabels: Record<string, string> = {
  "Asia/Jakarta": "WIB",
  "Asia/Pontianak": "WIB",
  "Asia/Makassar": "WITA",
  "Asia/Jayapura": "WIT",
};

function createBusinessClock(timeZone: string) {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  });
  const label = new Intl.DateTimeFormat("id-ID", {
    timeZone, weekday: "short", day: "numeric", month: "long", year: "numeric",
  });
  return { date, label, zoneLabel: zoneLabels[timeZone] ?? timeZone };
}

const defaultBusinessClock = createBusinessClock("Asia/Jakarta");
const maxQuantity = 50;
const unknownSaleOutcome = "Penyimpanan belum terkonfirmasi. Coba simpan lagi.";

function readPendingAttempt(key: string): SaleAttempt | null {
  try {
    const value = window.sessionStorage.getItem(key);
    const attempt = value ? JSON.parse(value) as SaleAttempt : null;
    const sale = attempt?.sale;
    if (
      typeof attempt?.productName !== "string" ||
      typeof sale?.productId !== "string" ||
      typeof sale.requestId !== "string" ||
      !Number.isInteger(sale.quantity) || sale.quantity < 1 || sale.quantity > maxQuantity ||
      !Number.isFinite(sale.expectedUnitPrice) || sale.expectedUnitPrice < 0 ||
      (sale.paymentMethod !== "cash" && sale.paymentMethod !== "qris_static")
    ) return null;
    return attempt;
  } catch {
    return null;
  }
}

function savePendingAttempt(key: string | undefined, attempt: SaleAttempt | null) {
  if (!key) return;
  try {
    if (attempt) window.sessionStorage.setItem(key, JSON.stringify(attempt));
    else window.sessionStorage.removeItem(key);
  } catch {
    // Retry remains available in memory when browser storage is restricted.
  }
}

export function OperatorRegister({ menu, today, error, stockNotice, onReload, pendingStorageKey, timeZone, onSubmit }: Props) {
  const [now, setNow] = useState(() => new Date());
  const [selectedId, setSelectedId] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [payment, setPayment] = useState<RegisterPayment | null>(null);
  const [feedback, setFeedback] = useState<SaleFeedback | null>(null);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState<SaleAttempt | null>(null);
  const sending = useRef(false);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const clock = useMemo(() => {
    if (!timeZone) return defaultBusinessClock;
    try {
      return createBusinessClock(timeZone);
    } catch {
      return defaultBusinessClock;
    }
  }, [timeZone]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!pendingStorageKey) return;
    const attempt = readPendingAttempt(pendingStorageKey);
    if (attempt) {
      setSelectedId(attempt.sale.productId);
      setQuantity(attempt.sale.quantity);
      setPayment(attempt.sale.paymentMethod);
      setRetry(attempt);
      setFeedback({ kind: "error", text: unknownSaleOutcome });
    }
  }, [pendingStorageKey]);

  useEffect(() => {
    feedbackRef.current?.scrollIntoView({ block: "nearest" });
  }, [feedback]);

  const selected = menu?.find((item) => item.id === selectedId);
  const available = Math.min(maxQuantity, selected?.availableCups ?? 0);
  const canSubmit = Boolean(selected && payment && quantity <= available);
  const orderName = retry?.productName ?? selected?.name;
  const orderTotal = retry
    ? retry.sale.expectedUnitPrice * retry.sale.quantity
    : (selected?.price ?? 0) * quantity;
  const locked = pending || retry !== null;

  function chooseProduct(item: RegisterMenuItem) {
    if (item.id !== selectedId) {
      setSelectedId(item.id);
      setQuantity(1);
    }
    setFeedback(null);
  }

  function clearOrder() {
    setSelectedId("");
    setQuantity(1);
    setPayment(null);
    setFeedback(null);
  }

  async function saveSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;

    let attempt = retry;
    if (!attempt) {
      if (!selected || !payment || !canSubmit) return;
      attempt = {
        productName: selected.name,
        sale: {
          productId: selected.id,
          quantity,
          paymentMethod: payment,
          expectedUnitPrice: selected.price,
          requestId: crypto.randomUUID(),
        },
      };
    }

    sending.current = true;
    savePendingAttempt(pendingStorageKey, attempt);
    setPending(true);
    setFeedback(null);
    try {
      const result = await onSubmit(attempt.sale);
      if (!result.ok) {
        if (!result.retryable) savePendingAttempt(pendingStorageKey, null);
        setRetry(result.retryable ? attempt : null);
        setFeedback({ kind: "error", text: result.message });
        return;
      }

      savePendingAttempt(pendingStorageKey, null);
      setRetry(null);
      clearOrder();
      setFeedback({
        kind: "success",
        text: `Tersimpan. ${attempt.sale.quantity} ${attempt.productName} · ${payments[attempt.sale.paymentMethod]} · ${currency.format(result.total)}`,
      });
    } catch {
      setRetry(attempt);
      setFeedback({ kind: "error", text: unknownSaleOutcome });
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return (
    <section className={styles.register} aria-label="Kasir">
      <div className={styles.today}>
        <time dateTime={clock.date.format(now)} suppressHydrationWarning>
          {clock.label.format(now)} · {clock.zoneLabel}
        </time>
        {today ? (
          <span><strong>{number.format(today.cups)} gelas terjual</strong> · {currency.format(today.revenue)}</span>
        ) : null}
      </div>

      {feedback?.kind === "success" ? (
        <p className={styles.success} role="status" ref={feedbackRef}>{feedback.text}</p>
      ) : null}

      {error ? (
        <div className={styles.notice} role="alert">
          <p>{error}</p>
          {onReload ? <button type="button" onClick={onReload}>Muat ulang</button> : null}
        </div>
      ) : null}

      {stockNotice ? <p className={styles.notice} role="status">{stockNotice}</p> : null}

      {menu?.length ? (
        <ul className={styles.menu} aria-label="Menu minuman">
          {menu.map((item) => {
            const isAmericano = item.name.normalize("NFKC").trim().toLocaleLowerCase("id-ID") === "americano";
            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-pressed={selectedId === item.id}
                  className={styles.menuItem}
                  disabled={locked || !item.availableCups}
                  onClick={() => chooseProduct(item)}
                >
                  <span className={styles.menuInfo}>
                    <strong>{item.name}</strong>
                    <span>{currency.format(item.price)}</span>
                  </span>
                  {isAmericano ? (
                    <Image src="/menu/americano.webp" alt="" width={56} height={56} className={styles.menuPhoto} />
                  ) : null}
                  <span className={styles.menuStock} data-available={Boolean(item.availableCups)}>
                    {item.availableCups === null ? "Stok belum dimuat" : (
                      <><strong>{number.format(item.availableCups)}</strong> gelas siap jual</>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : !error ? (
        <p className={styles.notice} role="status">{menu ? "Belum ada menu untuk dijual." : "Memuat menu…"}</p>
      ) : null}

      {orderName ? (
        <form className={styles.order} onSubmit={saveSale} aria-label="Catat penjualan" aria-busy={pending}>
          <div className={styles.orderHead}>
            <strong>{orderName}</strong>
            {locked ? null : <button type="button" className={styles.cancel} onClick={clearOrder}>Batal</button>}
          </div>

          <div className={styles.orderControls}>
            <fieldset className={styles.control} disabled={locked}>
              <legend>Jumlah gelas</legend>
              <div className={styles.quantity}>
                <button type="button" aria-label="Kurangi jumlah" disabled={quantity <= 1} onClick={() => setQuantity((value) => value - 1)}>−</button>
                <output aria-live="polite">{quantity}</output>
                <button type="button" aria-label="Tambah jumlah" disabled={quantity >= available} onClick={() => setQuantity((value) => value + 1)}>+</button>
              </div>
            </fieldset>

            <fieldset className={styles.control} disabled={locked}>
              <legend>Pembayaran</legend>
              <div className={styles.payments}>
                {paymentOptions.map(([method, label]) => (
                  <label key={method} className={styles.payment}>
                    <input type="radio" name="payment" checked={payment === method} onChange={() => setPayment(method)} />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          {feedback?.kind === "error" ? (
            <p className={styles.notice} role="alert" ref={feedbackRef}>{feedback.text}</p>
          ) : payment === "qris_static" ? (
            <p className={styles.hint}>Simpan setelah pembayaran diterima.</p>
          ) : null}

          {!retry && quantity > available ? (
            <p className={styles.hint}>Stok berubah. Kurangi jumlah atau pilih minuman lain.</p>
          ) : null}

          <button type="submit" className={styles.save} disabled={pending || (!retry && !canSubmit)}>
            {pending ? "Menyimpan…" : retry ? "Coba simpan lagi" : `Simpan · ${currency.format(orderTotal)}`}
          </button>
        </form>
      ) : null}
    </section>
  );
}
