// Original pictograms for the Operator guide and day-end checks.
export type Illustration = "drinks" | "cash" | "produce" | "receive" | "manage" | "report" | "coach";

function Artwork({ kind }: { kind: Illustration }) {
  switch (kind) {
    case "drinks": return <>
      <g transform="translate(4 3) rotate(-9 38 43)">
        <path fill="#fff7e7" d="M11 26h40l-5 42H16Z"/>
        <path fill="#d08644" d="M12 33q10 5 18 0t20 0l-4 35H16Z"/>
        <path fill="#865333" d="m17 44 6-5 5 7-6 4zm17-7 8 2-2 7-8-2z"/>
        <path d="m34 20 6-15h10" fill="none" strokeWidth="4"/>
        <path fill="#ffefcd" d="m13 20 4-6h29l3 6"/>
        <rect x="8" y="19" width="46" height="8" rx="3" fill="#fffdf8"/>
        <path d="m20 33 3 27" stroke="#fff4cb"/>
      </g>
      <path fill="#fffdf8" d="M44 36h38l-5 38H49Z"/>
      <path fill="#ff8a40" d="M45 43h36l-4 31H49Z"/>
      <path d="m65 31 5-13 9-3" fill="none" strokeWidth="4"/>
      <path fill="#ffd687" d="m47 31 3-6h26l3 6"/>
      <rect x="41" y="30" width="44" height="8" rx="3" fill="#fffdf8"/>
      <path d="M63 50v16m-8-8h16m-14-6 12 12m0-12-12 12" stroke="#fff9e7" strokeWidth="3.5"/>
    </>;
    case "cash": return <>
      <g transform="rotate(-11 35 38)">
        <rect x="7" y="19" width="62" height="38" rx="4" fill="#88b187"/>
        <rect x="7" y="25" width="62" height="38" rx="4" fill="#bad598"/>
        <path d="M15 39q6 0 6-7h34q0 7 6 7v10q-6 0-6 7H21q0-7-6-7Z" fill="#8ab486"/>
        <circle cx="38" cy="44" r="9" fill="#e4f2be"/>
      </g>
      <rect x="51" y="11" width="33" height="58" rx="6" fill="#ff8b46"/>
      <rect x="51" y="19" width="33" height="41" fill="#fffdf8"/>
      <path d="M65 64h5" />
      <path d="M58 29h6v6h-6zm12 0h6v6h-6zM58 42h6v6h-6zm13 0h5v6h-2m-4-1v2" fill="none"/>
      <ellipse cx="37" cy="65" rx="12" ry="13" fill="#ffcf46"/>
      <path d="M37 59v12m-4-8 8 4m-8 0 8-4" />
    </>;
    case "produce": return <>
      <path d="M63 32h8c20 0 16 30-6 30" strokeWidth="9" fill="none"/>
      <path d="M63 32h8c20 0 16 30-6 30" stroke="#ffcc62" strokeWidth="4" fill="none"/>
      <path d="M7 24h59v43q0 7-7 7H27q-7 0-7-7V36Z" fill="#fff9e7"/>
      <path d="M20 43q9 4 22 0t24 0v24q0 7-7 7H27q-7 0-7-7Z" fill="#dc9656"/>
      <path d="M54 36h12m-8 10h8m-12 10h12M29 35v28" fill="none"/>
      <path d="m36 8 4 11M23 16l5 3m23-8-3 7" stroke="#c7531e" strokeWidth="4"/>
    </>;
    case "receive": return <>
      <path d="M12 29h66v34L45 77 12 63Z" fill="#ffc274"/>
      <path d="M45 44 12 29l33-12 33 12Z" fill="#9c6238"/>
      <path d="M45 44 78 29v34L45 77Z" fill="#ec9148"/>
      <path d="M45 44 12 29 4 40l32 15Zm0 0 33-15 8 11-31 15Z" fill="#ffe4a0"/>
      <path d="M38 5h14v15h9L45 36 29 20h9Z" fill="#a2ca94"/>
      <path d="m19 54 11 5v7l-11-5Z" fill="#fff9e7"/>
    </>;
    case "manage": return <>
      <rect x="15" y="13" width="52" height="62" rx="7" fill="#95b47e"/>
      <rect x="21" y="20" width="40" height="48" rx="3" fill="#fff9e7"/>
      <rect x="31" y="7" width="20" height="15" rx="4" fill="#ffcf46"/>
      <path d="m28 36 4 4 7-8m-11 19 4 4 7-8m6-10h9m-9 14h4" fill="none"/>
      <path d="m47 67 2-12 26-26 10 10-26 26Z" fill="#ffae63"/>
      <path d="m49 55 10 10-12 2Z" fill="#fff9e7"/>
      <path d="m69 35 10 10" fill="none"/>
    </>;
    case "report": return <>
      <path d="M15 73V17q0-8 7-8h49v55l-7 8-8-6-8 6-8-6-8 6-9-6Z" fill="#fff9e7"/>
      <path d="M71 9q10 0 10 10v7H71Z" fill="#eb9a52"/>
      <path d="M26 18h27m-27 7h17" fill="none"/>
      <path d="M26 55V42h8v13zm13 0V36h8v19Z" fill="#a5c68e"/>
      <path d="M52 55V29h8v26Z" fill="#ff8039"/>
    </>;
    case "coach": return <>
      <path d="M45 25C34 17 19 15 7 16v50q22-2 38 8 16-10 38-8V16q-20-1-38 9Z" fill="#ff974f"/>
      <path d="M45 21Q32 11 14 9v48q20 0 31 11 11-11 31-11V9q-18 2-31 12Z" fill="#fff8e5"/>
      <path d="M45 21v47M22 27l14 6m-14 4 14 6m-14 4 10 4" fill="none"/>
      <path d="M60 22q1 10 10 12-9 1-10 12-1-11-10-12 9-2 10-12Z" fill="#ffce46"/>
    </>;
  }
}

export function OperatorArt({ kind, className }: { kind: Illustration; className?: string }) {
  return <svg aria-hidden="true" className={className} viewBox="0 0 90 84" fill="none" width="72" height="68">
    <ellipse cx="46" cy="74" rx="36" ry="5" fill="#654c29" opacity=".13" />
    <g stroke="#30291f" strokeWidth="2.7" strokeLinejoin="round" strokeLinecap="round"><Artwork kind={kind} /></g>
  </svg>;
}
