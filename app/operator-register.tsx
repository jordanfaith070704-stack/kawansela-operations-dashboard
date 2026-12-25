"use client";

import { Banknote, CalendarDays, Plus, QrCode } from "lucide-react";
import type { DailySales } from "@/lib/operator-payments";
import { DailyPaymentSplit } from "./operator-payments";
import { CupArt } from "./kawan-art";
import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import styles from "./operator-register.module.css";

const menuPhotos: Record<string, [string,number,number]> = {"kopi susu kawan":["coffee",19.2,50],"kopi susu sela":["coffee",50,50],"americano":["coffee",80.9,50],"matcha":["other",30.3,31.65],"hazelnut choco":["other",69.5,31.65],"chocolate":["other",30.3,68.4],"lychee tea":["other",69.5,68.4]};

export type RegisterMenuItem = {
  id: string;
  name: string;
  price: number;
  availableCups: number | null;
  drinkCups?: number | null;
};

export type RegisterToday = DailySales;
type RegisterPayment = "cash" | "qris_static";

export type RegisterSale = {
  productId: string;
  quantity: number;
  paymentMethod: RegisterPayment;
  requestId: string;
  expectedUnitPrice: number;
};

export type RegisterOrderItem = {
  productId: string;
  quantity: number;
  expectedUnitPrice: number;
};

export type RegisterOrder = {
  requestId: string;
  items: RegisterOrderItem[];
  paymentMethod: RegisterPayment;
};

export type RegisterResult =
  | { ok: true; total: number }
  | { ok: false; message: string; retryable?: boolean };

type Props = {
  menu: RegisterMenuItem[] | null;
  today?: RegisterToday | null;
  error?: string | null;
  stockNotice?: string | null;
  availablePackaging?: number | null;
  onReload?: () => void;
  onOpenPackaging?: () => void;
  onOpenProduction?: () => void;
  onReviewClose?: () => void;
  closed?: boolean;
  pendingStorageKey?: string;
  timeZone?: string;
  onSubmit: (sale: RegisterSale) => Promise<RegisterResult>;
  onSubmitOrder: (order: RegisterOrder) => Promise<RegisterResult>;
};

type SaleFeedback = {
  kind: "success" | "error";
  text: string;
};

type CartLine = RegisterOrderItem & { name: string };
type OrderAttempt = {
  kind: "order";
  requestId: string;
  startedAt?: number;
  items: CartLine[];
  paymentMethod: RegisterPayment;
};
type LegacyAttempt = { kind: "legacy"; sale: RegisterSale; productName: string };
type PendingAttempt = (OrderAttempt | LegacyAttempt) & { deviceCopy?: boolean };

const payments = { cash: "Tunai", qris_static: "QRIS" } as const;
const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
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
  const shortDate = new Intl.DateTimeFormat("id-ID", { timeZone, day: "numeric", month: "short", year: "numeric" });
  return { date, label, shortDate, zoneLabel: zoneLabels[timeZone] ?? timeZone };
}

const defaultBusinessClock = createBusinessClock("Asia/Jakarta");
const maxLineQuantity = 50;
const maxProducts = 50;
const unknownSaleOutcome = "Penyimpanan belum terkonfirmasi. Coba simpan lagi.";

function isPayment(value: unknown): value is RegisterPayment {
  return value === "cash" || value === "qris_static";
}

function isSaleLine(value: RegisterOrderItem | null | undefined): value is RegisterOrderItem {
  return Boolean(
    value && typeof value.productId === "string" && value.productId &&
    Number.isInteger(value.quantity) && value.quantity >= 1 && value.quantity <= maxLineQuantity &&
    Number.isFinite(value.expectedUnitPrice) && value.expectedUnitPrice >= 0,
  );
}

