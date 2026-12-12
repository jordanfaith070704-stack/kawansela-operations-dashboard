"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { RefreshButton } from "./live-status";
import live from "./live-sales-panel.module.css";
import styles from "./coach-trend-charts.module.css";

import { CalendarDays, ChevronDown, Clock3, CupSoda, type LucideIcon } from "lucide-react";
import { salesTrends, rankMenus, type Day, type Menu, type TrendData } from "@/lib/coach-trends";

const fullDay = new Intl.DateTimeFormat("id-ID", {
  weekday: "long", day: "numeric", month: "short", timeZone: "UTC",
});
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

function MenuRanking({ ranked, label }: { ranked: Menu[]; label: string }) {
  const [expanded, setExpanded] = useState(false);
  const first = ranked[0]?.cups ?? 0;
  const leaders = ranked.filter((m) => m.cups === first).length;
  return (
    <section aria-label="Peringkat menu">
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
    <section aria-label="Penjualan per hari">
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
      {selectedMenu && peak > 0 && (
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

function PeakHours({ data, today, series }: {
  data: TrendData;
  today: boolean;
  series: ReturnType<typeof salesTrends>;
}) {
  const currentHour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: data.timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date(data.asOf)),
  );
  const peak = series.peakHours[0]?.cups ?? 0;
  return (
    <section aria-label="Penjualan per jam">
      <p className={styles.note}>
        {today ? "Hari ini" : "Total selama 7 hari"} · waktu lokasi
      </p>
      <div className={styles.hours} aria-hidden="true">
        {series.hours.map((h) => (
          <span key={h.hour} data-future={today && h.hour > currentHour}>
            <i
              data-peak={h.cups === peak}
              style={{
                height: h.cups > 0 ? (100 * h.cups) / peak + "%" : 0,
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
          {series.hours
            .filter((h) => h.cups > 0)
            .map((h) => (
              <li key={h.hour}>
                <span>
                  {hourLabel(h.hour)}
                  {h.cups === peak && " · puncak"}
                </span>
                <b>{number.format(h.cups)} gelas</b>
              </li>
            ))}
        </ul>
      </details>
    </section>
  );
}

function Highlight({ icon: Icon, title, entries, open = false, children }: {
  icon: LucideIcon;
  title: string;
  entries: { label: string; cups: number }[];
  open?: boolean;
  children: React.ReactNode;
}) {
  const first = entries[0];
  if (!first) return null;
  return (
    <details className={styles.highlight} open={open}>
      <summary>
        <span className={styles.icon}><Icon size={20} aria-hidden="true" /></span>
        <span className={styles.answer}>
          <span>{title}</span>
          <strong>{first.label}{entries.length > 1 && ` +${entries.length - 1} lainnya`}</strong>
        </span>
        <span className={styles.count}>
          <b>{number.format(first.cups)}</b> gelas
          {entries.length > 1 && <small>masing-masing</small>}
        </span>
        <ChevronDown className={styles.arrow} size={17} aria-hidden="true"/>
      </summary>
      <div className={styles.detail}>{children}</div>
    </details>
  );
}

function Highlights({ data, today }: { data: TrendData; today: boolean }) {
  const [selected, setSelected] = useState("");
  const series = salesTrends(data, today);
  const { days, menus, cups, topMenus, peakDays, peakHours } = series;
  const chosen = days.find((d) => d.date === selected);
  const previous = data.days.filter(
      (d) => d.date >= data.previousStart && d.date <= data.previousEnd,
  );
  const period = today
    ? fullDay.format(calendar(data.today))
    : shortDate.formatRange(calendar(data.start), calendar(data.end));
  const todayCups = data.days.find(d => d.date === data.today)?.cups ?? 0;
  return <>
    <div className={styles.total}>
      <span>{period}{!today && " · sampai kemarin"}</span>
      <strong>{number.format(cups)} <small>gelas terjual</small></strong>
      {!today && previous.some(d => d.open || d.cups > 0) && (
        <span>Sebelumnya {number.format(total(previous))} gelas · {shortDate.formatRange(
          calendar(data.previousStart), calendar(data.previousEnd),
        )}</span>
      )}
    </div>
    {!cups ? <p className={styles.empty}>
      {today ? "Belum ada gelas terjual hari ini." : "Belum ada gelas terjual selama 7 hari hingga kemarin."}
      {!today && todayCups > 0 && " Pilih Hari ini untuk melihat penjualan terbaru."}
    </p> : <>
      <Highlight title="Menu terlaris" icon={CupSoda}
        entries={topMenus.map(m => ({ label: m.name, cups: m.cups }))}>
        <MenuRanking ranked={menus} label={period}/>
      </Highlight>
      <Highlight title="Jam paling ramai" icon={Clock3}
        entries={peakHours.map(h => ({ label: hourLabel(h.hour), cups: h.cups }))}>
        <PeakHours data={data} today={today} series={series} />
      </Highlight>
      {!today && <Highlight title="Hari paling ramai" icon={CalendarDays} open
        entries={peakDays.map(d => ({ label: fullDay.format(calendar(d.date)), cups: d.cups }))}>
        <DailyBars days={days} selected={chosen?.date ?? ""} select={setSelected} />
        {chosen && <div className={styles.chosen} aria-live="polite">
          <MenuRanking key={chosen.date} ranked={rankMenus([chosen])} label={dayLabel(chosen)} />
          <button className={styles.link} type="button" onClick={() => setSelected("")}>
            Tutup rincian hari
          </button>
        </div>}
      </Highlight>}
    </>}
  </>;
}

export function CoachTrendCharts({ locationId }: { locationId: string }) {
  const [today, setToday] = useState(false);
  const { data, busy, failed, refresh } = useTrends(locationId, today);
  const asOf =
    data &&
    new Intl.DateTimeFormat("id-ID", {
      timeZone: data.timezone,
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(new Date(data.asOf));
  return (
    <section className={styles.panel} aria-label="Tren penjualan">
      <div className={styles.head}>
        <div role="group" aria-label="Periode tren" className={live.periodSwitch}>
          <button type="button" aria-pressed={today} onClick={() => setToday(true)}>
            Hari ini
          </button>
          <button type="button" aria-pressed={!today} onClick={() => setToday(false)}>
            7 hari terakhir
          </button>
        </div>
        <RefreshButton busy={busy} refresh={refresh} />
      </div>
      {data ? <>
        {failed && <p role="status" className={styles.warning}>Koneksi tertunda. Data terakhir pukul {asOf}.</p>}
        <Highlights key={today ? "today" : "week"} data={data} today={today}/>
        <p className={styles.caption}>
          Gelas terjual setelah refund{!failed && ` · Diperbarui ${asOf}`}
        </p>
      </> : (
        <p role="status" className={styles.empty}>
          {failed ? "Tren belum bisa dimuat. Ketuk perbarui untuk mencoba lagi." : "Memuat penjualan…"}
        </p>
      )}
    </section>
  );
}
