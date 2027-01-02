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

/* Yan form paneli (sağdan açılan, liste görünür kalır). */
(function () {
  'use strict';

  const DAR_MQ = window.matchMedia('(max-width: 1099.98px)');
  const acanlar = new WeakMap();
  const ortuler = new WeakMap();
  const ortuPanelleri = new WeakMap();
  const acikSira = [];
  let idSayac = 0;

  function cevir(metin) {
    return window.WebDil?.t?.(metin) ?? metin;
  }

  function gorunurMu(el) {
    return Boolean(el && el.getClientRects && el.getClientRects().length > 0);
  }

  function odakla(el) {
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }

  function panelBul(hedef) {
    if (!hedef) return null;
    if (typeof hedef === 'string') {
      const el = document.getElementById(hedef);
      return el && el.classList.contains('form-panel') ? el : null;
    }
    if (hedef.nodeType === 1 && typeof hedef.closest === 'function') {
      return hedef.closest('.form-panel');
    }
    return null;
  }

  function baslikHazirla(panel) {
    if (panel.querySelector(':scope > .form-panel-bas')) return;

    const bas = document.createElement('header');
    bas.className = 'form-panel-bas';

    const h3 = document.createElement('h3');
    let h3Id = panel.id ? panel.id + '-baslik' : 'form-panel-baslik-' + (++idSayac);
    while (document.getElementById(h3Id)) {
      h3Id = 'form-panel-baslik-' + (++idSayac);
    }
    h3.id = h3Id;
    h3.textContent = cevir(panel.getAttribute('data-baslik') || '');

    const kapatDugme = document.createElement('button');
    kapatDugme.type = 'button';
    kapatDugme.className = 'secondary form-panel-kapat';
    kapatDugme.setAttribute('aria-label', cevir('Kapat'));
    kapatDugme.textContent = '\u00d7';

    bas.appendChild(h3);
    bas.appendChild(kapatDugme);
    panel.prepend(bas);

    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', h3Id);
  }

  function ortuEkle(panel) {
    let ortu = ortuler.get(panel);
    if (!ortu) {
      ortu = document.createElement('div');
      ortu.className = 'form-panel-ortu';
      ortu.setAttribute('aria-hidden', 'true');
      ortuler.set(panel, ortu);
      ortuPanelleri.set(ortu, panel);
    }
    if (panel.nextElementSibling !== ortu) {
      panel.insertAdjacentElement('afterend', ortu);
    }
  }

  function ortuSil(panel) {
    const ortu = ortuler.get(panel);
    if (!ortu) return;
    ortu.remove();
    ortuler.delete(panel);
    ortuPanelleri.delete(ortu);
  }

  function kipGuncelle(panel) {
    if (!panel.hidden && DAR_MQ.matches) {
      panel.setAttribute('aria-modal', 'true');
      ortuEkle(panel);
    } else {
      panel.removeAttribute('aria-modal');
      ortuSil(panel);
    }
  }

  function acilisOdagiVer(panel) {
    const auto = panel.querySelector('[autofocus]');
    if (auto && !auto.disabled && auto.type !== 'hidden' && gorunurMu(auto)) {
      odakla(auto);
      return;
    }

    const alanlar = panel.querySelectorAll('input:not([type="hidden"]), select, textarea');
    for (let i = 0; i < alanlar.length; i++) {
      const el = alanlar[i];
      if (!el.disabled && gorunurMu(el)) {
        odakla(el);
        return;
      }
    }

    const kapatDugme = panel.querySelector(':scope > .form-panel-bas .form-panel-kapat');
    if (kapatDugme && gorunurMu(kapatDugme)) {
      odakla(kapatDugme);
    }
  }

  function modalAcikMi() {
    const modallar = document.querySelectorAll('.modal-backdrop');
    for (let i = 0; i < modallar.length; i++) {
      const m = modallar[i];
      if (!m.hidden && gorunurMu(m)) return true;
    }
    return false;
  }

  function ustAcikGorunurPanel() {
    for (let i = acikSira.length - 1; i >= 0; i--) {
      const p = acikSira[i];
      if (!p.isConnected || p.hidden) {
        acikSira.splice(i, 1);
        continue;
      }
      if (gorunurMu(p)) return p;
    }

    const paneller = document.querySelectorAll('.form-panel:not([hidden])');
    for (let i = paneller.length - 1; i >= 0; i--) {
      if (gorunurMu(paneller[i])) return paneller[i];
    }
    return null;
  }

  function odaklanabilirOgeler(panel) {
    const secici = [
      'a[href]',
      'button:not([disabled])',
      'input:not([disabled]):not([type="hidden"])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(',');
    const tum = panel.querySelectorAll(secici);
    const sonuc = [];
    for (let i = 0; i < tum.length; i++) {
      const el = tum[i];
      if (el.tabIndex === -1 || !gorunurMu(el)) continue;
      if (window.getComputedStyle(el).visibility === 'hidden') continue;
      sonuc.push(el);
    }
    return sonuc;
  }

  function kapatIc(panel, odakDondur) {
    if (!panel || panel.hidden) return;

    panel.hidden = true;
    panel.removeAttribute('aria-modal');
    ortuSil(panel);

    const idx = acikSira.indexOf(panel);
    if (idx !== -1) acikSira.splice(idx, 1);

    const acan = acanlar.get(panel);
    if (acan) {
      acan.setAttribute('aria-expanded', 'false');
    }

    if (odakDondur && acan && acan.isConnected && gorunurMu(acan)) {
      odakla(acan);
    }

    panel.dispatchEvent(new CustomEvent('form-panel:kapandi', {
      bubbles: true,
      detail: { panel: panel, acan: acan || null },
    }));
  }

  function ac(panel, acan) {
    const p = panelBul(panel);
    if (!p) return;

    baslikHazirla(p);

    // Aynı sayfa kapsayıcısında yalnızca tek panel açık kalır.
    const kap = p.closest('.content') || p.parentElement;
    if (kap) {
      const digerler = kap.querySelectorAll('.form-panel:not([hidden])');
      for (let i = 0; i < digerler.length; i++) {
        if (digerler[i] !== p) kapatIc(digerler[i], false);
      }
    }

    const eskiAcan = acanlar.get(p);
    const tetik = acan && acan.nodeType === 1 ? acan : eskiAcan || null;
    if (eskiAcan && eskiAcan !== tetik) {
      eskiAcan.setAttribute('aria-expanded', 'false');
    }
    if (tetik) {
      acanlar.set(p, tetik);
      tetik.setAttribute('aria-expanded', 'true');
      if (p.id) tetik.setAttribute('aria-controls', p.id);
    }

    const zatenAcik = !p.hidden;
    p.hidden = false;
    kipGuncelle(p);

    const idx = acikSira.indexOf(p);
    if (idx !== -1) acikSira.splice(idx, 1);
    acikSira.push(p);

    acilisOdagiVer(p);

    if (!zatenAcik) {
      p.dispatchEvent(new CustomEvent('form-panel:acildi', {
        bubbles: true,
        detail: { panel: p, acan: tetik },
      }));
    }
  }

  function acikMi(panel) {
    const p = panelBul(panel);
    return Boolean(p && !p.hidden);
  }

  function kipHepsiniGuncelle() {
    const paneller = document.querySelectorAll('.form-panel:not([hidden])');
    for (let i = 0; i < paneller.length; i++) {
      kipGuncelle(paneller[i]);
    }
  }

  document.addEventListener('click', function (e) {
    const hedef = e.target;
    if (!hedef || !hedef.closest) return;

    const acDugme = hedef.closest('[data-form-ac]');
    if (acDugme) {
      const id = acDugme.getAttribute('data-form-ac');
      if (id) ac(id, acDugme);
      return;
    }

    const kapatDugme = hedef.closest('.form-panel-kapat');
    if (kapatDugme) {
      kapatIc(panelBul(kapatDugme), true);
      return;
    }

    const ortu = hedef.closest('.form-panel-ortu');
    if (ortu) {
      const p = ortuPanelleri.get(ortu);
      if (p) kapatIc(p, true);
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (e.defaultPrevented) return;
      if (modalAcikMi()) return;
      const aktif = document.activeElement;
      // Açık arama listesi Escape'i kendi kullanır; paneli açan düğme sayılmaz
      if (aktif && aktif.closest && aktif.closest('[aria-expanded="true"]:not([data-form-ac])')) return;
      const ust = ustAcikGorunurPanel();
      if (!ust) return;
      e.preventDefault();
      kapatIc(ust, true);
      return;
    }

    if (e.key === 'Tab' && DAR_MQ.matches) {
      if (modalAcikMi()) return;
      const ust = ustAcikGorunurPanel();
      if (!ust) return;
      const ogeler = odaklanabilirOgeler(ust);
      if (ogeler.length === 0) {
        e.preventDefault();
        return;
      }
      const ilk = ogeler[0];
      const son = ogeler[ogeler.length - 1];
      const aktif = document.activeElement;
      if (!ust.contains(aktif)) {
        e.preventDefault();
        odakla(e.shiftKey ? son : ilk);
      } else if (e.shiftKey && (aktif === ilk || aktif === ust)) {
        e.preventDefault();
        odakla(son);
      } else if (!e.shiftKey && aktif === son) {
        e.preventDefault();
        odakla(ilk);
      }
    }
  });

  if (typeof DAR_MQ.addEventListener === 'function') {
    DAR_MQ.addEventListener('change', kipHepsiniGuncelle);
  } else if (typeof DAR_MQ.addListener === 'function') {
    DAR_MQ.addListener(kipHepsiniGuncelle);
  }

  window.FormPanel = {
    ac: ac,
    kapat: function (hedef) {
      kapatIc(panelBul(hedef), true);
    },
    acikMi: acikMi,
  };
})();
