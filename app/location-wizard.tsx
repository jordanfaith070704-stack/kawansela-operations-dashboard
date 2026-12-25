"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { ChartColumn, ChevronRight, Search, Store, Pencil, Trash2 } from "lucide-react";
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
  const [mode, setMode] = useState<"add" | "edit" | "archive" | null>(null);
  const [target, setTarget] = useState<Location | null>(null);
  const [notice, setNotice] = useState("");
  const open = mode !== null;
  function start(action: "add" | "edit" | "archive", item: Location | null = null) {
    setTarget(item);
    setError("");
    setNotice("");
    setMode(action);
  }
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

  async function saveLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const client = createClient();
      if (mode === "archive" && target) {
        const { error: failure } = await client.rpc("archive_location", { p_location_id: target.id });
        if (failure) {
          setError("Lokasi belum bisa dihapus. Muat ulang daftar lokasi dan coba lagi.");
          return;
        }
        setLocations(list => list.filter(row => row.id !== target.id));
        setSelectedLocation(null);
        setMode(null);
        setNotice(target.name + " dihapus dari lokasi aktif. Riwayat tetap tersimpan.");
        await load();
        return;
      }
      const fields = {
        name: String(form.get("name") ?? "").trim(),
        code: String(form.get("code") ?? "").trim().toUpperCase(),
        city: String(form.get("city") ?? "").trim(),
        timezone: String(form.get("timezone") ?? "Asia/Jakarta"),
        opening_date: String(form.get("opening_date") ?? "") || null,
      };
      if (!fields.name || !fields.city || !/^[A-Z0-9-]+$/.test(fields.code)) {
        setError("Lengkapi nama, kode gerobak, dan kota atau kabupaten.");
        return;
      }
      if (fields.code === "DEMO-001" && target?.code !== "DEMO-001") {
        setError("Kode DEMO-001 khusus untuk gerobak demo.");
        return;
      }
      const table = client.from("locations");
      const save = () => {
        if (!target) return table.insert({ ...fields, is_active: true });
        const edit = table.update({ ...fields, updated_at: new Date().toISOString() })
          .eq("id",target.id).is("archived_at", null)
          .eq("name",target.name).eq("city",target.city)
          .eq("code",target.code).eq("timezone",target.timezone);
        return target.opening_date ? edit.eq("opening_date", target.opening_date) : edit.is("opening_date", null);
      };
      const { data, error: insertError } = await save().select(locationFields).single();
      if (insertError || !data) {
        setError(insertError?.code === "23505" ? "Kode gerobak sudah dipakai." : insertError?.code === "PGRST116" ? "Data lokasi sudah berubah. Muat ulang halaman sebelum mengedit lagi." : "Lokasi belum dapat disimpan.");
        return;
      }
      if (!target || selectedLocation) setSelectedLocation(data);
      if (target) {
        setLocations(list => list.map(row => row.id === target.id ? data : row));
        setFilter("");
      }
      setNotice(data.name + (target ? " diperbarui." : " ditambahkan."));
      setMode(null);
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
      {notice && <p role="status" style={{gridColumn:"1 / -1",background:"var(--leaf)",color:"var(--green)",padding:"10px 14px",borderRadius:12,margin:0}}>{notice}</p>}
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
          onEdit={() => start("edit", selectedLocation)}
          onArchive={() => start("archive", selectedLocation)}
        />
      ) : (
        <>
          <div className="card">
          {onBack ? <button data-ui="back" type="button" className="wizardBack" onClick={onBack}>← Kembali ke {backLabel}</button> : null}
          <div className="locationAdmin"><div><h3>Lokasi dan gerobak</h3>
          <p>Kelola lokasi atau buka laporan tiap gerobak.</p></div>
          {error && !open ? <p className="error" role="alert">{error} <button data-ui="compact" type="button" onClick={() => void load()}>Coba lagi</button></p> : null}
          <button data-ui="primary" className="primary" type="button" onClick={() => { start("add"); }}>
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
                <div style={{display:"flex",gap:8,marginLeft:"auto"}}>
                  <button type="button" data-ui="compact" className="locationSetupButton" style={{gap:6}} disabled={pending}
                    aria-label={`Edit lokasi ${location.name}`} onClick={() => start("edit", location)}><Pencil size={16} aria-hidden/>Edit</button>
                  <button type="button" data-ui="compact" className="locationSetupButton" style={{gap:6,color:"var(--red)"}} disabled={pending}
                    aria-label={`Hapus lokasi ${location.name}`} onClick={() => start("archive", location)}><Trash2 size={16} aria-hidden/>Hapus</button>
                </div>
              </li>
            )) : !error && <li>{loaded ? query ? "Lokasi tidak ditemukan." : "Belum ada lokasi." : "Memuat lokasi…"}</li>}
          </ul>
          </div>
          <div className="card locationPayments"><PaymentProfiles locations={locations} /></div>
        </>
      )}
      {open ? (
            <dialog ref={dialog} className="wizardDialog" aria-labelledby="location-title"
              onCancel={(event) => {
                event.preventDefault();
                if (!pending) setMode(null);
              }}
              onClick={(event) => {
                if (event.target !== event.currentTarget || pending) return;
                const rect = event.currentTarget.getBoundingClientRect();
                if (event.clientX < rect.left || event.clientX > rect.right ||
                    event.clientY < rect.top || event.clientY > rect.bottom) setMode(null);
              }}>
              <div className="wizardHead">
                <button data-ui="back" type="button" disabled={pending} onClick={() => setMode(null)}>← Kembali</button>
                <h3 id="location-title">{mode === "archive" ? "Hapus lokasi?" : target ? "Edit lokasi" : "Tambah lokasi"}</h3>
              </div>
              {error ? <p className="error" role="alert">{error}</p> : null}
              <form className="form" onSubmit={saveLocation}>
                {mode === "archive" && target ? <>
                  <strong style={{overflowWrap:"anywhere"}}>{target.name} · {target.code} · {target.city}</strong>
                  <p style={{margin:0}}>Lokasi ini akan hilang dari daftar aktif. Akses operator, koneksi kasir, dan profil pembayaran di lokasi ini akan dinonaktifkan. Riwayat penjualan, stok, dan audit tetap tersimpan.</p>
                  <footer style={{gap:10}}>
                    <button type="button" data-ui="compact" disabled={pending} onClick={() => setMode(null)}>Batal</button>
                    <button type="submit" data-ui="danger" disabled={pending}>{pending ? "Menghapus…" : "Hapus dari lokasi aktif"}</button>
                  </footer>
                </> : <>
                <label>Nama lokasi<input name="name" defaultValue={target?.name} required placeholder="Kawansela Jakarta" /></label>
                <label>Kode gerobak<input name="code" defaultValue={target?.code} readOnly={target?.code === "DEMO-001"} required placeholder="JKT-001" pattern={"[A-Za-z0-9\\x2D]+"} /></label>
                <label>Kota atau kabupaten<input name="city" defaultValue={target?.city} required placeholder="Jakarta" /></label>
                <label>Zona waktu
                  <select name="timezone" defaultValue={target?.timezone ?? "Asia/Jakarta"}>
                    <option value="Asia/Jakarta">WIB</option>
                    <option value="Asia/Makassar">WITA</option>
                    <option value="Asia/Jayapura">WIT</option>
                  </select>
                </label>
                <label>Tanggal mulai (opsional)<input name="opening_date" type="date" defaultValue={target?.opening_date ?? ""} /></label>
                <footer>
                    <button data-ui="primary" className="primary" disabled={pending}>{pending ? "Menyimpan…" : target ? "Simpan perubahan" : "Simpan lokasi"}</button>
                  </footer>
                </>}
              </form>
            </dialog>
      ) : null}
    </section>
  );
}
