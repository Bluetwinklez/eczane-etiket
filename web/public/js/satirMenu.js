// Tablo satirlarindaki "Diğer" menusu (<details class="satir-menu">): acilinca liste dugmenin altina
// sabit konumla yerlesir (kaydirilan tablo kutusu icinde kesilmesin), disari tiklaninca ya da Esc ile kapanir.
(function () {
  const acik = () => document.querySelectorAll('details.satir-menu[open]');
  function kapat(haric) {
    for (const d of acik()) if (d !== haric) d.open = false;
  }
  function yerlestir(d) {
    const liste = d.querySelector('.satir-menu-liste');
    const k = d.querySelector('summary').getBoundingClientRect();
    liste.style.top = '0px';
    liste.style.left = '0px';
    const b = liste.getBoundingClientRect();
    const asagiSigar = k.bottom + 6 + b.height <= window.innerHeight - 8;
    liste.style.top = `${Math.max(8, asagiSigar ? k.bottom + 6 : k.top - 6 - b.height)}px`;
    liste.style.left = `${Math.max(8, Math.min(k.right - b.width, window.innerWidth - b.width - 8))}px`;
  }
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!(d instanceof HTMLElement) || !d.matches('details.satir-menu')) return;
    // Yeri hesaplanana kadar liste görünmez (style.css); yoksa bir an ekranın dışında çiziliyordu
    d.classList.toggle('yerlesti', d.open);
    if (!d.open) return;
    kapat(d);
    yerlestir(d);
  }, true);
  document.addEventListener('click', (e) => {
    const icinde = e.target.closest && e.target.closest('details.satir-menu');
    // Menudeki bir isleme tiklaninca da kapanir
    if (!icinde || e.target.closest('.satir-menu-liste :is(button, a)')) kapat(null);
    else kapat(icinde);
  });
  document.addEventListener('keydown', (e) => {
    // Sayfa menülerinde ok tuşları işlemler arasında gezer; Enter, Tab ve Esc her menüde çalışır
    const menu = (e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.closest?.('details.islem-menu');
    if (menu && !e.defaultPrevented) {
      e.preventDefault();
      if (!menu.open) {
        menu.open = true;
        menu.classList.add('yerlesti'); // görünmez öge odak alamaz
        yerlestir(menu);
      }
      const ogeler = [...menu.querySelectorAll('.satir-menu-liste :is(button, a, input)')].filter((o) => !o.disabled && o.checkVisibility());
      const sira = ogeler.indexOf(e.target);
      const yon = e.key === 'ArrowDown' ? 1 : -1;
      ogeler[sira < 0 ? (yon > 0 ? 0 : ogeler.length - 1) : (sira + yon + ogeler.length) % ogeler.length]?.focus();
      return;
    }
    if (e.key !== 'Escape') return;
    for (const d of acik()) {
      d.open = false;
      d.querySelector('summary').focus();
    }
  });
  window.addEventListener('scroll', () => {
    for (const d of acik()) {
      // Uzun tablolarda klavye odağı tarayıcıyı kaydırabilir; görünür düğmenin menüsü açık kalır.
      const k = d.querySelector('summary').getBoundingClientRect();
      // Klavyeyle içinde gezilen menü de kapanmaz: odak alırken oluşan kaydırma onu kapatıyordu.
      const izle = d.hasAttribute('data-kaydirirken-konumla') || document.activeElement?.closest?.('.satir-menu-liste')?.closest('details.satir-menu') === d;
      if (izle && k.bottom > 0 && k.top < window.innerHeight && k.right > 0 && k.left < window.innerWidth) yerlestir(d);
      else d.open = false;
    }
  }, true);
  window.addEventListener('resize', () => kapat(null));
})();
