import Image from "next/image";
import { CupArt } from "./kawan-art";
const photos = new Map(Object.entries({
 "kopi susu kawan":"kawan","kopi susu sela":"sela",americano:"americano",
 matcha:"matcha",chocolate:"chocolate","hazelnut choco":"hazelnut","lychee tea":"lychee"
}));
export function DrinkPhoto({name,className}:{name:string;className:string}){
 const asset=photos.get(name.normalize("NFKC").trim().toLowerCase());
 return asset ? <Image alt="" unoptimized width={128} height={128} src={`/menu/drinks/${asset}.webp`} className={className} style={{objectFit:"contain",background:"transparent"}}/> : <CupArt name={name} className={className}/>;
}
