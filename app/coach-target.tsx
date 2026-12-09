"use client";

import { useEffect, useState } from "react";
import {
  averageProjection,
  mixTotals,
  type AverageTotals,
} from "@/lib/coach-average";
import {
  calculatePlan,
  inputNumber,
  newPlan,
  type Plan,
  type CoachData,
  type Saved,
} from "@/lib/coach-calculator";
import { createClient } from "@/lib/supabase/client";
import styles from "./coach-target.module.css";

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

export function CoachTarget({
  locationId,
  data,
  plan,
  saved,
  id,
  onUpdate,
}: {
  locationId: string;
  data: CoachData;
  plan: Plan;
  saved: Saved[];
  id: string;
  onUpdate: (next: Plan) => void;
}) {
  const [history, setHistory] = useState<History | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => controller.abort(), 12000);
    setFailed(false);
    setHistory(null);
    async function read() {
      try {
        const response = await createClient()
          .rpc("get_kawan_coach_average", { p_location_id: locationId })
          .abortSignal(controller.signal);
        if (
          response.error ||
          !response.data ||
          !Number.isInteger(response.data.days) ||
          !Number.isFinite(response.data.cups)
        )
          throw Error();
        if (active) setHistory(response.data);
      } catch {
        if (active) setFailed(true);
      } finally {
        window.clearTimeout(timer);
      }
    }
    void read();
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [locationId, attempt]);

  const basis =
    plan.targetBasis ?? (history?.cups === 0 || failed ? "mix" : "actual");
  const currentKey = plan.recipeId ?? "s:" + id;
  const counts = plan.mixCounts ?? {};
  const options = data.menus.map((menu) => ({
    key: menu.id,
    name: menu.name,
    plan:
      menu.id === currentKey
        ? plan
        : (saved.find((s) => s.plan.recipeId === menu.id)?.plan ??
          newPlan(data, menu)),
  }));
  if (!options.some((m) => m.key === currentKey)) {
    options.push({ key: currentKey, name: plan.name || "Racikan ini", plan });
  }
  for (const simulation of saved) {
    if (simulation.plan.recipeId || simulation.id === id) continue;
    options.push({
      key: "s:" + simulation.id,
      name: simulation.plan.name + " · simulasi",
      plan: simulation.plan,
    });
  }
  const mix = mixTotals(
    options.map((option) => ({
      cups: Number(counts[option.key] || 0),
      price: inputNumber(option.plan.price),
      hpp: calculatePlan(option.plan).hpp,
    })),
  );
  const mixSet = (mix.cups ?? 0) > 0;
  // Until a daily mix is entered, retain the current recipe's target without inventing a sales pace.
  const unitExample = mixTotals([
    { cups: 1, price: inputNumber(plan.price), hpp: calculatePlan(plan).hpp },
  ]);
  const totals =
    basis === "actual"
      ? (history ?? empty)
      : mixSet
        ? mix
        : { ...unitExample, days: 0 };
  const forecast = averageProjection(totals, plan);
  const days = Number(plan.days);
  const slower =
    forecast.daysNeeded !== null &&
    forecast.daily !== null &&
    forecast.daysNeeded > days;
  const goalsComplete =
    (inputNumber(plan.goal) ?? 0) > 0 &&
    inputNumber(plan.expenses) !== null &&
    Number.isInteger(days) &&
    days >= 1 &&
    days <= 31;
  const hasBasis = basis === "mix" || Boolean(history?.cups);

  return (
    <section className={styles.target} aria-label="Target penjualan semua menu">
      <div className={styles.basis} role="group" aria-label="Dasar perhitungan">
        <button
          type="button"
          aria-pressed={basis === "actual"}
          onClick={() => onUpdate({ ...plan, targetBasis: "actual" })}
        >
          Rata-rata Kasir
        </button>
        <button
          type="button"
          aria-pressed={basis === "mix"}
          onClick={() => onUpdate({ ...plan, targetBasis: "mix" })}
        >
          Simulasi menu
        </button>
      </div>
      {basis === "actual" ? (
        failed ? (
          <p role="status">
            Rata-rata Kasir belum bisa dimuat.{" "}
            <button
              className={styles.link}
              type="button"
              onClick={() => setAttempt((a) => a + 1)}
            >
              Coba lagi
            </button>
          </p>
        ) : !history ? (
          <p role="status">Memuat penjualan semua menu…</p>
        ) : (
          <p>
            {shortDate.formatRange(
              new Date(history.start + "T00:00:00Z"),
              new Date(history.end + "T00:00:00Z"),
            )}{" "}
            · {quantity.format(history.cups ?? 0)} gelas dari semua menu dalam{" "}
            {history.days} hari buka.
            {history.cups === 0
              ? " Belum ada gelas terjual pada periode ini. Pilih Simulasi menu untuk mencoba target."
              : ""}
          </p>
        )
      ) : (
        <>
          <h3>Rencana jual per hari</h3>
          <p>Isi perkiraan gelas tiap menu yang mau dijual.</p>
          <div className={styles.menus}>
            {options.map((option) => (
              <label className={styles.menu} key={option.key}>
                <span>
                  <strong>{option.name}</strong>
                  <small>
                    {asMoney(inputNumber(option.plan.price))} per gelas
                  </small>
                </span>
                <input
                  inputMode="numeric"
                  type="text"
                  pattern="[0-9]*"
                  placeholder="0"
                  maxLength={5}
                  aria-label={`Gelas ${option.name} per hari`}
                  value={counts[option.key] ?? ""}
                  onChange={(event) => {
                    if (/^\d{0,5}$/.test(event.target.value))
                      onUpdate({
                        ...plan,
                        targetBasis: "mix",
                        mixCounts: {
                          ...counts,
                          [option.key]: event.target.value,
                        },
                      });
                  }}
                />
              </label>
            ))}
          </div>
          {!mixSet && (
            <small>
              Target sementara memakai harga dan HPP{" "}
              {plan.name || "racikan ini"}. Isi jumlah gelas untuk melihat hasil
              gabungan.
            </small>
          )}
        </>
      )}
      {hasBasis && (
        <>
          <dl className={styles.averages}>
            <div>
              <dt>Harga jual rata-rata</dt>
              <dd>{asMoney(forecast.price)}</dd>
            </div>
            <div>
              <dt>HPP rata-rata</dt>
              <dd>{asMoney(forecast.hpp)}</dd>
            </div>
            <div>
              <dt>Margin rata-rata</dt>
              <dd>{asMoney(forecast.margin)}</dd>
            </div>
          </dl>
          <div className={styles.result} aria-live="polite">
            <div>
              <small>Minimal jual per hari</small>
              <strong>
                {forecast.daily !== null
                  ? `${quantity.format(forecast.daily)} gelas per hari`
                  : "—"}
              </strong>
            </div>
            <div>
              <small>Estimasi waktu</small>
              <strong>
                {forecast.daysNeeded === null
                  ? "—"
                  : `${quantity.format(forecast.daysNeeded)} hari jualan`}
              </strong>
            </div>
          </div>
          {forecast.daily !== null && (
            <p>
              Perkiraan omzet per hari <b>{asMoney(forecast.dailyRevenue)}</b>{" "}
              untuk jadwal {days} hari jualan. Target bulan ini{" "}
              {quantity.format(forecast.monthly!)} gelas.
            </p>
          )}
          {forecast.pace !== null && (
            <p>
              {basis === "actual" ? "Rata-rata Kasir" : "Rencana penjualan"}{" "}
              <b>{quantity.format(forecast.pace)} gelas per hari</b>.
              {slower
                ? ` Dengan ritme ini, target melewati jadwal ${days} hari bulan ini.`
                : ""}
            </p>
          )}
          {forecast.daily === null && (
            <p>
              {forecast.hpp === null
                ? basis === "actual"
                  ? "Sebagian HPP penjualan belum lengkap. Coba Simulasi menu dengan biaya resep."
                  : "Lengkapi biaya bahan dan kemasan menu yang dipilih di Biaya per gelas."
                : forecast.margin !== null && forecast.margin <= 0
                  ? "Harga jual rata-rata perlu melebihi HPP agar target tercapai."
                  : !goalsComplete
                    ? "Periksa target bersih dan jumlah hari jualan. Jika menambahkan biaya bulanan, lengkapi rincian atau hapus baris yang kosong."
                    : "Lengkapi harga jual tiap menu yang dipilih."}
            </p>
          )}
        </>
      )}
    </section>
  );
}
