"use client";

import Image from "next/image";
import { ArrowRight, Check, CircleAlert, X } from "lucide-react";
import { OperatorArt } from "./operator-art";
import { CupArt } from "./kawan-art";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { countedDrinks, paymentComparison, readCount, readRupiah, type DrinkClosePlan, type PaymentDraft } from "@/lib/operator-close-drinks";
import type { OperatorAction, OperatorCashDay } from "./operator-actions";
import s from "./operator-close.module.css";

const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const number = new Intl.NumberFormat("id-ID");
const displayDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
type Step = "drinks" | "cash";
type Props = {
  locationId: string;
  plan: DrinkClosePlan;
  cashDay?: OperatorCashDay;
  cashSales: number;
  qrisSales: number;
  open: boolean;
  pending: boolean;
  error?: string;
  onOpen: () => void;
  onDismiss: () => void;
  onSave: (action: Extract<OperatorAction, { kind: "close_day" }>) => void;
};

function CloseChoice({ kind, label, hint, state, status, onClick }: {
  kind: Step; label: string; hint: string; state: "waiting" | "started" | "ready" | "check";
  status: string; onClick: () => void;
}) {
  const stock = kind === "drinks";
  return <button type="button" data-kind={stock ? "close" : "cash"} className={s.choice}
    data-state={state} aria-haspopup="dialog" onClick={onClick}>
    <span className={s.choiceHeading}>
      <span className={s.stepBadge}>Langkah {stock ? 1 : 2}</span>
      <span className={s.choiceStatus}>
        {state === "ready" && <Check size={15} aria-hidden="true" />}
        {state === "check" && <CircleAlert size={15} aria-hidden="true" />}
        {status}
      </span>
    </span>
    <strong>{label}</strong>
    <span className={s.hint}>{hint}</span>
    <OperatorArt kind={kind} className={s.art} />
    <span className={s.next} aria-hidden="true"><ArrowRight size={19} /></span>
  </button>;
}

function Difference({ value, money = false }: { value: number | null; money?: boolean }) {
  return <span className={s.diff} data-tone={value === null ? "empty" : value ? "warn" : "match"} aria-live="polite">
    {value === null ? "Belum diisi" : !value ? "✓ Sesuai" :
      (value > 0 ? "+" : "−") + (money ? rupiah.format(Math.abs(value)) : number.format(Math.abs(value)))}
  </span>;
}

function Amount({ title, value, change, placeholder, name }: {
  title: string; value: string; change: (value: string) => void; placeholder: string; name: string;
}) {
  const invalid = value !== "" && readRupiah(value) === null;
  return <label className={s.amount}>{title}
    <span>Rp<input name={name} autoComplete="off" type="text" inputMode="numeric" required aria-label={title} aria-invalid={invalid}
      value={value} placeholder={placeholder}
      onChange={e => {
        const raw = e.target.value;
        change(/^\d{1,3}(\.\d{3})+$/.test(raw) ? raw.replaceAll(".", "") : raw);
      }} />
      {!invalid && value && <b aria-hidden="true">{number.format(Number(value))}</b>}
    </span>
    {invalid && <small>Isi rupiah utuh dari 0 sampai 999.999.999.999.</small>}
  </label>;
}

