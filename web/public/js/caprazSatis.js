// Capraz satis ekran parcalari: recete sonucunun altindaki oneriler, recetesiz musteri formu ve kurallar.
// Karar destegidir; hazir kurallar dogrulanmamistir. Yalnizca katalogdaki recetesiz urunler onerilir.
(function () {
  const esc = (s) => UI.esc(s);
  let secenekler = null;
  const seceneklerAl = async () => (secenekler = secenekler || (await Api.get('/api/capraz-satis/secenekler')));

  const urunSatiri = (x, kacin) => `<li style="margin:4px 0">
      <b>${esc(x.urun.ad)}</b> ${x.urun.stok > 0 ? `<span class="badge ok">Stok ${x.urun.stok}</span>` : '<span class="badge muted">Stokta yok</span>'}
      ${!kacin && x.urun.satis_fiyati ? `<small class="form-ipucu">${UI.tl(x.urun.satis_fiyati)}</small>` : ''}
      ${x.dogrulandi ? '' : '<span class="badge warn" title="Hazır kural; eczacı doğrulamadı">Doğrulanmadı</span>'}
      <br><small class="form-ipucu">${esc(x.gerekce)}</small></li>`;

  function sonucHtml(d) {
    if (!d.oneriler.length && !d.kacinilacak.length) return '<p class="form-ipucu" style="margin:0">Bu bilgilere uyan çapraz satış kuralı ya da katalogda uygun ürün yok.</p>';
    return `
      ${d.oneriler.length ? `<b>Önerilebilecek ürünler</b><ul style="margin:4px 0 8px;padding-left:18px">${d.oneriler.map((x) => urunSatiri(x, false)).join('')}</ul>` : ''}
      ${d.kacinilacak.length ? `<b>Kaçınılacak ürünler</b><ul style="margin:4px 0 8px;padding-left:18px">${d.kacinilacak.map((x) => urunSatiri(x, true)).join('')}</ul>` : ''}
      <small class="form-ipucu">Karar desteğidir; yalnızca katalogdaki ürünler gösterilir. Hastaya önermeden önce kendi değerlendirmenizi yapın.</small>`;
  }

  // Recete sonucu icin: tanilar, ilaclar ve etken maddelerle
  async function receteIcin(el, r) {
    el.innerHTML = '<span class="form-ipucu">Öneriler hazırlanıyor…</span>';
    try {
      const tanilar = [...new Set([...(r.tanilar || []), ...((r.rapor && r.rapor.tanilar) || [])])];
      const d = await Api.post('/api/capraz-satis/oneri', {
        tanilar,
        ilac_idler: r.kalemler.map((k) => k.ilac_id).filter(Boolean),
        etkenler: [...new Set(r.kalemler.map((k) => k.etken_madde).filter(Boolean))]
      });
      el.innerHTML = sonucHtml(d);
    } catch (err) {
      el.innerHTML = `<span class="form-ipucu">Öneriler alınamadı: ${esc(err.message)}</span>`;
    }
  }

  // Recetesiz musteri: yas grubu, cinsiyet, kronik hastalik ve sikayet dugmeleri
  async function formCiz(el) {
    const s = await seceneklerAl();
    const kutular = (ad, liste) =>
      Object.entries(liste)
        .map(([k, v]) => `<label style="display:flex;gap:4px;align-items:center;margin:0"><input type="checkbox" name="${ad}" value="${k}" style="width:auto" /> ${esc(v)}</label>`)
        .join('');
    el.innerHTML = `
      <form id="cs-form">
        <div><label>Yaş grubu</label><div style="display:flex;gap:10px;flex-wrap:wrap">${Object.entries(s.yas_gruplari)
          .map(([k, v]) => `<label style="display:flex;gap:4px;align-items:center;margin:0"><input type="radio" name="yas" value="${k}" style="width:auto" ${k === 'yetiskin' ? 'checked' : ''} /> ${esc(v)}</label>`)
          .join('')}</div></div>
        <div style="margin-top:8px"><label>Cinsiyet</label><select name="cinsiyet" style="width:auto"><option value="">Belirtilmedi</option><option value="K">Kadın</option><option value="E">Erkek</option></select></div>
        <div style="margin-top:8px"><label>Şikâyet</label><div style="display:flex;gap:10px;flex-wrap:wrap">${kutular('sikayet', s.sikayetler)}</div></div>
        <div style="margin-top:8px"><label>Kronik hastalık / durum</label><div style="display:flex;gap:10px;flex-wrap:wrap">${kutular('kronik', s.kronikler)}</div></div>
        <div style="margin-top:10px"><button type="submit">Öneri getir</button></div>
      </form>
      <div id="cs-sonuc" style="margin-top:10px"></div>`;
    el.querySelector('#cs-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const f = e.target;
      const sonuc = el.querySelector('#cs-sonuc');
      const secili = (ad) => [...f.querySelectorAll(`[name=${ad}]:checked`)].map((c) => c.value);
      if (!secili('sikayet').length && !secili('kronik').length) {
        sonuc.innerHTML = '<p class="form-ipucu">En az bir şikâyet ya da kronik hastalık seçin.</p>';
        return;
      }
      try {
        const d = await Api.post('/api/capraz-satis/oneri', { yas_grubu: secili('yas')[0] || null, cinsiyet: f.elements.cinsiyet.value || null, sikayetler: secili('sikayet'), kronikler: secili('kronik') });
        sonuc.innerHTML = sonucHtml(d);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  // Kurallar: liste, ac/kapa, duzenle, yeni kural (yalnizca eczaci ve yonetici)
  async function kurallarCiz(el, yazabilir) {
    const [s, kurallar] = await Promise.all([seceneklerAl(), Api.get('/api/capraz-satis/kurallar')]);
    const tetikAd = (k) =>
      k.tetik_tur === 'sikayet' ? k.tetik.split(',').map((x) => s.sikayetler[x.trim()] || x).join(', ') : k.tetik_tur === 'kronik' ? k.tetik.split(',').map((x) => s.kronikler[x.trim()] || x).join(', ') : k.tetik;
    el.innerHTML = `
      <p class="form-ipucu" style="margin-top:0">Hazır kurallar genel bilgiden yazıldı ve <b>doğrulanmadı</b>. "Ürün anahtar kelimeleri" katalogdaki ürün adı, kategori ya da etken maddede aranır.
      Tetik türleri: tanı (ICD-10 başlangıcı, ör. E11), etken madde, şikâyet (${Object.keys(s.sikayetler).join(', ')}), kronik (${Object.keys(s.kronikler).join(', ')}).</p>
      <div class="tablo-kaydir"><table><thead><tr><th>Açık</th><th>Tür</th><th>Ne zaman</th><th>Ürün anahtar kelimeleri</th><th>Gerekçe</th><th></th></tr></thead><tbody>
      ${kurallar
        .map(
          (k) => `<tr><td><input type="checkbox" data-cs-ac="${k.id}" ${k.aktif ? 'checked' : ''} ${yazabilir ? '' : 'disabled'} aria-label="Kural açık" style="width:auto" /></td>
          <td>${k.tur === 'oneri' ? '<span class="badge ok">Öner</span>' : '<span class="badge danger">Kaçın</span>'}</td>
          <td>${esc(s.tetik_turleri[k.tetik_tur])}: ${esc(tetikAd(k))}${k.yas_gruplari ? `<br><small class="form-ipucu">Yaş: ${esc(k.yas_gruplari)}</small>` : ''}</td>
          <td>${esc(k.urun_anahtar)}</td>
          <td>${esc(k.gerekce)} ${k.dogrulandi ? '<span class="badge ok">Doğrulandı</span>' : '<span class="badge warn">Doğrulanmadı</span>'}</td>
          <td>${yazabilir ? `<button type="button" class="secondary" data-cs-duzenle="${k.id}">Düzenle</button>` : ''}${yazabilir && k.kaynak === 'eczaci' ? ` <button type="button" class="secondary" data-cs-sil="${k.id}">Sil</button>` : ''}</td></tr>`
        )
        .join('')}</tbody></table></div>
      ${
        yazabilir
          ? `<form id="cs-kural-form" class="form-grid" style="margin-top:12px">
        <input type="hidden" name="kayit_id" />
        <div><label>Tür</label><select name="tur"><option value="oneri">Öner</option><option value="kacinma">Kaçın</option></select></div>
        <div><label>Tetik türü</label><select name="tetik_tur">${Object.entries(s.tetik_turleri).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
        <div style="grid-column:span 2"><label>Tetik (virgülle)</label><input name="tetik" maxlength="500" required placeholder="ör. amoksisilin ya da E11 ya da ishal" /></div>
        <div style="grid-column:span 2"><label>Ürün anahtar kelimeleri</label><input name="urun_anahtar" maxlength="500" required placeholder="ör. probiyotik" /></div>
        <div style="grid-column:1/-1"><label>Gerekçe</label><input name="gerekce" maxlength="500" required /></div>
        <div><label>Yaş grupları (boş = hepsi)</label><input name="yas_gruplari" maxlength="100" placeholder="${Object.keys(s.yas_gruplari).join(', ')}" /></div>
        <div><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="dogrulandi" style="width:auto" /> Doğruladım</label></div>
        <div><button type="submit" id="cs-kural-kaydet">+ Kural ekle</button> <button type="reset" class="secondary">Temizle</button></div>
      </form>`
          : ''
      }`;
    el.dataset.kurallar = JSON.stringify(kurallar);
  }

  function kurallarBagla(el, yazabilir) {
    const kurallar = () => JSON.parse(el.dataset.kurallar || '[]');
    el.addEventListener('change', UI.kilitli(async (e) => {
      const id = e.target.dataset && e.target.dataset.csAc;
      if (!id) return;
      e.stopPropagation();
      try {
        await Api.put(`/api/capraz-satis/kurallar/${id}`, { aktif: e.target.checked });
      } catch (err) {
        UI.toast(err.message, 'error');
        await kurallarCiz(el, yazabilir);
      }
    }));
    el.addEventListener('click', UI.kilitli(async (e) => {
      const b = e.target.closest('button');
      if (!b || (!b.dataset.csDuzenle && !b.dataset.csSil)) return;
      e.stopPropagation();
      try {
        if (b.dataset.csDuzenle) {
          const k = kurallar().find((x) => x.id === Number(b.dataset.csDuzenle));
          const f = el.querySelector('#cs-kural-form');
          for (const a of ['tur', 'tetik_tur', 'tetik', 'urun_anahtar', 'gerekce', 'yas_gruplari']) f.elements[a].value = k[a] || '';
          f.elements.kayit_id.value = k.id;
          f.elements.dogrulandi.checked = !!k.dogrulandi;
          el.querySelector('#cs-kural-kaydet').textContent = 'Değişikliği kaydet';
          f.elements.gerekce.focus();
        } else if (await UI.confirmSil('Bu kural silinsin mi?')) {
          await Api.del(`/api/capraz-satis/kurallar/${b.dataset.csSil}`);
          await kurallarCiz(el, yazabilir);
        }
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    el.addEventListener('submit', UI.kilitli(async (e) => {
      // form.id yerine getAttribute: formda adi "id" olan alan olursa form.id o alani dondurur
      if (e.target.getAttribute('id') !== 'cs-kural-form') return;
      e.preventDefault();
      e.stopPropagation();
      const f = e.target;
      const id = f.elements.kayit_id.value;
      const eski = id ? kurallar().find((x) => x.id === Number(id)) : null;
      const govde = {
        tur: f.elements.tur.value,
        tetik_tur: f.elements.tetik_tur.value,
        tetik: f.elements.tetik.value.trim(),
        urun_anahtar: f.elements.urun_anahtar.value.trim(),
        gerekce: f.elements.gerekce.value.trim(),
        yas_gruplari: f.elements.yas_gruplari.value.trim() || null,
        dogrulandi: f.elements.dogrulandi.checked,
        aktif: eski ? !!eski.aktif : true
      };
      try {
        if (id) await Api.put(`/api/capraz-satis/kurallar/${id}`, govde);
        else await Api.post('/api/capraz-satis/kurallar', govde);
        UI.toast('Kural kaydedildi', 'success');
        await kurallarCiz(el, yazabilir);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    el.addEventListener('reset', (e) => {
      if (e.target.getAttribute('id') !== 'cs-kural-form') return;
      e.target.elements.kayit_id.value = '';
      el.querySelector('#cs-kural-kaydet').textContent = '+ Kural ekle';
    });
  }

  window.CaprazSatis = { receteIcin, formCiz, kurallarCiz, kurallarBagla, sonucHtml };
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
        if (el.closest('.urun-secici')) el.setAttribute('data-sessiz-odak', '');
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
