/* exported UI */
window.Views = window.Views || {};

const UI = (function () {
  const RECETE_TURLERI = {
    beyaz: WebDil.t("Beyaz"),
    kirmizi: WebDil.t("Kırmızı"),
    yesil: WebDil.t("Yeşil"),
    mor: WebDil.t("Mor"),
    turuncu: WebDil.t("Turuncu")
  };
  const URUN_TIPLERI = {
    ilac: WebDil.t("İlaç"),
    dermokozmetik: WebDil.t("Dermokozmetik"),
    takviye: WebDil.t("Gıda Takviyesi"),
    medikal: WebDil.t("Medikal Ürün"),
    diger: WebDil.t("Diğer")
  };

  function toast(mesaj, tip) {
    const wrap = document.getElementById('toast-wrap');
    const el = document.createElement('div');
    el.className = 'toast' + (tip ? ' ' + tip : '');
    el.textContent = mesaj;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  function esc(str) {
    if (str == null) return '';
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  // Bugunun tarihi (YYYY-MM-DD) bilgisayarin yerel saatine gore. toISOString UTC verir:
  // Turkiye'de gece 00:00-03:00 arasi bir onceki gunu gosterir (nobetci eczanede yanlis gun).
  function bugun(simdi = new Date()) {
    return new Date(simdi.getTime() - simdi.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }

  function tl(sayi) {
    const n = Number(sayi) || 0;
    return WebDil.para(n);
  }

  // Sunucu zaman damgalarini UTC tutar (SQLite datetime('now') ve toISOString).
  // Saat iceren degerler kullanicinin yerel saatine cevrilerek gosterilir;
  // yalnizca tarih olan degerler (YYYY-MM-DD) oldugu gibi kalir.
  function tarih(str) {
    if (!str) return '-';
    const s = String(str);
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s)) {
      const d = new Date(s.replace(' ', 'T') + (/Z|[+-]\d{2}:?\d{2}$/.test(s) ? '' : 'Z'));
      if (!Number.isNaN(d.getTime())) {
        if (WebDil.dil === 'en') return WebDil.tarih(d, true);
        // Turkce gosterim: GG.AA.YYYY SS:DD (uzunluk eski bicimle ayni: tarih ilk 10, saat son 5 karakter)
        const p = (n) => String(n).padStart(2, '0');
        return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
      }
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      if (WebDil.dil === 'en') {
        const gun = new Date(s + 'T00:00:00Z');
        if (!Number.isNaN(gun.getTime())) return WebDil.tarih(gun);
      }
      // Yalnizca tarih (SKT, vade, fatura tarihi): GG.AA.YYYY
      return `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`;
    }
    // Ay donemi (YYYY-AA) ve diger metinler oldugu gibi kalir
    return esc(s.replace('T', ' ').slice(0, 16));
  }

  function pencereOdagi(pencere, baslangic = null) {
    const onceki = document.activeElement;
    const dugmeler = () => [...pencere.querySelectorAll(
      'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]'
    )].filter((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
    pencere.tabIndex = -1;
    const tab = (e) => {
      if (e.key !== 'Tab') return;
      const uygun = dugmeler();
      const ilk = uygun[0];
      const son = uygun.at(-1);
      if (!ilk || e.shiftKey && (document.activeElement === ilk || document.activeElement === pencere) || !e.shiftKey && document.activeElement === son) {
        e.preventDefault();
        (e.shiftKey ? son || pencere : ilk || pencere).focus();
      }
    };
    pencere.addEventListener('keydown', tab);
    (baslangic || dugmeler()[0] || pencere).focus();
    return () => {
      pencere.removeEventListener('keydown', tab);
      if (onceki?.isConnected) onceki.focus();
    };
  }

  const pencereKapanislari = new WeakMap();
  function openModal(html) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop);
    });
    document.body.appendChild(backdrop);
    const pencere = backdrop.firstElementChild;
    const baslik = pencere.querySelector('h1, h2, h3, h4');
    pencere.setAttribute('aria-label', baslik?.textContent.trim() || (WebDil.dil === 'en' ? 'Dialog' : 'İşlem penceresi'));
    pencereKapanislari.set(backdrop, pencereOdagi(pencere));
    return backdrop;
  }

  function closeModal(el) {
    el.remove();
    pencereKapanislari.get(el)?.();
  }

  async function confirmSil(mesaj) {
    return window.confirm(mesaj || 'Silmek istediğinize emin misiniz?');
  }

  function temaAktifMi() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  }

  function temaDegistir() {
    const koyu = !temaAktifMi();
    if (koyu) {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    try {
      if (localStorage.getItem('eczanem-tema') !== 'sistem') localStorage.setItem('eczanem-tema', koyu ? 'dark' : 'light');
    } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
    return koyu;
  }

  function aramaSeedOku() {
    try {
      const deger = sessionStorage.getItem('eczanem-arama-seed');
      sessionStorage.removeItem('eczanem-arama-seed');
      return deger || '';
    } catch {
      return '';
    }
  }

  // Okutulan metin bir karekoda (GS1 DataMatrix) mi benziyor? Duz EAN-13 barkodlari eslesmez.
  function karekodaBenziyor(metin) {
    const s = String(metin || '').trim();
    return /^\][A-Za-z]\d/.test(s) || s.includes('\x1d') || s.startsWith('(01)') || /^01\d{14}(10|11|17|21)/.test(s);
  }

  async function karekodSorgula(metin) {
    return Api.get('/api/ilaclar/karekod?kod=' + encodeURIComponent(String(metin).trim()));
  }

  return { toast, esc, tl, tarih, bugun, openModal, closeModal, pencereOdagi, confirmSil, temaAktifMi, temaDegistir, aramaSeedOku, URUN_TIPLERI, RECETE_TURLERI, karekodaBenziyor, karekodSorgula };
})();
