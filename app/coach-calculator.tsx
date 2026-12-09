"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  baseUnit,
  calculatePlan,
  ingredient,
  inputNumber,
  lineCost,
  newPlan,
  SINGKAWANG_UMK_2026,
  UMK_SOURCE,
  unitScale,
} from "@/lib/coach-calculator";
import type {
  CoachData,
  Ingredient,
  Plan,
  Saved,
  Unit,
} from "@/lib/coach-calculator";
import { CoachTarget } from "./coach-target";
import styles from "./coach-calculator.module.css";

const rupiah = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});
const format = (v: number | null) => (v === null ? "—" : rupiah.format(v));
const quantity = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 });
const units: Unit[] = ["L", "ml", "kg", "g", "pcs"];

function NumberField({
  label,
  value,
  onChange,
  example,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  example?: string;
}) {
  const currency = label.includes("(Rp)");
  return (
    <label>
      {label}
      <input
        type="text"
        inputMode={currency ? "numeric" : "decimal"}
        value={value}
        maxLength={22}
        autoComplete="off"
        placeholder={example}
        onChange={(event) =>
          onChange(
            currency
              ? event.target.value.replaceAll(".", "")
              : event.target.value.replace(",", "."),
          )
        }
      />
    </label>
  );
}

function Editor({
  data,
  locationId,
  onReload,
}: {
  data: CoachData;
  locationId: string;
  onReload: () => void;
}) {
  const initial = data.saved[0];
  const [saved, setSaved] = useState(data.saved);
  const [source, setSource] = useState(
    initial
      ? "s:" + initial.id
      : data.menus[0]
        ? "m:" + data.menus[0].id
        : "new",
  );
  const [id, setId] = useState(() => initial?.id ?? crypto.randomUUID());
  const [revision, setRevision] = useState(initial?.revision ?? 0);
  const [plan, setPlan] = useState<Plan>(
    () => initial?.plan ?? newPlan(data, data.menus[0]),
  );
  const [openLine, setOpenLine] = useState<number | null>(
    !initial && !data.menus.length ? 0 : null,
  );
  const [keys, setKeys] = useState(() =>
    plan.lines.map(() => crypto.randomUUID()),
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState(false);
  const [add, setAdd] = useState(false);
  const [mode, setMode] = useState<"cost" | "target">("cost");
  const totals = calculatePlan(plan);
  const priceValue = inputNumber(plan.price);
  const sliderMax = Math.max(
    30000,
    Math.ceil(Math.max(priceValue ?? 0, (totals.hpp ?? 0) * 1.75) / 10000) *
      10000,
  );
  const fieldsValid =
    plan.name.trim() &&
    totals.hpp !== null &&
    inputNumber(plan.price) !== null &&
    /^([1-9]|[12]\d|3[01])$/.test(plan.days) &&
    (!plan.goal || (inputNumber(plan.goal) ?? 0) > 0) &&
    (!plan.expenses || inputNumber(plan.expenses) !== null);

  function update(next: Plan) {
    setPlan(next);
    setDirty(true);
    setMessage("");
  }
  function select(value: string) {
    if (
      dirty &&
      !window.confirm(
        "Ganti simulasi dan tinggalkan perubahan yang belum disimpan?",
      )
    )
      return;
    const entry = saved.find((s) => "s:" + s.id === value);
    const menu = data.menus.find((m) => "m:" + m.id === value);
    const next = entry?.plan ?? newPlan(data, menu);
    setPlan(next);
    setSource(value);
    setId(entry?.id ?? crypto.randomUUID());
    setRevision(entry?.revision ?? 0);
    setKeys(next.lines.map(() => crypto.randomUUID()));
    setDirty(false);
    setConflict(false);
    setMessage("");
    setAdd(false);
    setOpenLine(value === "new" ? 0 : null);
  }
  function editLine(index: number, patch: Partial<Ingredient>) {
    update({
      ...plan,
      lines: plan.lines.map((line, i) =>
        i === index ? { ...line, ...patch } : line,
      ),
    });
  }
  function addLine(itemId: string) {
    if (!itemId) return;
    const next = ingredient(data.items.find((item) => item.id === itemId));
    update({ ...plan, lines: [...plan.lines, next] });
    setKeys([...keys, crypto.randomUUID()]);
    setOpenLine(plan.lines.length);
    setAdd(false);
  }
  async function save() {
    if (lock.current || !fieldsValid) return;
    lock.current = true;
    setSaving(true);
    setMessage("");
    setConflict(false);
    try {
      const { data: version, error } = await createClient()
        .rpc("save_kawan_coach", {
          p_location_id: locationId,
          p_id: id,
          p_revision: revision,
          p_plan: plan,
        })
        .abortSignal(AbortSignal.timeout(20000));
      if (error || typeof version !== "number") {
        if (error?.message.includes("simulation changed")) {
          setConflict(true);
          setMessage(
            "Simulasi ini sudah diubah. Muat versi terbaru untuk lanjut.",
          );
        } else setMessage("Simpan belum terkonfirmasi. Coba simpan lagi.");
        return;
      }
      const entry: Saved = { id, revision: version, plan };
      setSaved([entry, ...saved.filter((s) => s.id !== id)]);
      setRevision(version);
      setSource("s:" + id);
      setDirty(false);
      setMessage("Simulasi tersimpan untuk lokasi ini.");
    } catch {
      setMessage("Simpan belum terkonfirmasi. Coba simpan lagi.");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return (
    <fieldset disabled={saving} className={styles.editor}>
      <div className={styles.mode} role="group" aria-label="Tampilan simulasi">
        <button
          type="button"
          aria-pressed={mode === "cost"}
          onClick={() => setMode("cost")}
        >
          Biaya per gelas
        </button>
        <button
          type="button"
          aria-pressed={mode === "target"}
          onClick={() => setMode("target")}
        >
          Target gelas
        </button>
      </div>
      {mode === "cost" && (
        <>
          <label>
            Mulai dari
            <select value={source} onChange={(e) => select(e.target.value)}>
              {saved.length > 0 && (
                <optgroup label="Simulasi tersimpan">
                  {saved.map((s) => (
                    <option value={"s:" + s.id} key={s.id}>
                      {s.plan.name} · tersimpan
                    </option>
                  ))}
                </optgroup>
              )}
              {data.menus.length > 0 && (
                <optgroup label="Resep lokasi">
                  {data.menus.map((m) => (
                    <option key={m.id} value={"m:" + m.id}>
                      {m.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <option value="new">Racikan baru</option>
            </select>
          </label>
          <dl className={styles.totals}>
            <div>
              <dt>HPP per gelas</dt>
              <dd>{format(totals.hpp)}</dd>
            </div>
            <div>
              <dt>Margin per gelas</dt>
              <dd data-loss={totals.margin !== null && totals.margin < 0}>
                {format(totals.margin)}
              </dd>
            </div>
          </dl>
          {totals.hpp === null && (
            <p>
              Lengkapi harga, isi kemasan, dan takaran tiap bahan untuk melihat
              HPP.
            </p>
          )}
          <div className={styles.priceSlider}>
            <NumberField
              label="Harga jual per gelas (Rp)"
              value={plan.price}
              example="12000"
              onChange={(price) => update({ ...plan, price })}
            />
            <div className={styles.rangeWrap}>
              <input
                id="coach-sim-price"
                aria-label="Geser harga jual simulasi"
                type="range"
                min="0"
                max={sliderMax}
                step="500"
                value={priceValue ?? 0}
                aria-valuetext={format(priceValue)}
                onChange={(event) =>
                  update({ ...plan, price: event.target.value })
                }
              />
              {totals.hpp !== null && (
                <i
                  aria-hidden="true"
                  style={{
                    left: `calc(10px + (100% - 20px) * ${Math.min(totals.hpp / sliderMax, 1)})`,
                  }}
                />
              )}
            </div>
            <small>
              {totals.hpp === null || !priceValue
                ? "Geser untuk mencoba harga jual."
                : `Penanda HPP · ${format(totals.hpp)} (${quantity.format(Math.round((100 * totals.hpp) / priceValue))}% dari harga jual).`}{" "}
              Harga ini untuk simulasi.
            </small>
          </div>
          <h3>Bahan dan kemasan per gelas</h3>
          <ul className={styles.lines}>
            {plan.lines.map((line, i) => (
              <li key={keys[i]}>
                <button
                  type="button"
                  className={styles.lineHeader}
                  aria-expanded={openLine === i}
                  onClick={() => setOpenLine(openLine === i ? null : i)}
                >
                  <span>
                    <strong>{line.name || "Bahan baru"}</strong>
                    <small>
                      {line.used
                        ? line.used + " " + baseUnit(line.unit) + " per gelas"
                        : "Isi takaran per gelas"}
                    </small>
                  </span>
                  <span>
                    {format(lineCost(line))}{" "}
                    <b aria-hidden="true">{openLine === i ? "−" : "+"}</b>
                  </span>
                </button>
                {openLine === i && (
                  <div className={styles.lineFields}>
                    <label>
                      Nama bahan atau kemasan
                      <input
                        maxLength={80}
                        value={line.name}
                        placeholder="Mis. Susu"
                        onChange={(e) => editLine(i, { name: e.target.value })}
                      />
                    </label>
                    <div className={styles.pair}>
                      <NumberField
                        label="Isi satu kemasan"
                        value={line.pack}
                        example="1"
                        onChange={(pack) => editLine(i, { pack })}
                      />
                      <label>
                        Satuan beli
                        <select
                          value={line.unit}
                          onChange={(e) => {
                            const unit = e.target.value as Unit;
                            const same = baseUnit(unit) === baseUnit(line.unit),
                              previous = inputNumber(line.pack);
                            editLine(i, {
                              unit,
                              pack:
                                same && previous !== null
                                  ? String(
                                      Number(
                                        (
                                          (previous * unitScale(line.unit)) /
                                          unitScale(unit)
                                        ).toFixed(9),
                                      ),
                                    )
                                  : "1",
                              used: same ? line.used : "",
                            });
                          }}
                        >
                          {units.map((u) => (
                            <option key={u}>{u}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className={styles.pair}>
                      <NumberField
                        label="Harga satu kemasan (Rp)"
                        value={line.price}
                        example="20000"
                        onChange={(price) => editLine(i, { price })}
                      />
                      <NumberField
                        label={`Pakai per gelas (${baseUnit(line.unit)})`}
                        value={line.used}
                        example="100"
                        onChange={(used) => editLine(i, { used })}
                      />
                    </div>
                    <button
                      className={styles.textButton}
                      type="button"
                      onClick={() => {
                        update({
                          ...plan,
                          lines: plan.lines.filter((_, n) => n !== i),
                        });
                        setKeys(keys.filter((_, n) => n !== i));
                        setOpenLine(null);
                      }}
                    >
                      Hapus dari simulasi
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {add ? (
            <label>
              Pilih bahan atau kemasan
              <select
                autoFocus
                value=""
                onChange={(e) => addLine(e.target.value)}
              >
                <option value="">Pilih bahan…</option>
                {data.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
                <option value="custom">Bahan lainnya (isi sendiri)</option>
              </select>
            </label>
          ) : (
            <button
              type="button"
              className={styles.secondary}
              disabled={plan.lines.length >= 50}
              onClick={() => setAdd(true)}
            >
              + Tambah bahan atau kemasan
            </button>
          )}
          <label>
            Nama simulasi
            <input
              value={plan.name}
              maxLength={80}
              placeholder="Mis. Kopi susu"
              onChange={(e) => update({ ...plan, name: e.target.value })}
            />
          </label>
        </>
      )}
      {mode === "target" && (
        <div className={styles.target}>
          <CoachTarget
            locationId={locationId}
            data={data}
            plan={plan}
            saved={saved}
            id={id}
            onUpdate={update}
          />
          <h3>Target bulanan</h3>
          <NumberField
            label="Target bersih per bulan (Rp)"
            value={plan.goal}
            onChange={(goal) => update({ ...plan, goal })}
          />
          <p>
            Patokan UMK Singkawang 2026{" "}
            <strong>{format(SINGKAWANG_UMK_2026)}</strong>.{" "}
            <a href={UMK_SOURCE} target="_blank" rel="noopener noreferrer">
              Lihat SK Gubernur
            </a>
          </p>
          {plan.goal !== String(SINGKAWANG_UMK_2026) && (
            <button
              className={styles.textButton}
              type="button"
              onClick={() =>
                update({ ...plan, goal: String(SINGKAWANG_UMK_2026) })
              }
            >
              Pakai UMK Singkawang 2026
            </button>
          )}
          <div className={styles.pair}>
            <NumberField
              label="Biaya usaha lain per bulan (Rp)"
              value={plan.expenses}
              example="Isi 0 jika nihil"
              onChange={(expenses) => update({ ...plan, expenses })}
            />
            <div className={styles.daysField}>
              <label htmlFor="coach-days">Hari jualan per bulan</label>
              <div className={styles.stepper}>
                <button
                  type="button"
                  aria-label="Kurangi satu hari jualan"
                  disabled={Number(plan.days) <= 1}
                  onClick={() =>
                    update({
                      ...plan,
                      days: String(
                        Math.min(31, Math.max(1, (Number(plan.days) || 1) - 1)),
                      ),
                    })
                  }
                >
                  −
                </button>
                <input
                  id="coach-days"
                  inputMode="numeric"
                  value={plan.days}
                  onChange={(e) => update({ ...plan, days: e.target.value })}
                />
                <button
                  type="button"
                  aria-label="Tambah satu hari jualan"
                  disabled={Number(plan.days) >= 31}
                  onClick={() =>
                    update({
                      ...plan,
                      days: String(
                        Math.min(31, Math.max(1, (Number(plan.days) || 0) + 1)),
                      ),
                    })
                  }
                >
                  +
                </button>
              </div>
            </div>
          </div>
          <p>
            Masukkan biaya di luar HPP, seperti transportasi, sewa, dan biaya
            pembayaran.
          </p>
        </div>
      )}
      <button
        type="button"
        className={styles.save}
        disabled={
          !fieldsValid || saving || (!dirty && revision > 0) || conflict
        }
        onClick={() => void save()}
      >
        {saving ? "Menyimpan…" : "Simpan simulasi"}
      </button>
      {message && <p role="status">{message}</p>}
      {conflict && (
        <button type="button" className={styles.secondary} onClick={onReload}>
          Muat versi terbaru
        </button>
      )}
    </fieldset>
  );
}

export function CoachCalculator({ locationId }: { locationId: string }) {
  const [data, setData] = useState<CoachData | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    setData(null);
    setError(false);
    async function load() {
      try {
        const response = await createClient()
          .rpc("get_kawan_coach", { p_location_id: locationId })
          .abortSignal(controller.signal);
        if (response.error || !response.data) throw Error();
        if (active) setData(response.data);
      } catch {
        if (active) setError(true);
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load();
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [locationId, attempt]);
  if (error)
    return (
      <p role="alert">
        Kalkulator belum bisa dimuat.{" "}
        <button type="button" onClick={() => setAttempt((n) => n + 1)}>
          Coba lagi
        </button>
      </p>
    );
  return data ? (
    <div className={styles.card}>
      <Editor
        data={data}
        locationId={locationId}
        onReload={() => setAttempt((n) => n + 1)}
      />
    </div>
  ) : (
    <p role="status">Memuat kalkulator…</p>
  );
}
