"use client";

import { createClient } from "@/lib/supabase/client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import styles from "./operator-menu-prices.module.css";

type PriceRow = { id: string; name: string; selling_price: number | string };
type PriceEdit = { id: string; expected: number; value: string };
type PriceFeedback = { type: "success" | "error"; message: string };

const rupiah = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const digits = new Intl.NumberFormat("id-ID", {
  useGrouping: false,
  maximumFractionDigits: 2,
});

function parsePrice(value: string) {
  const raw = value.trim().replace(/^Rp\s*/i, "");
  if (!/^\d+$/.test(raw) && !/^\d{1,3}(\.\d{3})+$/.test(raw)) return null;
  const price = Number(raw.replaceAll(".", ""));
  return Number.isInteger(price) && price >= 1 && price <= 99_999_999 ? price : null;
}

const invalidPriceMessage = "Masukkan harga Rp1 sampai Rp99.999.999 dalam angka bulat.";

const writeErrors: Record<string, string> = {
  "invalid selling price": invalidPriceMessage,
  "not authorized": "Akun ini belum bisa mengubah harga gerobak ini.",
  "location is not active": "Gerobak ini sudah tidak aktif.",
  "product is not available": "Minuman ini sudah tidak tersedia.",
};

export function OperatorMenuPrices({
  locationId,
  onPriceSaved,
  onEditingChange,
}: {
  locationId: string;
  onPriceSaved?: () => void;
  onEditingChange?: (editing: boolean) => void;
}) {
  const [rows, setRows] = useState<PriceRow[] | null>(null);
  const [readError, setReadError] = useState(false);
  const [edit, setEdit] = useState<PriceEdit | null>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<PriceFeedback | null>(null);
  const [inputError, setInputError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const returnFocusId = useRef<string | null>(null);
  const readRequest = useRef<AbortController | null>(null);
  const saving = useRef(false);

  const load = useCallback(async () => {
    readRequest.current?.abort();
    const reader = new AbortController();
    readRequest.current = reader;
    const timeout = window.setTimeout(() => reader.abort(), 12_000);
    setReadError(false);
    try {
      const db = createClient();
      const response = await db.rpc("get_operator_menu_catalog", { p_location_id: locationId })
        .abortSignal(reader.signal);
      if (readRequest.current !== reader) return;
      if (response.error) throw response.error;
      setRows((response.data ?? []) as PriceRow[]);
    } catch {
      if (readRequest.current === reader) setReadError(true);
    } finally {
      window.clearTimeout(timeout);
      if (readRequest.current === reader) readRequest.current = null;
    }
  }, [locationId]);

  useEffect(() => {
    setRows(null);
    setFeedback(null);
    setEdit(null);
    void load();
    return () => {
      const reader = readRequest.current;
      readRequest.current = null;
      reader?.abort();
    };
  }, [load]);

  const editId = edit?.id;
  const isEditing = editId !== undefined;
  useEffect(() => {
    if (!isEditing) return;
    onEditingChange?.(true);
    return () => onEditingChange?.(false);
  }, [isEditing, onEditingChange]);

  useEffect(() => {
    if (editId) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editId]);

  useEffect(() => {
    if (editId || pending || readError || !returnFocusId.current) return;
    rowButtons.current.get(returnFocusId.current)?.focus();
    returnFocusId.current = null;
  }, [editId, pending, readError]);

  function startEditing(row: PriceRow) {
    if (saving.current || readError) return;
    const expected = Number(row.selling_price);
    setEdit({ id: row.id, expected, value: digits.format(expected) });
    setInputError(false);
    setFeedback(null);
  }

  function closeEditor(id: string) {
    returnFocusId.current = id;
    setEdit(null);
    setInputError(false);
  }

  function returnToList(id: string) {
    if (saving.current) return;
    closeEditor(id);
    setFeedback(null);
  }

  async function savePrice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edit || saving.current) return;
    const value = parsePrice(edit.value);
    if (value === null) {
      setInputError(true);
      inputRef.current?.focus();
      return;
    }
    if (value === edit.expected) return;

    saving.current = true;
    setPending(true);
    setInputError(false);
    setFeedback(null);
    try {
      const db = createClient();
      const response = await db.rpc("set_operator_menu_price", {
        p_location_id: locationId,
        p_recipe_id: edit.id,
        p_unit_price: value,
        p_expected_unit_price: edit.expected,
      }).abortSignal(AbortSignal.timeout(12_000));

      if (response.error) {
        const message = response.error.message.trim().toLowerCase();
        if (message === "price changed") {
          closeEditor(edit.id);
          setFeedback({ type: "error", message: "Harga sudah berubah. Cek harga terbaru, lalu pilih minumannya lagi." });
          await load();
          return;
        }
        const displayMessage = writeErrors[message];
        if (!displayMessage) throw response.error;
        setFeedback({ type: "error", message: displayMessage });
        return;
      }

      const saved = response.data as PriceRow | null;
      if (saved?.id !== edit.id || Number(saved.selling_price) !== value) {
        throw new Error("Unconfirmed menu price");
      }

      setRows((previous) => previous?.map((row) => row.id === saved.id ? saved : row) ?? null);
      closeEditor(edit.id);
      setFeedback({
        type: "success",
        message: `Harga ${saved.name} tersimpan · ${rupiah.format(value)}`,
      });
      onPriceSaved?.();
    } catch {
      setFeedback({ type: "error", message: "Harga belum terkonfirmasi. Coba simpan lagi." });
    } finally {
      setPending(false);
      saving.current = false;
    }
  }

  const status = feedback ? (
    <p className={feedback.type === "success" ? styles.success : styles.error}
      role={feedback.type === "success" ? "status" : "alert"}>{feedback.message}</p>
  ) : null;

  return (
    <section className={styles.prices} aria-label="Harga jual minuman">
      <p className={styles.intro}>Harga baru berlaku untuk penjualan berikutnya di gerobak ini.</p>
      {!edit ? status : null}

      {readError ? (
        <div className={styles.loadError} role="alert">
          <p>Harga jual belum bisa dimuat.</p>
          <button data-ui="compact" type="button" className={styles.secondary} onClick={() => void load()}>Muat ulang</button>
        </div>
      ) : null}

      {!readError && !rows ? <p className={styles.intro} role="status">Memuat harga jual…</p> : null}
      {!readError && rows?.length === 0 ? <p className={styles.intro}>Belum ada menu minuman.</p> : null}

      {rows?.length ? (
        <ul className={styles.list}>
          {rows.map((row) => (
            <li key={row.id}>
              {edit?.id === row.id ? (
                <form className={styles.editor} onSubmit={(event) => void savePrice(event)} aria-busy={pending}
                  noValidate onKeyDown={(event) => {
                    if (event.key === "Escape") returnToList(row.id);
                  }}>
                  <button data-ui="back" type="button" className={styles.back} disabled={pending}
                    onClick={() => returnToList(row.id)}>
                    <span aria-hidden="true">←</span> Kembali ke daftar harga
                  </button>
                  <div className={styles.editorHead}>
                    <strong>{row.name}</strong>
                    <small>Saat ini {rupiah.format(edit.expected)}</small>
                  </div>

                  <label className={styles.field}>
                    Harga baru
                    <span className={styles.amount}>
                      <span aria-hidden="true">Rp</span>
                      <input ref={inputRef} type="text" inputMode="numeric" maxLength={18} name="price"
                        value={edit.value} aria-invalid={inputError || undefined}
                        aria-describedby={inputError ? "menu-price-input-error" : undefined}
                        onChange={(event) => {
                          setEdit({ ...edit, value: event.target.value });
                          setInputError(false);
                          setFeedback(null);
                        }} disabled={pending} />
                    </span>
                  </label>

                  {inputError ? (
                    <p className={styles.error} id="menu-price-input-error" role="alert">{invalidPriceMessage}</p>
                  ) : null}
                  {status}

                  <div className={styles.actions}>
                    <button data-ui="primary" type="submit" className={styles.save}
                      disabled={pending || parsePrice(edit.value) === edit.expected}>
                      {pending ? "Menyimpan…" : "Simpan"}
                    </button>
                  </div>
                </form>
              ) : (
                <button type="button" className={styles.row} disabled={pending || readError}
                  ref={(node) => {
                    if (node) rowButtons.current.set(row.id, node);
                    else rowButtons.current.delete(row.id);
                  }}
                  onClick={() => startEditing(row)}
                  aria-label={`Ubah harga ${row.name}, ${rupiah.format(Number(row.selling_price))}`}>
                  <span>{row.name}</span>
                  <strong>{rupiah.format(Number(row.selling_price))}</strong>
                  <span className={styles.arrow} aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
