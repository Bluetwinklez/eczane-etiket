// Alis faturalari: telefondan taranan (yapay zekayla okunan) ve e-fatura XML'inden gelen faturalar.
// Liste -> fatura ayrintisi (sayfa fotograflari + duzenlenebilir kalem tablosu) -> Excel.
(function () {
  const DURUM = {
    bekliyor: ['Elle girilecek', 'warn'],
    okunuyor: ['Okunuyor…', ''],
    okundu: ['Okundu', 'ok'],
    kontrol: ['Kontrol et', 'warn'],
    hata: ['Okunamadı', 'danger'],
    onaylandi: ['Onaylandı', 'ok']
  };
  const KAYNAK = { foto: '📷 Fotoğraf', xml: '🧾 e-Fatura', elle: '✍️ Elle' };
  const rozet = (d) => `<span class="badge ${(DURUM[d] || ['', ''])[1]}">${UI.esc((DURUM[d] || [d])[0])}</span>`;
  const sayi = (v) => (v === null || v === undefined || v === '' ? '' : String(v));
  const bugun = () => new Date().toISOString().slice(0, 10);
  const ayBasi = () => bugun().slice(0, 8) + '01';

  // Bilgisayardan fotograf yukleme (telefondaki gibi kucultup gonderir)
  async function kucult(dosya) {
    const bmp = await createImageBitmap(dosya);
    const o = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * o);
    c.height = Math.round(bmp.height * o);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }

  let yoklama = null;
  function yoklamayiKur(container, fn) {
    clearTimeout(yoklama);
    yoklama = setTimeout(() => {
      if (container.isConnected) fn();
    }, 3000);
  }

  async function depodanFaturaAc(container, view, yenile) {
    const depolar = await Api.get('/api/tedarikciler');
    if (!container.isConnected) return;
    const t = (v) => UI.esc(WebDil.t(v));
    const admin = view.kullanici?.rol === 'admin';
    const m = UI.openModal(`<h3>${t('Depodan fatura al')}</h3>
      <form class="form-grid">
        <label>${t('Depo')}<select name="depo" required><option value="">—</option>
          ${depolar.map((d) => `<option value="${d.id}">${UI.esc(d.firma_adi)}</option>`).join('')}</select></label>
        <label>${t('Başlangıç')}<input type="date" name="baslangic" value="${ayBasi()}" required></label>
        <label>${t('Bitiş')}<input type="date" name="bitis" value="${bugun()}" required></label>
        ${admin ? `<label>${t('Bağlantı modu')}<select name="mod"><option value="kapali">${t('Kapalı')}</option>
          <option value="deneme">${t('Deneme')}</option><option value="canli">${t('Canlı')}</option></select></label>
          <label>${t('Onaylı depo servisi')}<select name="servis"></select></label>
          <button type="button" data-ayar>${t('Ayarı kaydet')}</button>` : ''}
        <button type="submit" id="fa-depo-cek">${t('Faturaları kontrol et')}</button>
      </form><div id="fa-depo-son"></div>
      <button class="secondary" type="button" data-kapat>${t('Kapat')}</button>`);
    const f = m.querySelector('form');
    const sonuc = m.querySelector('#fa-depo-son');
    async function durumAl() {
      if (!f.depo.value) return;
      const id = f.depo.value;
      const d = await Api.get('/api/faturalar/depo/' + encodeURIComponent(id));
      if (id !== f.depo.value) return;
      if (admin) {
        f.mod.value = d.mod;
        f.servis.innerHTML = '<option value="">—</option>' + d.servisler.map((k) => `<option value="${UI.esc(k)}">${UI.esc(k)}</option>`).join('');
        f.servis.value = d.servis || '';
      }
      sonuc.textContent = WebDil.t({ kapali: 'Depo bağlantısı kapalı', deneme: 'Depo bağlantısı deneme modunda', canli: 'Depo bağlantısı canlı modda' }[d.mod]);
    }
    f.depo.addEventListener('change', () => durumAl().catch((e) => UI.toast(e.message, 'error')));
    m.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(m));
    m.querySelector('[data-ayar]')?.addEventListener('click', async () => {
      if (!f.depo.value) return;
      try {
        await Api.put('/api/faturalar/depo/' + encodeURIComponent(f.depo.value), { mod: f.mod.value, servis: f.servis.value });
        await durumAl();
      } catch (e) { UI.toast(e.message, 'error'); }
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const b = m.querySelector('#fa-depo-cek');
      b.disabled = true;
      try {
        const d = await Api.post('/api/faturalar/depo/' + encodeURIComponent(f.depo.value) + '/cek', { baslangic: f.baslangic.value, bitis: f.bitis.value });
        sonuc.textContent = d.onizleme ? WebDil.t('Deneme önizlemesi. Fatura kaydedilmedi.') + ' ' + d.belgeler.map((x) => x.fatura_no).join(', ') :
          `${WebDil.t('Eklenen')} ${d.eklenen.length} · ${WebDil.t('Zaten var')} ${d.zaten_var} · ${WebDil.t('Hatalı')} ${d.hatalar.length}`;
        if (d.eklenen.length) await yenile();
      } catch (err) { UI.toast(err.message, 'error'); }
      finally { b.disabled = false; }
    });
  }

  async function listeCiz(container, view) {
    const f = view.filtre || (view.filtre = { bas: ayBasi(), bit: bugun(), q: '' });
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    const [liste, klasor] = await Promise.all([Api.get(`/api/faturalar?${qs}`), Api.get('/api/faturalar/klasor')]);
    const t = liste.reduce((a, x) => ({ kdv_haric: a.kdv_haric + (x.kdv_haric || 0), kdv: a.kdv + (x.kdv || 0), toplam: a.toplam + (x.toplam || 0), kalem: a.kalem + x.kalem_sayisi }), { kdv_haric: 0, kdv: 0, toplam: 0, kalem: 0 });
    container.innerHTML = `
      <div class="card">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-bottom:12px">
          <div><label>Başlangıç</label><input id="fa-bas" type="date" value="${f.bas}" /></div>
          <div><label>Bitiş</label><input id="fa-bit" type="date" value="${f.bit}" /></div>
          <div style="flex:1;min-width:160px"><label>Ara</label><input id="fa-q" placeholder="Tedarikçi, fatura no, VKN" value="${UI.esc(f.q)}" /></div>
          <a class="dugme" id="fa-excel" href="/api/faturalar/excel?${qs}" download>⬇ Excel'e aktar</a>
          <label class="dugme secondary">📷 Fotoğraf yükle<input id="fa-foto" type="file" accept="image/*" multiple hidden /></label>
          <button class="secondary" type="button" id="fa-depodan">${WebDil.t('Depodan fatura al')}</button>
          <label class="dugme secondary">🧾 e-Fatura XML<input id="fa-xml" type="file" accept=".xml,.zip,application/xml,text/xml,application/zip" hidden /></label>
        </div>
        <p class="form-ipucu" style="margin-top:0">Telefonda <b>Fatura Tara</b> ile çektiğiniz faturalar buraya düşer; yapay zeka tedarikçiyi, tarihi, toplamları ve her ürün satırını okuyup tabloya döker. Faturadaki karekod okunursa fatura no, tarih ve toplamlar ondan alınır. Satırları kontrol edip onaylayın; Excel'e aktar seçili dönemin özetini ve tüm kalemlerini iki sayfa halinde indirir.</p>
        ${klasor.aktif ? `<p class="form-ipucu" id="fa-klasor-durum">Gelen fatura klasörü açık.${klasor.son ?
          ` Son tarama: ${UI.tarih(klasor.son.tarih)} · ${klasor.son.alinan} alındı · ${klasor.son.tekrar} tekrar · ${klasor.son.hatali} hatalı.${klasor.son.hata ? ' ' + UI.esc(klasor.son.hata) : ''}` : ' Henüz tarama yapılmadı.'}</p>` : ''}
        ${
          liste.length
            ? `<div class="tablo-kaydir"><table><thead><tr><th>Tarih</th><th>Tedarikçi</th><th>Fatura no</th><th class="num">Kalem</th><th class="num">KDV hariç</th><th class="num">KDV</th><th class="num">Toplam</th><th>Durum</th></tr></thead><tbody>
              ${liste
                .map(
                  (x) => `<tr class="tiklanir" data-id="${x.id}" style="cursor:pointer">
                    <td>${UI.esc(x.tarih || x.olusturma.slice(0, 10))}<br><small class="form-ipucu">${KAYNAK[x.kaynak] || ''}${x.okuyan === 'depo' ? ' · ' + WebDil.t('Depodan gelen') : ''}${x.klasorden ? ' · <span class="badge muted">Klasörden gelen</span>' : ''}${x.sayfa_sayisi > 1 ? ` · ${x.sayfa_sayisi} sayfa` : ''}</small></td>
                    <td>${UI.esc(x.tedarikci_ad || '—')}</td><td>${UI.esc(x.fatura_no || '—')}</td>
                    <td class="num">${x.kalem_sayisi}</td><td class="num">${x.kdv_haric !== null ? UI.tl(x.kdv_haric) : ''}</td><td class="num">${x.kdv !== null ? UI.tl(x.kdv) : ''}</td><td class="num"><b>${x.toplam !== null ? UI.tl(x.toplam) : ''}</b></td>
                    <td>${rozet(x.durum)}</td></tr>`
                )
                .join('')}
              <tr><td colspan="3"><b>${liste.length} fatura</b></td><td class="num"><b>${t.kalem}</b></td><td class="num"><b>${UI.tl(t.kdv_haric)}</b></td><td class="num"><b>${UI.tl(t.kdv)}</b></td><td class="num"><b>${UI.tl(t.toplam)}</b></td><td></td></tr>
            </tbody></table></div>`
            : '<p class="form-ipucu">Bu dönemde fatura yok. Telefondan <b>Fatura Tara</b> ile ya da yukarıdan fotoğraf / XML yükleyerek ekleyin.</p>'
        }
      </div>`;

    const yenile = () => listeCiz(container, view).catch((e) => UI.toast(e.message, 'error'));
    container.querySelector('#fa-depodan').addEventListener('click', () =>
      depodanFaturaAc(container, view, yenile).catch((e) => UI.toast(e.message, 'error')));
    for (const [id, alan] of [['#fa-bas', 'bas'], ['#fa-bit', 'bit']])
      container.querySelector(id).addEventListener('change', (e) => {
        f[alan] = e.target.value;
        yenile();
      });
    let gecikme;
    container.querySelector('#fa-q').addEventListener('input', (e) => {
      clearTimeout(gecikme);
      gecikme = setTimeout(() => {
        f.q = e.target.value.trim();
        yenile().then(() => {
          const q = container.querySelector('#fa-q');
          q.focus();
          q.setSelectionRange(q.value.length, q.value.length);
        });
      }, 350);
    });
    container.querySelectorAll('tr[data-id]').forEach((tr) =>
      tr.addEventListener('click', () => {
        view.acik = Number(tr.dataset.id);
        view.render(view.kok || container);
      })
    );
    container.querySelector('#fa-foto').addEventListener('change', async (e) => {
      const dosyalar = [...e.target.files].slice(0, 6);
      if (!dosyalar.length) return;
      try {
        UI.toast('Fatura gönderiliyor…');
        const sayfalar = await Promise.all(dosyalar.map(kucult));
        const r = await Api.post('/api/faturalar', { sayfalar });
        view.acik = r.id;
        view.render(view.kok || container);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });
    container.querySelector('#fa-xml').addEventListener('change', async (e) => {
      const dosya = e.target.files[0];
      if (!dosya) return;
      try {
        const res = await fetch('/api/faturalar/xml', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: dosya });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || 'Yüklenemedi');
        UI.toast('e-Fatura eklendi', 'success');
        view.acik = d.id;
        view.render(view.kok || container);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });
    if (liste.some((x) => x.durum === 'okunuyor')) yoklamayiKur(container, yenile);
  }

  const KOLON = [
    ['urun_adi', 'Ürün', 'text', '260px'],
    ['barkod', 'Barkod', 'text', '130px'],
    ['miktar', 'Miktar', 'number', '70px'],
    ['mf', 'MF', 'number', '55px'],
    ['birim', 'Birim', 'text', '70px'],
    ['birim_fiyat', 'Birim fiyat', 'number', '90px'],
    ['iskonto_orani', 'İsk. %', 'number', '65px'],
    ['kdv_orani', 'KDV %', 'number', '60px'],
    ['kdv_tutari', 'KDV', 'number', '85px'],
    ['tutar', 'Tutar', 'number', '95px']
  ];
  // Katalogdaki alis fiyatina gore degisim (MF dahil birim maliyet)
  const degisimRozeti = (k) =>
    k.alis_degisim === null || k.alis_degisim === undefined || Math.abs(k.alis_degisim) < 1
      ? ''
      : `<span class="badge ${k.alis_degisim > 0 ? 'danger' : 'ok'}" title="Katalogdaki alış ${UI.tl(k.katalog_alis)} → bu faturada ${UI.tl(k.birim_maliyet)} (MF dahil)">${k.alis_degisim > 0 ? '▲' : '▼'} %${Math.abs(k.alis_degisim).toLocaleString('tr-TR')}</span> `;
  const satirHtml = (k) => `<tr>${KOLON.map(([a, , tur, gen]) => `<td style="padding:2px"><input data-a="${a}" type="${tur}" ${tur === 'number' ? 'step="any"' : ''} value="${UI.esc(sayi(k[a]))}" style="width:${gen};min-width:${gen}" /></td>`).join('')}<td style="padding:2px;white-space:nowrap">${degisimRozeti(k)}${k.ilac_id ? '<span class="badge ok" title="Barkod katalogdaki ürünle eşleşti">Katalog</span>' : ''} <button type="button" class="secondary" data-sil title="Satırı sil">✕</button></td></tr>`;

  function fiyatOzeti(f) {
    const d = f.kalemler.filter((k) => k.alis_degisim !== null && k.alis_degisim !== undefined && Math.abs(k.alis_degisim) >= 1);
    if (!d.length) return '';
    const artan = d.filter((k) => k.alis_degisim > 0);
    return `<div class="card" style="margin-bottom:12px;border-left:4px solid var(--info, var(--btn-bg))"><b>💹 ${d.length} ürünün alış fiyatı değişmiş</b> ${artan.length ? `(${artan.length} ürün zamlı)` : ''}
      <ul style="margin:6px 0 0;padding-left:18px">${d
        .slice(0, 8)
        .map((k) => `<li>${UI.esc(k.urun_adi)}: ${UI.tl(k.katalog_alis)} → <b>${UI.tl(k.birim_maliyet)}</b> (${k.alis_degisim > 0 ? '+' : ''}%${k.alis_degisim.toLocaleString('tr-TR')}) · satış ${UI.tl(k.katalog_satis)}</li>`)
        .join('')}</ul><small class="form-ipucu">Stoğa alırken satış fiyatı için öneri sunulur.</small></div>`;
  }

  async function ayrintiCiz(container, view) {
    const f = await Api.get(`/api/faturalar/${view.acik}`);
    const sayfalar = Array.from({ length: f.sayfa_sayisi || 0 }, (_, i) => `/api/faturalar/${f.id}/sayfa/${i + 1}?v=${encodeURIComponent(f.guncelleme || '')}`);
    const alan = (ad, etiket, tur = 'text', ek = '') => `<div><label>${etiket}</label><input name="${ad}" type="${tur}" ${tur === 'number' ? 'step="any"' : ''} value="${UI.esc(sayi(f[ad]))}" ${ek} /></div>`;
    container.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">
        <button class="secondary" id="fa-geri">← Faturalar</button>
        <h3 style="margin:0;flex:1">${UI.esc(f.tedarikci_ad || 'Fatura')} ${f.fatura_no ? `· ${UI.esc(f.fatura_no)}` : ''} ${rozet(f.durum)}</h3>
        <span class="form-ipucu">${KAYNAK[f.kaynak] || ''}${f.klasorden ? ' · Klasörden gelen' : ''}${f.okuyan ? ` · okuyan: ${UI.esc(f.okuyan)}` : ''}${f.qr ? ' · karekod ✓' : ''}</span>
        ${f.mal_kabul_id ? `<span class="badge ok" title="Stoğa işlendi">📦 Mal kabul #${f.mal_kabul_id}</span>` : f.kalemler.length ? '<button id="fa-stok">📦 Stoğa al</button>' : ''}
        <a class="dugme secondary" href="/api/faturalar/${f.id}/excel" download>⬇ Excel</a>
        ${f.kaynak === 'foto' ? '<button class="secondary" id="fa-oku">↻ Yeniden oku</button>' : ''}
        <button class="secondary" id="fa-sil">Sil</button>
      </div>
      ${f.durum === 'okunuyor' ? '<div class="card" style="margin-bottom:12px">⏳ Yapay zeka faturayı okuyor; sayfa birkaç saniyede kendini yenileyecek.</div>' : ''}
      ${f.hata ? `<div class="card" style="margin-bottom:12px;border-left:4px solid var(--danger)">${UI.esc(f.hata)}</div>` : ''}
      ${fiyatOzeti(f)}
      ${f.uyarilar.length ? `<div class="card" style="margin-bottom:12px;border-left:4px solid var(--warning)"><b>Kontrol edin</b><ul style="margin:6px 0 0;padding-left:18px">${f.uyarilar.map((u) => `<li>${UI.esc(u)}</li>`).join('')}</ul></div>` : ''}
      <div style="display:grid;grid-template-columns:${sayfalar.length ? 'minmax(240px,380px) 1fr' : '1fr'};gap:14px;align-items:start" class="fa-izgara">
        ${sayfalar.length ? `<div class="card" style="position:sticky;top:12px;max-height:85vh;overflow:auto;padding:8px">${sayfalar.map((u, i) => `<a href="${u}" target="_blank" rel="noopener" title="Sayfa ${i + 1} — büyük aç"><img src="${u}" alt="Fatura sayfa ${i + 1}" loading="lazy" style="width:100%;border-radius:8px;margin-bottom:8px;display:block" /></a>`).join('')}</div>` : ''}
        <form id="fa-form" class="card" style="min-width:0">
          <div class="form-grid">
            ${alan('tedarikci_ad', 'Tedarikçi', 'text', 'maxlength="200"')}
            ${alan('tedarikci_vkn', 'VKN / TCKN', 'text', 'inputmode="numeric" maxlength="11"')}
            ${alan('fatura_no', 'Fatura no', 'text', 'maxlength="40"')}
            ${alan('tarih', 'Tarih', 'date')}
            ${alan('ettn', 'ETTN', 'text', 'maxlength="60"')}
            ${alan('para_birimi', 'Para birimi', 'text', 'maxlength="3"')}
            ${alan('kdv_haric', 'KDV hariç', 'number')}
            ${alan('iskonto', 'İskonto', 'number')}
            ${alan('kdv', 'KDV', 'number')}
            ${alan('toplam', 'Ödenecek toplam', 'number')}
            <div style="grid-column:1/-1"><label>Not</label><input name="notlar" value="${UI.esc(f.notlar || '')}" maxlength="300" /></div>
          </div>
          <h4 style="margin:16px 0 6px">Kalemler (${f.kalemler.length})</h4>
          <div class="tablo-kaydir"><table id="fa-kalemler"><thead><tr>${KOLON.map(([, e]) => `<th>${e}</th>`).join('')}<th></th></tr></thead>
            <tbody>${f.kalemler.map(satirHtml).join('')}</tbody>
            <tfoot><tr><td colspan="${KOLON.length + 1}" id="fa-ozet" class="form-ipucu"></td></tr></tfoot></table></div>
          <div class="modal-actions" style="justify-content:space-between;flex-wrap:wrap">
            <button type="button" class="secondary" id="fa-ekle">+ Satır ekle</button>
            <span style="display:flex;gap:8px"><button type="submit">Kaydet</button><button type="submit" data-onay="1">✓ Kaydet ve onayla</button></span>
          </div>
        </form>
      </div>`;

    const form = container.querySelector('#fa-form');
    const govde = form.querySelector('#fa-kalemler tbody');
    const ozet = () => {
      let net = 0;
      let kdv = 0;
      govde.querySelectorAll('tr').forEach((tr) => {
        net += Number(tr.querySelector('[data-a=tutar]').value) || 0;
        kdv += Number(tr.querySelector('[data-a=kdv_tutari]').value) || 0;
      });
      form.querySelector('#fa-ozet').textContent = `Satırlar: KDV hariç ${UI.tl(net)} · KDV ${UI.tl(kdv)} · Toplam ${UI.tl(net + kdv)}`;
    };
    ozet();
    govde.addEventListener('input', ozet);
    govde.addEventListener('click', (e) => {
      if (e.target.closest('[data-sil]')) {
        e.target.closest('tr').remove();
        ozet();
      }
    });
    form.querySelector('#fa-ekle').addEventListener('click', () => {
      govde.insertAdjacentHTML('beforeend', satirHtml({}));
      govde.lastElementChild.querySelector('input').focus();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(form));
      const kalemler = [...govde.querySelectorAll('tr')]
        .map((tr) => Object.fromEntries([...tr.querySelectorAll('[data-a]')].map((i) => [i.dataset.a, i.value])))
        .filter((k) => k.urun_adi.trim());
      try {
        await Api.put(`/api/faturalar/${f.id}`, { ...v, kalemler, onayla: Boolean(e.submitter && e.submitter.dataset.onay) });
        UI.toast('Fatura kaydedildi', 'success');
        ayrintiCiz(container, view);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });
    container.querySelector('#fa-geri').addEventListener('click', () => {
      view.acik = null;
      view.render(view.kok || container);
    });
    const oku = container.querySelector('#fa-oku');
    if (oku)
      oku.addEventListener('click', async () => {
        if (f.kalemler.length && !(await UI.confirmSil('Yeniden okununca elle yaptığınız düzeltmeler kaybolur. Devam edilsin mi?'))) return;
        try {
          await Api.post(`/api/faturalar/${f.id}/yeniden-oku`);
          ayrintiCiz(container, view);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
    const stok = container.querySelector('#fa-stok');
    if (stok)
      stok.addEventListener('click', () => {
        try {
          sessionStorage.setItem('eczam:fatura-stok', String(f.id));
        } catch {
          /* sessionStorage kapaliysa mal kabul ekrani bos acilir */
        }
        location.hash = '#mal-kabul';
      });
    container.querySelector('#fa-sil').addEventListener('click', async () => {
      if (!(await UI.confirmSil('Fatura ve fotoğrafları silinsin mi?'))) return;
      await Api.del(`/api/faturalar/${f.id}`).catch((err) => UI.toast(err.message, 'error'));
      view.acik = null;
      view.render(view.kok || container);
    });
    if (f.durum === 'okunuyor') yoklamayiKur(container, () => ayrintiCiz(container, view).catch(() => {}));
  }

  // ---- Depo karsilastirmasi ----
  async function depoCiz(container, view) {
    const f = view.filtre || (view.filtre = { bas: ayBasi(), bit: bugun(), q: '' });
    const qs = new URLSearchParams({ bas: view.depoBas || '', bit: f.bit }).toString();
    const v = await Api.get(`/api/faturalar/depo-karsilastirma?${qs}`);
    const coklu = v.urunler.filter((u) => u.depo_sayisi > 1);
    container.innerHTML = `
      <div class="card">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-bottom:12px">
          <div><label>Başlangıç</label><input id="dk-bas" type="date" value="${view.depoBas || ''}" /></div>
          <div><label>Bitiş</label><input id="dk-bit" type="date" value="${f.bit}" /></div>
          <span style="flex:1"></span>
          <a class="dugme" href="/api/faturalar/depo-karsilastirma/excel?${qs}" download>⬇ Excel'e aktar</a>
        </div>
        <p class="form-ipucu" style="margin-top:0">Stoğa alınan mal kabuller ve okunan faturalardan, aynı ürünü hangi depodan kaça aldığınız (mal fazlası dahil birim maliyet) karşılaştırılır.</p>
        <div class="kpi-satir" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:12px">
          <div class="card" style="margin:0"><small class="form-ipucu">Karşılaştırılan ürün</small><h2 style="margin:4px 0 0">${v.urunler.length}</h2></div>
          <div class="card" style="margin:0"><small class="form-ipucu">Birden fazla depodan alınan</small><h2 style="margin:4px 0 0">${coklu.length}</h2></div>
          <div class="card" style="margin:0"><small class="form-ipucu">En ucuz depodan alınsaydı tasarruf</small><h2 style="margin:4px 0 0;color:var(--success)">${UI.tl(v.toplam_tasarruf)}</h2></div>
        </div>
        ${
          v.depolar.length
            ? `<h4 style="margin:6px 0">Depolar</h4><div class="tablo-kaydir"><table><thead><tr><th>Depo</th><th class="num">Ürün</th><th class="num">En ucuz olduğu ürün</th><th class="num">Toplam alım</th><th class="num">MF oranı</th></tr></thead><tbody>
              ${v.depolar.map((d) => `<tr><td><b>${UI.esc(d.tedarikci)}</b></td><td class="num">${d.urun}</td><td class="num">${d.en_ucuz}</td><td class="num">${UI.tl(d.tutar)}</td><td class="num">%${d.mf_orani.toLocaleString('tr-TR')}</td></tr>`).join('')}
            </tbody></table></div>`
            : '<p class="form-ipucu">Bu dönemde alım kaydı yok.</p>'
        }
        ${
          v.urunler.length
            ? `<h4 style="margin:16px 0 6px">Ürünler <small class="form-ipucu">(en çok tasarruf fırsatı olandan başlayarak)</small></h4><div class="tablo-kaydir"><table><thead><tr><th>Ürün</th><th>Depo</th><th class="num">Alım</th><th class="num">Adet + MF</th><th class="num">Ort. birim maliyet</th><th class="num">Son maliyet</th><th>Son alım</th></tr></thead><tbody>
              ${v.urunler
                .slice(0, 300)
                .map((u) =>
                  u.depolar
                    .map(
                      (d, i) => `<tr${i === 0 ? ' style="border-top:2px solid var(--border)"' : ''}>${i === 0 ? `<td rowspan="${u.depolar.length}"><b>${UI.esc(u.ad)}</b>${u.olasi_tasarruf > 0 ? `<br><small style="color:var(--success)">olası tasarruf ${UI.tl(u.olasi_tasarruf)}</small>` : ''}</td>` : ''}
                        <td>${UI.esc(d.tedarikci)} ${u.depo_sayisi > 1 && i === 0 ? '<span class="badge ok">En ucuz</span>' : ''}</td><td class="num">${d.alim}</td><td class="num">${d.adet}${d.mf ? ` + ${d.mf}` : ''}</td>
                        <td class="num"><b>${UI.tl(d.ort_maliyet)}</b>${u.depo_sayisi > 1 && i > 0 ? ` <small class="form-ipucu">+%${(Math.round(((d.ort_maliyet - u.en_iyi_maliyet) / u.en_iyi_maliyet) * 1000) / 10).toLocaleString('tr-TR')}</small>` : ''}</td>
                        <td class="num">${UI.tl(d.son_maliyet)}</td><td>${UI.esc(d.son_tarih || '')}</td></tr>`
                    )
                    .join('')
                )
                .join('')}
            </tbody></table></div>`
            : ''
        }
      </div>`;
    container.querySelector('#dk-bas').addEventListener('change', (e) => {
      view.depoBas = e.target.value;
      depoCiz(container, view).catch((err) => UI.toast(err.message, 'error'));
    });
    container.querySelector('#dk-bit').addEventListener('change', (e) => {
      f.bit = e.target.value;
      depoCiz(container, view).catch((err) => UI.toast(err.message, 'error'));
    });
  }

  const view = {
    acik: null,
    sekme: 'liste',
    async render(container, ctx) {
      // Menuden yeniden gelindiginde (yeni icerik alani) liste acilir
      if (container !== view.kok) view.acik = null;
      if (ctx?.user) view.kullanici = ctx.user;
      view.kok = container;
      if (view.acik) return ayrintiCiz(container, view);
      container.innerHTML = `<div class="toolbar" style="margin-bottom:12px">${[
        ['liste', '🧾 Faturalar'],
        ['depo', '🏭 Depo karşılaştırma']
      ]
        .map(([k, e]) => `<button class="secondary${view.sekme === k ? ' active' : ''}" data-fa-sekme="${k}">${e}</button>`)
        .join('')}</div><div id="fa-govde"></div>`;
      container.querySelectorAll('[data-fa-sekme]').forEach((b) =>
        b.addEventListener('click', () => {
          view.sekme = b.dataset.faSekme;
          view.render(view.kok || container);
        })
      );
      const govde = container.querySelector('#fa-govde');
      return view.sekme === 'depo' ? depoCiz(govde, view) : listeCiz(govde, view);
    }
  };
  Views.faturalar = view;
})();
