// Satış ekranı: barkod okuyucudan gelen kodu arama kutusuna yönlendirir. Öğeleri saklamaz; her tuşta sayfadan yeniden bulur.
(function () {
  // Okutma kaybolmaz: imleç arama kutusunda değilken (menü, düğme, fiş penceresi) gelen tuşlar oraya yönlendirilir.
  // Sayfa çizilirken ya da satış kaydedilirken gelenler bekletilir, kutu hazır olunca sırayla işlenir.
  let okutmaBekliyor = false;
  let okutmaTamponu = '';
  const satistayim = () => /^#satis(?:\?|$)/.test(location.hash);
  const aramaKutusu = () => document.querySelector('#content #pos-arama');
  const acikPencere = () => [...document.querySelectorAll('.modal-backdrop, .hs-perde, dialog[open], #ekran-kilidi')].at(-1);
  const aramayaOdaklan = () => {
    const odakta = document.activeElement;
    if (!satistayim() || acikPencere() || !window.matchMedia('(pointer: fine)').matches) return;
    if (odakta === document.body || odakta.closest('.ust-nav, #alt-cubuk')) aramaKutusu()?.focus({ preventScroll: true });
  };
  document.addEventListener('keydown', (e) => {
    if (!satistayim() || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    if (e.key === 'Enter' ? !okutmaTamponu : e.key.length !== 1 || e.key === ' ' || e.key === '?') return;
    const kutu = aramaKutusu();
    const hazir = kutu && !okutmaBekliyor;
    if (e.target.matches?.('input:not([type="checkbox"], [type="radio"]), select, textarea, [contenteditable]') && (hazir || e.target !== kutu)) return;
    const pencere = acikPencere();
    if (pencere && !pencere.querySelector('#fis-icerik')) return;
    if (pencere) UI.closeModal(pencere);
    if (hazir) {
      // Harf, odaklanan kutuya tarayıcı tarafından yazılır
      kutu.focus({ preventScroll: true });
      kutu.select();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    okutmaTamponu += e.key === 'Enter' ? '\n' : e.key;
  }, true);
  const okutmayiBirak = () => {
    okutmaBekliyor = false;
    const kodlar = okutmaTamponu.split('\n');
    okutmaTamponu = '';
    const kutu = aramaKutusu();
    if (!satistayim() || !kutu || !kodlar.some(Boolean)) return aramayaOdaklan();
    kutu.focus({ preventScroll: true });
    kodlar.forEach((kod, i) => {
      if (!kod) return;
      kutu.value = kod;
      kutu.dispatchEvent(new Event('input', { bubbles: true }));
      if (i < kodlar.length - 1) kutu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
  };
  document.addEventListener('eczam:sayfa-gosterildi', () => aramayaOdaklan(), true);
  const view = Views.satis;
  const ciz = view.render;
  view.render = async function (...a) {
    okutmaBekliyor = true;
    try {
      return await ciz.apply(view, a);
    } finally {
      okutmayiBirak();
    }
  };

  window.OkutmaYonlendirici = {
    kutu: aramaKutusu,
    beklet() { okutmaBekliyor = true; },
    // Bekleyen kodlardan yalnız sonuncusunu kutuya yazar
    sonuncuyuBirak() {
      okutmaTamponu = okutmaTamponu.split('\n').filter(Boolean).at(-1) || '';
      okutmayiBirak();
    }
  };
})();
