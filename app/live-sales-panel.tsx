"use client";
import { useState } from "react";
import { RefreshButton, SnapshotTime } from "./live-status";
import { useCoachLive } from "./use-coach-live";
import { stockSignal, stockTotals, type LiveSnapshot } from "@/lib/coach-live";
import styles from "./live-sales-panel.module.css";
import coach from "./operator-business-report.module.css";

const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });
const money = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

function comparison(data: LiveSnapshot) {
  if (data.baselineCups === null)
    return data.baselineDays
      ? `Ada ${data.baselineDays} hari pembanding. Tren muncul setelah 3 hari operasional.`
      : "Tren muncul setelah ada 3 hari operasional sebagai pembanding.";
  const difference = Math.round((data.sold - data.baselineCups) * 10) / 10;
  const baseline = `rata-rata ${number.format(data.baselineCups)} gelas pada jam yang sama (${data.baselineDays} hari operasional terakhir dalam 7 hari sebelumnya).`;
  if (!difference) return `Setara dengan ${baseline}`;
  return `${number.format(Math.abs(difference))} gelas ${difference > 0 ? "di atas" : "di bawah"} ${baseline}`;
}
export function LiveSalesPanel({
  locationId,
  onStock,
}: {
  locationId: string;
  onStock: () => void;
}) {
  const { data, busy, stale, refresh } = useCoachLive(locationId);
  const [expanded, setExpanded] = useState(false);
  const totals = data && stockTotals(data);
  const pace =
    data && data.baselineCups !== null
      ? [
          { label: "Hari ini", cups: data.sold },
          { label: "Biasanya di jam ini", cups: data.baselineCups },
        ]
      : [];
  const peak = Math.max(1, ...pace.map((period) => period.cups));
  const leaders = data?.leaders ?? [];
  const leader =
    leaders.length === 1
      ? leaders[0].name
      : leaders.length > 1
        ? `${leaders.length} menu seri`
        : "—";
  return (
    <section className={styles.live} aria-label="Analisis penjualan hari ini">
      <div className={coach.hero}>
        <div className={coach.heroCopy}>
          <span className={coach.heroLabel}>Penjualan hari ini</span>
          <div className={coach.heroAmount}>
            {data ? number.format(data.sold) : "—"} <span>gelas</span>
          </div>
          <strong>{data ? money.format(data.revenue) : "—"}</strong>
          <SnapshotTime data={data} stale={stale} />
        </div>
        <div className={coach.cupScene} aria-hidden="true">
          <img src="/menu/americano.webp" width="132" height="132" alt="" />
        </div>
      </div>
      <div className={styles.summary}>
        <div className={styles.metric}>
          <small>Menu terlaris</small>
          <strong>{leader}</strong>
          {leaders.length > 0 && (
            <small>
              {number.format(leaders[0].sold)} gelas
              {leaders.length > 1 ? " per menu" : ""}
            </small>
          )}
        </div>
        <div className={styles.metric}>
          <small>Siap dijual</small>
          <strong>
            {totals ? number.format(totals.sellable) + " gelas" : "—"}
          </strong>
        </div>
        <RefreshButton busy={busy} refresh={refresh} />
      </div>
      {data && (
        <>
          <button
            type="button"
            className={styles.analysisButton}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Tutup analisis" : "Lihat analisis hari ini"}{" "}
            <span aria-hidden="true">{expanded ? "−" : "+"}</span>
          </button>
          {expanded && (
            <div className={styles.details}>
              {pace.length > 0 && (
                <dl
                  className={styles.pace}
                  aria-label="Penjualan sampai jam ini"
                >
                  {pace.map((period) => (
                    <div key={period.label}>
                      <dt>{period.label}</dt>
                      <dd>
                        <strong>{number.format(period.cups)} gelas</strong>
                        <span className={styles.track} aria-hidden="true">
                          <i
                            style={{ width: `${(100 * period.cups) / peak}%` }}
                          />
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <p>{comparison(data)}</p>
              {leaders.length > 1 && (
                <p>
                  Terlaris bersama · {leaders.map((l) => l.name).join(", ")}.
                </p>
              )}
              <p>{stockSignal(data)}</p>
              <button type="button" onClick={onStock}>
                Lihat stok dapur →
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
