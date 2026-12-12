"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { ChartColumn, ChevronRight, Search, Store } from "lucide-react";
import { PaymentProfiles } from "./payment-profiles";
import { LocationDetail, type MasterCartSection } from "./location-detail";
import { fetchJson } from "@/lib/fetch-json";

type Location = {
  id: string;
  code: string;
  name: string;
  city: string;
  timezone: string;
  is_active: boolean;
  opening_date: string | null;
};

const locationFields = "id,code,name,city,timezone,is_active,opening_date";

export function LocationWizard({ initialLocationId = null, initialSection, closeDate, onOpenAccountsForCart, onBack, backLabel }: {
  initialLocationId?: string | null;
  initialSection?: MasterCartSection;
  closeDate?: string;
  onOpenAccountsForCart?: (id: string) => void;
  onBack?: () => void;
  backLabel?: string;
}) {
  const [locations, setLocations] = useState<Location[]>([]);
  const [filter,setFilter] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [selectedLocation, setSelectedLocation] = useState<Location | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const { response, body } = await fetchJson<{ locations?: Location[] }>("/api/admin/locations");
      if (!response.ok) throw new Error("locations unavailable");
      if (!Array.isArray(body.locations)) throw new Error("locations unavailable");
      setLocations(body.locations);
      if (body.locations.length<=4) setFilter("");
      setLoaded(true);
      setError("");
    } catch {
      setError("Daftar lokasi belum dapat dimuat. Coba lagi.");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!initialLocationId) return;
    setSelectedLocation((current) => current ?? locations.find((location) => location.id === initialLocationId) ?? null);
  }, [initialLocationId, locations]);
  useEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    node.showModal();
    return () => node.close();
  }, [open]);

  async function createLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const { data, error: insertError } = await createClient().from("locations").insert({
        name: String(form.get("name") ?? "").trim(),
        code: String(form.get("code") ?? "").trim().toUpperCase(),
        city: String(form.get("city") ?? "").trim(),
        timezone: String(form.get("timezone") ?? "Asia/Jakarta"),
        opening_date: String(form.get("opening_date") ?? "") || null,
        is_active: true,
      }).select(locationFields).single();
      if (insertError || !data) {
        setError(insertError?.code === "23505" ? "Kode gerobak sudah dipakai." : "Lokasi belum dapat disimpan.");
        return;
      }
      setSelectedLocation(data);
      setOpen(false);
      await load();
    } catch {
      setError("Koneksi terputus. Periksa daftar lokasi sebelum mencoba lagi.");
    } finally {
      setPending(false);
    }
  }

  async function activateLocation(location: Location) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const { data, error: updateError } = await createClient().from("locations")
        .update({ is_active: true }).eq("id", location.id).is("archived_at", null)
        .select(locationFields).single();
      if (updateError || !data) throw new Error("activation failed");
      setSelectedLocation(data);
      await load();
    } catch {
      setError("Lokasi belum bisa diaktifkan. Coba lagi.");
    } finally {
      setPending(false);
    }
  }

  const query = filter.toLocaleLowerCase("id-ID").trim();
  const matching = locations.filter(l=>[l.code,l.name,l.city].some(t=>t.toLocaleLowerCase("id-ID").includes(query)));
  return (
    <section className={selectedLocation ? "locationView" : "locationDirectory"}>
      {selectedLocation ? (
        <LocationDetail key={selectedLocation.id}
          location={selectedLocation}
          initialSection={initialLocationId === selectedLocation.id ? initialSection : undefined}
          closeDate={initialLocationId === selectedLocation.id ? closeDate : undefined}
          backLabel={initialLocationId && onBack ? backLabel : undefined}
          onBack={() => {
            if (initialLocationId && onBack) onBack();
            else setSelectedLocation(null);
          }}
          onOpenAccounts={onOpenAccountsForCart ? () => onOpenAccountsForCart(selectedLocation.id) : undefined}
          onArchived={() => {
            setSelectedLocation(null);
            void load();
          }}
        />
      ) : (
        <>
          <div className="card">
          {onBack ? <button data-ui="back" type="button" className="wizardBack" onClick={onBack}>← Kembali ke {backLabel}</button> : null}
          <div className="locationAdmin"><div><h3>Lokasi dan gerobak</h3>
          <p>Pilih lokasi untuk melihat penjualan, stok, dan rekonsiliasi.</p></div>
          {error && !open ? <p className="error" role="alert">{error} <button data-ui="compact" type="button" onClick={() => void load()}>Coba lagi</button></p> : null}
          <button data-ui="primary" className="primary" type="button" onClick={() => { setError(""); setOpen(true); }}>
            Tambah lokasi
          </button></div>
          {locations.length>4 && <label className="locationSearch"><Search size={17}/><input type="search" value={filter} onChange={e=>setFilter(e.target.value)} aria-label="Cari lokasi" placeholder="Nama, kota, atau kode lokasi"/></label>}
          <ul className="list">
            {matching.length ? matching.map((location) => (
              <li className="locationListItem" key={location.id}>
                <button className="locationOpenButton" type="button" onClick={() => {setSelectedLocation(location);window.scrollTo({top:0,behavior:"instant"});}}>
                  <span className="locationIdentity"><span className="locationStore"><Store size={21}/></span>
                    <span className="locationCopy"><strong>{location.name}</strong><small>{location.code} · {location.city}</small></span>
                    <span className="pill" data-active={location.is_active}>{location.is_active ? "AKTIF" : "NONAKTIF"}</span>
                  </span>
                  <span className="locationReportLink"><ChartColumn size={17} aria-hidden/>Laporan<ChevronRight size={16} aria-hidden/></span>
                </button>
                {!location.is_active ? (
                  <button data-ui="compact" className="locationSetupButton" type="button" disabled={pending} onClick={() => void activateLocation(location)}>
                    Aktifkan kasir
                  </button>
                ) : null}
              </li>
            )) : !error && <li>{loaded ? query ? "Lokasi tidak ditemukan." : "Belum ada lokasi." : "Memuat lokasi…"}</li>}
          </ul>
          {open ? (
            <dialog ref={dialog} className="wizardDialog" aria-labelledby="location-title"
              onCancel={(event) => {
                event.preventDefault();
                if (!pending) setOpen(false);
              }}
              onClick={(event) => {
                if (event.target !== event.currentTarget || pending) return;
                const rect = event.currentTarget.getBoundingClientRect();
                if (event.clientX < rect.left || event.clientX > rect.right ||
                    event.clientY < rect.top || event.clientY > rect.bottom) setOpen(false);
              }}>
              <div className="wizardHead">
                <button data-ui="back" type="button" disabled={pending} onClick={() => setOpen(false)}>← Kembali</button>
                <h3 id="location-title">Tambah lokasi</h3>
              </div>
              {error ? <p className="error" role="alert">{error}</p> : null}
              <form className="form" onSubmit={createLocation}>
                <label>Nama lokasi<input name="name" required placeholder="Kawansela Jakarta" /></label>
                <label>Kode gerobak<input name="code" required placeholder="JKT-001" pattern="[A-Za-z0-9-]+" /></label>
                <label>Kota<input name="city" required placeholder="Jakarta" /></label>
                <label>Zona waktu
                  <select name="timezone" defaultValue="Asia/Jakarta">
                    <option value="Asia/Jakarta">WIB</option>
                    <option value="Asia/Makassar">WITA</option>
                    <option value="Asia/Jayapura">WIT</option>
                  </select>
                </label>
                <label>Tanggal mulai (opsional)<input name="opening_date" type="date" /></label>
                <footer>
                    <button data-ui="primary" className="primary" disabled={pending}>{pending ? "Menyimpan…" : "Simpan lokasi"}</button>
                  </footer>
              </form>
            </dialog>
          ) : null}
          </div>
          <div className="card locationPayments"><PaymentProfiles locations={locations} /></div>
        </>
      )}
    </section>
  );
}
