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
    if (!(d instanceof HTMLElement) || !d.matches('details.satir-menu') || !d.open) return;
    kapat(d);
    yerlestir(d);
  }, true);
  document.addEventListener('click', (e) => {
    const icinde = e.target.closest && e.target.closest('details.satir-menu');
    // Menudeki bir isleme tiklaninca da kapanir
    if (!icinde || e.target.closest('.satir-menu-liste button')) kapat(null);
    else kapat(icinde);
  });
  document.addEventListener('keydown', (e) => {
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
      if (d.hasAttribute('data-kaydirirken-konumla') && k.bottom > 0 && k.top < window.innerHeight && k.right > 0 && k.left < window.innerWidth) yerlestir(d);
      else d.open = false;
    }
  }, true);
  window.addEventListener('resize', () => kapat(null));
})();
