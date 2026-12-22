(function () {
  let satirlar = [];
  let karsilastirma = null;
  let faturaVkn = null; // e-faturadan gelen tedarikci vergi no (kayitta tedarikciye islenir)
  let faturaId = null; // Alis Faturalari ekranindan gelen fatura (kayitta mal kabule baglanir)
  let faturaVade = null; // faturada yazan vade (cari hesaba bu vadeyle islenir)
  let faturaOdenecek = null;

  function psfHtml(u, belgeId, kalemId) {
    if (!u) return kalemId ? `<div data-psf-kalem="${UI.esc(kalemId)}"></div>` : '';
    const oran = u.degisim_yuzde === null ? 'Yüzde hesaplanamaz (eski fiyat sıfır)' : `${u.degisim_yuzde < 0 ? '−' : '+'}%${Math.abs(u.degisim_yuzde).toLocaleString('tr-TR')}`;
    return `<div class="mk-psf-uyari" data-psf-kalem="${UI.esc(kalemId || '')}" role="status"><strong>PSF değişimi</strong> · ${UI.esc(u.ad)}: Eski satış ${UI.esc(UI.tl(u.eski_fiyat))} → Fatura PSF ${UI.esc(UI.tl(u.yeni_fiyat))} (${UI.esc(oran)})
      ${belgeId && kalemId ? `<button type="button" class="secondary" data-psf-guncelle data-fatura="${UI.esc(belgeId)}" data-kalem="${UI.esc(kalemId)}" data-eski="${UI.esc(u.eski_fiyat)}" data-yeni="${UI.esc(u.yeni_fiyat)}">Katalog satış fiyatını PSF’ye güncelle</button>` : '<small>Güncellemek için faturayı Alış Faturaları ekranına kaydedin.</small>'}</div>`;
  }

  function psfBagla(alan) {
    alan.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-psf-guncelle]');
      if (!b || b.disabled) return;
      b.disabled = true;
      try {
        await Api.post('/api/mal-kabul/psf-guncelle', { fatura_id: Number(b.dataset.fatura), fatura_kalem_id: Number(b.dataset.kalem), eski_fiyat: Number(b.dataset.eski), yeni_fiyat: Number(b.dataset.yeni) });
        const uyarilar = await Api.get(`/api/mal-kabul/psf-uyarilari/${Number(b.dataset.fatura)}`);
        satirlar.forEach((s) => { s.psf_uyarisi = uyarilar.find((u) => u.fatura_kalem_id === s.fatura_kalem_id && u.ilac_id === s.ilac_id) || null; });
        alan.querySelectorAll('[data-psf-kalem]').forEach((el) => {
          const u = uyarilar.find((x) => x.fatura_kalem_id === Number(el.dataset.psfKalem));
          if (u) el.outerHTML = psfHtml(u, u.fatura_id, u.fatura_kalem_id);
          else el.textContent = 'Katalog satış fiyatı PSF ile uyumlu.';
        });
        UI.toast('Katalog satış fiyatı güncellendi, işlem geçmişine kaydedildi', 'success');
      } catch (err) { UI.toast(err.message, 'error'); }
      finally { if (b.isConnected) b.disabled = false; }
    });
  }

  function birimMaliyet(s) {
    const adet = Number(s.adet) || 0;
    const mf = Number(s.mf) || 0;
    return adet > 0 ? (Number(s.alis_fiyati) * adet) / (adet + mf) : 0;
  }

  function satirlariCiz() {
    const tbody = document.getElementById('mk-satirlar');
    tbody.innerHTML = satirlar.length
      ? satirlar
          .map((s, i) => {
            return `<tr>
              <td>${UI.esc(s.ilac_adi || '?')}${psfHtml(s.psf_uyarisi, faturaId, s.fatura_kalem_id)}</td>
              <td><input type="number" min="0" data-i="${i}" data-alan="adet" value="${s.adet}" style="width:70px" aria-label="${UI.esc(s.ilac_adi || '')} ${WebDil.t('Adet')}" /></td>
              <td><input type="number" min="0" data-i="${i}" data-alan="mf" value="${s.mf}" style="width:60px" title="Mal fazlası (bedelsiz)" aria-label="${UI.esc(s.ilac_adi || '')} ${WebDil.t('Mal fazlası')}" /></td>
              <td><input type="number" min="0" step="0.01" data-i="${i}" data-alan="alis_fiyati" value="${s.alis_fiyati}" style="width:90px" aria-label="${UI.esc(s.ilac_adi || '')} ${WebDil.t('Alış Fiyatı')}" /></td>
              <td><input data-i="${i}" data-alan="parti_no" value="${UI.esc(s.parti_no || '')}" style="width:100px" aria-label="${UI.esc(s.ilac_adi || '')} ${WebDil.t('Parti No')}" /></td>
              <td><input type="date" data-i="${i}" data-alan="skt" value="${UI.esc(s.skt || '')}" aria-label="${UI.esc(s.ilac_adi || '')} ${WebDil.t('SKT')}" /></td>
              <td class="num mk-birim">${UI.tl(birimMaliyet(s))}</td>
              <td class="num mk-tutar">${UI.tl(Number(s.alis_fiyati) * Number(s.adet || 0))}</td>
              <td><button type="button" class="secondary" data-sil="${i}">Sil</button></td>
            </tr>`;
          })
          .join('')
      : '<tr><td colspan="9" class="empty-state">Karekod okutun veya ürün ekleyin</td></tr>';
    toplamCiz();
  }

  function toplamCiz() {
    const toplam = satirlar.reduce((t, s) => t + Number(s.alis_fiyati) * Number(s.adet || 0), 0);
    const adet = satirlar.reduce((t, s) => t + Number(s.adet || 0) + Number(s.mf || 0), 0);
    document.getElementById('mk-toplam').textContent = `${adet} kutu · Maliyet toplamı ${UI.tl(toplam)}${faturaOdenecek == null ? '' : ` · Fatura ödenecek ${UI.tl(faturaOdenecek)}`}`;
    const tablo = document.getElementById('mk-uclu-satirlar');
    if (!karsilastirma || !tablo) return;
    tablo.innerHTML = karsilastirmaSatirlari().map((k) => {
      const etiketler = [];
      if (k.siparisDisi) etiketler.push(WebDil.t('Sipariş dışı'));
      if (k.kalan) etiketler.push(`${WebDil.t('Eksik')} · ${miktarYaz(k.eksik)}`);
      if (k.fazla.adet || k.fazla.mf) etiketler.push(`${WebDil.t('Fazla')} · ${miktarYaz(k.fazla)}`);
      if (k.fiyat_farki) etiketler.push(`${WebDil.t('Fiyat farkı')} · ${UI.tl(k.fiyat_farki)}`);
      const rozet = k.siparisDisi || k.fiyat_farki ? 'danger' : etiketler.length ? 'warn' : 'ok';
      if (!etiketler.length) etiketler.push(WebDil.t('Tamam'));
      const fiyat = k.siparis_birim_fiyati == null ? '—' : UI.tl(k.siparis_birim_fiyati);
      const faturaFiyat = k.fatura_net_birim_fiyati == null ? '—' : UI.tl(k.fatura_net_birim_fiyati);
      return `<tr><td>${UI.esc(k.ilac_adi)}</td><td>${karsilastirma.siparis_id ? k.siparis_adedi : '—'}</td><td>${k.fatura_beklenen ? miktarYaz(k.fatura_beklenen) : '—'}</td><td>${miktarYaz(k.teslim)}</td><td>${k.okutulan} / ${miktarYaz(k.taslak)}</td><td>${k.kalan}</td><td>${fiyat}</td><td>${faturaFiyat}</td><td>${k.fatura_iskontosu == null ? '—' : UI.tl(k.fatura_iskontosu)}</td><td><span class="badge ${rozet}">${etiketler.map((etiket) => UI.esc(etiket)).join(' · ')}</span></td></tr>`;
    }).join('');
  }

  function miktarYaz({ adet, mf }) {
    return mf ? `${adet} + ${mf} MF` : String(adet);
  }

  function karsilastirmaSatirlari() {
    const bos = { adet: 0, mf: 0 };
    const satirMap = new Map(karsilastirma.kalemler.map((k, i) => [k.ilac_id ?? `satir:${i}`, { ...k, taslak: { ...bos }, okutulan: 0 }]));
    const faturaSatirMap = new Map([...satirMap.values()].flatMap((k) => k.fatura_kalem_ids.map((id) => [id, k])));
    for (const s of satirlar) {
      const faturaKalemi = faturaSatirMap.get(s.fatura_kalem_id);
      if (!faturaKalemi && !satirMap.has(s.ilac_id)) satirMap.set(s.ilac_id, {
        ilac_adi: s.ilac_adi, siparis_adedi: 0, siparis_eksik: 0, siparis_fazla: 0, teslim: bos, fatura_teslim: bos,
        fatura_beklenen: karsilastirma.fatura_id ? bos : null, taslak: { ...bos }, okutulan: 0, farklar: ['siparis_disi']
      });
      const k = faturaKalemi || satirMap.get(s.ilac_id);
      k.taslak.adet += Number(s.adet) || 0;
      k.taslak.mf += Number(s.mf) || 0;
      k.okutulan += (s.karekodlar || []).length;
    }
    return [...satirMap.values()].map((k) => {
      const fark = (alan) => k.fatura_beklenen ? k.fatura_beklenen[alan] - k.fatura_teslim[alan] - k.taslak[alan] : 0;
      const siparisFarki = karsilastirma.siparis_id ? k.siparis_eksik - k.siparis_fazla - k.taslak.adet : 0;
      const eksik = { adet: Math.max(0, siparisFarki, fark('adet')), mf: Math.max(0, fark('mf')) };
      const fazla = { adet: Math.max(0, -siparisFarki, -fark('adet')), mf: Math.max(0, -fark('mf')) };
      return { ...k, eksik, fazla, kalan: eksik.adet + eksik.mf, siparisDisi: Boolean(karsilastirma.siparis_id && k.farklar.includes('siparis_disi')) };
    });
  }

  function satirEkle(ilac, ek) {
    satirlar.push({ ilac_id: ilac.id, ilac_adi: ilac.ad, adet: 1, mf: 0, alis_fiyati: ilac.alis_fiyati, parti_no: '', skt: '', ...ek });
    satirlariCiz();
  }

  async function detayGoster(id) {
    const k = await Api.get(`/api/mal-kabul/${id}`);
    const modal = UI.openModal(`
      <h3 class="modal-genis">Mal Kabul #${k.id}</h3>
      <p class="form-ipucu">${UI.esc(k.tedarikci_adi || 'Tedarikçi belirtilmedi')} · Fatura ${UI.esc(k.fatura_no || '-')} ${k.fatura_tarihi ? '(' + UI.tarih(k.fatura_tarihi) + ')' : ''} · ${UI.tarih(k.tarih)} · ${UI.esc(k.kullanici_adi || '')}${k.siparis_id ? ` · Sipariş #${k.siparis_id}` : ''}</p>
      <table><thead><tr><th>Ürün</th><th class="num">Adet</th><th class="num">MF</th><th class="num">Alış</th><th class="num">Birim Maliyet</th><th>Parti</th><th>SKT</th></tr></thead>
      <tbody>${k.kalemler
        .map(
          (x) => `<tr><td>${UI.esc(x.ilac_adi)}</td><td class="num">${x.adet}</td><td class="num">${x.mf || '-'}</td><td class="num">${UI.tl(x.alis_fiyati)}</td>
            <td class="num">${UI.tl(x.birim_maliyet)}</td><td>${UI.esc(x.parti_no || '-')}</td><td>${UI.tarih(x.skt)}</td></tr>`
        )
        .join('')}</tbody></table>
      <div class="cart-total"><span>Fatura Toplamı</span><span>${UI.tl(k.toplam_tutar)}</span></div>
      <div class="modal-actions"><button class="secondary" data-action="kapat">Kapat</button></div>
    `);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
  }

  const view = {
    async render(container) {
      satirlar = [];
      faturaVkn = null;
      faturaId = null;
      faturaVade = null;
      faturaOdenecek = null;
      karsilastirma = null;
      const [tedarikciler, siparisler, gecmis] = await Promise.all([
        Api.get('/api/tedarikciler'),
        Api.get('/api/siparisler'),
        Api.get('/api/mal-kabul')
      ]);
      const bekleyen = siparisler.filter((s) => ['beklemede', 'gonderildi', 'kismi_teslim'].includes(s.durum));

      container.innerHTML = `
        <div class="card">
          <h3>Yeni Mal Kabul</h3>
          <div id="mk-psf-sonuc" aria-live="polite"></div>
          <div class="form-grid">
            <div><label for="mk-tedarikci">Tedarikçi</label><select id="mk-tedarikci"><option value="">-</option>${tedarikciler.map((t) => `<option value="${t.id}">${UI.esc(t.firma_adi)}</option>`).join('')}</select></div>
            <div><label for="mk-fatura">Fatura / İrsaliye No</label><input id="mk-fatura" /></div>
            <div><label for="mk-tarih">Fatura Tarihi</label><input id="mk-tarih" type="date" value="${UI.bugun()}" /></div>
            <div><label for="mk-efatura">e-Fatura (XML / ZIP)</label><label class="secondary" style="display:inline-block;cursor:pointer;padding:9px 14px;border:1px solid var(--border);border-radius:999px"><input type="file" id="mk-efatura" accept=".xml,.zip,application/xml,text/xml,application/zip" hidden />e-Fatura yükle</label></div>
            <div><label for="mk-siparis">Siparişten Doldur</label><select id="mk-siparis"><option value="">-</option>${bekleyen.map((s) => `<option value="${s.id}">#${s.id} · ${UI.esc(s.tedarikci_adi || '')} · ${s.kalem_sayisi} kalem</option>`).join('')}</select></div>
          </div>
          <details id="mk-uclu" hidden>
            <summary>Siparişle karşılaştır</summary>
            <div class="toolbar">
              <button class="secondary" id="mk-okutmaya-basla" type="button">Teslimi sıfırdan okut</button>
              <button class="secondary" id="mk-eksik-notu" type="button">Depoya eksik teslim notunu kopyala</button>
              <button class="secondary" id="mk-fiyat-notu-ac" type="button" hidden>Fiyat farkını faturaya not et</button>
            </div>
            <label id="mk-fiyat-notu-etiket" hidden>Fiyat farkı notu<textarea id="mk-fiyat-notu" maxlength="500"></textarea></label>
            <div class="tablo-kaydir"><table><thead><tr><th>Ürün</th><th>Sipariş</th><th>Fatura</th><th>Önceki teslim</th><th>Okutulan / girilen</th><th>Kalan</th><th>Sipariş birim fiyatı</th><th>Fatura net birim fiyatı</th><th>İskonto</th><th>Fark</th></tr></thead><tbody id="mk-uclu-satirlar"></tbody></table></div>
          </details>
          <div class="form-grid" style="margin-top:8px">
            <div><label for="mk-okut">Karekod / Barkod Okut</label><input id="mk-okut" placeholder="Okutun ve Enter (ürün, parti, SKT dolar)" /></div>
            <div><label for="mk-ilac-ara">veya Ürün Seç</label>${window.UrunSecici.html({ id: 'mk-ilac' })}</div>
            <div><label>&nbsp;</label><button type="button" class="secondary" id="mk-ekle">+ Ekle</button></div>
          </div>
          <div class="tablo-kaydir" style="margin-top:10px">
            <table><thead><tr><th>Ürün</th><th>Adet</th><th>MF</th><th>Alış Fiyatı</th><th>Parti No</th><th>SKT</th><th class="num">Birim Maliyet</th><th class="num">Tutar</th><th></th></tr></thead>
            <tbody id="mk-satirlar"></tbody></table>
          </div>
          <div class="toolbar" style="margin-top:10px">
            <label style="margin:0"><input type="checkbox" id="mk-alis-guncelle" style="width:auto" checked /> Ürünlerin alış fiyatını birim maliyete güncelle</label>
            <div class="spacer"></div>
            <b id="mk-toplam"></b>
            <button id="mk-kaydet">Mal Kabulü Kaydet</button>
          </div>
          <p class="form-ipucu">MF (mal fazlası): bedelsiz gelen adet. Örn. 10+1'de adet 10, MF 1 girilir; stoğa 11 girer, birim maliyet düşer.</p>
        </div>
        <div class="card">
          <h3>Geçmiş Mal Kabuller</h3>
          <table><thead><tr><th>No</th><th>Tarih</th><th>Tedarikçi</th><th>Fatura</th><th class="num">Kalem</th><th class="num">Kutu</th><th class="num">Tutar</th><th></th></tr></thead>
          <tbody>${
            gecmis.length
              ? gecmis
                  .map(
                    (k) => `<tr><td>#${k.id}</td><td>${UI.tarih(k.tarih)}</td><td>${UI.esc(k.tedarikci_adi || '-')}</td><td>${UI.esc(k.fatura_no || '-')}</td>
                      <td class="num">${k.kalem_sayisi}</td><td class="num">${k.toplam_adet}</td><td class="num">${UI.tl(k.toplam_tutar)}</td>
                      <td class="actions-col"><button class="secondary" data-detay="${k.id}">Detay</button></td></tr>`
                  )
                  .join('')
              : '<tr><td colspan="8" class="empty-state">Henüz mal kabul yok</td></tr>'
          }</tbody></table>
        </div>
      `;
      satirlariCiz();
      psfBagla(document.getElementById('mk-satirlar'));
      psfBagla(document.getElementById('mk-psf-sonuc'));

      window.UrunSecici.kur(container);
      document.getElementById('mk-ekle').addEventListener('click', () => {
        const ilac = window.UrunSecici.al(document.getElementById('mk-ilac'));
        if (ilac) satirEkle(ilac);
        else UI.toast('Ürün seçin', 'error');
      });
      document.getElementById('mk-okut').addEventListener('keydown', async (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const metin = e.target.value.trim();
        e.target.value = '';
        if (!metin) return;
        try {
          let barkod = metin;
          let ek = {};
          if (UI.karekodaBenziyor(metin)) {
            const sonuc = await UI.karekodSorgula(metin);
            const k = sonuc.karekod;
            barkod = k.barkod;
            ek = { parti_no: k.parti_no || '', skt: k.skt || '' };
            if (k.seri_no) {
              if (['giris', 'iade'].includes(sonuc.seri_durum) || satirlar.some((s) => (s.karekodlar || []).includes(metin))) {
                UI.toast(`Seri ${k.seri_no} zaten stokta / bu listede görünüyor`, 'error');
                return;
              }
              ek.karekodlar = [metin];
            }
          }
          const { satirlar: eslesen } = await Api.get('/api/ilaclar/ara?limit=1&barkod=' + encodeURIComponent(barkod));
          const ilac = eslesen[0];
          if (!ilac) {
            UI.toast(`Ürün kayıtlı değil (barkod ${barkod})`, 'error');
            return;
          }
          let alan = 'adet';
          if (faturaId) {
            if (!okutmaPlani) return UI.toast('Fatura kutularını saymak için okutmayı başlatın', 'error');
            const adaylar = okutmaPlani.filter((s) => s.ilac_id === ilac.id);
            const partiAdaylari = adaylar.filter((s) => ek.parti_no && s.parti_no === ek.parti_no && (!s.skt || s.skt === ek.skt));
            const plan = partiAdaylari.length === 1 ? partiAdaylari[0] : adaylar.length === 1 ? adaylar[0] : null;
            if (!plan) return UI.toast('Bu kutunun fatura satırını ürün ve partiyle eşleştirin', 'error');
            const girilen = satirlar.filter((s) => s.fatura_kalem_id === plan.fatura_kalem_id);
            const toplam = (alan) => girilen.reduce((t, s) => t + (Number(s[alan]) || 0), 0);
            alan = toplam('adet') < plan.adet ? 'adet' : 'mf';
            if (toplam(alan) >= plan[alan]) return UI.toast('Faturada kalan kutu miktarı aşıldı', 'error');
            ek = { ...ek, fatura_kalem_id: plan.fatura_kalem_id, parti_no: ek.parti_no || plan.parti_no, skt: ek.skt || plan.skt };
          }
          const mevcut = satirlar.find((s) => s.ilac_id === ilac.id && s.fatura_kalem_id === ek.fatura_kalem_id && (s.parti_no || '') === (ek.parti_no || '') && (s.skt || '') === (ek.skt || ''));
          if (mevcut) {
            mevcut[alan] = Number(mevcut[alan]) + 1;
            if (ek.karekodlar) mevcut.karekodlar = (mevcut.karekodlar || []).concat(ek.karekodlar);
            satirlariCiz();
          } else {
            const fiyat = okutmaPlani?.find((s) => s.fatura_kalem_id === ek.fatura_kalem_id)?.alis_fiyati;
            satirEkle(ilac, { ...ek, adet: 0, [alan]: 1, alis_fiyati: fiyat ?? fiyatTaslagi.get(ilac.id) ?? ilac.alis_fiyati });
          }
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
      const seciliSiparis = document.getElementById('mk-siparis');
      const uclu = document.getElementById('mk-uclu');
      let fiyatTaslagi = new Map();
      let faturaTaslagi = [];
      let okutmaPlani = null;
      async function karsilastir() {
        const siparisId = seciliSiparis.value;
        const dosyaId = faturaId;
        karsilastirma = siparisId || dosyaId ? await Api.get('/api/mal-kabul/uclu?' + new URLSearchParams({
          ...(siparisId ? { siparis_id: siparisId } : {}), ...(dosyaId ? { fatura_id: dosyaId } : {})
        })) : null;
        uclu.hidden = !karsilastirma;
        uclu.open = Boolean(karsilastirma);
        document.getElementById('mk-fiyat-notu-ac').hidden = !dosyaId;
        toplamCiz();
      }
      seciliSiparis.addEventListener('change', async () => {
        try {
          if (seciliSiparis.value) {
            const s = await Api.get(`/api/siparisler/${seciliSiparis.value}`);
            document.getElementById('mk-tedarikci').value = s.tedarikci_id || '';
            if (!faturaId) {
              faturaOdenecek = null;
              satirlar = s.kalemler.filter((k) => k.istenen_adet > k.teslim_alinan).map((k) => ({ ilac_id: k.ilac_id, ilac_adi: k.ilac_adi, adet: k.istenen_adet - k.teslim_alinan, mf: 0, alis_fiyati: k.tahmini_birim_fiyat, parti_no: '', skt: '' }));
              fiyatTaslagi = new Map(satirlar.map((k) => [k.ilac_id, k.alis_fiyati]));
            }
          }
          satirlariCiz();
          await karsilastir();
        } catch (err) { UI.toast(err.message, 'error'); }
      });
      document.getElementById('mk-okutmaya-basla').addEventListener('click', () => {
        fiyatTaslagi = new Map([...fiyatTaslagi, ...satirlar.map((s) => [s.ilac_id, s.alis_fiyati])]);
        if (faturaId) {
          const fiyatlar = new Map(satirlar.map((s) => [s.fatura_kalem_id, s.alis_fiyati]));
          okutmaPlani = faturaTaslagi.map((s) => ({ ...s, alis_fiyati: fiyatlar.get(s.fatura_kalem_id) ?? s.alis_fiyati }));
        }
        satirlar = [];
        satirlariCiz();
        document.getElementById('mk-okut').focus();
      });
      document.getElementById('mk-eksik-notu').addEventListener('click', async () => {
        if (!karsilastirma) return;
        const notlar = karsilastirmaSatirlari().filter((k) => k.kalan)
          .map((k) => `${k.ilac_adi}: ${miktarYaz(k.eksik)} kutu eksik`);
        if (!notlar.length) return UI.toast('Eksik teslim kalemi yok');
        const baslik = karsilastirma.siparis_id ? `Sipariş #${karsilastirma.siparis_id}` : `Fatura #${karsilastirma.fatura_id}`;
        try {
          await navigator.clipboard.writeText([baslik, ...notlar].join('\n'));
          UI.toast('Eksik teslim notu kopyalandı', 'success');
        } catch { UI.toast('Eksik teslim notu kopyalanamadı', 'error'); }
      });
      document.getElementById('mk-fiyat-notu-ac').addEventListener('click', () => {
        document.getElementById('mk-fiyat-notu-etiket').hidden = false;
        document.getElementById('mk-fiyat-notu').focus();
      });
      const tbody = document.getElementById('mk-satirlar');
      tbody.addEventListener('input', (e) => {
        const i = e.target.dataset.i;
        if (i === undefined) return;
        satirlar[Number(i)][e.target.dataset.alan] = e.target.value;
        const tr = e.target.closest('tr');
        const s = satirlar[Number(i)];
        tr.querySelector('.mk-birim').textContent = UI.tl(birimMaliyet(s));
        tr.querySelector('.mk-tutar').textContent = UI.tl(Number(s.alis_fiyati) * Number(s.adet || 0));
        toplamCiz();
      });
      tbody.addEventListener('click', (e) => {
        const b = e.target.closest('[data-sil]');
        if (b) {
          satirlar.splice(Number(b.dataset.sil), 1);
          satirlariCiz();
        }
      });
      document.getElementById('mk-efatura').addEventListener('change', async (e) => {
        const dosya = e.target.files[0];
        e.target.value = '';
        if (!dosya) return;
        try {
          const yanit = await fetch('/api/mal-kabul/e-fatura', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await dosya.arrayBuffer() });
          const v = await yanit.json();
          if (!yanit.ok) throw new Error(v.error || 'e-Fatura okunamadı');
          eFaturaOnizle(v.fatura_id ? await Api.get(`/api/faturalar/${v.fatura_id}/mal-kabul-onizleme`) : v, tedarikciler);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });

      function eFaturaOnizle(v, tedarikciListesi) {
        const f = v.fatura;
        let kdvDahil = true;
        // Katalogdaki alis (MF dahil birim maliyet) ile bu faturadaki birim maliyet karsilastirmasi
        const birimMaliyetHesapla = (s, dahil) => {
          const fiyat = dahil ? s.birim_fiyat_kdv_dahil : s.birim_fiyat_kdv_haric;
          if (fiyat == null || !(s.adet > 0)) return null;
          return (fiyat * s.adet) / (s.adet + (s.mf || 0));
        };
        const maliyetMetni = (s, dahil) => {
          const yeni = birimMaliyetHesapla(s, dahil);
          return yeni === null ? '-' : UI.tl(yeni);
        };
        const degisim = (s, dahil) => {
          if (!(s.onceki_alis > 0) || !(s.adet > 0)) return '-';
          const yeni = birimMaliyetHesapla(s, dahil);
          if (yeni === null) return '-';
          const y = Math.round(((yeni - s.onceki_alis) / s.onceki_alis) * 10000) / 100;
          const rozet = Math.abs(y) < 1 ? '' : ` <span class="badge ${y > 0 ? 'danger' : 'ok'}" title="MF dahil birim maliyet (${UI.tl(yeni)}) ile önceki alış (${UI.tl(s.onceki_alis)}) karşılaştırması">${y > 0 ? '▲' : '▼'} %${Math.abs(y).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}</span>`;
          return UI.tl(s.onceki_alis) + rozet;
        };
        const modal = UI.openModal(`
          <h3 class="modal-genis">e-Fatura önizleme</h3>
          <p class="form-ipucu"><b>${UI.esc(f.tedarikci.ad || '-')}</b> (VKN ${UI.esc(f.tedarikci.vkn || '-')}) · Fatura ${UI.esc(f.no || '-')} · ${f.tarih ? UI.esc(UI.tarih(f.tarih)) : ''}${f.vade ? ` · <span id="ef-vade">Vade ${UI.esc(UI.tarih(f.vade))}</span>` : ''} · Ödenecek ${UI.tl(f.odenecek)} (KDV ${UI.tl(f.kdv)})</p>
          ${v.uyarilar.length ? `<div style="padding:10px 14px;border-radius:10px;background:var(--warning-soft);color:var(--warning);margin-bottom:10px">${v.uyarilar.map((u) => '• ' + UI.esc(u)).join('<br>')}</div>` : ''}
          <div class="form-grid">
            <div><label for="ef-ted">Tedarikçi</label><select id="ef-ted"><option value="">— seçin —</option>${tedarikciListesi.map((t) => `<option value="${t.id}" ${f.tedarikci.eslesen && f.tedarikci.eslesen.id === t.id ? 'selected' : ''}>${UI.esc(t.firma_adi)}</option>`).join('')}</select>
              ${f.tedarikci.eslesen && !f.tedarikci.eslesen.vkn_ile ? '<small class="form-ipucu" id="ef-ted-uyari">adla eşleşti, kontrol edin</small>' : ''}
              ${f.tedarikci.eslesen ? '' : `<button type="button" class="secondary" id="ef-ted-ekle" style="margin-top:6px">“${UI.esc(f.tedarikci.ad || '')}” tedarikçi olarak ekle</button>`}</div>
            <div><label for="ef-fiyat">Alış fiyatı</label><select id="ef-fiyat"><option value="dahil">KDV dahil</option><option value="haric">KDV hariç</option></select><p class="form-ipucu">Bu seçim yalnızca birim maliyeti değiştirir. Cari borç faturanın KDV dahil ödenecek tutarıdır.</p></div>
          </div>
          <div class="tablo-kaydir"><table><thead><tr><th>Faturadaki ürün</th><th>Barkod</th><th class="num">Adet</th><th class="num">MF</th><th class="num">Birim fiyat</th><th class="num">MF dahil birim maliyet</th><th class="num">Önceki alış</th><th>Parti / SKT</th><th>Katalogdaki ürün</th></tr></thead>
          <tbody>${v.satirlar
            .map(
              (s, i) => `<tr><td>${UI.esc(s.ad)}${psfHtml(s.psf_uyarisi, v.fatura_id, s.fatura_kalem_id)}</td><td>${UI.esc(s.barkod || '-')}</td><td class="num">${s.adet}</td><td class="num">${s.mf || '-'}</td>
                <td class="num ef-fiyat" data-i="${i}">${UI.tl(s.birim_fiyat_kdv_dahil)}</td><td class="num ef-maliyet" data-i="${i}">${maliyetMetni(s, true)}</td><td class="num ef-degisim" data-i="${i}">${degisim(s, true)}</td><td>${UI.esc([s.parti_no, s.skt].filter(Boolean).join(' / ') || '-')}</td>
                <td>${window.UrunSecici.html({ id: 'ef-' + i, gerekli: false })}
                  ${!s.ilac_id && s.titck ? `<br><button type="button" class="secondary" data-ef-titck="${i}" style="margin-top:4px">TİTCK'dan kataloğa ekle</button>` : ''}
                  ${s.ilac_id && s.eslesme === 'ad' ? '<br><small class="form-ipucu">adla eşleşti, kontrol edin</small>' : ''}</td></tr>`
            )
            .join('')}</tbody></table></div>
          <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Vazgeç</button><button type="button" id="ef-aktar" ${v.stoga_aktarilabilir === false ? 'disabled' : ''}>Forma aktar</button></div>`);
        psfBagla(modal);
        const seciciler = v.satirlar.map((satir, i) => {
          const secici = window.UrunSecici.bagla(modal.querySelector('#ef-' + i).closest('[data-urun-secici]'));
          if (satir.ilac_id) secici.sec({ id: satir.ilac_id, ad: satir.ilac_adi });
          return secici;
        });
        modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
        modal.querySelector('#ef-fiyat').addEventListener('change', (e) => {
          kdvDahil = e.target.value === 'dahil';
          modal.querySelectorAll('.ef-fiyat').forEach((td) => {
            const s = v.satirlar[Number(td.dataset.i)];
            td.textContent = UI.tl(kdvDahil ? s.birim_fiyat_kdv_dahil : s.birim_fiyat_kdv_haric);
          });
          modal.querySelectorAll('.ef-maliyet').forEach((td) => {
            td.textContent = maliyetMetni(v.satirlar[Number(td.dataset.i)], kdvDahil);
          });
          modal.querySelectorAll('.ef-degisim').forEach((td) => (td.innerHTML = degisim(v.satirlar[Number(td.dataset.i)], kdvDahil)));
        });
        const tedUyari = modal.querySelector('#ef-ted-uyari');
        if (tedUyari) modal.querySelector('#ef-ted').addEventListener('change', () => { tedUyari.hidden = true; });
        const tedEkle = modal.querySelector('#ef-ted-ekle');
        if (tedEkle) {
          tedEkle.addEventListener('click', async () => {
            try {
              const t = await Api.post('/api/tedarikciler', { firma_adi: f.tedarikci.ad, vergi_no: f.tedarikci.vkn || null });
              tedarikciListesi.push(t);
              for (const sel of [modal.querySelector('#ef-ted'), document.getElementById('mk-tedarikci')]) {
                sel.insertAdjacentHTML('beforeend', `<option value="${t.id}">${UI.esc(t.firma_adi)}</option>`);
              }
              modal.querySelector('#ef-ted').value = String(t.id);
              tedEkle.remove();
              UI.toast('Tedarikçi eklendi', 'success');
            } catch (err) {
              UI.toast(err.message, 'error');
            }
          });
        }
        modal.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-ef-titck]');
          if (!b) return;
          const s = v.satirlar[Number(b.dataset.efTitck)];
          const fiyat = await UI.sor(s.titck.ad + '\n' + WebDil.t('Satış fiyatı (TL):'));
          if (fiyat === null) return;
          try {
            const r = await Api.post('/api/titck/urune-ekle', { barkod: s.titck.barkod, satis_fiyati: Number(String(fiyat).replace(',', '.')), alis_fiyati: s.birim_fiyat_kdv_dahil });
            seciciler[Number(b.dataset.efTitck)].sec(r);
            b.remove();
            UI.toast('Ürün kataloğa eklendi', 'success');
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
        modal.querySelector('#ef-aktar').addEventListener('click', async () => {
          const yeni = [];
          seciciler.forEach((secici, i) => {
            const s = v.satirlar[i];
            const ilac = secici.urun();
            const adet = Math.max(0, s.adet - (s.teslim?.adet || 0));
            const mf = Math.max(0, (s.mf || 0) - (s.teslim?.mf || 0));
            if (!ilac || (!adet && !mf)) return;
            const fiyat = kdvDahil ? s.birim_fiyat_kdv_dahil : s.birim_fiyat_kdv_haric;
            yeni.push({
              ilac_id: ilac.id, ilac_adi: ilac.ad, fatura_kalem_id: s.fatura_kalem_id,
              adet, mf, alis_fiyati: fiyat ?? (adet ? '' : 0), parti_no: s.parti_no || '', skt: s.skt || ''
            });
          });
          if (!yeni.length) return UI.toast('Aktarılacak eşleşmiş satır yok', 'error');
          satirlar = yeni;
          faturaTaslagi = yeni.map((s) => ({ ...s }));
          okutmaPlani = null;
          const tedId = modal.querySelector('#ef-ted').value;
          if (tedId) document.getElementById('mk-tedarikci').value = tedId;
          document.getElementById('mk-fatura').value = f.no || '';
          if (f.tarih) document.getElementById('mk-tarih').value = f.tarih;
          faturaVkn = f.tedarikci.vkn || null;
          faturaId = v.fatura_id || null;
          if (faturaId) {
            const uyarilar = await Api.get(`/api/mal-kabul/psf-uyarilari/${faturaId}`);
            satirlar.forEach((s) => { s.psf_uyarisi = uyarilar.find((u) => u.fatura_kalem_id === s.fatura_kalem_id && u.ilac_id === s.ilac_id) || null; });
          }
          faturaVade = f.vade || null;
          faturaOdenecek = f.odenecek ?? null;
          if (v.siparis_id) {
            const id = String(v.siparis_id);
            if (![...seciliSiparis.options].some((o) => o.value === id)) seciliSiparis.add(new Option(`Sipariş #${id}`, id));
            seciliSiparis.value = id;
          }
          try {
            await karsilastir();
            fiyatTaslagi = new Map(satirlar.map((k) => [k.ilac_id, k.alis_fiyati]));
          } catch (err) { UI.toast(err.message, 'error'); }
          satirlariCiz();
          UI.closeModal(modal);
          const atlanan = v.satirlar.length - yeni.length;
          UI.toast(`${yeni.length} satır forma aktarıldı${atlanan ? `, ${atlanan} satır atlandı` : ''}. Kontrol edip kaydedin.`, atlanan ? 'info' : 'success');
        });
      }

      const kaydetDugmesi = document.getElementById('mk-kaydet');
      let sonIstek;
      kaydetDugmesi.addEventListener('click', async () => {
        if (!satirlar.length) {
          UI.toast('En az bir kalem ekleyin', 'error');
          return;
        }
        // Cift tiklama ayni mal kabulu iki kez gondermesin
        if (kaydetDugmesi.disabled) return;
        if (satirlar.some((s) => Number(s.adet) > 0 && s.alis_fiyati === '')) return UI.toast('Ücretli kutular için alış fiyatını girin', 'error');
        kaydetDugmesi.disabled = true;
        const onaylar = {};
        const gonder = () => {
          const veri = {
            ...onaylar,
            tedarikci_id: Number(document.getElementById('mk-tedarikci').value) || null,
            siparis_id: Number(document.getElementById('mk-siparis').value) || null,
            fatura_no: document.getElementById('mk-fatura').value || null,
            fatura_tarihi: document.getElementById('mk-tarih').value || null,
            alis_fiyati_guncelle: document.getElementById('mk-alis-guncelle').checked,
            tedarikci_vkn: faturaVkn,
            fatura_id: faturaId,
            vade_tarihi: faturaVade,
            fatura_odenecek: faturaOdenecek,
            fiyat_farki_notu: document.getElementById('mk-fiyat-notu').value,
            kalemler: satirlar.map((s) => ({ ...s, adet: Number(s.adet), mf: Number(s.mf) || 0, alis_fiyati: Number(s.alis_fiyati) }))
          };
          if (faturaId) {
            const icerik = JSON.stringify(veri);
            if (sonIstek?.icerik !== icerik) {
              const anahtar = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
              sonIstek = { icerik, anahtar };
            }
            veri.teslim_istek_anahtari = sonIstek.anahtar;
          }
          return Api.post('/api/mal-kabul', veri);
        };
        try {
          let k;
          while (!k) try {
            k = await gonder();
          } catch (err) {
            // Ayni fatura daha once islenmis ya da ayni mal faturasiz girilmis: eczaci bilerek onaylarsa yine kaydedilir
            const onay = err.data?.kod === 'faturasiz_kabul_var' ? 'faturasiz_kabul_onay' : err.data?.mukerrer ? 'mukerrer_onay' : null;
            if (!onay || onaylar[onay]) throw err;
            if (!(await UI.onay(`${err.message} ${WebDil.t('Yine de stoğa kaydedilsin mi?')}`, { onayMetni: 'Stoğa kaydet', tehlikeli: true }))) return;
            onaylar[onay] = true;
          }
          UI.toast(`Mal kabul #${k.id} kaydedildi, stoğa işlendi`, 'success');
          await view.render(container);
          if (k.psf_uyarilari?.length) document.getElementById('mk-psf-sonuc').innerHTML = k.psf_uyarilari.map((u) => psfHtml(u, u.fatura_id, u.fatura_kalem_id)).join('');
          if (k.fiyat_onerileri && k.fiyat_onerileri.length) fiyatOnerisiGoster(k.fiyat_onerileri);
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          if (kaydetDugmesi.isConnected) kaydetDugmesi.disabled = false;
        }
      });
      container.querySelectorAll('[data-detay]').forEach((b) => b.addEventListener('click', () => detayGoster(Number(b.dataset.detay))));

      // Alis Faturalari ekranindan "Stoga al": faturanin satirlari onizlemeyle acilir
      let bekleyenFatura = null;
      const psfFaturasi = Number(new URLSearchParams(location.hash.split('?')[1] || '').get('psf')) || null;
      if (psfFaturasi) history.replaceState(history.state, '', '#mal-kabul');
      try {
        bekleyenFatura = Number(sessionStorage.getItem('eczam:fatura-stok')) || null;
        sessionStorage.removeItem('eczam:fatura-stok');
      } catch {
        /* sessionStorage yok */
      }
      bekleyenFatura = psfFaturasi || bekleyenFatura;
      if (bekleyenFatura) {
        try {
          eFaturaOnizle(await Api.get(`/api/faturalar/${bekleyenFatura}/mal-kabul-onizleme`), tedarikciler);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }
    }
  };

  // Alis fiyati degisen urunlerde satis fiyati onerisi (mevcut marj korunur)
  function fiyatOnerisiGoster(liste) {
    const m = UI.openModal(`
      <h3 class="modal-genis">Alış fiyatı değişen ürünler</h3>
      <p class="form-ipucu" style="margin-top:0">Önerilen satış fiyatı, ürünün mevcut kâr oranını koruyacak şekilde hesaplandı (0,50 TL'ye yuvarlandı). İstediklerinizi seçip düzeltebilirsiniz.</p>
      <div class="tablo-kaydir"><table><thead><tr><th></th><th>Ürün</th><th class="num">Eski alış</th><th class="num">Yeni alış</th><th class="num">Değişim</th><th class="num">Satış</th><th>Yeni satış</th></tr></thead><tbody>
      ${liste
        .map(
          (o, i) => `<tr><td><input type="checkbox" data-sec="${i}" ${o.onerilen_satis && o.degisim_yuzde > 0 ? 'checked' : ''} style="width:auto" aria-label="${UI.esc(o.ad)} ${WebDil.t('seç')}" /></td><td>${UI.esc(o.ad)}</td><td class="num">${UI.tl(o.eski_alis)}</td><td class="num">${UI.tl(o.yeni_alis)}</td>
            <td class="num"><span class="badge ${o.degisim_yuzde > 0 ? 'danger' : 'ok'}">${o.degisim_yuzde > 0 ? '+' : ''}%${o.degisim_yuzde.toLocaleString('tr-TR')}</span></td><td class="num">${UI.tl(o.satis_fiyati)}</td>
            <td><input type="number" step="0.01" min="0" data-fiyat="${i}" value="${o.onerilen_satis ?? ''}" style="width:100px" aria-label="${UI.esc(o.ad)} ${WebDil.t('Yeni satış fiyatı')}" /></td></tr>`
        )
        .join('')}</tbody></table></div>
      <div class="modal-actions"><button class="secondary" data-action="kapat">Şimdilik değiştirme</button><button id="fo-uygula">Seçilenleri güncelle</button></div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
    m.querySelector('#fo-uygula').addEventListener('click', async () => {
      const fiyatlar = [...m.querySelectorAll('[data-sec]:checked')].map((c) => ({ ilac_id: liste[Number(c.dataset.sec)].ilac_id, satis_fiyati: Number(m.querySelector(`[data-fiyat="${c.dataset.sec}"]`).value) }));
      if (!fiyatlar.length) return UI.closeModal(m);
      try {
        const r = await Api.post('/api/mal-kabul/satis-fiyatlari', { fiyatlar });
        UI.toast(`${r.guncellenen} ürünün satış fiyatı güncellendi`, 'success');
        UI.closeModal(m);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });
  }

  Views.malKabul = view;
})();
