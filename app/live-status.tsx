import type { LiveSnapshot } from "@/lib/coach-live";
import styles from "./live-sales-panel.module.css";

export function SnapshotTime({
  data,
  stale,
}: {
  data: LiveSnapshot | null;
  stale: boolean;
}) {
  const time =
    data &&
    new Intl.DateTimeFormat("id-ID", {
      timeZone: data.timezone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(data.asOf));
  if (stale)
    return (
      <small role="status">
        {time
          ? `Data terakhir pukul ${time} · koneksi tertunda`
          : "Data belum bisa dimuat"}
      </small>
    );
  return <small>{time ? `Diperbarui pukul ${time}` : "Memuat data…"}</small>;
}
export function RefreshButton({
  busy,
  refresh,
}: {
  busy: boolean;
  refresh: () => void;
}) {
  return (
    <button
      className={styles.refresh}
      aria-label="Perbarui data"
      disabled={busy}
      type="button"
      onClick={refresh}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="22"
        height="22"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M20 7v5h-5M20 12a8 8 0 1 0-2.4 5.7" />
      </svg>
    </button>
  );
}