export function OperatorClose({ locationId, plan, cashDay, cashSales, qrisSales, open, pending, error, onOpen, onDismiss, onSave }: Props) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const attempt = useRef<{ signature: string; requestId: string } | null>(null);
  const [fromCash, setFromCash] = useState(false);
  const [step, setStep] = useState<Step>("drinks");
  const [values, setValues] = useState<Record<string, string>>({});
  const [checkedEmpty, setCheckedEmpty] = useState(false);
  const [draft, setDraft] = useState<PaymentDraft>({ opening: "", cash: "", qris: "", refund: "0", note: "" });
  const [validation, setValidation] = useState("");
  const stock = step === "drinks";
  const counts = countedDrinks(plan, values, checkedEmpty);
  const complete = plan.drinks.filter(row => readCount(values[row.recipe_id] ?? "") !== null).length;
  const differences = counts?.filter(row => row.actual_cups !== row.expected_cups).length ?? 0;
  const { expected, cashDiff, qrisDiff, needsNote, payments } = paymentComparison(draft, cashSales, qrisSales, cashDay);
  const change = (key: keyof PaymentDraft) => (value: string) => {
    setDraft(prev => ({ ...prev, [key]: value }));
    setValidation("");
  };
  const openStep = (next: Step) => {
    setStep(next);
    setValidation("");
    if (!open) { setFromCash(next === "cash"); onOpen(); } else setFromCash(false);
  };

  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (!open) {
      if (panel.open) panel.close();
      return;
    }
    if (!panel.open) panel.showModal();
    panel.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [open, step]);

  useEffect(() => {
    if (open && error) dialog.current?.querySelector<HTMLElement>('[role="alert"]')?.focus();
  }, [open, error]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || plan.closed) return;
    const guideTo = (message: string, selector: string) => {
      setValidation(message);
      const field = dialog.current?.querySelector<HTMLElement>(selector);
      const details = field?.closest("details");
      if (details) details.open = true;
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: "center" });
    };
    if (stock) {
      if (!counts) {
        guideTo(plan.drinks.length ? "Isi realisasi setiap menu. Kalau habis, pilih Habis." : "Konfirmasi hasil pemeriksaan dapur.",
          "input:invalid, input[aria-invalid=true]");
        return;
      }
      openStep("cash");
      return;
    }
    if (!counts) { openStep("drinks"); return; }
    if (!payments) {
      const reasonMissing = needsNote && !draft.note.trim() && cashDiff !== null && qrisDiff !== null;
      guideTo(reasonMissing ? "Jelaskan selisih tunai atau QRIS." : "Lengkapi nominal. Isi 0 jika memang nol.",
        reasonMissing ? "textarea" : "input:invalid, input[aria-invalid=true]");
      return;
    }
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: plan.timezone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date()).map(part => [part.type, part.value]));
    if (plan.business_date !== `${parts.year}-${parts.month}-${parts.day}` || (cashDay && cashDay.businessDate !== plan.business_date)) {
      setValidation("Tanggal berubah. Keluar dan buka kembali Tutup Hari untuk memuat data terbaru.");
      return;
    }
    const action = { locationId, businessDate: plan.business_date, drinkCounts: counts, ...payments };
    const signature = JSON.stringify(action);
    if (attempt.current?.signature !== signature) attempt.current = { signature, requestId: crypto.randomUUID() };
    onSave({ kind: "close_day", requestId: attempt.current.requestId, ...action });
  }

  const hasCashDraft = Boolean(draft.opening || draft.cash || draft.qris || draft.note || draft.refund !== "0");
  const drinkDifferences = plan.drinks.filter(row => {
    const actual = readCount(values[row.recipe_id] ?? "");
    return actual !== null && actual !== row.expected_cups;
  });
  const first = drinkDifferences[0];
  const changeInPortions = first ? Number(values[first.recipe_id]) - first.expected_cups : 0;
  const cashChanges = [cashDiff ? "tunai" : "", qrisDiff ? "QRIS" : ""].filter(Boolean).join(" & ");
  const stockStatus = drinkDifferences.length ? `Selisih di ${drinkDifferences.length} menu`
    : counts ? "Sesuai" : complete ? `${complete} dari ${plan.drinks.length} diisi` : "Belum diisi";
  const stockHint = first && drinkDifferences.length === 1
    ? `${first.name} ${changeInPortions > 0 ? "+" : "−"}${number.format(Math.abs(changeInPortions))} porsi`
    : plan.drinks.length ? `Sisa minuman jadi · ${plan.drinks.length} menu` : "Periksa sisa minuman jadi";
  const cashStatus = needsNote ? "Ada selisih" : payments ? "Sesuai" : hasCashDraft ? "Belum lengkap" : "Belum diisi";

  return <>
    <div className={s.choices}>
      <CloseChoice kind="drinks" label="Rekonsiliasi stok" hint={stockHint}
        state={drinkDifferences.length ? "check" : counts ? "ready" : complete ? "started" : "waiting"}
        status={stockStatus} onClick={() => openStep("drinks")} />
      <CloseChoice kind="cash" label="Rekonsiliasi kas"
        hint={needsNote ? `Periksa selisih ${cashChanges}` : "Uang di laci dan QRIS"}
        state={needsNote ? "check" : payments ? "ready" : hasCashDraft ? "started" : "waiting"}
        status={cashStatus} onClick={() => openStep("cash")} />
      {!open && (complete > 0 || checkedEmpty || hasCashDraft) && <div className={s.draft} role="status">
        {counts && payments ? "Belum tersimpan. Buka Rekonsiliasi kas untuk meninjau dan menyimpan." :
          "Isian belum tersimpan. Lengkapi kedua langkah sebelum keluar."}
      </div>}
    </div>
    <dialog className={s.dialog} ref={dialog} aria-labelledby={id} onCancel={e => { e.preventDefault(); if (!pending) onDismiss(); }}>
      {open && <form onSubmit={submit} noValidate aria-busy={pending}>
        <header className={s.header}>
          <div className={s.bar}>
            <button type="button" disabled={pending} onClick={() => stock || fromCash ? onDismiss() : openStep("drinks")}>← Kembali</button>
            <time dateTime={plan.business_date}>{displayDate.format(new Date(plan.business_date + "T12:00:00Z"))}</time>
            <button type="button" aria-label="Tutup formulir" disabled={pending} onClick={onDismiss}><X size={21} aria-hidden="true" /></button>
          </div>
          <div className={s.steps} aria-hidden="true"><i/><i data-active={!stock}/></div>
          <div className={s.title}><h2 tabIndex={-1} id={id} ref={heading}>{stock ? "Rekonsiliasi stok" : "Rekonsiliasi kas"}</h2>
            <span>{stock ? "1" : "2"} / 2</span></div>
        </header>
        <fieldset className={s.body} disabled={pending} key={step}>
          {error && <div className={s.error} role="alert" tabIndex={-1}>{error}</div>}
          {stock ? <>
            {plan.drinks.length > 0 ? <p>Isi sisa minuman di dapur dalam porsi, meski stok sistem 0. Kalau habis, pilih Habis.</p> :
              <label className={s.empty}><input type="checkbox" required checked={checkedEmpty}
                onChange={e => { setCheckedEmpty(e.target.checked); setValidation(""); }}/>
                Belum ada menu aktif. Saya sudah memeriksa dapur dan tidak ada sisa minuman.</label>}
            {plan.drinks.map(row => {
              const value = values[row.recipe_id] ?? "";
              const actual = readCount(value);
              const batch = row.portions_per_batch;
              const changeCount = (newValue: string) => {
                setValues(prev => ({ ...prev, [row.recipe_id]: newValue }));
                setValidation("");
              };
              return <section className={s.card} key={row.recipe_id} aria-label={row.name}>
                <div className={s.menu}>
                  {row.name.trim().toLowerCase() === "americano" ?
                    <Image src="/menu/americano.webp" alt="" width={40} height={44} /> : <CupArt name={row.name} className={s.drinkIcon} />}
                  <strong>{row.name}</strong><small>porsi</small>
                </div>
                <div className={s.count}>
                  <div>Stok sistem<b>{number.format(row.expected_cups)}</b></div>
                  <label>Realisasi
                    <input type="text" inputMode="numeric" autoComplete="off" required pattern="[0-9]+"
                      aria-label={`Realisasi ${row.name} (porsi)`} aria-invalid={value !== "" && actual === null}
                      placeholder="Isi" value={value} onChange={e => changeCount(e.target.value)} />
                  </label>
                  <div>Selisih<Difference value={actual === null ? null : actual - row.expected_cups}/></div>
                </div>
                {value !== "" && actual === null && <p className={s.error}>Isi jumlah porsi utuh, minimal 0.</p>}
                <div className={s.shortcuts}>
                  <button type="button" aria-label={`${row.name} habis, isi 0`} aria-pressed={actual === 0} onClick={() => changeCount("0")}>Habis (0)</button>
                  {batch && Number.isSafeInteger(batch) && batch > 0 ? <button type="button"
                    aria-label={`Tambah satu batch ${row.name}, ${batch} porsi`}
                    disabled={Boolean(value && actual === null) || (actual ?? 0) + batch > 2147483647}
                    onClick={() => changeCount(String((actual ?? 0) + batch))}>+1 batch ({batch} porsi)</button> : null}
                </div>
              </section>;
            })}
          </> : <>
            <button className={s.summary} data-warn={!counts || Boolean(differences)} type="button" onClick={() => openStep("drinks")}>
              <span>Stok minuman <strong>{!counts ? "Belum lengkap" : differences ? `Selisih di ${differences} menu` : "Sesuai"}</strong></span>
              <b>{counts ? "Periksa" : "Lengkapi"} →</b>
            </button>
            {!cashDay && <Amount name="openingCash" title="Modal tunai awal" value={draft.opening} change={change("opening")} placeholder="Sebelum jualan, bisa 0" />}
            <section className={s.card} aria-label="Tunai">
              <div className={s.cashTitle}><b>Tunai di laci</b><span>Sistem <b>{expected === null ? "—" : rupiah.format(expected)}</b></span></div>
              <Amount name="actualCash" title="Realisasi tunai, termasuk modal" value={draft.cash} change={change("cash")} placeholder="Hasil hitung uang"/>
              <div className={s.result}>Selisih tunai<Difference money value={cashDiff}/></div>
              <details className={s.breakdown}>
                <summary>Rincian kas &amp; refund{draft.refund && Number(draft.refund) > 0 ? ` · ${rupiah.format(Number(draft.refund))}` : ""}</summary>
                <div>Modal awal <b>{cashDay ? rupiah.format(cashDay.openingCash) : expected === null ? "—" : rupiah.format(Number(draft.opening))}</b></div>
                <div>Penjualan tunai <b>{rupiah.format(cashSales)}</b></div>
                <div>Kas masuk lain <b>{rupiah.format(cashDay?.incomeTotal ?? 0)}</b></div>
                <div>Pengeluaran <b>{rupiah.format(cashDay?.expenseTotal ?? 0)}</b></div>
                <Amount name="cashRefund" title="Refund tunai di luar Kasir" placeholder="Isi 0 jika tidak ada" value={draft.refund} change={change("refund")}/>
              </details>
            </section>
            <section className={s.card} aria-label="QRIS">
              <div className={s.cashTitle}><b>QRIS</b><span>Sistem <b>{rupiah.format(qrisSales)}</b></span></div>
              <Amount name="actualQris" title="Realisasi QRIS sebelum biaya" value={draft.qris} change={change("qris")} placeholder="Dari laporan QRIS"/>
              <div className={s.result}>Selisih QRIS<Difference money value={qrisDiff}/></div>
            </section>
            <label className={s.note}>{needsNote ? "Alasan selisih kas (wajib)" : "Catatan penutupan (opsional)"}
              <textarea rows={2} maxLength={1000} value={draft.note} onChange={e => change("note")(e.target.value)}
                placeholder={needsNote ? "Misalnya, salah pilih metode bayar" : differences ? "Misalnya, ada sisa yang belum tercatat" : "Tambahkan keterangan bila perlu"} required={needsNote} />
            </label>
          </>}
        </fieldset>
        <footer className={s.footer}>
          {validation ? <div role="alert" className={s.error}>{validation}</div> :
            stock && plan.drinks.length ? <div className={s.progress} role="status"><span>{complete} dari {plan.drinks.length} menu diisi</span>
              {counts && <strong data-warn={Boolean(differences)}>{differences ? `Selisih di ${differences} menu` : "Semua sesuai"}</strong>}</div> :
              !stock && counts && <small>{needsNote && !draft.note.trim() ?
                "Ada selisih kas. Isi alasannya di bawah QRIS." : "Stok dan kas disimpan bersama. Jumlah batch tidak berubah."}</small>}
          <button data-ui="primary" className={s.primary} type="submit" disabled={pending}>{pending ? "Menyimpan…" : stock ? "Lanjut ke tunai & QRIS →" :
            !counts ? "Lengkapi stok minuman →" : "Simpan tutup hari"}</button>
        </footer>
      </form>}
    </dialog>
  </>;
}
