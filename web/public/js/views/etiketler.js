(function () {
  const BOYUTLAR = {
    kucuk: { ad: 'Küçük (5 sütun)', sutun: 5 },
    orta: { ad: 'Orta (4 sütun)', sutun: 4 },
    buyuk: { ad: 'Büyük (3 sütun)', sutun: 3 }
  };

  const RAF_ETIKETI_YOLU = '/api/raf-sayim/etiketler';
  const RAF_ETIKETI_SINIRI = 100;

  async function rafEtiketleriCiz(container, yazma) {
    const etiketler = new Map((await Api.get(RAF_ETIKETI_YOLU)).map((r) => [r.id, r]));
    if (!container.isConnected) return;
    const secilenler = new Set();
    container.innerHTML = `
      <div class="toolbar no-print"><a href="#etiketler">Fiyat ve SKT etiketleri</a></div>
      <div class="etiket-duzen">
        <section class="card etiket-panel no-print">
          <h3>Akıllı raf etiketleri</h3>
          ${yazma ? `<form id="are-ekle">
            <label for="are-adlar">Raf veya bölüm adları</label>
            <textarea id="are-adlar" rows="4" maxlength="8100" required aria-describedby="are-ipucu"></textarea>
            <p class="form-ipucu" id="are-ipucu">Her satıra bir ad girin. Tek seferde en fazla 100 etiket oluşturabilirsiniz.</p>
            <button type="submit">Oluştur</button>
          </form>
          <form id="are-duzenle" hidden>
            <label for="are-ad">Raf veya bölüm adı</label>
            <input id="are-ad" maxlength="80" required />
            <button type="submit">Kaydet</button>
            <button type="button" class="secondary" id="are-vazgec">Vazgeç</button>
          </form>` : ''}
          <div class="tablo-kaydir">
            <table>
              <thead><tr><th scope="col">Seç</th><th scope="col">Raf veya bölüm</th>${yazma ? '<th scope="col">İşlem</th>' : ''}</tr></thead>
              <tbody id="are-liste"></tbody>
            </table>
          </div>
        </section>
        <section class="card">
          <div class="toolbar no-print">
            <label for="are-boyut">Etiket boyutu</label>
            <select id="are-boyut" data-sayfa-gecisi style="width:auto">${Object.entries(BOYUTLAR).map(([v, b]) => `<option value="${v}" ${v === 'orta' ? 'selected' : ''}>${b.ad}</option>`).join('')}</select>
            <span class="form-ipucu" id="are-sayac" role="status"></span>
            <a class="dugme secondary" id="are-pdf" hidden>PDF indir</a>
            <button type="button" id="are-yazdir" disabled>Yazdır</button>
          </div>
          <div class="etiket-sayfa" id="etiket-sayfa"></div>
        </section>
      </div>`;
    const alan = (id) => container.querySelector('#' + id);
    const liste = alan('are-liste');
    const sayfa = alan('etiket-sayfa');
    const boyut = alan('are-boyut');
    const pdf = alan('are-pdf');
    const yazdir = alan('are-yazdir');
    const listeCiz = () => {
      const sirali = [...etiketler.values()].sort((a, b) => a.ad.localeCompare(b.ad, 'tr-TR', { numeric: true }));
      liste.innerHTML = sirali.length ? sirali.map(({ id, ad }) => `<tr>
        <td><input type="checkbox" value="${id}" data-sayfa-gecisi aria-label="${UI.esc(ad)} etiketini seç" style="width:auto" ${secilenler.has(id) ? 'checked' : ''} /></td>
        <th scope="row">${UI.esc(ad)}</th>
        ${yazma ? `<td><button type="button" class="secondary" data-raf-duzenle="${id}" aria-label="${UI.esc(ad)} etiketini düzenle">Düzenle</button></td>` : ''}
      </tr>`).join('') : `<tr><td colspan="${yazma ? 3 : 2}" class="empty-state">Raf etiketi yok</td></tr>`;
    };
    const onizle = () => {
      const sutun = BOYUTLAR[boyut.value].sutun;
      sayfa.style.setProperty('--etiket-sutun', sutun);
      sayfa.innerHTML = [...secilenler].map((id) => `<div class="raf-etiket akilli-raf-etiketi">
        <img src="${RAF_ETIKETI_YOLU}/${id}/gorsel" width="104" height="104" alt="Raf karekodu" />
        <div class="raf-ad">${UI.esc(etiketler.get(id).ad)}</div>
      </div>`).join('') || '<p class="empty-state">Önizlemek için etiket seçin</p>';
      alan('are-sayac').textContent = `${secilenler.size} etiket`;
      yazdir.disabled = pdf.hidden = !secilenler.size;
      const sorgu = new URLSearchParams({ sutun });
      for (const id of secilenler) sorgu.append('id', id);
      pdf.href = RAF_ETIKETI_YOLU + '/pdf?' + sorgu;
    };
    liste.onchange = (e) => {
      const id = e.target.value;
      if (!etiketler.has(id)) return;
      if (e.target.checked) {
        if (secilenler.size >= RAF_ETIKETI_SINIRI) {
          e.target.checked = false;
          UI.toast('Bir seferde en fazla 100 etiket seçebilirsiniz.', 'error');
          return;
        }
        secilenler.add(id);
      } else secilenler.delete(id);
      onizle();
    };
    boyut.onchange = onizle;
    yazdir.onclick = async () => {
      const gorseller = [...sayfa.querySelectorAll('img')];
      try {
        await Promise.all(gorseller.map((gorsel) => gorsel.decode()));
        if (sayfa.isConnected && gorseller.every((gorsel) => gorsel.isConnected)) window.print();
      } catch {
        if (sayfa.isConnected) UI.toast('Karekod görselleri yüklenemedi.', 'error');
      }
    };
    if (yazma) {
      const ekle = alan('are-ekle');
      const duzenle = alan('are-duzenle');
      const kaydet = async (form, islem) => {
        const dugme = form.querySelector('button[type="submit"]');
        if (dugme.disabled) return;
        dugme.disabled = true;
        try { await islem(); }
        catch (err) { if (container.isConnected) UI.toast(err.message, 'error'); }
        finally { dugme.disabled = false; }
      };
      ekle.onsubmit = UI.kilitli((e) => {
        e.preventDefault();
        return kaydet(ekle, async () => {
          const adlar = alan('are-adlar').value.split(/\r?\n/).map((ad) => ad.trim()).filter(Boolean);
          const yeni = await Api.post(RAF_ETIKETI_YOLU, { adlar });
          for (const raf of yeni) {
            etiketler.set(raf.id, raf);
            if (secilenler.size < RAF_ETIKETI_SINIRI) secilenler.add(raf.id);
          }
          ekle.reset();
          listeCiz();
          onizle();
        });
      });
      const duzenleKapat = () => { duzenle.reset(); duzenle.hidden = true; ekle.hidden = false; };
      liste.onclick = (e) => {
        const dugme = e.target.closest('[data-raf-duzenle]');
        if (!dugme || duzenle.querySelector('button[type="submit"]').disabled) return;
        const raf = etiketler.get(dugme.dataset.rafDuzenle);
        duzenle.dataset.id = raf.id;
        alan('are-ad').value = raf.ad;
        ekle.hidden = true;
        duzenle.hidden = false;
        alan('are-ad').focus();
      };
      alan('are-vazgec').onclick = duzenleKapat;
      duzenle.onsubmit = UI.kilitli((e) => {
        e.preventDefault();
        return kaydet(duzenle, async () => {
          const raf = await Api.put(RAF_ETIKETI_YOLU + '/' + duzenle.dataset.id, { ad: alan('are-ad').value });
          etiketler.set(raf.id, raf);
          duzenleKapat();
          listeCiz();
          onizle();
        });
      });
    }
    listeCiz();
    onizle();
  }

  function etiketHtml(ilac) {
    const [lira, kurus] = Number(ilac.satis_fiyati).toFixed(2).split('.');
    return `<div class="raf-etiket">
      <div class="raf-ad">${UI.esc(ilac.ad)}</div>
      <div class="raf-fiyat"><span class="raf-lira">${Number(lira).toLocaleString('tr-TR')}</span><span class="raf-kurus">,${kurus} TL</span></div>
      ${ilac.barkod ? `<div class="raf-barkod">${Barkod.svg(ilac.barkod, { yukseklik: 34 })}<div class="raf-barkod-no">${UI.esc(ilac.barkod)}</div></div>` : ''}
      <div class="raf-alt">${UI.esc(ilac.uretici || '')}${ilac.receteli ? ' · Reçeteli' : ''}${ilac.skt ? `SKT yakın · ${UI.tarih(ilac.skt)}<br>Kampanya sonu: ${UI.tarih(ilac.bitis)}` : ''}</div>
    </div>`;
  }

  // SKT (miad) etiketi: karekodsuz urunlerin kutusuna son kullanma tarihi (ay/yil) ve parti no
  function sktEtiketHtml(ilac, skt, parti) {
    const [yil, ay] = (skt || '').split('-');
    return `<div class="raf-etiket skt-etiket">
      <div class="raf-ad">${UI.esc(ilac.ad)}</div>
      <div class="raf-fiyat"><span class="raf-kurus">SKT </span><span class="raf-lira">${ay && yil ? `${ay}/${yil}` : '__/____'}</span></div>
      ${ilac.barkod ? `<div class="raf-barkod">${Barkod.svg(ilac.barkod, { yukseklik: 28 })}<div class="raf-barkod-no">${UI.esc(ilac.barkod)}</div></div>` : ''}
      <div class="raf-alt">${parti ? `Parti: ${UI.esc(parti)}` : ''}</div>
    </div>`;
  }

  const view = {
    async render(container, ctx) {
      let ilaclar = [];
      const seciliUrunler = new Map();
      const secim = new Map(); // ilac_id -> adet
      const kampanyaId = new URLSearchParams(location.search).get('skt-etiketi');
      if (/^\d+$/.test(kampanyaId || '')) {
        const ilac = await Api.get(`/api/kampanyalar/${kampanyaId}/raf-etiketi`);
        container.innerHTML = `<div class="card">
          <div class="toolbar no-print"><a href="/#etiketler">Tüm raf etiketleri</a><div class="spacer"></div>
            <button id="et-skt-yazdir">Yazdır</button>
          </div>
          <div id="etiket-sayfa" class="etiket-sayfa boyut-orta" style="--etiket-sutun:4">${etiketHtml(ilac)}</div>
        </div>`;
        container.querySelector('#et-skt-yazdir').addEventListener('click', () => window.print());
        return;
      }
      const yazma = ctx && ['admin', 'eczaci'].includes(ctx.user.rol);
      if (ctx?.sorgu?.get('tur') === 'raf') return rafEtiketleriCiz(container, yazma);
      container.innerHTML = `
        <div class="toolbar no-print" id="et-akilli-raf" hidden><a class="dugme secondary" href="#etiketler?tur=raf">Akıllı raf etiketleri</a></div>
        ${yazma ? `<div class="card no-print" id="fl-kart" style="margin-bottom:14px">
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
            <b>Fiyat listesi</b>
            <label class="dugme secondary"><input type="file" id="fl-dosya" accept=".xlsx,.csv,.txt" hidden disabled />Excel / CSV yükle</label>
            <label style="font-weight:400;margin:0"><input type="checkbox" id="fl-otomatik" style="width:auto" /> Satış fiyatlarına hemen uygula</label>
            <span class="form-ipucu" style="margin:0">Depo, firma ya da TİTCK listesi: barkod + PSF (DSF, KF de olabilir) sütunları yeterli.</span>
          </div>
          <div id="fl-geri"></div>
          <div id="fl-farklar" style="margin-top:10px"></div>
          <div id="fl-ileri" style="margin-top:10px"></div>
        </div>` : ''}
        <div class="etiket-duzen">
          <div class="card etiket-panel">
            <h3>Ürün Seçimi</h3>
            <div class="form-grid">
              <div><input id="et-ara" aria-label="Ürün ara" placeholder="Ürün adı veya barkod..." /></div>
              <div><select id="et-tip" aria-label="Ürün tipi"><option value="">Tüm tipler</option>${Object.entries(UI.URUN_TIPLERI).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
            </div>
            <label><input type="checkbox" id="et-degisen" style="width:auto" /> Yalnızca son
              <select id="et-gun" aria-label="Gün sayısı" style="width:auto;display:inline-block"><option value="1">1</option><option value="7" selected>7</option><option value="30">30</option></select>
              günde fiyatı değişenler</label>
            <div style="margin:8px 0"><button class="secondary" id="et-hepsi">Sayfadakilerin hepsini seç</button> <button class="secondary" id="et-temizle">Seçimi temizle</button></div>
            <div class="tablo-kaydir" style="max-height:55vh;overflow-y:auto">
              <table><thead><tr><th></th><th>Ürün</th><th class="num">Fiyat</th><th class="num">Adet</th></tr></thead><tbody id="et-tbody"></tbody></table>
            </div>
            <div class="toolbar"><button id="et-once" class="secondary">Önceki</button><span role="status" id="et-sayfa"></span><button id="et-sonra" class="secondary">Sonraki</button></div>
          </div>
          <div class="card">
            <div class="toolbar" style="margin:0 0 10px">
              <select id="et-tur" aria-label="Etiket türü" style="max-width:200px"><option value="fiyat">Fiyat etiketi</option><option value="skt">SKT (miad) etiketi</option></select>
              <span id="et-skt-alanlari" style="display:none"><input id="et-skt" type="month" aria-label="Son kullanma tarihi (ay/yıl)" style="width:auto" /><input id="et-parti" aria-label="Parti no" placeholder="Parti no (isteğe bağlı)" maxlength="30" style="max-width:170px" /></span>
              <select id="et-boyut" aria-label="Etiket boyutu" style="max-width:200px">${Object.entries(BOYUTLAR).map(([v, b]) => `<option value="${v}" ${v === 'orta' ? 'selected' : ''}>${b.ad}</option>`).join('')}</select>
              <span id="et-sayac" class="form-ipucu" style="margin:0"></span>
              <div class="spacer"></div>
              <button id="et-yazdir">Yazdır</button>
            </div>
            <div id="etiket-sayfa"></div>
            <p class="form-ipucu">SKT etiketi karekodu olmayan ürünlerin kutusuna son kullanma tarihini yazmak içindir; ayı seçip ürünleri işaretleyin.</p>
            <p class="form-ipucu">A4 kâğıda basılır. Geçerli EAN-13 barkodlar EAN-13, diğerleri Code 128 olarak çizilir; ikisini de barkod okuyucular okur.</p>
          </div>
        </div>
      `;
      function onizlemeCiz() {
        const boyut = container.querySelector('#et-boyut').value;
        const tur = container.querySelector('#et-tur').value;
        const skt = container.querySelector('#et-skt').value;
        const parti = container.querySelector('#et-parti').value.trim();
        container.querySelector('#et-skt-alanlari').style.display = tur === 'skt' ? 'contents' : 'none';
        const etiketler = [];
        for (const [id, adet] of secim) {
          const ilac = seciliUrunler.get(id);
          if (!ilac) continue;
          for (let i = 0; i < adet; i++) etiketler.push(tur === 'skt' ? sktEtiketHtml(ilac, skt, parti) : etiketHtml(ilac));
        }
        const sayfa = container.querySelector('#etiket-sayfa');
        sayfa.className = `etiket-sayfa boyut-${boyut}`;
        sayfa.style.setProperty('--etiket-sutun', BOYUTLAR[boyut].sutun);
        sayfa.innerHTML = etiketler.length ? etiketler.join('') : '<div class="empty-state">Etiket basılacak ürün seçin</div>';
        container.querySelector('#et-sayac').textContent = `${etiketler.length} etiket`;
      }

      function listeCiz() {
        const liste = ilaclar;
        container.querySelector('#et-tbody').innerHTML = liste.length
          ? liste
              .map(
                (i) => `<tr>
                  <td><input type="checkbox" class="et-sec" data-id="${i.id}" aria-label="${UI.esc(i.ad)}: etiket bas" style="width:auto" ${secim.has(i.id) ? 'checked' : ''} /></td>
                  <td>${UI.esc(i.ad)} ${i.fiyat_degisti ? '<span class="badge warn">Fiyat değişti</span>' : ''}</td>
                  <td class="num">${UI.tl(i.satis_fiyati)}</td>
                  <td class="num"><input type="number" min="1" max="99" class="et-adet" data-id="${i.id}" aria-label="${UI.esc(i.ad)}: etiket adedi" value="${secim.get(i.id) || 1}" style="width:64px" /></td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="4" class="empty-state">Ürün yok</td></tr>';
      }

      const rafBaglantisi = container.querySelector('#et-akilli-raf');
      Api.get(RAF_ETIKETI_YOLU + '/durum').then(() => { rafBaglantisi.hidden = false; }).catch(() => {});

      let offset = 0;
      let istek = 0;
      const yukle = async (sayfa = 0) => {
        const numara = ++istek;
        const gun = container.querySelector('#et-gun').value;
        const params = new URLSearchParams({
          q: container.querySelector('#et-ara').value, urun_tipi: container.querySelector('#et-tip').value,
          fiyat_gun: gun, limit: '100', offset: String(sayfa)
        });
        if (container.querySelector('#et-degisen').checked) params.set('degisen_gun', gun);
        try {
          const { satirlar, toplam } = await Api.get('/api/ilaclar/ara?' + params);
          if (numara !== istek || !container.querySelector('#et-tbody')) return;
          offset = sayfa;
          ilaclar = satirlar;
          container.querySelector('#et-once').disabled = offset === 0;
          container.querySelector('#et-sonra').disabled = offset + 100 >= toplam;
          container.querySelector('#et-sayfa').textContent = toplam ? `${offset + 1}–${Math.min(offset + 100, toplam)} / ${toplam}` : '0 ürün';
          listeCiz();
        } catch (err) { UI.toast(err.message, 'error'); }
      };
      let zaman;
      container.querySelector('#et-ara').oninput = () => {
        clearTimeout(zaman);
        zaman = setTimeout(() => yukle(), 200);
      };
      for (const id of ['et-tip', 'et-degisen', 'et-gun']) container.querySelector('#' + id).onchange = () => yukle();
      container.querySelector('#et-once').onclick = () => yukle(offset - 100);
      container.querySelector('#et-sonra').onclick = () => yukle(offset + 100);
      onizlemeCiz();
      let asistanKuyruguVar = false;
      const kuyrukYukle = async () => {
        try {
          const kuyruk = await Api.get('/api/asistan/etiket-kuyrugu');
          const idler = Object.keys(kuyruk);
          asistanKuyruguVar = idler.length > 0;
          if (!asistanKuyruguVar) return;
          const { satirlar } = await Api.get('/api/ilaclar/ara?' + new URLSearchParams({ idler: idler.join(',') }));
          if (!container.querySelector('#et-tbody')) return;
          for (const ilac of satirlar) {
            secim.set(ilac.id, kuyruk[ilac.id]);
            seciliUrunler.set(ilac.id, ilac);
          }
          listeCiz();
          onizlemeCiz();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      };
      container.querySelector('#et-tbody').addEventListener('eczam:etiket-kuyrugu', kuyrukYukle);
      container.querySelector('#et-boyut').addEventListener('change', onizlemeCiz);
      for (const id of ['et-tur', 'et-skt', 'et-parti']) container.querySelector('#' + id).addEventListener('input', onizlemeCiz);
      container.querySelector('#et-tbody').addEventListener('change', (e) => {
        const id = Number(e.target.dataset.id);
        // Kutuda yazan adet basılan adettir
        if (e.target.classList.contains('et-adet')) e.target.value = Math.min(99, Math.max(1, Math.trunc(Number(e.target.value)) || 1));
        if (e.target.classList.contains('et-sec')) {
          if (e.target.checked) {
            secim.set(id, Number(container.querySelector(`.et-adet[data-id="${id}"]`).value) || 1);
            seciliUrunler.set(id, ilaclar.find(i => i.id === id));
          } else {
            secim.delete(id);
            seciliUrunler.delete(id);
          }
        } else if (e.target.classList.contains('et-adet') && secim.has(id)) {
          secim.set(id, Number(e.target.value));
        }
        onizlemeCiz();
      });
      container.querySelector('#et-hepsi').addEventListener('click', () => {
        container.querySelectorAll('.et-sec').forEach((cb) => {
          cb.checked = true;
          const id = Number(cb.dataset.id);
          if (!secim.has(id)) secim.set(id, 1);
          seciliUrunler.set(id, ilaclar.find(i => i.id === id));
        });
        onizlemeCiz();
      });
      container.querySelector('#et-temizle').addEventListener('click', UI.kilitli(async () => {
        if (asistanKuyruguVar) {
          try {
            await Api.del('/api/asistan/etiket-kuyrugu');
            asistanKuyruguVar = false;
          } catch (err) {
            UI.toast(err.message, 'error');
            return;
          }
        }
        secim.clear();
        seciliUrunler.clear();
        listeCiz();
        onizlemeCiz();
      }));
      // Fiyat listesi: PSF'si satis fiyatindan farkli urunler → uygula → etiket secimine ekle
      let farkIstegi = 0;
      const farklariCiz = async (offset = 0) => {
        const istekNo = ++farkIstegi;
        const hedef = container.querySelector('#fl-farklar');
        if (!hedef) return;
        const farklar = await Api.get('/api/fiyat-listesi/farklar?limit=100&offset=' + offset);
        if (istekNo !== farkIstegi) return;
        hedef.innerHTML = farklar.length
          ? `<p style="margin:0 0 6px">Bu sayfada liste fiyatı farklı <b>${farklar.length} ürün</b>.</p>
            <div class="tablo-kaydir" style="max-height:40vh;overflow-y:auto"><table><thead><tr><th><input type="checkbox" id="fl-hepsi" aria-label="Tümünü seç" checked style="width:auto" /></th><th>Ürün</th><th class="num">Satış</th><th class="num">Liste (PSF)</th><th class="num">Fark</th><th>Liste tarihi</th></tr></thead><tbody>
            ${farklar.map((f) => `<tr><td><input type="checkbox" class="fl-sec" value="${f.id}" aria-label="${UI.esc(f.ad)}: fiyatı uygula" checked style="width:auto" /></td><td>${UI.esc(f.ad)}</td><td class="num">${UI.tl(f.satis_fiyati)}</td><td class="num"><b>${UI.tl(f.liste_psf)}</b></td>
              <td class="num"><span class="badge ${f.fark > 0 ? 'warn' : 'ok'}">${f.fark > 0 ? '+' : ''}${UI.tl(f.fark)}${f.yuzde != null ? ` (%${f.yuzde.toLocaleString('tr-TR')})` : ''}</span></td><td>${UI.tarih(f.tarih)}</td></tr>`).join('')}
            </tbody></table></div>
            <div class="toolbar" style="margin-top:8px;flex-wrap:wrap;gap:8px"><button id="fl-uygula">Seçilenleri satış fiyatına uygula ve etiketlerini seç</button>
              <span class="form-ipucu">ya da zam/indirim gününde:</span><input type="date" id="fl-tarih" aria-label="Uygulama tarihi" style="width:auto" /><button class="secondary" id="fl-planla">O gün uygula</button></div>`
          : '<p class="form-ipucu" style="margin:0">Satış fiyatları yüklenen liste ile uyumlu.</p>';
        hedef.insertAdjacentHTML('beforeend', `<div class="toolbar"><button class="secondary" id="fl-once" ${offset ? '' : 'disabled'}>Önceki</button><button class="secondary" id="fl-sonra" ${farklar.length === 100 ? '' : 'disabled'}>Sonraki</button></div>`);
        const ac = (sayfa) => farklariCiz(sayfa).catch(err => UI.toast(err.message, 'error'));
        hedef.querySelector('#fl-once').onclick = () => ac(offset - 100);
        hedef.querySelector('#fl-sonra').onclick = () => ac(offset + 100);
      };
      // Ileri tarihli fiyatlar: belirtilen gun satis fiyatina kendiliginden gecer
      const ileriCiz = async () => {
        const hedef = container.querySelector('#fl-ileri');
        if (!hedef) return;
        const liste = await Api.get('/api/fiyat-listesi/ileri');
        if (!hedef.isConnected) return;
        hedef.innerHTML = liste.length
          ? `<h4 style="margin:6px 0">İleri tarihli fiyatlar (${liste.length})</h4>
            <div class="tablo-kaydir" style="max-height:30vh;overflow-y:auto"><table><thead><tr><th>Tarih</th><th>Ürün</th><th class="num">Şimdi</th><th class="num">O gün</th><th class="num">Fark</th><th></th></tr></thead><tbody>
            ${liste.map((f) => `<tr><td>${UI.tarih(f.gecerlilik_tarihi)}</td><td>${UI.esc(f.ad)}</td><td class="num">${UI.tl(f.mevcut_fiyat)}</td><td class="num"><b>${UI.tl(f.yeni_fiyat)}</b></td>
              <td class="num"><span class="badge ${f.fark > 0 ? 'warn' : 'ok'}">${f.fark > 0 ? '+' : ''}${UI.tl(f.fark)}${f.yuzde != null ? ` (%${f.yuzde.toLocaleString('tr-TR')})` : ''}</span></td>
              <td class="actions-col"><button type="button" class="secondary" data-ileri-iptal="${f.id}">İptal</button></td></tr>`).join('')}
            </tbody></table></div>
            <p class="form-ipucu" style="margin:4px 0 0">Fiyatlar o günün ilk saatinde kendiliğinden değişir. Etiketleri o sabah "değişen fiyatlar" seçeneğiyle yazdırabilirsiniz.</p>`
          : '';
        hedef.querySelectorAll('[data-ileri-iptal]').forEach((b) =>
          b.addEventListener('click', UI.kilitli(async () => {
            try {
              await Api.del('/api/fiyat-listesi/ileri/' + b.dataset.ileriIptal);
              await ileriCiz();
            } catch (err) {
              UI.toast(err.message, 'error');
            }
          }))
        );
      };
      // Toplu degisiklik uygulanmadan once ozet gosterilir. idler null ise butun farklar. Vazgecilirse null doner.
      const zamOnayi = async (idler, tarih) => {
        const secili = idler && new Set(idler);
        const liste = (await Api.get('/api/fiyat-listesi/farklar')).filter((f) => !secili || secili.has(f.id));
        if (!liste.length) {
          UI.toast('Fiyatı değişecek ürün yok', 'error');
          await farklariCiz();
          return null;
        }
        const degisim = (f) => `${f.fark > 0 ? '+' : ''}${UI.tl(f.fark)}${f.yuzde != null ? ` (${UI.yuzde(f.yuzde)})` : ''}`;
        const sirali = [...liste].sort((a, b) => a.fark - b.fark);
        const ornekler = [...liste].sort((a, b) => Math.abs(b.fark) - Math.abs(a.fark)).slice(0, 5);
        const degerler = { n: liste.length, tarih: tarih ? UI.tarih(tarih) : '' };
        const metin = [
          tarih ? WebDil.t('{n} ürünün satış fiyatı {tarih} günü değişecek.', degerler) : WebDil.t('{n} ürünün satış fiyatı şimdi değişecek.', degerler),
          WebDil.t('En düşük değişim: {d}', { d: degisim(sirali[0]) }),
          WebDil.t('En yüksek değişim: {d}', { d: degisim(sirali[sirali.length - 1]) }),
          '',
          WebDil.t('Örnekler (en büyük değişimler):'),
          ...ornekler.map((f) => `${f.ad}: ${UI.tl(f.satis_fiyati)} → ${UI.tl(f.liste_psf)}`)
        ].join('\n');
        const evet = await UI.onay(metin, { baslik: 'Toplu fiyat değişikliği', onayMetni: 'Fiyatları değiştir' });
        return evet ? liste.map((f) => f.id) : null;
      };
      // Yalniz fiyati hala bu islemin yazdigi fiyat olan urunler eskisine doner
      const geriAlGoster = (kayitlar) => {
        const kutu = container.querySelector('#fl-geri');
        if (!kutu || !kayitlar?.length) return;
        kutu.innerHTML = `<div class="toolbar" style="margin:8px 0 0;gap:8px"><span>${UI.esc(WebDil.t('{n} ürünün fiyatı değişti.', { n: kayitlar.length }))}</span><button type="button" class="secondary" id="fl-geri-al">${WebDil.t('Geri al')}</button></div>`;
        kutu.querySelector('#fl-geri-al').addEventListener('click', UI.kilitli(async () => {
          try {
            const r = await Api.post('/api/fiyat-listesi/geri-al', { kayitlar });
            kutu.innerHTML = '';
            UI.toast(WebDil.t('{n} ürün eski fiyatına döndü', { n: r.geri_alinan.length }) + (r.atlanan ? `. ${WebDil.t('{n} ürünün fiyatı sonradan değiştiği için dokunulmadı', { n: r.atlanan })}` : ''), 'success');
            await uygulandi(r.geri_alinan);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      };
      const uygulandi = async (idler) => {
        for (let i = 0; i < idler.length; i += 100) {
          const { satirlar } = await Api.get('/api/ilaclar/ara?idler=' + idler.slice(i, i + 100).join(','));
          for (const urun of satirlar) {
            secim.set(urun.id, secim.get(urun.id) || 1);
            seciliUrunler.set(urun.id, urun);
          }
        }
        container.querySelector('#et-degisen').checked = true;
        await yukle();
        onizlemeCiz();
        await farklariCiz();
      };
      if (yazma) {
        container.querySelector('#fl-dosya').addEventListener('change', async (e) => {
          const f = e.target.files[0];
          if (!f) return;
          farkIstegi++;
          try {
            const otomatik = container.querySelector('#fl-otomatik').checked;
            const yanit = await fetch('/api/fiyat-listesi/yukle', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await f.arrayBuffer() });
            const v = await yanit.json();
            if (!yanit.ok) throw new Error(v.error || 'Yüklenemedi');
            UI.toast(`${v.satir} satır okundu, ${v.eslesen} ürün eşleşti, ${v.degisen} üründe fiyat değişti`, 'success');
            await farklariCiz();
            // "Hemen uygula" da ozet ve onaydan gecer
            const idler = otomatik && v.farklar.length ? await zamOnayi(null) : null;
            if (idler) {
              const r = await Api.post('/api/fiyat-listesi/uygula', { idler });
              UI.toast(`${r.uygulanan.length} satış fiyatı güncellendi`, 'success');
              geriAlGoster(r.kayitlar);
              await uygulandi(r.uygulanan);
            }
          } catch (err) {
            UI.toast(err.message, 'error');
          }
          e.target.value = '';
        });
        container.querySelector('#fl-farklar').addEventListener('change', (e) => {
          if (e.target.id === 'fl-hepsi') container.querySelectorAll('.fl-sec').forEach((cb) => (cb.checked = e.target.checked));
        });
        container.querySelector('#fl-farklar').addEventListener('click', UI.kilitli(async (e) => {
          if (e.target.id === 'fl-planla') {
            const idler = [...container.querySelectorAll('.fl-sec:checked')].map((cb) => Number(cb.value));
            const tarih = container.querySelector('#fl-tarih').value;
            if (!idler.length) return UI.toast('Ürün seçin', 'error');
            if (!tarih) return UI.toast('Tarih seçin', 'error');
            try {
              const onayli = await zamOnayi(idler, tarih > UI.bugun() ? tarih : null);
              if (!onayli) return;
              const r = await Api.post('/api/fiyat-listesi/planla', { idler: onayli, tarih });
              if (r.uygulanan.length) {
                geriAlGoster(r.kayitlar);
                await uygulandi(r.uygulanan);
              } else UI.toast(`${r.planlanan} ürünün fiyatı ${UI.tarih(tarih)} günü değişecek`, 'success');
              await ileriCiz();
            } catch (err) {
              UI.toast(err.message, 'error');
            }
            return;
          }
          if (e.target.id !== 'fl-uygula') return;
          const idler = [...container.querySelectorAll('.fl-sec:checked')].map((cb) => Number(cb.value));
          if (!idler.length) return UI.toast('Ürün seçin', 'error');
          try {
            const onayli = await zamOnayi(idler);
            if (!onayli) return;
            const r = await Api.post('/api/fiyat-listesi/uygula', { idler: onayli });
            UI.toast(`${r.uygulanan.length} ürünün satış fiyatı güncellendi; etiketleri seçildi`, 'success');
            geriAlGoster(r.kayitlar);
            await uygulandi(r.uygulanan);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
        container.querySelector('#fl-dosya').disabled = false;
      }

      container.querySelector('#et-yazdir').addEventListener('click', () => {
        if (!secim.size) {
          UI.toast('Önce ürün seçin', 'error');
          return;
        }
        window.print();
      });
      // Mevcut raf etiketi seçimine onaylanmış ürünleri aktar.
      if (yazma) {
        await farklariCiz();
        await ileriCiz();
      }
      await yukle();
      await kuyrukYukle();
      if (yazma && ctx?.sorgu?.get('zam') === '1') {
        const donus = document.createElement('a');
        donus.href = '#zam-gunu';
        donus.textContent = 'Zam günü hazırlığına dön';
        container.querySelector('#fl-kart').prepend(donus);
      }
      const zamEtiketleriniSec = async () => {
        const zamSecim = sessionStorage.getItem('eczam:zam-etiket');
        sessionStorage.removeItem('eczam:zam-etiket');
        if (!yazma || !zamSecim) return;
        try {
          const v = await Api.get('/api/zam-gunu/degisenler?' + zamSecim);
          for (const ilac of v.satirlar) {
            secim.set(ilac.id, 1);
            seciliUrunler.set(ilac.id, ilac);
          }
          listeCiz();
          onizlemeCiz();
          container.querySelector('#et-yazdir').focus();
        } catch (err) { UI.toast(err.message, 'error'); }
      };
      container.addEventListener('eczam:sayfa-gosterildi', zamEtiketleriniSec);
      await zamEtiketleriniSec();
    }
  };

  Views.etiketler = view;
})();
