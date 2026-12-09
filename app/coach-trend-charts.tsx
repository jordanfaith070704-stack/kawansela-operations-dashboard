"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { RefreshButton } from "./live-status";
import live from "./live-sales-panel.module.css";
import styles from "./coach-trend-charts.module.css";

type Menu = { id: string | null; name: string; cups: number };
type Day = { date: string; open: boolean; cups: number; menus: Menu[] };
type Hour = { hour: number; today: number; current: number; previous: number };
type TrendData = {
  asOf: string;
  timezone: string;
  today: string;
  start: string;
  end: string;
  previousStart: string;
  previousEnd: string;
  days: Day[];
  hours: Hour[];
};

const number = new Intl.NumberFormat("id-ID");
const weekday = new Intl.DateTimeFormat("id-ID", {
  weekday: "short",
  timeZone: "UTC",
});
const shortDate = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const calendar = (date: string) => new Date(date + "T00:00:00Z");
const dayLabel = (day: Day) =>
  weekday.format(calendar(day.date)) +
  ", " +
  shortDate.format(calendar(day.date));
const hourLabel = (h: number) =>
  String(h).padStart(2, "0") + ".00–" + String(h).padStart(2, "0") + ".59";
const total = (days: Day[]) => days.reduce((sum, d) => sum + d.cups, 0);

function useTrends(locationId: string, today: boolean) {
  const [data, setData] = useState<TrendData | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    const client = createClient();
    let disposed = false;
    let controller: AbortController | null = null;
    async function read() {
      if (disposed || controller || document.hidden) return;
      // Expire the previous local date even when the first request after midnight fails.
      setData((old) =>
        old &&
        new Intl.DateTimeFormat("sv-SE", { timeZone: old.timezone }).format(
          new Date(),
        ) !== old.today
          ? null
          : old,
      );
      if (!navigator.onLine) {
        setFailed(true);
        setBusy(false);
        return;
      }
      controller = new AbortController();
      const timeout = window.setTimeout(() => controller?.abort(), 12000);
      setBusy(true);
      try {
        const result = await client
          .rpc("get_kawan_coach_trends", { p_location_id: locationId })
          .abortSignal(controller.signal);
        if (disposed) return;
        const snapshot = result.data as TrendData | null;
        if (
          result.error ||
          !snapshot ||
          !Array.isArray(snapshot.days) ||
          !Array.isArray(snapshot.hours)
        ) {
          if (
            result.status === 401 ||
            result.status === 403 ||
            result.error?.code === "42501"
          )
            setData(null);
          throw Error("Trend unavailable");
        }
        setData(snapshot);
        setFailed(false);
      } catch {
        if (!disposed) setFailed(true);
      } finally {
        window.clearTimeout(timeout);
        controller = null;
        if (!disposed) setBusy(false);
      }
    }
    const refresh = () => {
      void read();
    };
    const offline = () => {
      setFailed(true);
      controller?.abort();
    };
    reload.current = refresh;
    refresh();
    const timer = window.setInterval(refresh, today ? 15000 : 60000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", offline);
    window.addEventListener("focus", refresh);
    return () => {
      disposed = true;
      controller?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", offline);
      window.removeEventListener("focus", refresh);
    };
  }, [locationId, today]);
  return { data, busy, failed, refresh: () => reload.current() };
}

function MenuRanking({ days, label }: { days: Day[]; label: string }) {
  const [expanded, setExpanded] = useState(false);
  const byId = new Map<string | null, Menu>();
  for (const day of days) {
    for (const menu of day.menus) {
      if (menu.cups <= 0) continue;
      const old = byId.get(menu.id);
      byId.set(menu.id, { ...menu, cups: menu.cups + (old?.cups ?? 0) });
    }
  }
  const ranked = [...byId.values()].sort(
    (a, b) => b.cups - a.cups || a.name.localeCompare(b.name, "id"),
  );
  const first = ranked[0]?.cups ?? 0;
  const leaders = ranked.filter((m) => m.cups === first).length;
  return (
    <section className={styles.section} aria-label="Peringkat menu">
      <h3>Menu terlaris</h3>
      <p className={styles.note}>
        {label}
        {leaders > 1 ? ` · ${leaders} menu sama laris di urutan pertama` : ""}
      </p>
      {!ranked.length ? (
        <p className={styles.empty}>
          Belum ada gelas terjual pada periode ini.
        </p>
      ) : (
        <ol className={styles.ranks}>
          {(expanded ? ranked : ranked.slice(0, 3)).map((menu) => (
            <li key={menu.id ?? "unknown"}>
              <div>
                <span>{menu.name}</span>
                <strong>{number.format(menu.cups)} gelas</strong>
              </div>
              <div className={styles.track} aria-hidden="true">
                <i style={{ width: (100 * menu.cups) / first + "%" }} />
              </div>
            </li>
          ))}
        </ol>
      )}
      {ranked.length > 3 && (
        <button
          className={styles.link}
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Ringkas daftar" : `Lihat semua ${ranked.length} menu`}
        </button>
      )}
    </section>
  );
}

