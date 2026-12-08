import type { ReactNode } from "react";
import styles from "./operator-home.module.css";

export type DrinkStock = {
  recipe_id: string;
  recipe_version_id: string;
  recipe_version: number;
  name: string;
  batch_count: number;
  partial_batch_count: number;
  ready_cups: number;
  remaining_ml: number;
  expired_batch_count: number;
  future_batch_count: number;
};

export function OperatorDrinkStock({
  stock,
  unavailable = false,
  children,
}: {
  stock: DrinkStock[] | null;
  unavailable?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className={styles.drinkStock} aria-label="Stok saat ini">
      <h2>Stok saat ini</h2>
      <div aria-live="polite">
        {unavailable ? (
          <p>Stok belum bisa diperbarui.</p>
        ) : stock === null ? (
          <p>Memuat stok…</p>
        ) : stock.length === 0 ? (
          <p>Belum ada menu produksi.</p>
        ) : (
          <ul className={styles.drinkStockList}>
            {stock.map((drink) => (
              <li key={drink.recipe_id} className={styles.drinkStockRow}>
                <div>
                  <strong>{drink.name}</strong>
                  {drink.batch_count > 0 && drink.ready_cups === 0 ? (
                    <small>Kurang dari satu gelas</small>
                  ) : drink.partial_batch_count > 0 ? (
                    <small>{drink.partial_batch_count} batch terpakai sebagian</small>
                  ) : null}
                </div>
                <span className={styles.drinkStockAmount} data-empty={drink.batch_count === 0}>
                  <strong>{drink.batch_count}</strong> batch
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {children}
    </section>
  );
}
