export function reportInsights(report,{esc,money}){
 const rows=report.dailyTotals||[],products=(report.products||[]).slice(0,20);
 const {summary,breakdown:b}=report,d=b.bookingDeposits;
 const amount=n=>Number.isFinite(n)?esc(money(n)):'—';
 const line=(title,n)=>`<div class="receipt-line"><span>${title}</span><strong>${amount(n)}</strong></div>`;
 const metric=(title,n)=>`<div class="stat"><span>${title}</span><strong>${amount(n)}</strong></div>`;
 const deposits=d?`<section class="card"><h3>Bron depozitlari</h3>
 ${line('Naqd qabul qilindi',d.cashCaptured)}${line('Naqd qaytarildi',d.cashRefunded)}
 ${line('Kartaga olindi',d.cardCaptured??0)}${line('Kartaga qaytarildi',d.cardRefunded??0)}
 <p class="hint">Davr ichidagi depozitlar kassa tushumiga alohida qo‘shilmaydi.</p>
 <details><summary>Depozit qoldig‘i</summary>
 ${line('Naqd',d.cashHeld)}${line('Karta',d.cardHeld??0)}${line('Mijoz balansida',d.balanceHeld)}
 ${line('Qaytarish kerak · naqd',d.cashRefundPending)}${line('Qaytarish kerak · karta',d.cardRefundPending??0)}
 <p class="hint">Qoldiq tanlangan davrdagi eng yangi nusxadan olindi${report.depositSnapshotAt?' ('+esc(new Date(report.depositSnapshotAt).toLocaleString('uz-UZ'))+')':''}. Kunlik qoldiqlar qo‘shilmaydi.</p></details></section>`:'';
 return `${rows.length>1?`<section class="card"><h3>Kunlik tushum</h3>
 <div class="daily-grid">${rows.slice().reverse().map(d=>`<details><summary><span>${esc(d.date.split('-').reverse().join('.'))}</span> <b>${amount(d.total)}</b></summary>${line('Naqd',d.cash)}${line('Karta va elektron',d.card)}</details>`).join('')}</div></section>`:''}
 <section class="card"><h3>Balansdan sarflandi</h3>${line('Seanslar',b.gameBalance)}${line('Bar',b.barBalance)}</section>
 ${deposits}
 <section class="card"><h3>Bar natijalari</h3>
 <div class="totals">${metric('To‘langan savdo',summary?.barRevenue)}${metric('Yalpi foyda',summary?.barProfit)}</div>
 <p class="hint">Savdoga balansdan to‘lov ham kiradi. Yalpi foyda savdo summasidan mahsulot tannarxini ayirib hisoblanadi.</p>
 ${!summary?'<p class="sync-warning">Bar foydasi hali sinxronlanmagan.</p>':''}
 <details><summary>Eng ko‘p sotilgan mahsulotlar</summary>
 ${products.map(p=>line(esc(p.name)+' · '+esc(p.quantity)+' ta',p.sales)).join('')||'<p class="hint">To‘langan mahsulotlar yo‘q.</p>'}</details></section>`;
}
