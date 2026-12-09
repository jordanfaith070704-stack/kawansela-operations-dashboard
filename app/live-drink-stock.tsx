"use client";

import Image from "next/image";
import { useEffect, useRef, type ReactNode } from "react";
import { stockTotals } from "@/lib/coach-live";
import { RefreshButton, SnapshotTime } from "./live-status";
import { useCoachLive } from "./use-coach-live";
import styles from "./live-drink-stock.module.css";

const number = new Intl.NumberFormat("id-ID");

function DrinkPhoto({ name }: { name: string }) {
  if (
    name.normalize("NFKC").trim().toLocaleLowerCase("id-ID") === "americano"
  ) {
    return (
      <Image
        src="/menu/americano.webp"
        alt=""
        width={48}
        height={48}
        className={styles.photo}
      />
    );
  }
  return (
    <span className={styles.placeholder} aria-hidden="true">
      <svg
        viewBox="0 0 32 36"
        width="25"
        height="28"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      >
        <path d="M5 9h22v4H5zM8 13l2.5 18h11L24 13M17 9l3-7" />
        <path d="m9 19 14 1-1 5-12-1z" fill="currentColor" stroke="none" />
      </svg>
    </span>
  );
}

type StockProps = {
  locationId: string;
  revision?: number;
  children?: ReactNode;
};

export function LiveDrinkStock({ locationId, revision, children }: StockProps) {
  const { data, busy, stale, refresh } = useCoachLive(locationId);
  const previous = useRef({ locationId, revision });
  useEffect(() => {
    if (
      previous.current.locationId === locationId &&
      previous.current.revision !== revision
    ) {
      refresh();
    }
    previous.current = { locationId, revision };
  }, [locationId, revision, refresh]);

  const totals = data && stockTotals(data);
  let availability = "Belum ada minuman siap dijual";
  const limited = Boolean(totals && totals.sellable < totals.prepared);
  if (data && totals) {
    if (limited) {
      const item =
        data.cups === data.lids
          ? "cup dan tutup"
          : data.cups < data.lids
            ? "cup"
            : "tutup";
      availability = `${number.format(totals.sellable)} gelas siap dijual · ${item} tersisa ${number.format(totals.packaging)}`;
    } else if (totals.prepared) {
      availability = "Semua siap dijual";
    }
  }

  return (
    <section className={styles.stock} aria-label="Stok minuman dapur">
      <header className={styles.head}>
        <h2>Total stok minuman</h2>
        <RefreshButton busy={busy} refresh={refresh} />
      </header>
      <dl className={styles.metrics}>
        <div>
          <dt>Stok saat ini</dt>
          <dd>
            {totals ? number.format(totals.prepared) : "—"} <span>gelas</span>
          </dd>
        </div>
        <div className={styles.sold}>
          <dt>Terjual hari ini</dt>
          <dd>
            {data ? number.format(data.sold) : "—"} <span>gelas</span>
          </dd>
        </div>
      </dl>
      <div className={styles.status}>
        {data && (
          <p className={styles.availability} data-limited={limited}>
            <span aria-hidden="true" className={styles.dot} />
            {availability}
          </p>
        )}
        <SnapshotTime data={data} stale={stale} />
      </div>
      {data &&
        (data.drinks.length ? (
          <table
            className={styles.list}
            aria-label="Stok dan penjualan hari ini per menu, dalam gelas"
          >
            <thead>
              <tr>
                <th scope="col">Menu</th>
                <th scope="col">Stok</th>
                <th scope="col">Terjual</th>
              </tr>
            </thead>
            <tbody>
              {data.drinks.map((drink) => (
                <tr key={drink.id}>
                  <th scope="row">
                    <div className={styles.drink}>
                      <DrinkPhoto name={drink.name} />
                      <div className={styles.name}>
                        <strong>{drink.name}</strong>
                        <small>
                          {drink.batches
                            ? `${number.format(drink.batches)} batch`
                            : "Belum ada batch"}
                          {drink.batches > 0 && !drink.prepared
                            ? " · kurang dari 1 gelas"
                            : ""}
                        </small>
                      </div>
                    </div>
                  </th>
                  <td className={styles.amount} data-empty={!drink.prepared}>
                    {number.format(drink.prepared)}
                  </td>
                  <td className={styles.amount} data-empty={!drink.sold}>
                    {number.format(drink.sold)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className={styles.empty}>Belum ada menu aktif di lokasi ini.</p>
        ))}
      {children && <div className={styles.actions}>{children}</div>}
    </section>
  );
}
