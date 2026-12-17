/* global SayfaIsleri */
(function () {

  const DURUM = {
    acik: '<span class="badge warn">Açık</span>',
    tamamlandi: '<span class="badge ok">Tamamlandı</span>',
    iptal: '<span class="badge muted">İptal</span>'
  };

  function farkHucre(u) {
    if (u.fark == null) return '<span class="badge muted">Sayılmadı</span>';
    // Urun sayildiktan sonra satis ya da giris olduysa fark buna gore duzeltilmistir; kullaniciya gosterilir
    const sonra = u.sonraki ? ` <small class="muted" title="Bu ürün sayıldıktan sonraki satış ve girişler farka dahil edildi">sayımdan sonra ${u.sonraki > 0 ? '+' : ''}${Number(u.sonraki)}</small>` : '';
    if (u.fark === 0) return '<span class="badge ok">Eşit</span>' + sonra;
    return `<span class="badge ${u.fark > 0 ? 'warn' : 'danger'}">${u.fark > 0 ? '+' : ''}${u.fark}</span>` + sonra;
  }

  function kapsamMetni(kapsam) {
    if (!kapsam) return 'Tüm ürünler';
    if (kapsam.kategori) return `Kategori: ${UI.esc(kapsam.kategori)}`;
    if (kapsam.urun_tipi) return UI.esc(UI.URUN_TIPLERI[kapsam.urun_tipi] || kapsam.urun_tipi);
    return 'Tüm ürünler';
  }

  // Telefonla karekod raf sayımı: bölümler canlı izlenir, sonuç sistem stoğuyla karşılaştırılır,
  // satıra tıklanınca okunan seri/SKT/parti görünür ve adet gerekçeyle düzeltilir.
  const RAF_SEKMELERI = [['tumu', 'Sayılan'], ['eksik', 'Eksik'], ['fazla', 'Fazla'], ['esit', 'Eşit'], ['sistemde_yok', 'Sistemde yok'], ['sayilmayan', 'Sayılmayan']];
  const BOLUM_DURUMU = {
    atanmis: '<span class="badge warn">Atandı</span>',
    acik: '<span class="badge warn">Okunuyor</span>',
    duraklatildi: '<span class="badge muted">Duraklatıldı</span>',
    bitti: '<span class="badge ok">Bitti</span>',
    iptal: '<span class="badge danger">İptal</span>',
    cevrimdisi_bekleyen: '<span class="badge warn">Eşleşme bekliyor</span>'
  };
  const SKT_ROZETI = { gecmis: '<span class="badge danger">SKT geçmiş</span>', yakin: '<span class="badge warn">SKT yakın</span>', belirsiz: '<span class="badge danger">SKT belirsiz</span>' };
  function rafIzle(container, sayim) {
    const kutu = container.querySelector('#sayim-raf');
    if (!kutu) return;
    let sekme = 'tumu';
    let veri = null;
    async function yukle() {
      const [sonuc] = await Promise.all([
        SayfaIsleri.istek(container, () => Api.get(`/api/raf-sayim/${sayim.id}/sonuc?durum=${sekme}&limit=200`)),
        import('/mobil/raf-sayim-cekirdek.js')
      ]);
      veri = sonuc;
      if (kutu.isConnected) ciz(globalThis.EczamRafSayimCekirdek);
    }
    function ciz(cekirdek) {
      const { ozet, bolumler, satirlar, toplam, engeller = [], kontroller = [] } = veri;
      const sayaclar = cekirdek.sunucuSayaclari(veri);
      const sayacMetni = Object.entries(cekirdek.SAYAC_DURUMLARI)
        .map(([durum, { ad }]) => `${ad} ${sayaclar[durum] ?? '—'}`).join(' · ');
      const okumaVar = bolumler.length || ozet.sayilan_kutu || ozet.sistemde_yok || kontroller.length;
      kutu.hidden = !okumaVar;
      if (!okumaVar) return;
      const sayilar = { tumu: ozet.sayilan_urun, eksik: ozet.eksik, fazla: ozet.fazla, esit: ozet.esit, sistemde_yok: ozet.sistemde_yok, sayilmayan: ozet.sayilmayan };
      kutu.innerHTML = `
        <div class="toolbar"><h3 style="margin:0">Raf sayımı (telefon)</h3><span class="form-ipucu" style="margin:0">${sayacMetni}</span>
          <div class="spacer"></div>
          <button type="button" class="secondary" id="raf-gecmis">İşlem geçmişi</button>
          ${sayim.durum === 'acik' ? '<span class="form-ipucu" style="margin:0" role="status">Canlı izleniyor</span>' : ''}</div>
        ${engeller.length ? `<div class="badge warn" style="display:block;margin-bottom:8px;white-space:normal">${engeller.map((e) => UI.esc(e.mesaj)).join(' · ')}</div>` : ''}
        ${veri.skt_inceleme ? `<p class="badge warn">${WebDil.t('Stok onayından önce SKT uyarılarını inceleyin.')}</p>` : ''}
        ${bolumler.length ? `<table><thead><tr><th>Raf / bölüm</th><th>Sayan</th><th class="num">Okuma</th><th>Durum</th><th>Son okuma</th><th></th></tr></thead><tbody>${bolumler.map((b) => `<tr>
          <td>${UI.esc(b.ad)}</td><td>${UI.esc(b.kullanici_adi || b.atanan_adi || '-')}</td><td class="num">${b.okunan}</td><td>${BOLUM_DURUMU[b.durum] || UI.esc(b.durum)}</td><td>${b.son_okuma ? UI.tarih(b.son_okuma) : '-'}</td>
          <td class="actions-col">${sayim.durum === 'acik' && b.durum === 'cevrimdisi_bekleyen' ? `<button type="button" class="secondary" data-raf-esle="${b.id}">Eşleştir</button>` : ''}${sayim.durum === 'acik' && b.durum !== 'iptal' && b.durum !== 'bitti' ? ` <button type="button" class="danger secondary" data-raf-iptal="${b.id}">İptal / Yeniden ata</button>` : ''}</td></tr>`).join('')}</tbody></table>` : ''}
        ${kontroller.length && sayim.durum === 'acik' ? `<div style="margin:8px 0"><strong>Açık kontrol kayıtları (${kontroller.length})</strong><ul>${kontroller.map((k) => `<li>${UI.esc(k.aciklama || k.tur)}${k.ilac_adi ? ` (${UI.esc(k.ilac_adi)})` : ''} <button type="button" class="secondary" data-kontrol-coz="${k.id}">Gerekçeyle çöz</button></li>`).join('')}</ul></div>` : ''}
        <div class="toolbar" role="tablist" aria-label="Karşılaştırma">${RAF_SEKMELERI.filter(([k]) => k !== 'sayilmayan' || sayim.durum === 'acik').map(([k, ad]) => `<button type="button" role="tab" aria-selected="${k === sekme}" class="${k === sekme ? '' : 'secondary'}" data-raf-sekme="${k}">${ad} (${sayilar[k]})</button>`).join('')}</div>
        <table><thead><tr>${sekme === 'sistemde_yok' ? '<th>Kod</th><th>Katalogdaki ad</th><th>Neden</th><th class="num">Kutu</th><th>En yakın SKT</th>' : '<th>Ürün</th><th class="num">Sistem</th><th class="num">Sayılan</th><th>Fark</th><th>Okuma</th><th>SKT</th>'}</tr></thead>
        <tbody>${satirlar.length ? satirlar.map((u) => sekme === 'sistemde_yok'
          ? `<tr><td>${UI.esc(u.kod)}</td><td>${UI.esc(u.katalog_adi || '-')}</td><td>${cekirdek.KONTROL_NEDENLERI[u.neden] || cekirdek.SAYAC_DURUMLARI.kontrol.ad}</td><td class="num">${u.adet}</td><td>${UI.esc(u.en_yakin_skt || '-')}</td></tr>`
          : `<tr data-raf-urun="${u.id}" style="cursor:pointer" tabindex="0"><td>${UI.esc(u.ad)}${u.yeniden_sayim ? ' <span class="badge warn">Yeniden sayım</span>' : ''}</td><td class="num">${u.sistem_stok}</td><td class="num">${u.sayilan ?? '-'}</td><td>${farkHucre(u)}</td>
              <td>${u.seri_adet || 0} seri${u.seri_yok_adet ? ` · <span class="badge muted">${u.seri_yok_adet} seri numarasız</span>` : ''}${u.duzeltme ? ' · <span class="badge muted">elle düzeltildi</span>' : ''}</td><td>${SKT_ROZETI[u.skt_durumu] || UI.esc(u.en_yakin_skt || '-')}</td></tr>`).join('')
          : '<tr><td colspan="6" class="empty-state">Bu listede ürün yok</td></tr>'}</tbody></table>
        ${toplam > satirlar.length ? `<p class="form-ipucu">İlk ${satirlar.length} / ${toplam} satır gösteriliyor.</p>` : ''}`;
      kutu.querySelector('#raf-gecmis')?.addEventListener('click', async () => {
        try {
          const { gecmis } = await Api.get(`/api/raf-sayim/${sayim.id}/gecmis`);
          const modal = UI.openModal(`<h3>Sayım #${sayim.id} İşlem Geçmişi</h3>
            ${gecmis.length ? `<div class="tablo-kaydir" style="max-height:360px"><table><thead><tr><th>Zaman</th><th>İşlem</th><th>Yapan</th><th>Raf</th><th>Önceki → Yeni</th><th>Neden</th><th>Onaylayan</th></tr></thead><tbody>${gecmis.map((g) => `<tr>
              <td>${UI.tarih(g.zaman)}</td><td>${UI.esc(g.islem)}</td><td>${UI.esc(g.kullanici_adi || '-')}</td><td>${UI.esc(g.bolum_adi || '-')}</td>
              <td>${g.onceki_miktar != null || g.yeni_miktar != null ? `${g.onceki_miktar ?? '-'} → ${g.yeni_miktar ?? '-'}` : '-'}</td>
              <td>${UI.esc(g.neden || '-')}</td><td>${UI.esc(g.onaylayan_adi || '-')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty-state">Henüz işlem kaydı yok</p>'}
            <div class="modal-actions"><button type="button" class="secondary" data-kapat>Kapat</button></div>`);
          modal.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(modal));
        } catch (err) { UI.toast(err.message, 'error'); }
      });
      kutu.querySelectorAll('[data-raf-iptal]').forEach((b) => b.addEventListener('click', async () => {
        const gerekce = window.prompt('Kayıp/arızalı cihaz veya iptal gerekçesini yazın (en az 3 karakter):');
        if (!gerekce || gerekce.trim().length < 3) return;
        try {
          await Api.post(`/api/raf-sayim/${sayim.id}/raflar/${b.dataset.rafIptal}/iptal-et`, { gerekce: gerekce.trim(), yeniden_ata: true });
          UI.toast('Raf iptal edildi ve yeniden sayım atandı', 'success');
          await yukle();
        } catch (err) { UI.toast(err.message, 'error'); }
      }));
      kutu.querySelectorAll('[data-raf-esle]').forEach((b) => b.addEventListener('click', async () => {
        const gerekce = window.prompt('Çevrimdışı taslağı eşleştirme gerekçesini yazın (en az 3 karakter):');
        if (!gerekce || gerekce.trim().length < 3) return;
        try {
          await Api.post(`/api/raf-sayim/${sayim.id}/raflar/${b.dataset.rafEsle}/esle`, { gerekce: gerekce.trim(), durum: 'bitti' });
          UI.toast('Taslak eşleştirildi', 'success');
          await yukle();
        } catch (err) { UI.toast(err.message, 'error'); }
      }));
      kutu.querySelectorAll('[data-kontrol-coz]').forEach((b) => b.addEventListener('click', async () => {
        const gerekce = window.prompt('Kontrol kaydının çözüm gerekçesini yazın (en az 3 karakter):');
        if (!gerekce || gerekce.trim().length < 3) return;
        try {
          await Api.post(`/api/raf-sayim/${sayim.id}/kontroller/${b.dataset.kontrolCoz}/coz`, { gerekce: gerekce.trim() });
          UI.toast('Kontrol kaydı çözüldü', 'success');
          await yukle();
        } catch (err) { UI.toast(err.message, 'error'); }
      }));
      kutu.querySelectorAll('[data-raf-sekme]').forEach((b) => b.addEventListener('click', () => {
        sekme = b.dataset.rafSekme;
        yukle().catch((err) => UI.toast(err.message, 'error'));
      }));
      kutu.querySelectorAll('[data-raf-urun]').forEach((tr) => {
        const ac = () => urunAyrintisi(Number(tr.dataset.rafUrun));
        tr.addEventListener('click', ac);
        tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') ac(); });
      });
    }
    async function urunAyrintisi(ilacId) {
      let d;
      try { d = await Api.get(`/api/raf-sayim/${sayim.id}/urun/${ilacId}`); } catch (err) { return UI.toast(err.message, 'error'); }
      const modal = UI.openModal(`<h3>${UI.esc(d.urun.ad)}</h3>
        <p class="form-ipucu">Sistem ${d.urun.sistem_stok} · Sayılan ${d.urun.sayilan ?? 0} · ${UI.esc(d.urun.barkod || '')}</p>
        ${d.seriler.length ? `<div class="tablo-kaydir" style="max-height:260px"><table><thead><tr><th>Seri no</th><th>SKT</th><th>Parti</th><th>Bölüm</th><th>Sayan</th></tr></thead><tbody>${d.seriler.map((k) => `<tr>
          <td>${UI.esc(k.seri_no)}</td><td>${UI.esc(k.skt || '-')} ${SKT_ROZETI[k.skt_durumu] || ''}</td><td>${UI.esc(k.parti_no || '-')}</td><td>${UI.esc(k.bolum_adi || '-')}</td><td>${UI.esc(k.kullanici_adi || '-')}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${d.seri_yok.length ? `<p>Seri numarasız okuma: ${d.seri_yok.length}</p>` : ''}
        ${d.duzeltmeler.length ? `<p><strong>Elle düzeltmeler</strong></p><ul>${d.duzeltmeler.map((x) => `<li>${x.onceki ?? '-'} → ${x.yeni}: ${UI.esc(x.gerekce)} (${UI.esc(x.kullanici_adi || '-')}, ${UI.tarih(x.zaman)})</li>`).join('')}</ul>` : ''}
        ${d.duzeltilebilir ? `<form id="raf-duzelt" class="form-grid"><div><label for="raf-d-adet">Doğru adet</label><input id="raf-d-adet" type="number" min="0" max="1000000" required value="${d.urun.sayilan ?? ''}"></div>
          <div><label for="raf-d-gerekce">Gerekçe</label><input id="raf-d-gerekce" minlength="3" maxlength="300" required placeholder="örn. Arka rafta koli"></div>
          <div class="modal-actions"><button type="button" class="secondary" data-kapat>Kapat</button><button type="submit">Adedi düzelt</button></div></form>`
          : '<div class="modal-actions"><button type="button" class="secondary" data-kapat>Kapat</button></div>'}`);
      modal.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(modal));
      modal.querySelector('#raf-duzelt')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await Api.post(`/api/raf-sayim/${sayim.id}/duzeltme`, {
            ilac_id: ilacId, sayilan: Number(modal.querySelector('#raf-d-adet').value), gerekce: modal.querySelector('#raf-d-gerekce').value.trim()
          });
          UI.closeModal(modal);
          UI.toast('Adet düzeltildi', 'success');
          await yukle();
        } catch (err) { UI.toast(err.message, 'error'); }
      });
    }
    // Açık sayımda telefonlardan gelen okumalar birkaç saniyede bir yansır (arka sekmede seyrek)
    (async () => {
      try { await yukle(); } catch (err) { UI.toast(err.message, 'error'); return; }
      while (sayim.durum === 'acik' && kutu.isConnected) {
        await SayfaIsleri.yoklamaBekle(5000, 30000);
        if (!kutu.isConnected) return;
        try { await yukle(); } catch { /* Bir sonraki turda yeniden denenir. */ }
      }
    })();
  }

  async function sayimiAc(container, id) {
    const kaydetZamanlayicilari = new Map();
    const s = await Api.get(`/api/sayimlar/${id}?limit=100`);
    const acik = s.durum === 'acik';
    container.innerHTML = `
      <div class="toolbar">
        <button class="secondary" id="sayim-geri">← Sayımlar</button>
        <h3 style="margin:0">Sayım #${s.id} ${DURUM[s.durum]}</h3>
        <span class="form-ipucu" style="margin:0">${kapsamMetni(s.kapsam)} · ${UI.tarih(s.baslangic)}</span>
        <div class="spacer"></div>
        ${acik ? '<button class="danger secondary" id="sayim-iptal">İptal Et</button><button id="sayim-tamamla">Farkları Onayla ve Stoğu Güncelle</button>' : ''}
      </div>
      ${s.durum === 'tamamlandi' && s.onay_zamani ? `<p class="form-ipucu">Onaylayan: ${UI.esc(s.onaylayan_adi || '-')} · ${UI.tarih(s.onay_zamani)}</p>` : ''}
      <div class="stat-row" id="sayim-ozet"></div>
      <div class="card" id="sayim-raf" hidden></div>
      ${s.durum !== 'iptal' ? `<div class="card">
        <label for="sayim-its-dosya">${WebDil.t('İTS stok dosyasıyla karşılaştır')}</label>
        <div class="toolbar"><input type="file" id="sayim-its-dosya" accept=".csv,.txt,.tsv,text/csv,text/plain">
        <button type="button" class="secondary" id="sayim-its-karsilastir">${WebDil.t('Karşılaştır')}</button></div>
        <div id="sayim-its-sonuc"></div>
      </div>` : ''}

      ${
        acik
          ? `<div class="card">
              <div class="form-grid">
                <div><label>Barkod / Karekod Okut (her okutma +1)</label><input id="sayim-barkod" placeholder="Okutun ve Enter" autofocus /></div>
                <div><label>Listede Ara</label><input id="sayim-ara" placeholder="Ürün adı..." /></div>
              </div>
            </div>`
          : ''
      }
      <div class="card">
        <table>
          <thead><tr><th>Ürün</th><th>Barkod</th><th class="num">Sistem Stoğu</th><th class="num">Sayılan</th><th>Fark</th><th class="num">Fark Değeri</th></tr></thead>
          <tbody id="sayim-tbody"></tbody>
        </table>
        <div class="toolbar"><button class="secondary" id="sayim-once">Önceki</button><span id="sayim-sayfa" role="status"></span><button class="secondary" id="sayim-sonra">Sonraki</button></div>
      </div>
    `;

    const itsSonuc = container.querySelector('#sayim-its-sonuc');
    const itsUrl = `/api/sayimlar/${s.id}/its-karsilastir`;
    function itsSonucuCiz(veri) {
      if (!itsSonuc?.isConnected) return;
      const gruplar = { eslesen: 'Eşleşen', rafta_var: 'Rafta var, İTS’de yok', its_var: 'İTS’de var, rafta yok' };
      const esc = (v) => UI.esc(v || '—');
      itsSonuc.innerHTML = `
        <p>${WebDil.t('Karşılaştırma İTS bildirimi oluşturmaz.')}</p>
        ${veri.kapsam_disi ? `<p>${WebDil.t('Sayım kapsamı dışında kalan kutular')} ${veri.kapsam_disi}</p>` : ''}
        <p><a class="hap-link" href="${itsUrl}?format=csv">${WebDil.t('CSV indir')}</a>
          <a class="hap-link" href="#kamu-baglanti" data-its-elle>${WebDil.t('Elle bildirim formunu aç')}</a></p>
        ${Object.entries(gruplar).map(([alan, etiket]) => `<details ${alan === 'eslesen' ? '' : 'open'}>
          <summary>${WebDil.t(etiket)} · ${veri[alan].length}</summary>
          <div class="tablo-kaydir"><table><thead><tr><th>${WebDil.t('Ürün')}</th><th>GTIN</th><th>${WebDil.t('Seri no')}</th></tr></thead>
          <tbody>${veri[alan].slice(0, 100).map((k) => `<tr><td>${esc(k.ilac_adi)}</td><td>${esc(k.gtin)}</td><td>${esc(k.seri_no)}</td></tr>`).join('')}</tbody></table></div>
          ${veri[alan].length > 100 ? `<p>${WebDil.t('Tüm kutular CSV dosyasında yer alır.')}</p>` : ''}
        </details>`).join('')}`;
      itsSonuc.querySelector('[data-its-elle]').addEventListener('click', () => {
        try { sessionStorage.setItem('eczam:its-elle', '1'); } catch { /* Depolama kapali olabilir. */ }
      });
    }
    container.querySelector('#sayim-its-karsilastir')?.addEventListener('click', async (e) => {
      const dugme = e.currentTarget;
      const dosya = container.querySelector('#sayim-its-dosya').files[0];
      if (!dosya || dosya.size > 7 * 1024 * 1024) return UI.toast('En fazla 7 MB büyüklüğünde bir İTS dosyası seçin', 'error');
      dugme.disabled = true;
      try { itsSonucuCiz(await Api.post(itsUrl, { metin: await dosya.text() })); }
      catch (err) { UI.toast(err.message, 'error'); }
      finally { dugme.disabled = false; }
    });
    if (s.its_listesi_var && itsSonuc) Api.get(itsUrl).then(itsSonucuCiz).catch((err) => UI.toast(err.message, 'error'));

    const ozetCiz = () => {
      const { sayilan_urun, toplam_urun, fazla, eksik, fark_degeri } = s.ozet;
      document.getElementById('sayim-ozet').innerHTML = `
        <div class="stat-tile c-lilac"><div class="label">Sayılan Ürün</div><div class="value">${sayilan_urun} / ${toplam_urun}</div></div>
        <div class="stat-tile c-amber"><div class="label">Fazla Çıkan</div><div class="value">${fazla}</div></div>
        <div class="stat-tile c-rose"><div class="label">Eksik Çıkan</div><div class="value">${eksik}</div></div>
        <div class="stat-tile c-mint"><div class="label">Net Fark (alış)</div><div class="value">${UI.tl(fark_degeri)}</div></div>`;
    };

    const tabloCiz = () => {
      const satirlar = s.urunler;
      document.getElementById('sayim-tbody').innerHTML = satirlar.length
        ? satirlar
            .map(
              (u) => `<tr data-satir="${u.id}">
                <td>${UI.esc(u.ad)}</td>
                <td>${UI.esc(u.barkod || '-')}</td>
                <td class="num">${s.durum === 'tamamlandi' ? u.kapanis_stok : u.sistem_stok}</td>
                <td class="num">${
                  acik
                    ? `<input type="number" min="0" max="1000000" class="sayim-adet" data-ilac="${u.id}" value="${u.sayilan ?? ''}" style="width:90px" />`
                    : u.sayilan
                }</td>
                <td class="sayim-fark">${farkHucre(u)}</td>
                <td class="num sayim-deger">${u.fark ? UI.tl(u.fark * u.alis_fiyati) : '-'}</td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="6" class="empty-state">Ürün yok</td></tr>';
    };

    const satiriGuncelle = (u) => {
      // Yeni sayilan adet o anki rafi gosterir: sonraki hareket sifirdan baslar
      u.sonraki = 0;
      u.fark = u.sayilan == null ? null : u.sayilan - u.sistem_stok;
      const tr = container.querySelector(`tr[data-satir="${u.id}"]`);
      if (tr) {
        tr.querySelector('.sayim-fark').innerHTML = farkHucre(u);
        tr.querySelector('.sayim-deger').textContent = u.fark ? UI.tl(u.fark * u.alis_fiyati) : '-';
        const inp = tr.querySelector('.sayim-adet');
        if (inp && document.activeElement !== inp) inp.value = u.sayilan ?? '';
      }
    };

    ozetCiz();
    tabloCiz();
    rafIzle(container, s);

    const tbody = container.querySelector('#sayim-tbody');
    const geri = container.querySelector('#sayim-once');
    const ileri = container.querySelector('#sayim-sonra');
    const sayfa = container.querySelector('#sayim-sayfa');
    const ara = container.querySelector('#sayim-ara');
    let offset = 0;
    let istek = 0;
    let aramaTimer;
    function sayfayiGoster() {
      geri.disabled = offset === 0;
      ileri.disabled = offset + 100 >= s.toplam;
      sayfa.textContent = s.toplam ? `${offset + 1}–${Math.min(offset + 100, s.toplam)} / ${s.toplam}` : '0 ürün';
    }
    async function yukle(yeniOffset) {
      const numara = ++istek;
      const query = new URLSearchParams({ limit: '100', offset: String(yeniOffset), q: ara?.value || '' });
      try {
        const veri = await Api.get(`/api/sayimlar/${s.id}?` + query);
        if (numara !== istek || !tbody.isConnected) return;
        Object.assign(s, veri);
        offset = yeniOffset;
        tabloCiz();
        ozetCiz();
        sayfayiGoster();
      } catch (err) { UI.toast(err.message, 'error'); }
    }
    async function ozetiYenile() {
      const { ozet } = await SayfaIsleri.istek(container, () => Api.get(`/api/sayimlar/${s.id}?limit=1`));
      if (!tbody.isConnected) return;
      s.ozet = ozet;
      ozetCiz();
    }
    geri.onclick = () => yukle(offset - 100);
    ileri.onclick = () => yukle(offset + 100);
    sayfayiGoster();

    document.getElementById('sayim-geri').addEventListener('click', () => rotayiRenderEt());
    if (!acik) return;
    ara.oninput = () => {
      clearTimeout(aramaTimer);
      aramaTimer = setTimeout(() => yukle(0), 180);
    };
    tbody.addEventListener('input', (e) => {
      if (!e.target.classList.contains('sayim-adet')) return;
      const ilacId = Number(e.target.dataset.ilac);
      const u = s.urunler.find((x) => x.id === ilacId);
      const deger = e.target.value === '' ? null : Number(e.target.value);
      kaydetZamanlayicilari.get(ilacId)?.();
      SayfaIsleri.izle(container, async () => {
        const kaydet = await new Promise((resolve) => {
          const zaman = setTimeout(() => {
            kaydetZamanlayicilari.delete(ilacId);
            resolve(true);
          }, 300);
          kaydetZamanlayicilari.set(ilacId, () => {
            clearTimeout(zaman);
            resolve(false);
          });
        });
        if (!kaydet) return false;
        const r = await SayfaIsleri.istek(container, () => Api.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: ilacId, sayilan: deger }));
        u.sayilan = r.sayilan;
        if (tbody.isConnected) satiriGuncelle(u);
        await ozetiYenile();
      }).catch((err) => UI.toast(err.message, 'error'));
    });

    document.getElementById('sayim-barkod').addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const kod = e.target.value.trim();
      e.target.value = '';
      if (!kod) return;
      try {
        await import('/mobil/gs1.js');
        if (globalThis.EczamGS1.karekodMu(kod)) {
          const r = await Api.put(`/api/sayimlar/${s.id}/karekod`, { karekodlar: [kod] });
          const k = r.sonuclar[0];
          const satir = s.urunler.find((x) => x.id === k.ilac_id);
          if (satir && tbody.isConnected) {
            satir.sayilan = k.sayilan;
            satiriGuncelle(satir);
          }
          await ozetiYenile();
          if (s.its_listesi_var || itsSonuc?.querySelector('a')) itsSonucuCiz(await Api.get(itsUrl));
          UI.toast(k.zaten_sayildi ? 'Bu kutu zaten sayıldı' : `${k.ilac_adi}: ${k.sayilan}`, k.zaten_sayildi ? '' : 'success');
          return;
        }
        const { satirlar: [urun] } = await Api.get('/api/ilaclar/ara?limit=1&barkod=' + encodeURIComponent(kod));
        if (!urun) {
          UI.toast(`Bu barkod sayım listesinde yok: ${kod}`, 'error');
          return;
        }
        const r = await Api.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: urun.id, sayilan: 1, arti: true });
        const satir = s.urunler.find((x) => x.id === urun.id);
        if (satir && tbody.isConnected) {
          satir.sayilan = r.sayilan;
          satiriGuncelle(satir);
        }
        await ozetiYenile();
        UI.toast(`${urun.ad}: ${r.sayilan}`, 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });

    document.getElementById('sayim-tamamla').addEventListener('click', async () => {
      const { sayilan_urun, fazla, eksik } = s.ozet;
      const mesaj = WebDil.t('{sayilan} ürün sayıldı, {fark} üründe fark var. Stoklar sayılan adetlere göre düzeltilecek (sayımdan sonraki satış ve girişler hesaba katılır) ve her fark "sayım farkı" hareketi olarak kaydedilecek. Onaylıyor musunuz?', {
        sayilan: sayilan_urun, fark: fazla + eksik
      });
      try {
        const son = await Api.get(`/api/sayimlar/${s.id}?limit=1`);
        const skt = son.skt_inceleme === true;
        const uyari = skt ? WebDil.t('SKT uyarılarını ve kullanılabilir adetleri kontrol ederek stok farklarını onaylayın.') + ' ' : '';
        if (!(await UI.onay(uyari + mesaj, { tehlikeli: true }))) return;
        await Api.post(`/api/sayimlar/${s.id}/tamamla`, { skt_incelendi: skt, surum: son.surum });
        UI.toast('Sayım onaylandı, stoklar düzeltildi', 'success');
        sayimiAc(container, s.id);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });
    document.getElementById('sayim-iptal').addEventListener('click', async () => {
      if (!(await UI.onay('Sayım iptal edilsin mi? Stoklara dokunulmaz.'))) return;
      await Api.post(`/api/sayimlar/${s.id}/iptal`, {});
      rotayiRenderEt();
    });
  }

  const view = {
    async render(container) {
      const [sayimlar, kategoriler] = await Promise.all([Api.get('/api/sayimlar'), Api.get('/api/ilaclar/filtreler')]);
      const acik = sayimlar.find((s) => s.durum === 'acik');
      container.innerHTML = `
        <div class="card">
          <h3>Yeni Sayım</h3>
          ${
            acik
              ? `<p>Açık bir sayım var (#${acik.id}). <button class="secondary" data-ac="${acik.id}">Devam Et</button></p>`
              : `<form id="sayim-form" class="form-grid">
                  <div>
                    <label>Kapsam</label>
                    <select name="kapsam">
                      <option value="">Tüm ürünler</option>
                      <optgroup label="Ürün tipi">
                        ${Object.entries(UI.URUN_TIPLERI).map(([v, l]) => `<option value="tip:${v}">${l}</option>`).join('')}
                      </optgroup>
                      <optgroup label="Kategori">
                        ${kategoriler.map((k) => `<option value="kat:${UI.esc(k)}">${UI.esc(k)}</option>`).join('')}
                      </optgroup>
                    </select>
                  </div>
                  <div><label>${WebDil.t('Sayım türü')}</label><select name="tur"><option value="adet">${WebDil.t('Adet')}</option><option value="karekod">${WebDil.t('Seri numaralı sayım')}</option></select></div>
                  <div><label>Açıklama</label><input name="aciklama"  placeholder="örn. Yıl sonu sayımı" /></div>
                  <div><button type="submit">Sayımı Başlat</button></div>
                </form>`
          }
          <p class="form-ipucu">Sayım tamamlanınca yalnızca sayılan ürünlerin stoğu düzeltilir. Fazlalar "sayım" partisi olarak girer, eksikler SKT'si en yakın partiden düşer.</p>
        </div>
        <div class="card">
          <h3>Geçmiş Sayımlar</h3>
          <table>
            <thead><tr><th>No</th><th>Başlangıç</th><th>Durum</th><th>Kapsam</th><th class="num">Sayılan</th><th class="num">Farklı</th><th class="num">Fark Değeri</th><th>Sayan</th><th></th></tr></thead>
            <tbody>${
              sayimlar.length
                ? sayimlar
                    .map(
                      (s) => `<tr>
                        <td>#${s.id}</td>
                        <td>${UI.tarih(s.baslangic)}</td>
                        <td>${DURUM[s.durum]}</td>
                        <td>${kapsamMetni(s.kapsam ? JSON.parse(s.kapsam) : null)}</td>
                        <td class="num">${s.sayilan_urun}</td>
                        <td class="num">${s.durum === 'tamamlandi' ? s.farkli_urun : '-'}</td>
                        <td class="num">${s.durum === 'tamamlandi' ? UI.tl(s.fark_degeri) : '-'}</td>
                        <td>${UI.esc(s.kullanici_adi || '-')}</td>
                        <td class="actions-col"><button class="secondary" data-ac="${s.id}">${s.durum === 'acik' ? 'Devam Et' : 'Görüntüle'}</button></td>
                      </tr>`
                    )
                    .join('')
                : '<tr><td colspan="9" class="empty-state">Henüz sayım yapılmadı</td></tr>'
            }</tbody>
          </table>
        </div>
      `;

      const form = document.getElementById('sayim-form');
      if (form) {
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const kapsam = form.kapsam.value;
          const govde = { aciklama: form.aciklama.value || null, tur: form.tur.value };
          if (kapsam.startsWith('tip:')) govde.urun_tipi = kapsam.slice(4);
          if (kapsam.startsWith('kat:')) govde.kategori = kapsam.slice(4);
          try {
            const s = await Api.post('/api/sayimlar', govde);
            sayimiAc(container, s.id);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      }
      container.querySelectorAll('button[data-ac]').forEach((b) =>
        b.addEventListener('click', () => sayimiAc(container, Number(b.dataset.ac)))
      );
    }
  };

  Views.sayim = view;
})();