function parsePendingAttempt(raw: string | null): PendingAttempt | null {
  try {
    const value = raw ? JSON.parse(raw) : null;
    if (!value || typeof value !== "object") return null;
    if (value.kind === "order") {
      const order = value as OrderAttempt;
      if (
        typeof order.requestId !== "string" || !isPayment(order.paymentMethod) ||
        !Array.isArray(order.items) || !order.items.length || order.items.length > maxProducts ||
        !order.items.every((item) => typeof item?.name === "string" && isSaleLine(item)) ||
        new Set(order.items.map((item) => item.productId)).size !== order.items.length
      ) return null;
      return order;
    }

    const legacy = value as LegacyAttempt;
    if (
      typeof legacy.productName !== "string" || !isSaleLine(legacy.sale) ||
      typeof legacy.sale.requestId !== "string" || !isPayment(legacy.sale.paymentMethod)
    ) return null;
    return { kind: "legacy", sale: legacy.sale, productName: legacy.productName, deviceCopy: value.deviceCopy === true };
  } catch {
    return null;
  }
}

function requestIdOf(attempt: PendingAttempt) {
  return attempt.kind === "order" ? attempt.requestId : attempt.sale.requestId;
}

function readPendingAttempt(key: string): PendingAttempt | null {
  try {
    const sameTab = parsePendingAttempt(window.sessionStorage.getItem(key));
    if (sameTab) {
      if (sameTab.deviceCopy !== true) return sameTab;
      try {
        if (window.localStorage.getItem(key + ":" + requestIdOf(sameTab)) !== null) return sameTab;
      } catch {
        return sameTab;
      }
      // A different tab has already resolved this shared attempt.
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Recovery can still use this device's copy.
  }
  try {
    const storage = window.localStorage;
    const prefix = key + ":";
    for (let i = 0; i < storage.length; i++) {
      const entry = storage.key(i);
      if (!entry?.startsWith(prefix)) continue;
      const attempt = parsePendingAttempt(storage.getItem(entry));
      if (attempt && entry === prefix + requestIdOf(attempt)) return { ...attempt, deviceCopy: true };
    }
  } catch {
    // Storage may be disabled by the browser.
  }
  return null;
}

function rememberPendingAttempt(key: string | undefined, attempt: PendingAttempt) {
  if (!key) return;
  let deviceCopy = false;
  try {
    // Independent tabs can each have an outstanding receipt.
    window.localStorage.setItem(key + ":" + requestIdOf(attempt), JSON.stringify(attempt));
    deviceCopy = true;
  } catch {
    // Fall back to same-tab recovery.
  }
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ ...attempt, deviceCopy }));
  } catch {
    // The in-memory copy remains available if both stores are restricted.
  }
}

function forgetPendingAttempt(key: string | undefined, attempt: PendingAttempt) {
  if (!key) return;
  const id = requestIdOf(attempt);
  try {
    window.localStorage.removeItem(key + ":" + id);
  } catch {
    // Replaying this ID remains idempotent.
  }
  try {
    const sameTab = parsePendingAttempt(window.sessionStorage.getItem(key));
    if (sameTab && requestIdOf(sameTab) === id) window.sessionStorage.removeItem(key);
  } catch {
    // The other copy may already have been removed.
  }
}

function attemptLines(attempt: PendingAttempt): CartLine[] {
  if (attempt.kind === "order") return attempt.items;
  const { productId, quantity, expectedUnitPrice } = attempt.sale;
  return [{ productId, quantity, expectedUnitPrice, name: attempt.productName }];
}

function totalCups(lines: CartLine[]) {
  return lines.reduce((sum, line) => sum + line.quantity, 0);
}

function totalPrice(lines: CartLine[]) {
  return lines.reduce((sum, line) => sum + Math.round(line.expectedUnitPrice * 100) * line.quantity, 0) / 100;
}

function productLimit(item: RegisterMenuItem | undefined) {
  return Math.min(maxLineQuantity, item?.availableCups ?? 0);
}