function DailyBars({
  days,
  selected,
  select,
}: {
  days: Day[];
  selected: string;
  select: (date: string) => void;
}) {
  const [menuId, setMenuId] = useState("");
  const menus = new Map<string, string>();
  for (const d of days)
    for (const m of d.menus) {
      if (m.cups > 0) menus.set(m.id ?? "unknown", m.name);
    }
  const selectedMenu = menus.has(menuId) ? menuId : "";
  const series = !selectedMenu
    ? days
    : days.map((d) => ({
        ...d,
        cups:
          d.menus.find((m) => (m.id ?? "unknown") === selectedMenu)?.cups ?? 0,
      }));
  const peak = Math.max(0, ...series.map((d) => d.cups));
  const leaders = series.filter((d) => peak > 0 && d.cups === peak);
  const missingDays = days.some((d) => !d.open && !d.cups);
  return (
    <section className={styles.section} aria-label="Penjualan per hari">
      <h3>Gelas terjual per hari</h3>
      {menus.size > 1 && (
        <label className={styles.chartFilter}>
          <span>Menu di grafik</span>
          <select
            value={selectedMenu}
            onChange={(e) => setMenuId(e.target.value)}
          >
            <option value="">Semua menu</option>
            {[...menus]
              .sort((a, b) => a[1].localeCompare(b[1], "id"))
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
      )}
      {peak > 0 && (
        <p className={styles.note}>
          Paling ramai{" "}
          <b>
            {leaders.map((d) => weekday.format(calendar(d.date))).join(", ")}
          </b>{" "}
          · {number.format(peak)} gelas{leaders.length > 1 ? " per hari" : ""}.
        </p>
      )}
      <div className={styles.days}>
        {series.map((d) => {
          const known = d.open || d.cups > 0;
          return (
            <button
              type="button"
              key={d.date}
              aria-label={`Lihat menu pada ${dayLabel(d)}, ${known ? number.format(d.cups) + " gelas" : "belum ada aktivitas tercatat"}`}
              aria-pressed={selected === d.date}
              onClick={() => select(selected === d.date ? "" : d.date)}
            >
              <span className={styles.dayValue}>
                {known ? number.format(d.cups) : "—"}
              </span>
              <span className={styles.dayBar} aria-hidden="true">
                <i
                  style={{
                    height: peak && d.cups ? (100 * d.cups) / peak + "%" : 0,
                  }}
                />
              </span>
              <span className={styles.dow}>
                {weekday.format(calendar(d.date))}
              </span>
              <small>{Number(d.date.slice(-2))}</small>
            </button>
          );
        })}
      </div>
      <p className={styles.note}>
        Ketuk hari untuk melihat menunya.
        {missingDays && " Tanda — berarti belum ada aktivitas tercatat."}
      </p>
    </section>
  );
}

function PeakHours({ data, today }: { data: TrendData; today: boolean }) {
  const key = today ? "today" : "current";
  const currentHour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: data.timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date(data.asOf)),
  );
  const hours = data.hours.filter((h) => !today || h.hour <= currentHour);
  const peak = Math.max(0, ...hours.map((h) => h[key]));
  const busiest = hours.filter((h) => h[key] === peak && peak > 0);
  const first = busiest.slice(0, 2);
  return (
    <section className={styles.section} aria-label="Jam paling ramai">
      <h3>Jam paling ramai</h3>
      <p className={styles.note}>
        {today ? "Hari ini" : "Total selama 7 hari"} · waktu lokasi
      </p>
      {busiest.length ? (
        <>
          <p className={styles.peak}>
            <strong>{first.map((h) => hourLabel(h.hour)).join(" dan ")}</strong>
            {busiest.length > 2 ? ` +${busiest.length - 2} jam lain` : ""}
            <span>
              {number.format(peak)} gelas
              {busiest.length > 1 ? " per jam tersebut" : ""}
            </span>
          </p>
          <div className={styles.hours} aria-hidden="true">
            {data.hours.map((h) => (
              <span key={h.hour} data-future={today && h.hour > currentHour}>
                <i
                  data-peak={h[key] === peak}
                  style={{
                    height: h[key] > 0 ? (100 * h[key]) / peak + "%" : 0,
                  }}
                />
              </span>
            ))}
          </div>
          <div className={styles.axis} aria-hidden="true">
            <span>00</span>
            <span>06</span>
            <span>12</span>
            <span>18</span>
            <span>23</span>
          </div>
          <details className={styles.hourDetail}>
            <summary>Lihat jam penjualan</summary>
            <ul>
              {hours
                .filter((h) => h[key] > 0)
                .map((h) => (
                  <li key={h.hour}>
                    <span>
                      {hourLabel(h.hour)}
                      {h[key] === peak && " · puncak"}
                    </span>
                    <b>{number.format(h[key])} gelas</b>
                  </li>
                ))}
            </ul>
          </details>
        </>
      ) : (
        <p className={styles.empty}>
          Jam ramai akan terlihat setelah ada penjualan.
        </p>
      )}
    </section>
  );
}

