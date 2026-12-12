"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChartColumn, ChevronDown, ChevronRight, Coffee, ReceiptText, RefreshCw, Store, Wallet } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { axisFor, hourRange, seriesFor, totalsFor, type Measure, type Period, type SalesSnapshot } from "@/lib/master-sales";
import { KawanCart } from "./kawan-art";
import s from "./master-sales.module.css";

const id = new Intl.NumberFormat("id-ID");
const money = new Intl.NumberFormat("id-ID", {style:"currency",currency:"IDR",maximumFractionDigits:0});
const percent = new Intl.NumberFormat("id-ID",{maximumFractionDigits:1,style:"percent"});
const dates = new Intl.DateTimeFormat("id-ID",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
const compact = new Intl.NumberFormat("id-ID",{maximumFractionDigits:1,notation:"compact"});
const zones: Record<string,string> = {"Asia/Jakarta":"WIB","Asia/Makassar":"WITA","Asia/Jayapura":"WIT"};
const periods = { day:"Harian", week:"7 hari", month:"Bulanan" };
type Site = {location_id:string; name:string; code:string};
type Props = {
  locationId?:string; sites?:Site[]; selected?: string; onSelect?:(key:string)=>void;
  demo?:boolean; onOpen?:(key:string)=>void;
};

function useSelections() {
  const [period,setPeriod]=useState<Period>("week");
  const [until,setUntil]=useState("");
  const [selected,setSelected]=useState("");
  return {period,setPeriod,until,setUntil,selected,setSelected};
}
const Filters=createContext<ReturnType<typeof useSelections>|null>(null);
export function MasterReportFilters({children}:{ children:ReactNode }) {
  return <Filters.Provider value={useSelections()}>{children}</Filters.Provider>;
}
export function useMasterFilters() {
  const filters = useContext(Filters);
  if (!filters) throw new Error("Missing MasterReportFilters");
  return filters;
}

function useSnapshot(location: string | null, period: Period, until: string) {
  const key = [location,period,until].join("/");
  const [snapshot,setSnapshot] = useState<{key:string; report:SalesSnapshot}>();
  const [failed,setFailed] = useState(false);
  const [busy,setBusy] = useState(true);
  const retry = useRef(()=>{});
  useEffect(()=>{
    let disposed=false;
    let active:AbortController | undefined;
    setFailed(false);
    setBusy(true);
    async function read() {
      if (disposed || active || document.hidden) return;
      const controller = new AbortController();
      active=controller;
      const timer=window.setTimeout(()=>controller.abort(),12000);
      setBusy(true);
      try {
        const {data,error,status} = await createClient().rpc("get_master_sales_snapshot",{
          p_period:period,p_location_id:location,p_until:until || null
        }).abortSignal(controller.signal);
        if (disposed) return;
        if (status===401 || status===403 || error?.code==="42501" || error?.code==="22023") setSnapshot(undefined);
        if (error || !data || data.location!==location || data.period!==period || (until && data.end!==until)
          || !Array.isArray(data.points) || !Array.isArray(data.sites) || !Array.isArray(data.menus) || !Array.isArray(data.hours))
          throw Error("No snapshot");
        setSnapshot({ key,report:data });
        setFailed(false);
      } catch {
        if (!disposed) setFailed(true);
      } finally {
        window.clearTimeout(timer);
        active=undefined;
        if(!disposed) setBusy(false);
      }
    }
    retry.current=read;
    void read();
    const interval=window.setInterval(read,until ? 120000 : 30000);
    window.addEventListener("online",read);
    document.addEventListener("visibilitychange",read);
    return ()=>{
      disposed=true;
      active?.abort();
      clearInterval(interval);
      window.removeEventListener("online",read);
      document.removeEventListener("visibilitychange",read);
    };
  },[key,location,period,until]);
  return { report:snapshot?.key===key ? snapshot.report : undefined, busy,failed,refresh:()=>retry.current() };
}

function Metrics({report}:{report:SalesSnapshot}) {
  const {revenue,cups,average,delta}=totalsFor(report);
  const prevLabel = {day:"kemarin",week:"7 hari sebelumnya",month:"bulan lalu"}[report.period];
  return <div className={s.totals}>
    <article className={s.hero}>
      <div><span>Omzet bersih</span><strong>{money.format(revenue)}</strong>
      {delta!==null ? <small title={"Omzet pembanding "+money.format(report.previousRevenue)}>
        {delta<0 ? <ArrowDownRight size={16}/> : delta>0 ? <ArrowUpRight size={16}/> : null}
        {delta===0 ? "Nilai" : percent.format(Math.abs(delta)/100)} {delta===0 ? "sama dengan" : "vs."} {report.period==="day" && report.end!==report.today ? "hari sebelumnya" : prevLabel}
      </small> : <small>{"Setelah refund"}</small>}</div>
      <KawanCart/>
    </article>
    <article><span><Coffee size={17}/>Gelas terjual</span><strong>{id.format(cups)}</strong>
      <small>{id.format(report.menus.length)} menu terjual</small></article>
    <article><span><ReceiptText size={17}/>Struk</span><strong>{id.format(report.receipts)}</strong>
      <small>{report.receipts ? id.format(Number((cups/report.receipts).toFixed(1)))+" gelas per struk" : "Belum ada transaksi"}</small></article>
    <article><span><Wallet size={17}/>Rata-rata per struk</span><strong>{average===null ? "—" : money.format(average)}</strong>
      <small>{report.refunds ? "Refund "+money.format(report.refunds) : "Omzet ÷ jumlah struk"}</small></article>
  </div>;
}

function Bars({report}:{report:SalesSnapshot}) {
  const [measure,setMeasure]=useState<Measure>("revenue");
  const [selected,select]=useState<number|null>(null);
  const [hover,setHover]=useState<number|null>(null);
  const points=seriesFor(report);
  const peak=points.reduce((best,row)=>row[measure]>best[measure] ? row : best, points[0]);
  const maximum=peak[measure];
  const axis=axisFor(maximum);
  const current=points[hover ?? selected ?? peak.slot] ?? peak;
  const skip=points.length>16 ? (points.length>24? 5:3) : points.length>8 ? 2:1;
  return <article className={s.panel}>
    <div className={s.heading}>
      <h3>{report.period==="day"?"Penjualan per jam":"Penjualan per hari"}</h3>
      <div className={s.switch} role="group" aria-label="Satuan grafik">
        {(["revenue","cups"] as const).map(m=><button type="button" key={m} aria-pressed={m===measure} onClick={()=>{setMeasure(m);select(null);}}>{m==="revenue"?"Omzet":"Gelas"}</button>)}
      </div>
    </div>
    <div className={s.plot} data-empty={!maximum}>
      {maximum>0 ? <>
        <div className={s.scale} aria-hidden="true">{axis.map(y=><span key={y}>{compact.format(y)}</span>)}</div>
        <div className={s.graph}>
          <div className={s.gridlines}>{axis.map(t=><i key={t}/>)}</div>
          <div className={s.columns}>
            {points.map((row,i)=><button type="button" key={i}
              aria-label={row.title+", "+money.format(row.revenue)+", "+id.format(row.cups)+" gelas"}
              aria-pressed={row.slot===current.slot} disabled={row.future}
              onClick={()=>select(row.slot)}
              onFocus={()=>setHover(row.slot)} onBlur={()=>setHover(null)}
              onMouseEnter={()=>{if(!row.future) setHover(i);}} onMouseLeave={()=>setHover(null)}>
              <i style={{height:(100*row[measure]/axis[0])+"%"}} data-has-sales={row[measure]>0}/>
              <span data-tick={i%skip===0}>{row.label}</span>
            </button>)}
          </div>
        </div>
      </> : <div className={s.empty}><ChartColumn size={32}/><b>{measure==="cups"?"Belum ada gelas terjual":"Belum ada omzet"}</b><span>Coba pilih tanggal atau periode lain.</span></div>}
    </div>
    <div className={s.chartReadout} aria-live="polite">
      {maximum>0 ? <><span>{current.slot===peak.slot?"Puncak · ":""}<b>{current.title}</b></span><span>{money.format(current.revenue)} · {id.format(current.cups)} gelas</span></> :
        <span>{report.period==="day" ? "Per jam" : "Per hari"} · {zones[report.timezone]??report.timezone}</span>}
    </div>
  </article>;
}

function Payments({report}:{report:SalesSnapshot}) {
  const {revenue,payments}=totalsFor(report);
  const top=payments.reduce((best,x)=>x.value>best.value?x:best);
  const leader=revenue && payments.filter(x=>x.value===top.value).length===1 ? top:null;
  return <article className={s.panel}>
    <h3>Metode pembayaran</h3>
    <div className={s.ring} aria-hidden="true">
      <svg viewBox="0 0 112 112">
        <circle cx="56" cy="56" r="46" stroke="#eee8dc"/>
        {revenue>0 && payments.map((p,i)=>{
          const part=p.value/revenue*100;
          const previous=payments.slice(0,i).reduce((sum,m)=>sum+m.value,0)/revenue*100;
          return part>0 && <circle key={p.label} cx="56" cy="56" r="46" pathLength={100} stroke={p.color}
            strokeDasharray={part+" "+(100-part)} strokeDashoffset={-previous}/>;
        })}
      </svg>
      <div><b>{leader?percent.format(leader.value/revenue):revenue?"Seri":"—"}</b>
        <span>{leader?.label??(revenue?"Porsi sama":"Belum ada")}</span></div>
    </div>
    <div className={s.legend}>{payments.map(p=><div key={p.label}>
      <i style={{background:p.color}}/><span>{p.label}</span><span>{revenue?percent.format(p.value/revenue):"—"}</span>
      <b>{money.format(p.value)}</b></div>)}</div>
  </article>;
}

function Ranking({report,kind,open}:{report:SalesSnapshot;kind:"sites"|"hours"|"menus";open?:(id:string)=>void}) {
  const [all,setAll]=useState(false);
  const bySite=kind==="sites";
  const rows=bySite ? report.sites.map(r=>({...r,title:r.name,extra:r.code,link:r.id}))
    : kind==="hours" ? report.hours.map(r=>({...r,title:hourRange(r.hour),extra:"",link:""}))
    : report.menus.map(r=>({...r,title:r.name,extra:"",link:""}));
  const metric=bySite?"revenue":"cups";
  const max=rows[0]?.[metric] || 1;
  return <article className={s.panel}>
    <div className={s.heading}>
      <h3>{{sites:"Performa lokasi",menus:"Menu terlaris",hours:"Jam paling ramai"}[kind]}</h3>
      {rows.length>5 ? <button type="button" className={s.link} aria-expanded={all} onClick={()=>setAll(!all)}>{all?"Ringkas":"Semua ("+rows.length+")"}<ChevronDown size={16}/></button> : <span className={s.by}>{bySite?"Omzet":"Gelas terjual"}</span>}
    </div>
    <div className={s.rankings} data-sites={bySite}>
      {!rows.length ? <p className={s.placeholder}>{bySite ? "Belum ada lokasi usaha aktif." : kind==="menus" ? "Menu akan muncul setelah ada penjualan." : "Belum ada penjualan di periode ini."}</p>
        : rows.slice(0,all?rows.length:5).map((row,i)=>{
          const info=<><span className={s.ordinal}>{i+1}</span>
            <div className={s.rankName}>
              <b>{row.title}</b>
              {row.extra && <small>{row.extra}</small>}
              <div className={s.track}><i style={{width:row[metric]*100/max+"%"}}/></div>
            </div>
            <div className={s.rankValue}>
              <b>{bySite ? money.format(row.revenue) : id.format(row.cups)+" gelas"}</b>
              <small>{bySite ? id.format(row.cups)+" gelas" : money.format(row.revenue)}</small>
            </div></>;
          return bySite && open ? <button key={row.link} type="button" className={s.rank} onClick={()=>open(row.link)}
            aria-label={"Lihat laporan "+row.title+" "+row.extra}>{info}<ChevronRight aria-hidden size={17}/></button>
            : <div className={s.rank} key={row.title}>{info}</div>;
        })}
    </div>
  </article>;
}

export function MasterSales({locationId,sites,selected="",onSelect,demo=false,onOpen}:Props) {
  const {period,setPeriod,until,setUntil}=useMasterFilters();
  const focus=locationId || selected || null;
  const {report,failed,busy,refresh}=useSnapshot(focus,period,until);
  const zone=report?.timezone??"Asia/Jakarta";
  const date=report?.end ?? until;
  const title=report && dates.formatRange(new Date(report.start),new Date(report.end));
  const updated=report && new Date(report.asOf).toLocaleTimeString("id-ID",{hour:"2-digit",minute:"2-digit",timeZone:zone});
  const isDemo=demo||sites?.find(site=>site.location_id===selected)?.code==="DEMO-001";
  return <section className={s.report} aria-label="Analisis penjualan Master">
    <div className={s.controls}>
      {onSelect && <label className={s.selector}><Store size={19} aria-hidden/>
        <select value={selected} onChange={e=>{onSelect(e.target.value);}} aria-label="Lokasi laporan">
          <option value="">Semua lokasi usaha</option>
          {sites?.map(row=><option key={row.location_id} value={row.location_id}>{row.name} · {row.code}</option>)}
        </select><ChevronDown size={17} aria-hidden/>
      </label>}
      <div className={s.period} role="group" aria-label="Periode laporan">
        {(Object.keys(periods) as Period[]).map(p=><button type="button" key={p} aria-pressed={period===p}
          onClick={()=>setPeriod(p)}>{periods[p]}</button>)}
      </div>
      <label className={s.calendar} title="Pilih tanggal akhir laporan">
        <input type="date" aria-label="Tanggal akhir laporan" value={date} min="2000-01-01" max={report?.today}
          onChange={e=>{if(e.target.validity.valid) setUntil(e.target.value===report?.today ? "" : e.target.value);}}/>
      </label>
      {until && <button className={s.link} type="button" onClick={()=>setUntil("")}>Hari ini</button>}
      <div className={s.time}>
        <span>{updated && "Diperbarui "+updated+" "+(zones[zone]??zone)}</span>
        <button type="button" onClick={()=>refresh()} disabled={busy} aria-label="Perbarui laporan" aria-busy={busy}>
          <RefreshCw size={17}/>
        </button>
      </div>
    </div>
    {failed && <p className={s.alert} role="alert">Laporan belum bisa diperbarui. {report?"Angka terakhir masih ditampilkan.": "Coba tanggal lain atau perbarui laporan."}
      <button className={s.link} type="button" onClick={()=>refresh()}>Coba lagi</button></p>}
    {report ? <>
      <div className={s.range}>
        <span><strong>{title}</strong> · {isDemo?"Data demo":focus?"Waktu lokasi":"Lokasi aktif, tanpa demo"}{period==="month"?" · Sejak awal bulan":""}</span>
        {focus && onOpen && <button type="button" className={s.link} onClick={()=>onOpen(focus)}>Detail lokasi <ArrowRight size={16}/></button>}
      </div>
      <Metrics report={report}/>
      <div className={s.charts}>
        <Bars key={[period,focus,date].join("/")} report={report}/>
        <Payments report={report}/>
      </div>
      <div className={s.lower}>
        <Ranking key={"menus"+period+date+focus} report={report} kind="menus"/>
        <Ranking key={"sites"+period+date+focus} report={report} kind={focus?"hours":"sites"} open={onSelect}/>
      </div>
    </> : !failed && <div role="status" className={s.loading}>Memuat laporan penjualan…</div>}
  </section>;
}
