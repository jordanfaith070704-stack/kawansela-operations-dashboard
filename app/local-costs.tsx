"use client";
import { isGulare } from "@/lib/gulare";
import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { DrinkPhoto } from "./drink-photo";
import styles from "./local-costs.module.css";

type Item = {id:string; name:string; unit:string; price:number; manual:string|null; standard:number; purchase:number|null};
const format = new Intl.NumberFormat("id-ID",{maximumFractionDigits:4});
const money = (n:number) => "Rp" + format.format(n);
const scale = (item:Item) => item.unit === "pcs" ? 1 : 1000;
const pack = (item:Item) => item.unit === "ml" ? "liter" : item.unit === "g" ? "kg" : "pcs";
const factor = (item:Item) => item.name === "Premix Krimer" ? 2 : 1;
const title = (item:Item) => factor(item) === 2 ? "Krimer bubuk" : item.name;
const rate = (item:Item,price:number) => price>0 ? money(price*(isGulare(item.name)?1:scale(item))*factor(item))+" / "+(isGulare(item.name)?"g":pack(item)) : "Belum diisi";

type Drink={id:string; name:string; hpp:number|null; price:number};
function CostsByDrink({locationId,show}:{locationId:string;show:boolean}){
 const [menus,setMenus]=useState<Drink[]|null>(null);
 const [failed,setFailed]=useState(false);
 const [visible,setVisible]=useState(show);
 useEffect(()=>{
   if(!visible)return;
   let active=true;
   async function read(){
    setFailed(false);
    try{
     const {data,error}=await createClient().rpc("get_operator_business_report",{p_location_id:locationId});
     if(error||!Array.isArray(data?.menus))throw Error();
     if(active)setMenus(data.menus);
    }catch{if(active)setFailed(true)}
   }
   void read();
   return ()=>{active=false};
 },[locationId,visible]);
 return <details className={styles.report} open={visible} onToggle={e=>setVisible(e.currentTarget.open)}>
 <summary>HPP per gelas</summary>
 {failed?<p role="alert">Tutup dan buka lagi untuk memuat HPP.</p>:!menus?<p>Memuat HPP…</p>:<>
 <div><span>Minuman</span><span>HPP</span><span>Harga jual</span></div>
 {menus.map(m=><div key={m.id}><span><DrinkPhoto name={m.name} className={styles.drink}/>{m.name}</span><strong>{m.hpp===null?"Belum lengkap":money(Math.round(m.hpp))}</strong><span>{money(m.price)}</span></div>)}
 {menus.some(m=>m.hpp===null)&&<p>Lengkapi harga bahan dan kemasan untuk melihat semua HPP.</p>}
 </>}
 </details>
}

export function LocalCosts({locationId,locationName}:{locationId:string;locationName:string}) {
 const [rows,setRows]=useState<Item[]|null>(null);
 const [edit,open]=useState("");
 const [total,setTotal]=useState("");
 const [size,setSize]=useState("");
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [message,setMessage]=useState("");
 const refresh=useCallback(async()=>{
   const result=await createClient().rpc("local_costs",{p_location_id:locationId});
   if(result.error || !Array.isArray(result.data)) throw Error();
   setRows(result.data);
 },[locationId]);
 useEffect(()=>{refresh().catch(()=>setError("Harga belum bisa dimuat."))},[refresh]);
 const valid=Number(total)>0 && Number(total)<=100000000 && Number(size)>0 && Number(size)<=1000000;
 async function save(item:Item,reset:boolean){
   if(busy||(!valid&&!reset))return;
   setBusy(true); setMessage(""); setError("");
   try{
     const {error:failure}=await createClient().rpc("set_local_cost",{
       p_location_id:locationId,p_item:item.id,p_total:reset?null:Number(total),
       p_size:reset?null:Number(size),p_expected:item.manual
     });
     if(failure)throw failure;
     open(""); setRows(null);
     setMessage(title(item)+" diperbarui. HPP otomatis mengikuti harga baru.");
     await refresh();
     window.scrollTo({top:0,behavior:"instant"});
   }catch{setError("Muat ulang harga untuk memeriksa perubahan terbaru.")}
   finally{setBusy(false)}
 }
 return <section className={styles.cost}>
   <header><h2>Harga bahan baku</h2><p>Harga lokal untuk {locationName}. Stok dan harga jual tetap.</p></header>
   {message && <p role="status">{message}</p>}
   {error && <p role="alert">{error} <button onClick={()=>{open("");setError("");void refresh().catch(()=>setError("Gagal memuat."))}}>Muat ulang</button></p>}
   {rows&&<CostsByDrink locationId={locationId} show={!!message}/>}
   {!rows&&!error&&<p>Memuat harga…</p>}
   {rows?.map(item=>{
     const active=edit===item.id;
     const base=item.purchase??item.standard;
     const preview=Number(total)/Number(size);
     return <article key={item.id}>
       <button type="button" aria-expanded={active} disabled={busy} onClick={()=>{
         open(active?"":item.id);setMessage("");setTotal("");setSize(String(scale(item)));
       }}><span>{title(item)}<small>{item.manual?"Harga lokal":item.purchase!=null?"Pembelian terakhir":"Acuan pusat"}</small></span>
         <span>{rate(item,item.price)}<small>{active?"Tutup":"Ubah harga"}</small></span></button>
       {active&&<form onSubmit={e=>{e.preventDefault();void save(item,false)}}>
         <p>Acuan pusat · {rate(item,item.standard)}</p><p>Harga lokal tetap dipakai sampai direset.</p>
         <div><label>Harga beli (Rp)<input inputMode="numeric" required placeholder="Contoh 20000" value={total} onChange={e=>{const s=e.target.value.replaceAll(".","");if(/^\d*$/.test(s))setTotal(s)}}/></label>
         <label>Isi ({item.unit})<input inputMode="numeric" required value={size} onChange={e=>{if(/^\d*$/.test(e.target.value))setSize(e.target.value)}}/></label></div>
         {factor(item)===2&&<p>Masukkan harga bubuk. Premix 1:1 memakai 1 g bubuk dan 1 ml air untuk 2 g premix.</p>}
         <p aria-live="polite">{valid?"Biaya HPP · "+money(preview/factor(item))+" / "+item.unit+(factor(item)===2?" premix":""):"Isi harga dan jumlah dalam angka bulat positif."}</p>
         <button disabled={!valid||busy}>{busy?"Menyimpan…":"Simpan harga lokal"}</button>
         {item.manual&&<button type="button" disabled={busy} onClick={()=>void save(item,true)}>Kembali ke {item.purchase==null?"acuan":"harga pembelian"} · {rate(item,base)}</button>}
       </form>}
     </article>
   })}
 </section>
}
