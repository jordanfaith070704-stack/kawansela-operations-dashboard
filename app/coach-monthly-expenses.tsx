"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  expenseRows,
  monthlyExpenseTotal,
  type MonthlyExpense,
  type Plan,
} from "@/lib/coach-calculator";
import styles from "./coach-monthly-expenses.module.css";

function displayAmount(value: string) {
  const [whole, fraction] = value.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return fraction === undefined ? grouped : grouped + "," + fraction;
}

export function CoachMonthlyExpenses({
  plan,
  onUpdate,
}: {
  plan: Plan;
  onUpdate: (next: Plan) => void;
}) {
  const prefix = useId();
  const [editing, setEditing] = useState<string | null>(null);
  const [focusId, setFocusId] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  const rows = expenseRows(plan);
  const total = monthlyExpenseTotal(rows);
  useEffect(() => {
    if (!focusId) return;
    document.getElementById(focusId)?.focus();
    setFocusId("");
  }, [focusId]);

  function commit(items: MonthlyExpense[]) {
    onUpdate({
      ...plan,
      expenseItems: items,
      expenses: monthlyExpenseTotal(items) ?? "",
    });
  }
  function add() {
    const id = crypto.randomUUID();
    commit([...rows, { id, name: "", amount: "" }]);
    setFocusId(`${prefix}-name-${id}`);
  }
  function change(id: string, patch: Partial<MonthlyExpense>) {
    commit(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }
  return (
    <section className={styles.costs} aria-label="Biaya usaha per bulan">
      {rows.length > 0 && (
        <ul className={styles.list}>
          {rows.map((row, index) => (
            <li key={row.id}>
              <div className={styles.rowHead}>
                <label>
                  <span>Nama biaya</span>
                  <input
                    id={`${prefix}-name-${row.id}`}
                    type="text"
                    maxLength={80}
                    value={row.name}
                    placeholder="Mis. Parkir"
                    aria-label={`Nama biaya ${index + 1}`}
                    onChange={(e) => change(row.id, { name: e.target.value })}
                  />
                </label>
                <button
                  className={styles.remove}
                  type="button"
                  aria-label={`Hapus ${row.name || "biaya " + (index + 1)}`}
                  onClick={() => {
                    commit(rows.filter((item) => item.id !== row.id));
                    addButton.current?.focus();
                  }}
                >
                  Hapus
                </button>
              </div>
              <label>
                <span>Nominal per bulan (Rp)</span>
                <input
                  inputMode="decimal"
                  type="text"
                  maxLength={27}
                  placeholder="Mis. 150.000"
                  aria-label={`Nominal ${row.name || "biaya " + (index + 1)} per bulan (Rp)`}
                  value={
                    editing === row.id
                      ? row.amount.replace(".", ",")
                      : displayAmount(row.amount)
                  }
                  onFocus={() => setEditing(row.id)}
                  onBlur={() => setEditing(null)}
                  onChange={(e) => {
                    const amount = e.target.value
                      .replaceAll(".", "")
                      .replace(",", ".");
                    if (/^\d{0,12}(\.\d{0,9})?$/.test(amount))
                      change(row.id, { amount });
                  }}
                />
              </label>
            </li>
          ))}
        </ul>
      )}
      <button data-ui="secondary"
        type="button"
        className={styles.add}
        ref={addButton}
        onClick={add}
      >
        + Tambah biaya
      </button>
      <div className={styles.total} aria-live="polite">
        <span>Total biaya per bulan</span>
        <strong>{total === null ? "—" : "Rp" + displayAmount(total)}</strong>
      </div>
      {total === null && (
        <p className={styles.hint} role="status">
          {rows.some(
            (row) =>
              !row.name.trim() || row.amount === "" || row.amount.endsWith("."),
          )
            ? "Lengkapi nama dan nominal setiap biaya untuk melihat total."
            : "Periksa nominal biaya. Total mendukung hingga 12 angka sebelum koma."}
        </p>
      )}
    </section>
  );
}
