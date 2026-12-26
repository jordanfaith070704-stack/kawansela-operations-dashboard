"use client";
import { isGulare } from "@/lib/gulare";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  baseUnit,
  calculatePlan,
  hydrateTargetPlan,
  targetPlanInputs,
  targetMarginValue,
  ingredient,
  inputNumber,
  lineCost,
  newPlan,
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

function hasPlanFields(plan: Plan | undefined) {
  return typeof plan?.name === "string" && Array.isArray(plan.lines) &&
    plan.lines.every(line => typeof line?.name === "string" && units.includes(line.unit)) &&
    (plan.expenseItems === undefined || (Array.isArray(plan.expenseItems) &&
      plan.expenseItems.every(item => typeof item?.name === "string" && typeof item.amount === "string")));
}

function hasCalculatorFields(data: CoachData | null) {
  return !!data && Array.isArray(data.items) && Array.isArray(data.menus) && Array.isArray(data.saved) &&
    data.items.every(item => typeof item?.name === "string" && typeof item.unit === "string") &&
    data.menus.every(menu => typeof menu?.name === "string" && Array.isArray(menu.lines) &&
      menu.lines.every(line => line?.itemId && Number.isFinite(line.used))) &&
    data.saved.every(entry => hasPlanFields(entry?.plan));
}