export function OperatorRegister({
  menu, today, error, stockNotice, availablePackaging, onReload, onOpenPackaging,
  pendingStorageKey, timeZone, onSubmit, onSubmitOrder, closed = false, onOpenProduction, onReviewClose,
}: Props) {
  const [now, setNow] = useState(() => new Date());
  const [cart, setCart] = useState<CartLine[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [feedback, setFeedback] = useState<SaleFeedback | null>(null);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState<PendingAttempt | null>(null);
  const cartRef = useRef<CartLine[]>([]);
  const retryRef = useRef<PendingAttempt | null>(null);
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
      if (!attempt.deviceCopy) rememberPendingAttempt(pendingStorageKey, attempt);
      const items = attemptLines(attempt);
      cartRef.current = items;
      retryRef.current = attempt;
      setCart(items);
      setRetry(attempt);
      setFeedback({ kind: "error", text: unknownSaleOutcome });
    }
  }, [pendingStorageKey]);

  useEffect(() => {
    feedbackRef.current?.scrollIntoView({ block: "nearest" });
  }, [feedback]);

  const catalog = useMemo(() => new Map(menu?.map((item) => [item.id, item])), [menu]);
  const packagingLimit = availablePackaging === undefined ? maxProducts * maxLineQuantity : availablePackaging ?? 0;
  const count = totalCups(cart);
  const reserved = new Map(cart.map(line => [line.productId, line.quantity]));
  const prepared = menu && availablePackaging !== null
    ? menu.reduce((sum, item) => sum + (item.drinkCups ?? item.availableCups ?? 0), 0) : null;
  // A pending receipt may already have deducted stock on the server.
  // Only reserve cups for a draft the operator can still edit.
  const editing = count > 0 && !closed && !pending && !retry;
  function addable(item: RegisterMenuItem) {
    const quantity = reserved.get(item.id) ?? 0;
    if (!quantity && cart.length >= maxProducts) return 0;
    return Math.max(0, Math.min(productLimit(item) - quantity, packagingLimit - count));
  }
  const sellable = prepared === null || !menu ? null : editing
    ? Math.max(0, Math.min(menu.reduce((sum, item) => sum + addable(item), 0), packagingLimit - count))
    : Math.min(prepared, packagingLimit);
  const price = totalPrice(cart);
  const retryTime = retry?.kind === "order" && typeof retry.startedAt === "number" ? new Date(retry.startedAt) : null;
  const priorDay = retryTime && Number.isFinite(retryTime.getTime()) && clock.date.format(retryTime) !== clock.date.format(now)
    ? clock.label.format(retryTime) : null;
  const locked = pending || retry !== null;
  const packagingShort = count > packagingLimit;
  const stockShort = cart.some((line) => line.quantity > productLimit(catalog.get(line.productId)));
  const priceChanged = cart.some((line) => {
    const current = catalog.get(line.productId);
    return current && current.price !== line.expectedUnitPrice;
  });
  const canPay = !closed && count > 0 && !packagingShort && !stockShort && !priceChanged;
  const preview = cart.map((line) => `${number.format(line.quantity)} ${line.name}`).join(" · ");

  function updateCart(lines: CartLine[]) {
    cartRef.current = lines;
    setCart(lines);
    setFeedback(null);
    if (!lines.length) setExpanded(false);
  }

  function canAddItem(item: RegisterMenuItem | undefined, lines: CartLine[]) {
    if (closed || !item || totalCups(lines) >= packagingLimit) return false;
    const current = lines.find((line) => line.productId === item.id);
    return (current || lines.length < maxProducts) && (current?.quantity ?? 0) < productLimit(item);
  }

  function changeQuantity(productId: string, change: 1 | -1) {
    if (sending.current || retryRef.current) return;
    const lines = cartRef.current;
    const item = catalog.get(productId);
    const current = lines.find((line) => line.productId === productId);
    if (change > 0 && !canAddItem(item, lines)) return;
    if (current) {
      updateCart(lines
        .map((line) => line.productId === productId ? { ...line, quantity: line.quantity + change } : line)
        .filter((line) => line.quantity > 0));
    } else if (item && change > 0) {
      updateCart([...lines, { productId, name: item.name, expectedUnitPrice: item.price, quantity: 1 }]);
    }
  }

  function removeLine(productId: string) {
    if (sending.current || retryRef.current) return;
    updateCart(cartRef.current.filter((line) => line.productId !== productId));
  }

  function acceptCurrentPrices() {
    if (sending.current || retryRef.current) return;
    updateCart(cartRef.current.map((line) => ({
      ...line, expectedUnitPrice: catalog.get(line.productId)?.price ?? line.expectedUnitPrice,
    })));
  }

  async function savePayment(payment?: RegisterPayment) {
    if (sending.current) return;

    let attempt = retryRef.current;
    if (attempt && payment) return;
    if (!attempt) {
      const items = cartRef.current;
      if (
        closed || !payment || !items.length || totalCups(items) > packagingLimit ||
        items.some((line) => {
          const item = catalog.get(line.productId);
          return line.quantity > productLimit(item) || item?.price !== line.expectedUnitPrice;
        })
      ) return;
      attempt = { kind: "order", requestId: crypto.randomUUID(), startedAt: Date.now(), items, paymentMethod: payment };
      rememberPendingAttempt(pendingStorageKey, attempt);
    }

    sending.current = true;
    setPending(true);
    setFeedback(null);
    const nextPending = () => pendingStorageKey ? readPendingAttempt(pendingStorageKey) : null;
    try {
      const result = attempt.kind === "legacy" ? await onSubmit(attempt.sale) : await onSubmitOrder({
        requestId: attempt.requestId,
        paymentMethod: attempt.paymentMethod,
        items: attempt.items.map(({ productId, quantity, expectedUnitPrice }) => ({ productId, quantity, expectedUnitPrice })),
      });
      if (!result.ok) {
        if (!result.retryable) forgetPendingAttempt(pendingStorageKey, attempt);
        const next = result.retryable ? null : nextPending();
        retryRef.current = result.retryable ? attempt : next;
        setRetry(retryRef.current);
        if (next) updateCart(attemptLines(next));
        setFeedback({ kind: "error", text: next
          ? `${result.message} Masih ada transaksi lain yang perlu dikonfirmasi.`
          : result.message });
        return;
      }

      const saved = attemptLines(attempt);
      const method = attempt.kind === "legacy" ? attempt.sale.paymentMethod : attempt.paymentMethod;
      const sold = saved.length === 1
        ? `${number.format(saved[0].quantity)} ${saved[0].name}`
        : `${number.format(totalCups(saved))} gelas`;
      forgetPendingAttempt(pendingStorageKey, attempt);
      const next = nextPending();
      if (next && requestIdOf(next) !== requestIdOf(attempt)) {
        retryRef.current = next;
        setRetry(next);
        updateCart(attemptLines(next));
        setFeedback({ kind: "error", text: "Satu transaksi tersimpan. Masih ada transaksi lain yang perlu dikonfirmasi." });
        return;
      }
      retryRef.current = null;
      setRetry(null);
      updateCart([]);
      setFeedback({ kind: "success", text: `Tersimpan. ${sold} · ${payments[method]} · ${currency.format(result.total)}` });
    } catch {
      retryRef.current = attempt;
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
        <div className={styles.dayHeading}>
          <h2>Penjualan hari ini</h2>
          <time dateTime={clock.date.format(now)} suppressHydrationWarning>
            <CalendarDays aria-hidden="true" size={14} />{clock.shortDate.format(now)} · {clock.zoneLabel}
          </time>
        </div>
        <div className={styles.recap}>
          <span>{closed ? "Status kasir" : editing ? "Bisa ditambah" : "Siap dijual"}<strong>{closed ? "Sudah tutup" : sellable === null ? "—" : `${number.format(sellable)} gelas`}</strong></span>
          <span>Terjual<strong>{today ? `${number.format(today.cups)} gelas` : "—"}</strong></span>
          <span>Omzet<strong data-long={today && today.revenue >= 10000000 || undefined}>{today ? currency.format(today.revenue) : "—"}</strong></span>
        </div>
        <DailyPaymentSplit sales={today} />
        {closed && onReviewClose && (
          <button className={styles.reviewClose} type="button" onClick={onReviewClose}>
            Lihat hasil rekonsiliasi <span aria-hidden="true">→</span>
          </button>
        )}
      </div>

      {!closed && prepared === 0 && Boolean(menu?.length) && onOpenProduction ? (
        <div className={`${styles.notice} ${styles.noDrinks}`}>
          <span>Minuman jadi habis.</span>
          <button data-ui="primary" type="button" onClick={onOpenProduction}>Buat batch</button>
        </div>
      ) : null}

      {feedback?.kind === "success" ? (
        <p className={styles.success} role="status" ref={feedbackRef}>{feedback.text}</p>
      ) : null}

      {error ? (
        <div className={styles.notice} role="alert">
          <p>{error}</p>
          {onReload ? <button data-ui="compact" type="button" onClick={onReload}>Muat ulang</button> : null}
        </div>
      ) : null}

      {!closed && stockNotice ? (
        <div className={`${styles.notice} ${styles.stockNotice}`}>
          <p role="status">{stockNotice}</p>
          {onOpenPackaging ? <button data-ui="compact" type="button" onClick={onOpenPackaging}>Cek kemasan</button> : null}
        </div>
      ) : null}

      {menu?.length ? (
        <ul className={styles.menu} aria-label="Menu minuman">
          {menu.map((item) => {
            const photo = menuPhotos[item.name.normalize("NFKC").trim().toLocaleLowerCase("id-ID")];
            const portions = item.drinkCups === undefined ? item.availableCups : item.drinkCups;
            const ordered = editing ? reserved.get(item.id) ?? 0 : 0;
            const remaining = portions === null || prepared === null ? null : Math.max(0, portions - ordered);
            const allowed = remaining === null ? null : editing ? addable(item) : Math.min(remaining, packagingLimit);
            const atLimit = ordered >= maxLineQuantity || (!ordered && cart.length >= maxProducts);
            function stockLabel() {
              if (remaining === null || allowed === null) return error ? "Stok belum dimuat" : "Memeriksa stok…";
              if (closed || locked) return `${number.format(remaining)} porsi di dapur`;
              if (!remaining) return ordered ? "Semua dipesan" : "Habis";
              if (atLimit) return "Batas pesanan";
              if (!allowed) return packagingLimit === 0 ? "Kemasan habis" : "Kemasan terpakai";
              return <><strong>{number.format(allowed)}</strong> {editing ? "bisa ditambah" : "bisa dijual"}</>;
            }
            return (
              <li key={item.id}>
                <button
                  type="button"
                  data-in-cart={ordered > 0}
                  className={styles.menuItem}
                  disabled={locked || !canAddItem(item, cart)}
                  onClick={() => changeQuantity(item.id, 1)}
                >
                  <span className={styles.menuInfo}>
                    <strong>{item.name}</strong>
                    <span>{currency.format(item.price)}</span>
                  </span>
                  {Array.isArray(photo) ? (
                    <span className={styles.menuPhoto} style={{position:"relative",overflow:"hidden"}}>
                      <Image alt="" unoptimized width={941} height={1672} src={`/menu/kawansela-${photo[0]}.webp`}
                        style={{position:"absolute",left:"50%",top:"50%",height:"420%",width:"auto",maxWidth:"none",transform:`translate(-${photo[1]}%, -${photo[2]}%)`}} />
                    </span>
                  ) : <CupArt name={item.name} className={styles.menuPhoto} />}
                  <span className={styles.menuStock} data-available={!closed && !locked && Boolean(allowed)}>
                    <span>
                      {stockLabel()}
                      {!closed && !locked && remaining !== null && allowed !== null && remaining > allowed &&
                        <small className={styles.portions}>{number.format(remaining)} porsi di dapur</small>}
                    </span>
                    {ordered > 0 ? (
                      <span className={styles.menuOrdered} aria-label={`${number.format(ordered)} di pesanan`}>
                        {number.format(ordered)}
                      </span>
                    ) : !locked && canAddItem(item, cart) ? (
                      <span className={styles.addIcon}><Plus aria-hidden="true" size={17} strokeWidth={2.6}/></span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : !error ? (
        <p className={styles.notice} role="status">{menu ? "Belum ada menu untuk dijual." : "Memuat menu…"}</p>
      ) : null}

      {cart.length ? (
        <section className={styles.order} aria-label="Pesanan" aria-busy={pending}>
          <button
            type="button"
            className={styles.orderHead}
            aria-expanded={expanded}
            aria-controls="operator-order-lines"
            onClick={() => setExpanded((open) => !open)}
          >
            <span className={styles.orderCount}>
              <strong>{number.format(count)} gelas</strong>
              <small>{preview}</small>
            </span>
            <span className={styles.orderAmount}>
              <strong className={styles.orderTotal}>{currency.format(price)}</strong>
              <small>{expanded ? "Tutup rincian" : "Rincian"} <span className={styles.orderChevron} aria-hidden="true" /></small>
            </span>
          </button>

          <ul className={styles.orderLines} id="operator-order-lines" hidden={!expanded}>
            {cart.map((line) => (
              <li className={styles.orderLine} key={line.productId}>
                <span className={styles.lineDescription}>
                  <strong>{line.name}</strong>
                  <small>{currency.format(line.expectedUnitPrice)}</small>
                  {line.quantity > 1 && !locked ? (
                    <button type="button" className={styles.removeLine} aria-label={`Hapus ${line.name}`}
                      onClick={() => removeLine(line.productId)}>Hapus</button>
                  ) : null}
                </span>
                <span className={styles.quantity}>
                  <button type="button" aria-label={line.quantity === 1 ? `Hapus ${line.name}` : `Kurangi ${line.name}`}
                    disabled={locked} onClick={() => changeQuantity(line.productId, -1)}>−</button>
                  <output aria-label={`Jumlah ${line.name}`}>{line.quantity}</output>
                  <button type="button" aria-label={`Tambah ${line.name}`}
                    disabled={locked || !canAddItem(catalog.get(line.productId), cart)}
                    onClick={() => changeQuantity(line.productId, 1)}>+</button>
                </span>
              </li>
            ))}
          </ul>

          {feedback?.kind === "error" ? (
            <p className={styles.notice} role="alert" ref={feedbackRef}>{feedback.text}</p>
          ) : null}

          {editing && priceChanged ? (
            <div className={styles.notice} role="status">
              <p>Harga menu berubah. Perbarui harga dan cek total sebelum mencatat.</p>
              <button data-ui="compact" type="button" onClick={acceptCurrentPrices}>Pakai harga terbaru</button>
            </div>
          ) : null}

          {editing && prepared !== null && (packagingShort || stockShort) ? (
            <p className={styles.hint}>{packagingShort
              ? "Gelas atau tutup tidak cukup. Sesuaikan jumlah di rincian pesanan."
              : "Stok minuman tidak cukup. Sesuaikan jumlah di rincian pesanan."}</p>
          ) : null}

          {priorDay && <p className={styles.notice} role="status">
            Transaksi ini dimulai pada {priorDay}. Periksa struknya di Laporan.
            Jika belum tercatat, simpan ulang akan memakai tanggal hari ini.
          </p>}
          {pending || retry ? (
            <button data-ui="primary" type="button" className={styles.payCash} disabled={pending} onClick={() => void savePayment()}>
              {pending ? "Menyimpan…" : "Coba simpan lagi"}
            </button>
          ) : closed ? (
            <div className={styles.notice} role="status">
              <p>Kasir sudah tutup. Cek struk di Laporan sebelum mengosongkan pesanan.</p>
              <button type="button" onClick={() => updateCart([])}>Kosongkan pesanan</button>
            </div>
          ) : (
            <>
              <div className={styles.paymentActions}>
                <button type="button" className={styles.payCash} disabled={!canPay}
                  onClick={() => void savePayment("cash")}><Banknote size={21} aria-hidden="true"/>Catat tunai</button>
                <button type="button" className={styles.payQris} disabled={!canPay}
                  onClick={() => void savePayment("qris_static")}><QrCode size={20} aria-hidden="true"/>Catat QRIS</button>
              </div>
              <p className={styles.hint}>Untuk QRIS, catat setelah pembayaran diterima.</p>
            </>
          )}
        </section>
      ) : null}
    </section>
  );
}
