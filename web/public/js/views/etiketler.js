(function () {
  const BOYUTLAR = {
    kucuk: { ad: 'Küçük (5 sütun)', sutun: 5 },
    orta: { ad: 'Orta (4 sütun)', sutun: 4 },
    buyuk: { ad: 'Büyük (3 sütun)', sutun: 3 }
  };

  let ilaclar = [];
  const seciliUrunler = new Map();
  const secim = new Map(); // ilac_id -> adet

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

  function onizlemeCiz() {
    const boyut = document.getElementById('et-boyut').value;
    const tur = document.getElementById('et-tur').value;
    const skt = document.getElementById('et-skt').value;
    const parti = document.getElementById('et-parti').value.trim();
    document.getElementById('et-skt-alanlari').style.display = tur === 'skt' ? 'contents' : 'none';
    const etiketler = [];
    for (const [id, adet] of secim) {
      const ilac = seciliUrunler.get(id);
      if (!ilac) continue;
      for (let i = 0; i < adet; i++) etiketler.push(tur === 'skt' ? sktEtiketHtml(ilac, skt, parti) : etiketHtml(ilac));
    }
    const sayfa = document.getElementById('etiket-sayfa');
    sayfa.className = `etiket-sayfa boyut-${boyut}`;
    sayfa.style.setProperty('--etiket-sutun', BOYUTLAR[boyut].sutun);
    sayfa.innerHTML = etiketler.length ? etiketler.join('') : '<div class="empty-state">Etiket basılacak ürün seçin</div>';
    document.getElementById('et-sayac').textContent = `${etiketler.length} etiket`;
  }

  function listeCiz() {
    const liste = ilaclar;
    document.getElementById('et-tbody').innerHTML = liste.length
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

  const view = {
    async render(container, ctx) {
      secim.clear();
      seciliUrunler.clear();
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
      container.innerHTML = `
        ${yazma ? `<div class="card no-print" id="fl-kart" style="margin-bottom:14px">
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
            <b>Fiyat listesi</b>
            <label class="dugme secondary"><input type="file" id="fl-dosya" accept=".xlsx,.csv,.txt" hidden />Excel / CSV yükle</label>
            <label style="font-weight:400;margin:0"><input type="checkbox" id="fl-otomatik" style="width:auto" /> Satış fiyatlarına hemen uygula</label>
            <span class="form-ipucu" style="margin:0">Depo, firma ya da TİTCK listesi: barkod + PSF (DSF, KF de olabilir) sütunları yeterli.</span>
          </div>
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
      await yukle();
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
      document.getElementById('et-boyut').addEventListener('change', onizlemeCiz);
      for (const id of ['et-tur', 'et-skt', 'et-parti']) document.getElementById(id).addEventListener('input', onizlemeCiz);
      document.getElementById('et-tbody').addEventListener('change', (e) => {
        const id = Number(e.target.dataset.id);
        if (e.target.classList.contains('et-sec')) {
          if (e.target.checked) {
            secim.set(id, Number(container.querySelector(`.et-adet[data-id="${id}"]`).value) || 1);
            seciliUrunler.set(id, ilaclar.find(i => i.id === id));
          } else {
            secim.delete(id);
            seciliUrunler.delete(id);
          }
        } else if (e.target.classList.contains('et-adet') && secim.has(id)) {
          secim.set(id, Math.min(99, Math.max(1, Number(e.target.value) || 1)));
        }
        onizlemeCiz();
      });
      document.getElementById('et-hepsi').addEventListener('click', () => {
        container.querySelectorAll('.et-sec').forEach((cb) => {
          cb.checked = true;
          const id = Number(cb.dataset.id);
          if (!secim.has(id)) secim.set(id, 1);
          seciliUrunler.set(id, ilaclar.find(i => i.id === id));
        });
        onizlemeCiz();
      });
      document.getElementById('et-temizle').addEventListener('click', async () => {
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
      });
      // Fiyat listesi: PSF'si satis fiyatindan farkli urunler → uygula → etiket secimine ekle
      const farklariCiz = async (offset = 0) => {
        const hedef = document.getElementById('fl-farklar');
        if (!hedef) return;
        const farklar = await Api.get('/api/fiyat-listesi/farklar?limit=100&offset=' + offset);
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
        const hedef = document.getElementById('fl-ileri');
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
          b.addEventListener('click', async () => {
            try {
              await Api.del('/api/fiyat-listesi/ileri/' + b.dataset.ileriIptal);
              await ileriCiz();
            } catch (err) {
              UI.toast(err.message, 'error');
            }
          })
        );
      };
      const uygulandi = async (idler) => {
        for (let i = 0; i < idler.length; i += 100) {
          const { satirlar } = await Api.get('/api/ilaclar/ara?idler=' + idler.slice(i, i + 100).join(','));
          for (const urun of satirlar) {
            secim.set(urun.id, secim.get(urun.id) || 1);
            seciliUrunler.set(urun.id, urun);
          }
        }
        document.getElementById('et-degisen').checked = true;
        await yukle();
        onizlemeCiz();
        await farklariCiz();
      };
      if (yazma) {
        await farklariCiz();
        await ileriCiz();
        document.getElementById('fl-dosya').addEventListener('change', async (e) => {
          const f = e.target.files[0];
          if (!f) return;
          try {
            const otomatik = document.getElementById('fl-otomatik').checked ? '?otomatik=1' : '';
            const yanit = await fetch('/api/fiyat-listesi/yukle' + otomatik, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await f.arrayBuffer() });
            const v = await yanit.json();
            if (!yanit.ok) throw new Error(v.error || 'Yüklenemedi');
            UI.toast(`${v.satir} satır okundu, ${v.eslesen} ürün eşleşti, ${v.degisen} üründe fiyat değişti${v.uygulanan.length ? `, ${v.uygulanan.length} satış fiyatı güncellendi` : ''}`, 'success');
            if (v.uygulanan.length) await uygulandi(v.uygulanan);
            else await farklariCiz();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
          e.target.value = '';
        });
        document.getElementById('fl-farklar').addEventListener('change', (e) => {
          if (e.target.id === 'fl-hepsi') container.querySelectorAll('.fl-sec').forEach((cb) => (cb.checked = e.target.checked));
        });
        document.getElementById('fl-farklar').addEventListener('click', async (e) => {
          if (e.target.id === 'fl-planla') {
            const idler = [...container.querySelectorAll('.fl-sec:checked')].map((cb) => Number(cb.value));
            const tarih = container.querySelector('#fl-tarih').value;
            if (!idler.length) return UI.toast('Ürün seçin', 'error');
            if (!tarih) return UI.toast('Tarih seçin', 'error');
            try {
              const r = await Api.post('/api/fiyat-listesi/planla', { idler, tarih });
              if (r.uygulanan.length) await uygulandi(r.uygulanan);
              else UI.toast(`${r.planlanan} ürünün fiyatı ${UI.tarih(tarih)} günü değişecek`, 'success');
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
            const r = await Api.post('/api/fiyat-listesi/uygula', { idler });
            UI.toast(`${r.uygulanan.length} ürünün satış fiyatı güncellendi; etiketleri seçildi`, 'success');
            await uygulandi(r.uygulanan);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      }

      document.getElementById('et-yazdir').addEventListener('click', () => {
        if (!secim.size) {
          UI.toast('Önce ürün seçin', 'error');
          return;
        }
        window.print();
      });
      // Mevcut raf etiketi seçimine onaylanmış ürünleri aktar.
      await kuyrukYukle();
    }
  };

  Views.etiketler = view;
})();