export function CoachTrendCharts({ locationId }: { locationId: string }) {
  const [today, setToday] = useState(false);
  const [selected, setSelected] = useState("");
  const { data, busy, failed, refresh } = useTrends(locationId, today);
  const days =
    data?.days.filter((d) =>
      today
        ? d.date === data.today
        : d.date >= data.start && d.date <= data.end,
    ) ?? [];
  const chosen = days.find((d) => d.date === selected);
  const previous =
    data?.days.filter(
      (d) => d.date >= data.previousStart && d.date <= data.previousEnd,
    ) ?? [];
  const period = !data
    ? ""
    : today
      ? shortDate.format(calendar(data.today))
      : shortDate.formatRange(calendar(data.start), calendar(data.end));
  const asOf =
    data &&
    new Intl.DateTimeFormat("id-ID", {
      timeZone: data.timezone,
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(new Date(data.asOf));
  const choose = (isToday: boolean) => {
    setToday(isToday);
    setSelected("");
  };
  return (
    <section className={styles.panel} aria-label="Tren penjualan menu">
      <div className={styles.head}>
        <h2>Tren penjualan</h2>
        <RefreshButton busy={busy} refresh={refresh} />
      </div>
      <div role="group" aria-label="Periode tren" className={live.periodSwitch}>
        <button type="button" aria-pressed={today} onClick={() => choose(true)}>
          Hari ini
        </button>
        <button
          type="button"
          aria-pressed={!today}
          onClick={() => choose(false)}
        >
          7 hari terakhir
        </button>
      </div>
      {data ? (
        <>
          <div className={styles.total}>
            <span>{period}</span>
            <strong>
              {number.format(total(days))} <small>gelas terjual</small>
            </strong>
            {!today && previous.some((d) => d.open || d.cups > 0) && (
              <span>
                Sebelumnya {number.format(total(previous))} gelas ·{" "}
                {shortDate.formatRange(
                  calendar(data.previousStart),
                  calendar(data.previousEnd),
                )}
              </span>
            )}
            <small>
              {failed ? "Koneksi tertunda · data terakhir" : "Diperbarui"} pukul{" "}
              {asOf}
            </small>
          </div>
          {!today && (
            <DailyBars
              days={days}
              selected={chosen?.date ?? ""}
              select={setSelected}
            />
          )}
          <MenuRanking
            key={today ? "today" : (chosen?.date ?? "week")}
            days={chosen ? [chosen] : days}
            label={chosen ? dayLabel(chosen) : period}
          />
          {chosen && (
            <button
              className={styles.link}
              type="button"
              onClick={() => setSelected("")}
            >
              Lihat menu seluruh minggu
            </button>
          )}
          <PeakHours data={data} today={today} />
        </>
      ) : (
        <p role="status" className={styles.empty}>
          {failed
            ? "Tren belum bisa dimuat. Ketuk perbarui untuk mencoba lagi."
            : "Memuat penjualan…"}
        </p>
      )}
    </section>
  );
}
