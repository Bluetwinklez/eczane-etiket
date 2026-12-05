(function () {
  let sira = 0;
  const seciciler = new WeakMap();

  function html({ id = '', name = '', filtre = '', gerekli = true } = {}) {
    return `<div class="urun-secici" data-urun-secici data-filtre="${UI.esc(filtre)}" data-gerekli="${gerekli}">
      <input type="hidden" id="${UI.esc(id)}" name="${UI.esc(name)}">
      <input type="search" role="combobox" aria-label="Ürün ara" aria-autocomplete="list" aria-expanded="false" placeholder="Ürün, barkod veya etken madde ara" autocomplete="off">
      <div class="urun-secici-sonuclar" role="listbox" aria-label="Ürünler" hidden></div>
      <small class="form-ipucu" role="status"></small>
    </div>`;
  }

  function bagla(el) {
    if (seciciler.has(el)) return seciciler.get(el);
    const deger = el.querySelector('input[type="hidden"]');
    const ara = el.querySelector('input[type="search"]');
    const liste = el.querySelector('[role="listbox"]');
    const durum = el.querySelector('[role="status"]');
    liste.id = 'usun-' + ++sira;
    ara.setAttribute('aria-controls', liste.id);
    let secili = null;
    let adaylar = [];
    let aktif = -1;
    let zaman;
    let istek = 0;

    function kapat() {
      clearTimeout(zaman);
      istek++;
      liste.hidden = true;
      ara.setAttribute('aria-expanded', 'false');
      ara.removeAttribute('aria-activedescendant');
      aktif = -1;
    }

    function dogrula() {
      ara.setCustomValidity(el.dataset.gerekli === 'true' && !secili ? 'Listeden bir ürün seçin.' : '');
    }

    function sec(urun) {
      secili = urun;
      ara.value = urun?.ad || '';
      deger.value = urun?.id || '';
      durum.textContent = '';
      dogrula();
      kapat();
      deger.dispatchEvent(new Event('change', { bubbles: true }));
    }

    async function yukle() {
      const numara = ++istek;
      const params = new URLSearchParams({ limit: '20', q: secili ? '' : ara.value, filtre: el.dataset.filtre });
      try {
        const { satirlar } = await Api.get('/api/ilaclar/ara?' + params);
        if (numara !== istek || !el.isConnected) return;
        adaylar = satirlar;
        aktif = -1;
        ara.removeAttribute('aria-activedescendant');
        liste.innerHTML = adaylar.map((urun, index) => `<div role="option" aria-selected="false" data-i="${index}" id="${liste.id}-${index}">${UI.esc(urun.ad)} <small>· Stok ${Number(urun.stok)}</small></div>`).join('');
        liste.hidden = !adaylar.length;
        ara.setAttribute('aria-expanded', String(!liste.hidden));
        durum.textContent = adaylar.length ? '' : 'Ürün bulunamadı';
      } catch (err) {
        if (numara !== istek) return;
        kapat();
        durum.textContent = err.message;
      }
    }

    ara.addEventListener('focus', yukle);
    ara.addEventListener('input', () => {
      secili = null;
      deger.value = '';
      durum.textContent = '';
      dogrula();
      kapat();
      zaman = setTimeout(yukle, 180);
    });
    ara.addEventListener('blur', kapat);
    liste.addEventListener('mousedown', e => e.preventDefault());
    liste.addEventListener('click', e => {
      const secenek = e.target.closest('[data-i]');
      if (secenek) sec(adaylar[Number(secenek.dataset.i)]);
    });
    ara.addEventListener('keydown', e => {
      if (e.key === 'Escape') return kapat();
      if (e.key === 'Enter' && (!liste.hidden || !secili)) {
        e.preventDefault();
        if (!liste.hidden && adaylar.length) sec(adaylar[Math.max(0, aktif)]);
        return;
      }
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      if (liste.hidden) return yukle();
      const yon = e.key === 'ArrowDown' ? 1 : -1;
      aktif = aktif < 0 && yon < 0 ? adaylar.length - 1 : (aktif + yon + adaylar.length) % adaylar.length;
      Array.from(liste.children).forEach((option, index) => option.setAttribute('aria-selected', String(index === aktif)));
      const option = liste.children[aktif];
      ara.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    });
    el.closest('form')?.addEventListener('reset', () => sec(null));
    dogrula();
    const api = { sec, urun: () => secili };
    seciciler.set(el, api);
    return api;
  }

  window.UrunSecici = {
    html,
    bagla,
    kur: (container) => container.querySelectorAll('[data-urun-secici]').forEach(bagla),
    al: (input) => bagla(input.closest('[data-urun-secici]')).urun()
  };
})();
