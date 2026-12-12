// Decorative brand graphics. All menu, price and stock information stays in text.
export function KawanCart() {
  return <svg viewBox="0 0 156 108" width="148" height="102" aria-hidden="true" fill="none">
    <circle cx="90" cy="60" r="48" fill="#45634e" />
    <path d="M6 96h142" stroke="#7d9784" strokeWidth="2" strokeLinecap="round" />
    <path fill="var(--yellow)" d="M126 7l2 8 8 2-8 2-2 8-2-8-8-2 8-2ZM21 29l1.9 6.1L29 37l-6.1 1.9L21 45l-1.9-6.1L13 37l6.1-1.9Z" />
    <g stroke="var(--ink)" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round">
      <path d="M43 28v31m55-31v31" stroke="var(--cream)" strokeWidth="4"/>
      <path d="M50 14h43l17 14H33z" fill="var(--brand)"/>
      <path d="M61 15h7l-3 12H52zm14 0h7l9 12H78z" fill="var(--cream)" stroke="none"/>
      <path d="M33 28h77v4q-7.7 8-15.4 0-7.7 8-15.4 0-7.7 8-15.4 0-7.7 8-15.4 0-7.7 8-15.4 0z" fill="var(--brand)"/>
      <path d="M52 57V44h16v13m-15-8h14" fill="var(--yellow)"/>
      <path d="M75 44h12l-2 14h-8z" fill="var(--cream)"/>
      <path d="M81 44l2-5h4" stroke="var(--cream)"/>
      <path d="M99 66h15l8 17H97" stroke="var(--cream)" strokeWidth="4"/>
      <path d="M113 68l-4-16 8-3m-3 17 11 16" stroke="var(--cream)" strokeWidth="3"/>
      <path d="M102 76q17-22 33-5" stroke="var(--brand)" strokeWidth="4"/>
      <path d="M39 59h62v28H39z" fill="var(--brand)"/>
      <rect x="34" y="56" width="72" height="6" rx="2" fill="var(--cream)"/>
      <path d="M74 68v13m-6.5-6.5h13M69 70l10 9m0-9-10 9" stroke="var(--cream)" strokeWidth="2.7"/>
      {[48,123].map(x=><g key={x}><circle cx={x} cy="84" r="13" fill="var(--cream)" strokeWidth="4" />
        <circle cx={x} cy="84" r="4" fill="var(--yellow)" /></g>)}
    </g>
  </svg>;
}

export function CupArt({ name, className }: { name: string; className?: string }) {
  const [base, top] = /matcha/i.test(name) ? ["#adbf76","#657f41"] :
    /cok|choc|nutella/i.test(name) ? ["#a36444","#5a3626"] :
    /leci|lychee|teh|tea|muscat/i.test(name) ? ["#ffc966","#c77621"] :
    /kopi|coffee|espresso|latte|caramel/i.test(name) ? ["#efc28e","#8c4c25"] : ["#ff914f","#db6128"];
  return <svg className={className} aria-hidden="true" viewBox="0 0 52 56" width="46" height="50" fill="none">
    <ellipse cx="26" cy="50" rx="14" ry="2.2" fill="#151811" opacity=".12" />
    <g stroke="#352416" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
      <path d="m30 19 4-12 6-3" strokeWidth="3"/>
      <path d="M11 17h30l-4 30q-11 4-22 0Z" fill={base} />
      <path d="M12 18h28l-1 8q-4-4-8 0t-9 0-9 2Z" fill={top} stroke="none"/>
      <path d="M16 21l2.5 21" stroke="#fffcf6" opacity=".55" strokeWidth="2.4"/>
      <path d="M9 14h34v5H9z" fill="#fffdf8"/>
      <path d="M13 14l2-4h22l2 4" fill="#f8f1e5"/>
      <path d="M26 29v11m-5.5-5.5h11m-9.4-3.9 7.8 7.8m0-7.8-7.8 7.8" stroke="var(--cream)" strokeWidth="2.5"/>
    </g>
  </svg>;
}
