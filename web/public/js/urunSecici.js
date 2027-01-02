(function () {
  let sira = 0;
  const seciciler = new WeakMap();

  function html({ id = '', name = '', filtre = '', gerekli = true, musteri = false } = {}) {
    const etiket = musteri ? 'Müşteri' : 'Ürün';
    const ipucu = musteri ? 'Ad veya telefon ara' : 'Ürün ya da barkod ara';
    const aciklama = musteri ? 'Müşteri adı veya telefon ara' : 'Ürün, barkod veya etken madde ara';
    return `<div class="urun-secici" data-urun-secici data-filtre="${UI.esc(filtre)}" data-gerekli="${gerekli}" data-musteri="${musteri}">
      <input type="hidden" id="${UI.esc(id)}" name="${UI.esc(name)}">
      <input type="search"${id ? ` id="${UI.esc(id)}-ara"` : ''} role="combobox" aria-label="${etiket} ara" aria-autocomplete="list" aria-expanded="false" placeholder="${ipucu}" title="${aciklama}" autocomplete="off">
      <div class="urun-secici-sonuclar" role="listbox" aria-label="${etiket} sonuçları" hidden></div>
      <small class="form-ipucu" role="status"></small>
    </div>`;
  }

  function bagla(el) {
    if (seciciler.has(el)) return seciciler.get(el);
    const deger = el.querySelector('input[type="hidden"]');
    const ara = el.querySelector('input[type="search"]');
    const liste = el.querySelector('[role="listbox"]');
    const durum = el.querySelector('[role="status"]');
    const musteri = el.dataset.musteri === 'true';
    const ad = (kayit) => musteri ? kayit.ad_soyad : kayit.ad;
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
      ara.setCustomValidity(el.dataset.gerekli === 'true' && !secili ? (musteri ? 'Listeden bir müşteri seçin.' : 'Listeden bir ürün seçin.') : '');
    }

    function sec(urun) {
      secili = urun;
      ara.value = urun ? ad(urun) : '';
      deger.value = urun?.id || '';
      durum.textContent = '';
      dogrula();
      kapat();
      deger.dispatchEvent(new Event('change', { bubbles: true }));
    }

    async function yukle() {
      const numara = ++istek;
      const params = new URLSearchParams({ limit: '20', q: secili ? '' : ara.value });
      try {
        if (musteri) {
          params.set('sayfali', '1');
          params.set('secici', '1');
        } else {
          params.set('offset', '0');
          if (el.dataset.filtre) params.set('filtre', el.dataset.filtre);
        }
        const { satirlar } = await Api.get((musteri ? '/api/musteriler?' : '/api/ilaclar/ara?') + params);
        if (numara !== istek || !el.isConnected) return;
        adaylar = satirlar;
        aktif = -1;
        ara.removeAttribute('aria-activedescendant');
        liste.innerHTML = adaylar.map((kayit, index) => {
          const detay = musteri ? kayit.telefon : `Stok ${Number(kayit.stok)}`;
          return `<div role="option" aria-selected="false" data-i="${index}" id="${liste.id}-${index}">${UI.esc(ad(kayit))}${detay ? ` <small>· ${UI.esc(detay)}</small>` : ''}</div>`;
        }).join('');
        liste.hidden = !adaylar.length;
        ara.setAttribute('aria-expanded', String(!liste.hidden));
        durum.textContent = adaylar.length ? '' : (musteri ? 'Müşteri bulunamadı' : 'Ürün bulunamadı');
      } catch (err) {
        if (numara !== istek) return;
        kapat();
        durum.textContent = err.message;
      }
    }

    // Yan pencere açılırken verilen odak listeyi açmaz; kutuya tıklamak açar
    ara.addEventListener('focus', () => {
      if (!ara.hasAttribute('data-sessiz-odak')) yukle();
    });
    ara.addEventListener('click', () => {
      if (!ara.hasAttribute('data-sessiz-odak')) return;
      ara.removeAttribute('data-sessiz-odak');
      if (liste.hidden) yukle();
    });
    ara.addEventListener('input', () => {
      const secimVardi = Boolean(secili);
      secili = null;
      deger.value = '';
      durum.textContent = '';
      dogrula();
      kapat();
      zaman = setTimeout(yukle, 180);
      if (musteri && secimVardi) deger.dispatchEvent(new Event('change', { bubbles: true }));
    });
    ara.addEventListener('blur', () => {
      ara.removeAttribute('data-sessiz-odak');
      kapat();
    });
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