function NumberField({
  name,
  label,
  value,
  onChange,
  example,
}: {
  name: string;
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
        name={name}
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

function openPlan(plan: Plan): Plan {
  // An optional monthly budget starts at zero for pre-itemization drafts.
  return plan.expenseItems === undefined && plan.expenses === ""
    ? { ...plan, expenses: "0" }
    : plan;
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
  const [saved, setSaved] = useState(() => data.saved.map(entry => ({
    ...entry, plan: openPlan(hydrateTargetPlan(data, entry.plan)),
  })));
  const [source, setSource] = useState(
    initial
      ? "s:" + initial.id
      : data.menus[0]
        ? "m:" + data.menus[0].id
        : "new",
  );
  const [id, setId] = useState(() => initial?.id ?? crypto.randomUUID());
  const [revision, setRevision] = useState(initial?.revision ?? 0);
  const [plan, setPlan] = useState<Plan>(() =>
    openPlan(initial ? hydrateTargetPlan(data, initial.plan) : newPlan(data, data.menus[0])),
  );
  const [openLine, setOpenLine] = useState<number | null>(
    !initial && !data.menus.length ? 0 : null,
  );
  const [keys, setKeys] = useState(() =>
    plan.lines.map(() => crypto.randomUUID()),
  );
  const [dirty, setDirty] = useState(false);
  const [recipeEdited, setRecipeEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const [message, setMessage] = useState("");
  const [calculationMessage, setCalculationMessage] = useState("");
  const fields = useRef<HTMLDivElement>(null);
  const priceSlider = useRef<HTMLDivElement>(null);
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
    inputNumber(plan.expenses) !== null;

  const targetValid = (inputNumber(plan.goal) ?? 0) > 0 &&
    /^([1-9]|[12]\d|3[01])$/.test(plan.days) && inputNumber(plan.expenses) !== null &&
    (plan.targetBasis !== "manual" || targetMarginValue(plan.targetMargin) !== null);
  const targetOnly = mode === "target" && !fieldsValid;
  const canSave = mode === "target" ? targetValid : Boolean(fieldsValid);

  function update(next: Plan) {
    if (mode === "cost") setRecipeEdited(true);
    setPlan(next);
    setDirty(true);
    setMessage("");
    setCalculationMessage("");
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
    const next = openPlan(entry?.plan ?? newPlan(data, menu));
    setPlan(next);
    setSource(value);
    setId(entry?.id ?? crypto.randomUUID());
    setRevision(entry?.revision ?? 0);
    setKeys(next.lines.map(() => crypto.randomUUID()));
    setDirty(false);
    setRecipeEdited(false);
    setConflict(false);
    setMessage("");
    setCalculationMessage("");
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
  function recalculate() {
    const missing = plan.lines.findIndex(line => lineCost(line) === null);
    if (missing >= 0) {
      const line = plan.lines[missing];
      const [field, prompt] = !line.name.trim() ? ["name", "Isi nama bahan atau kemasan."] :
        !inputNumber(line.pack) ? ["pack", "Isi jumlah dalam satu kemasan."] :
        inputNumber(line.price) === null ? ["price", "Isi harga satu kemasan."] :
        ["used", "Isi takaran per gelas."];
      setCalculationMessage(prompt);
      setOpenLine(missing);
      requestAnimationFrame(() => {
        const input = fields.current?.querySelector<HTMLInputElement>(`input[name="${field}"]`);
        input?.focus({ preventScroll: true });
        input?.scrollIntoView({ block: "center" });
      });
      return;
    }
    if (totals.hpp === null) {
      setAdd(true);
      setCalculationMessage("Tambahkan bahan atau kemasan untuk menghitung HPP.");
      return;
    }
    if (priceValue === null) {
      setCalculationMessage(`HPP ${format(totals.hpp)} per gelas. Isi harga jual untuk melihat margin.`);
      const input = priceSlider.current?.querySelector<HTMLInputElement>('input[name="sellingPrice"]');
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: "center" });
      return;
    }
    setCalculationMessage(`Harga jual ${format(priceValue)} · HPP ${format(totals.hpp)} · Margin ${format(totals.margin)} per gelas.`);
  }
  async function save() {
    if (lock.current || !canSave) return;
    lock.current = true;
    setSaving(true);
    setMessage("");
    setConflict(false);
    try {
      const scope = { p_location_id: locationId, p_id: id, p_revision: revision };
      const db = createClient();
      const request = targetOnly
        ? db.rpc("save_kawan_coach_target", { ...scope, p_target: targetPlanInputs(plan), p_recipe_id: plan.recipeId ?? null })
        : db.rpc("save_kawan_coach", { ...scope, p_plan: plan });
      const { data: result, error } = await request.abortSignal(AbortSignal.timeout(20000));
      const version = targetOnly ? result?.revision : result;
      if (error || typeof version !== "number" || (targetOnly && !hasPlanFields(result?.plan))) {
        if (error?.message.includes("simulation changed")) {
          setConflict(true);
          setMessage(
            "Simulasi ini sudah diubah. Muat versi terbaru untuk lanjut.",
          );
        } else setMessage("Simpan belum terkonfirmasi. Coba simpan lagi.");
        return;
      }
      const storedPlan = targetOnly ? hydrateTargetPlan(data, result.plan as Plan) : plan;
      const entry: Saved = { id, revision: version, plan: storedPlan };
      setSaved([entry, ...saved.filter((s) => s.id !== id)]);
      setRevision(version);
      setSource("s:" + id);
      if (!targetOnly || !recipeEdited) {
        setDirty(false);
        setRecipeEdited(false);
        if (targetOnly) setPlan(storedPlan);
      }
      setMessage(mode === "target" ? (targetOnly && recipeEdited
        ? "Target tersimpan. Lengkapi resep di Biaya per gelas untuk menyimpan perubahan resep."
        : "Target tersimpan untuk lokasi ini.") : "Simulasi tersimpan untuk lokasi ini.");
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
          <div className={styles.priceSlider} ref={priceSlider}>
            <NumberField
              name="sellingPrice"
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
                  <div className={styles.lineFields} ref={fields}>
                    <label>
                      Nama bahan atau kemasan
                      <input
                        name="name"
                        maxLength={80}
                        value={line.name}
                        placeholder="Mis. Susu"
                        onChange={(e) => editLine(i, { name: e.target.value })}
                      />
                    </label>
                    <div className={styles.pair}>
                      <NumberField
                        name="pack"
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
                          {units.filter(u=>!isGulare(line.name)||u==="g"||u===line.unit).map((u) => (
                            <option key={u}>{u}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className={styles.pair}>
                      <NumberField
                        name="price"
                        label="Harga satu kemasan (Rp)"
                        value={line.price}
                        example="20000"
                        onChange={(price) => editLine(i, { price })}
                      />
                      <NumberField
                        name="used"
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
            <button data-ui="secondary"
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
          <button data-ui="confirm" type="button" className={styles.recalculate} onClick={recalculate}>Kalkulasi ulang</button>
          {calculationMessage && <p className={styles.calculationResult} role="status">{calculationMessage}</p>}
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
            onEditCosts={() => setMode("cost")}
          />
        </div>
      )}
      <button data-ui="primary"
        type="button"
        className={styles.save}
        disabled={
          !canSave || saving || (!dirty && revision > 0) || conflict
        }
        onClick={() => void save()}
      >
        {saving ? "Menyimpan…" : mode === "target" ? "Simpan target" : "Simpan simulasi"}
      </button>
      {message && <p role="status">{message}</p>}
      {conflict && (
        <button data-ui="secondary" type="button" className={styles.secondary} onClick={onReload}>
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
        if (response.error || !hasCalculatorFields(response.data)) throw Error();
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
        <button data-ui="secondary" type="button" onClick={() => setAttempt((n) => n + 1)}>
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
