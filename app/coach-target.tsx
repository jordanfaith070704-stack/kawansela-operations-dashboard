"use client";

import { useEffect, useId, useMemo, useState } from "react";
import {
  averageProjection,
  projectionForMargin,
  mixTotals,
  type AverageTotals,
} from "@/lib/coach-average";
import {
  recipeCost,
  inputNumber,
  expenseRows,
  newPlan,
  targetMarginValue,
  SINGKAWANG_UMK_2026,
  UMK_SOURCE,
  type Plan,
  type CoachData,
  type Saved,
} from "@/lib/coach-calculator";
import { createClient } from "@/lib/supabase/client";
import { CoachMonthlyExpenses } from "./coach-monthly-expenses";
import styles from "./coach-target.module.css";
import calculatorStyles from "./coach-calculator.module.css";

type History = AverageTotals & { start: string; end: string };
const quantity = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });
const rupiah = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});
const shortDate = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const asMoney = (value: number | null) =>
  value === null ? "—" : rupiah.format(value);
const empty: AverageTotals = { cups: null, revenue: null, cogs: null, days: 0 };
const exampleMargin = "5000";
const plainMoney = new Intl.NumberFormat("id-ID", {maximumFractionDigits: 9});

function RupiahInput({ label, value, onChange }: {
  label: string; value: string; onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const amount = inputNumber(value);
  const display = amount === null ? value : plainMoney.format(amount);
  return <label>{label}
    <input type="text" inputMode="numeric" autoComplete="off"
      value={draft ?? display}
      onFocus={event => {
        setDraft(display);
        event.currentTarget.select();
      }}
      onBlur={() => setDraft(null)}
      onChange={event => {
        const raw = event.target.value.replaceAll(".", "");
        if (/^\d{0,12}$/.test(raw)) {
          setDraft(event.target.value);
          onChange(raw);
        }
      }} />
  </label>;
}

export function CoachTarget({
  locationId,
  data,
  plan,
  saved,
  id,
  onUpdate: updatePlan,
  onEditCosts,
}: {
  locationId: string;
  data: CoachData;
  plan: Plan;
  saved: Saved[];
  id: string;
  onUpdate: (next: Plan) => void;
  onEditCosts: () => void;
}) {
  const selected = plan.targetBasis ?? "actual";
  const [history, setHistory] = useState<History | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [recalculated, setRecalculated] = useState(false);
  function onUpdate(next: Plan) {
    setRecalculated(false);
    updatePlan(next);
  }
  function refreshHistory() {
    setRefreshing(true);
    setAttempt(current => current + 1);
  }
  useEffect(() => {
    if (selected !== "actual") {
      setRefreshing(false);
      return;
    }
    setRefreshing(true);
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => controller.abort(), 12000);
    setFailed(false);
    async function read() {
      try {
        const response = await createClient()
          .rpc("get_kawan_coach_average", { p_location_id: locationId })
          .abortSignal(controller.signal);
        if (
          response.error ||
          !response.data ||
          !Number.isInteger(response.data.days) || response.data.days < 0 || response.data.days > 7 ||
          !Number.isSafeInteger(response.data.cups) || response.data.cups < 0 ||
          !Number.isFinite(response.data.revenue) ||
          (response.data.cogs !== null && !Number.isFinite(response.data.cogs)) ||
          !Number.isFinite(Date.parse(response.data.start + "T00:00:00Z")) ||
          !Number.isFinite(Date.parse(response.data.end + "T00:00:00Z")) ||
          response.data.start > response.data.end
        )
          throw Error();
        if (active) setHistory(response.data);
      } catch {
        if (active) {
          setFailed(true);
          setHistory(null);
        }
      } finally {
        if (active) setRefreshing(false);
        window.clearTimeout(timer);
      }
    }
    void read();
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [locationId, attempt, selected]);

  const group = useId();
  const currentKey = plan.recipeId ?? "s:" + id;
  const options = useMemo(() => {
    const rows = data.menus.map(menu => {
      const entry = menu.id === currentKey ? { price: plan.price, lines: plan.lines } :
        saved.find(s => s.plan.recipeId === menu.id)?.plan ?? newPlan(data, menu);
      return { key: menu.id, name: menu.name, price: inputNumber(entry.price), hpp: recipeCost(entry) };
    });
    if (!rows.some(row => row.key === currentKey)) {
      rows.push({ key: currentKey, name: plan.name || "Racikan ini", price: inputNumber(plan.price), hpp: recipeCost(plan) });
    }
    for (const entry of saved) {
      if (!entry.plan.recipeId && entry.id !== id) {
        rows.push({ key: "s:" + entry.id, name: entry.plan.name + " · simulasi",
          price: inputNumber(entry.plan.price), hpp: recipeCost(entry.plan) });
      }
    }
    return rows;
  }, [currentKey, data, saved, id, plan.name, plan.price, plan.lines]);
  const counts = plan.mixCounts;
  const mix = useMemo(() => mixTotals(options.map(row => ({
    ...row, cups: Number(counts?.[row.key] || 0),
  }))), [counts, options]);
  const recipe = options.find(row => row.key === currentKey)!;
  const single = mixTotals([{ cups: 1, price: recipe.price, hpp: recipe.hpp }]);
  const actual = averageProjection(history ?? empty, plan);
  const hasMix = (mix.cups ?? 0) > 0;
  const waitingForSales = selected === "actual" && !history && !failed;
  const useHistory = selected === "actual" && actual.margin !== null;
  const useMix = selected === "mix" && hasMix;
  const fromMenu = averageProjection(useMix ? mix : { ...single, days: 0 }, plan);
  const manual = selected === "manual" || (!useHistory && !useMix && fromMenu.margin === null);
  const example = manual && plan.targetMargin === undefined;
  const marginInput = plan.targetMargin ?? exampleMargin;
  const computed = useHistory ? actual : fromMenu;
  const margin = manual ? targetMarginValue(marginInput) : computed.margin;
  const forecast = manual ? projectionForMargin(margin, null, plan) : computed;
  const source = manual ? (example ? "Contoh" : "Estimasi sendiri") :
    useHistory ? "Rata-rata Kasir" : useMix ? "Campuran menu" : "Simulasi " + recipe.name;
  const basisHint = selected === "actual" && !useHistory
    ? failed ? "Data Kasir belum tersedia" : history?.cups ? "HPP Kasir belum lengkap" : "Belum ada penjualan dalam 7 hari"
    : selected === "mix" && !hasMix ? "Jumlah gelas belum diisi" : null;
  const goal = inputNumber(plan.goal);
  const expenses = inputNumber(plan.expenses);
  const validDays = /^([1-9]|[12]\d|3[01])$/.test(plan.days);
  const missingGoal = !goal || !validDays;
  const issue = missingGoal ? "Isi target dan hari jualan" : expenses === null ? "Lengkapi biaya bulanan" :
    margin !== null && margin <= 0 ? "Margin per gelas belum positif" : "Lengkapi margin per gelas";
  const incompleteExpense = expenses === null
    ? expenseRows(plan).find(row => !row.name.trim() || inputNumber(row.amount) === null)
    : undefined;
  const calculationIssue = !missingGoal && incompleteExpense
    ? incompleteExpense.name.trim() ? `Isi nominal per bulan untuk “${incompleteExpense.name.trim()}”.` : "Isi nama biaya bulanan."
    : issue;
  const [section, setSection] = useState<"goal" | "basis" | "expenses" | null>(null);
  const reveal = (key: "goal" | "basis" | "expenses") => {
    setSection(key);
    requestAnimationFrame(() => {
      const fields = document.getElementById(group + key + "-body")?.querySelectorAll("input");
      let field: HTMLElement | undefined;
      if (key === "goal") field = fields?.[goal ? 1 : 0];
      if (key === "expenses" && incompleteExpense) {
        const index = expenseRows(plan).findIndex(row => row.id === incompleteExpense.id);
        field = fields?.[index * 2 + (incompleteExpense.name.trim() ? 1 : 0)];
      }
      if (key === "basis" && manual) field = fields?.[fields.length - 1];
      const element = field ?? document.getElementById(group + key);
      element?.focus({ preventScroll: true });
      element?.scrollIntoView({ block: "center" });
    });
  };
  const toggle = (key: "goal" | "basis" | "expenses") => setSection(current => current === key ? null : key);
  const summary = (key: "goal" | "basis" | "expenses", title: string, hint: string) => (
    <button type="button" id={group + key} className={styles.rowHeading}
      aria-expanded={section === key} aria-controls={group + key + "-body"} onClick={() => toggle(key)}>
      <span>{title}</span><span className={styles.rowHint}>{hint}</span>
      <span aria-hidden="true">{section === key ? "−" : "+"}</span>
    </button>
  );

  return <section className={styles.target} aria-label="Target penjualan semua menu">
    <div className={styles.hero} aria-live="polite" aria-atomic="true">
      <p className={styles.heroTop}>Untuk bersih <b>{asMoney(goal)}</b> per bulan</p>
      {waitingForSales ? <p className={styles.heroMonth}>Memuat rata-rata Kasir…</p> :
        forecast.daily !== null ? <>
        <p className={styles.heroAmount}><strong className={styles.heroNumber}>{quantity.format(forecast.daily)}</strong>{" "}
          <span className={styles.heroUnit}>gelas per hari</span></p>
        <p className={styles.heroMonth}>{quantity.format(forecast.monthly!)} gelas per bulan · {plan.days} hari jualan</p>
      </> : <p className={styles.heroMonth}><b>{issue}</b></p>}
      {!waitingForSales && <>
        <p className={styles.heroBasis}>
          {source}{useHistory && <> · {quantity.format(history!.cups!)} gelas dalam 7 hari</>}
          {basisHint && <> · {basisHint}</>}
        </p>
        <dl className={styles.perCup} aria-label="Per gelas">
          {!manual && <>
            <div><dt>Harga jual</dt><dd>{asMoney(computed.price)}</dd></div>
            <div><dt>HPP</dt><dd>{asMoney(computed.hpp)}</dd></div>
          </>}
          <div><dt>{manual ? "Margin per gelas" : "Margin"}</dt><dd>{asMoney(margin)}</dd></div>
        </dl>
      </>}
    </div>
    {!waitingForSales && forecast.daily === null &&
      <button className={styles.link} type="button" onClick={() => reveal(missingGoal ? "goal" : expenses === null ? "expenses" : "basis")}>{issue} →</button>}
    <div className={styles.settings}>
      <div className={styles.row}>
        {summary("goal", "Ubah target", asMoney(goal))}
        <div id={group + "goal-body"} hidden={section !== "goal"}><div className={styles.body}>
          <RupiahInput label="Target bersih per bulan (Rp)" value={plan.goal} onChange={goal => onUpdate({ ...plan, goal })} />
          <div className={styles.presets}>
            <button type="button" onClick={() => onUpdate({ ...plan, goal: "3000000" })}>Rp3 juta</button>
            {/singkawang/i.test(data.city) && <button type="button" onClick={() => onUpdate({ ...plan, goal: String(SINGKAWANG_UMK_2026) })}>UMK Singkawang</button>}
          </div>
          <label>Hari jualan per bulan<input type="text" inputMode="numeric" value={plan.days}
            onChange={event => { if (/^\d{0,2}$/.test(event.target.value)) onUpdate({ ...plan, days: event.target.value }); }} /></label>
          {/singkawang/i.test(data.city) && <small className={styles.reference}>
            UMK Singkawang 2026 {asMoney(SINGKAWANG_UMK_2026)}. <a href={UMK_SOURCE} target="_blank" rel="noopener noreferrer">Lihat sumber</a>
          </small>}
        </div></div>
      </div>
      <div className={styles.row}>
        {summary("basis", "Dasar hitungan", waitingForSales ? "Memuat data Kasir…" : source)}
        <div id={group + "basis-body"} hidden={section !== "basis"}><div className={styles.body}>
          <label>Hitung berdasarkan
            <select className={styles.basisSelect} value={selected}
              onChange={event => {
                const targetBasis = event.target.value as Plan["targetBasis"];
                setRecalculated(false);
                onUpdate({ ...plan, targetBasis, targetMargin: targetBasis === "manual"
                  ? plan.targetMargin ?? exampleMargin
                  : targetMarginValue(plan.targetMargin) === null ? undefined : plan.targetMargin });
              }}>
              <option value="actual">Otomatis dari Kasir</option>
              <option value="mix">Simulasi menu</option>
              <option value="manual">Estimasi margin per gelas</option>
            </select>
          </label>
          {selected === "actual" && <p className={styles.note}>
            Harga jual dan HPP rata-rata dihitung per gelas terjual dari 7 hari terakhir yang sudah lewat. Menu yang lebih laku punya bobot lebih besar.
          </p>}
          {selected === "actual" && <p className={styles.note}>
            {failed ? "Data Kasir belum tersedia. Ketuk Kalkulasi ulang untuk mencoba lagi." :
              !history ? "Memuat rata-rata Kasir…" :
              useHistory ? <>{shortDate.formatRange(new Date(history.start + "T00:00:00Z"), new Date(history.end + "T00:00:00Z"))} · {quantity.format(history.cups ?? 0)} gelas terjual.</> :
              history.cups ? "HPP penjualan belum lengkap. Target memakai dasar hitungan yang tertulis di kartu." : "Belum ada penjualan. Target memakai dasar hitungan yang tertulis di kartu."}
          </p>}
          {selected === "mix" && <>
            <p className={styles.note}>Isi perkiraan jumlah gelas tiap menu per hari.</p>
            <div className={styles.menus}>{options.map(row => <label className={styles.menu} key={row.key}>
              <span>{row.name}{row.key === currentKey && !plan.recipeId && data.menus.some(menu => menu.name === row.name) ? " · simulasi" : ""}<small>{asMoney(row.price)} per gelas</small></span>
              <input type="text" inputMode="numeric" placeholder="0" aria-label={`Gelas ${row.name} per hari`}
                value={counts?.[row.key] ?? ""} onChange={event => {
                  if (/^\d{0,5}$/.test(event.target.value)) onUpdate({ ...plan, mixCounts: { ...counts, [row.key]: event.target.value } });
                }} />
            </label>)}</div>
          </>}
          {!waitingForSales && manual && <><RupiahInput label="Perkiraan margin per gelas (Rp)" value={marginInput}
            onChange={targetMargin => onUpdate({ ...plan, targetBasis: "manual", targetMargin })} />
            <p className={styles.note}>{example ? "Rp5.000 adalah contoh. " : ""}Gunakan harga jual dikurangi biaya bahan dan kemasan satu gelas.</p></>}
          {!waitingForSales && !manual && <div className={styles.detailsNumbers}>
            {forecast.daysNeeded !== null && <span>Dengan ritme {quantity.format(computed.pace!)} gelas/hari <b>{quantity.format(forecast.daysNeeded)} hari jualan</b></span>}
            {computed.dailyRevenue !== null && <span>Perkiraan omzet per hari <b>{asMoney(computed.dailyRevenue)}</b></span>}
          </div>}
          {!waitingForSales && !manual && forecast.daily === null && !missingGoal && expenses !== null &&
            <button className={styles.link} type="button" onClick={onEditCosts}>Periksa biaya per gelas</button>}
        </div></div>
      </div>
      <div className={styles.row}>
        {summary("expenses", "Biaya usaha bulanan", asMoney(expenses))}
        <div id={group + "expenses-body"} hidden={section !== "expenses"}><div className={styles.body}>
          <CoachMonthlyExpenses plan={plan} onUpdate={onUpdate} />
        </div></div>
      </div>
    </div>
    <button data-ui="confirm" className={calculatorStyles.recalculate} type="button"
      disabled={refreshing && selected === "actual" && !missingGoal && expenses !== null}
      onClick={() => {
        setRecalculated(true);
        if (missingGoal) reveal("goal");
        else if (expenses === null) reveal("expenses");
        else if (selected === "actual") refreshHistory();
        else if (forecast.daily === null) reveal("basis");
      }}>{refreshing && selected === "actual" && recalculated ? "Memuat data Kasir…" : "Kalkulasi ulang"}</button>
    {recalculated && <p className={calculatorStyles.calculationResult} role="status">
      {forecast.daily === null ? calculationIssue :
        selected === "actual" && refreshing ? "Mengambil penjualan terbaru." :
        <><strong>{quantity.format(forecast.daily)} gelas per hari</strong> untuk target bersih {asMoney(goal)} per bulan.
          {" "}{source}{selected === "actual" && failed ? " · data Kasir belum tersedia." : "."}</>}
    </p>}
  </section>;
}
