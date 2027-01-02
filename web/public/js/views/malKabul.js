/* global SayfaIsleri */
(function () {
  let satirlar = [];
  let karsilastirma = null;
  let faturaVkn = null; // e-faturadan gelen tedarikci vergi no (kayitta tedarikciye islenir)
  let faturaSatici = null; // e-faturadaki tedarikci adi (kart bulunamazsa secim penceresinde gorunur)
  let faturaId = null; // Alis Faturalari ekranindan gelen fatura (kayitta mal kabule baglanir)
  let faturaVade = null; // faturada yazan vade (cari hesaba bu vadeyle islenir)
  let faturaOdenecek = null;
  let sktAy = 6; // bu kadar aydan az kalan SKT uyarılır (şube ayarı)

  // Sunucudaki server/sktUyari.js ile aynı kural
  function sktUyarisi(skt) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(skt || '')) return '';
    const bugun = UI.bugun();
    if (skt < bugun) return `<span class="badge danger">${UI.esc(WebDil.t('SKT geçmiş'))}</span>`;
    const [y, m, g] = bugun.split('-').map(Number);
    const sinir = new Date(Date.UTC(y, m + sktAy, 0));
    sinir.setUTCDate(Math.min(g, sinir.getUTCDate()));
    return sktAy > 0 && skt < sinir.toISOString().slice(0, 10) ? `<span class="badge warn">${UI.esc(WebDil.t('SKT {ay} aydan yakın', { ay: sktAy }))}</span>` : '';
  }

  // Koli satırını, girilen kutu adedine göre kutuya çevirir (tutar değişmez). Ham koli değerleri s.koli içindedir.
  function koliHesapla(s) {
    const n = s.koli.kutu_adedi || 1;
    s.adet = Math.round(s.koli.miktar * n);
    s.mf = Math.round(s.koli.mf * n);
    for (const alan of ['birim_fiyat_kdv_haric', 'birim_fiyat_kdv_dahil']) s[alan] = s.koli[alan] == null ? null : Math.round((s.koli[alan] / n) * 1e8) / 1e8;
  }

  function koliHtml(s, i) {
    if (!s.koli) return '';
    const ad = WebDil.t(s.koli.tur);
    return `<div class="mk-koli"><small>${s.koli.miktar.toLocaleString('tr-TR')}${s.koli.mf ? ` + ${s.koli.mf.toLocaleString('tr-TR')} MF` : ''} ${UI.esc(ad)}</small>
      <label style="white-space:nowrap;font-weight:normal;margin:0">1 ${UI.esc(ad)} = <input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" max="10000" step="1" data-ef-koli="${i}" value="${s.koli.kutu_adedi ?? ''}" ${s.koli.kilitli ? 'disabled' : ''} style="width:76px;display:inline-block" aria-label="${UI.esc(s.ad)}: ${UI.esc(WebDil.t('1 {birim} içindeki kutu adedi', { birim: ad }))}" /> ${UI.esc(WebDil.t('kutu'))}</label>${s.koli.onceki_kayittan && !s.koli.kilitli ? `<small class="form-ipucu" data-koli-notu>${UI.esc(WebDil.t('1 {birim} = {n} kutu, önceki kayıttan', { birim: ad, n: s.koli.kutu_adedi.toLocaleString('tr-TR') }))}</small>` : ''}${s.koli.yazan ? `<small class="form-ipucu" data-koli-notu>${UI.esc(WebDil.t('Kayıtlı {eski}, faturada {yeni} yazıyor', { eski: s.koli.kayitli, yeni: s.koli.yazan }))}</small>` : ''}</div>`;
  }

  // Daha önce faturasız girilmiş malı bu faturaya bağlama penceresi. Hangi girişin bağlanacağını her zaman eczacı seçer.
  async function girisSec(belgeId, tedarikciId, baglandi) {
    let v;
    try {
      v = await Api.get(`/api/mal-kabul/faturasiz-adaylar?fatura_id=${Number(belgeId)}`);
    } catch (err) {
      UI.toast(err.message, 'error');
      return;
    }
    const miktar = (adet, mf) => (mf ? `${adet} + ${mf} MF` : String(adet));
    const m = UI.openModal(`
      <h3 class="modal-genis">${UI.esc(WebDil.t('Daha önce girilen mala bağla'))}</h3>
      <p class="form-ipucu">${UI.esc(WebDil.t('Fatura {no}: son {gun} günde faturasız girilmiş mallar. Bağladığınızda stok bir daha artmaz; maliyet, borç ve vade faturadan alınır.', { no: v.fatura_no || '#' + v.fatura_id, gun: v.gun }))}</p>
      <label style="font-weight:normal"><input type="checkbox" id="gb-alis" style="width:auto" checked /> ${UI.esc(WebDil.t('Ürünlerin alış fiyatını faturaya göre güncelle'))}</label>
      ${v.adaylar.length ? v.adaylar.map((a) => `<section class="card" data-gb-aday="${a.id}" style="margin:10px 0">
        <b>#${a.id} · ${UI.esc(UI.tarih(a.tarih))} · ${UI.esc(a.tedarikci_adi || WebDil.t('Tedarikçi belirtilmedi'))}</b>${a.fatura_no ? ` · ${UI.esc(a.fatura_no)}` : ''}
        <span class="badge ${a.tam ? 'ok' : 'warn'}">${UI.esc(WebDil.t(a.tam ? 'Miktarlar aynı' : 'Miktarlar farklı'))}</span>
        <table tabindex="0" aria-label="${UI.esc(WebDil.t('Girilen ve faturadaki miktarlar'))} #${a.id}"><thead><tr>${['Ürün', 'Girilen', 'Faturada', 'Eksik', 'Fazla'].map((b, i) => `<th${i ? ' class="num"' : ''}>${UI.esc(WebDil.t(b))}</th>`).join('')}</tr></thead>
          <tbody>${a.urunler.map((u) => `<tr><td>${UI.esc(u.ad)}</td><td class="num">${miktar(u.girilen, u.girilen_mf)}</td><td class="num">${miktar(u.faturada, u.faturada_mf)}</td><td class="num">${u.eksik || '-'}</td><td class="num">${u.fazla || '-'}</td></tr>`).join('')}</tbody></table>
        <p class="form-ipucu">${UI.esc(WebDil.t('Bu girişe yazılmış borç: {tutar}', { tutar: UI.tl(a.yazili_borc) }))}${a.tam ? '' : `. ${UI.esc(WebDil.t('Eksik kutular faturada teslim bekler; fazla kutular stokta kalır, faturaya sayılmaz.'))}`}</p>
        ${a.koli_gerekli ? `<p class="badge warn" style="white-space:normal">${UI.esc(a.koli_gerekli)}</p>` : ''}
        <button type="button" class="secondary" data-gb-bagla="${a.id}" ${a.koli_gerekli ? 'disabled' : ''} aria-label="${UI.esc(WebDil.t('Bu girişe bağla'))} #${a.id}">${UI.esc(WebDil.t('Bu girişe bağla'))}</button>
      </section>`).join('') : `<p class="empty-state">${UI.esc(WebDil.t('Bu faturayla ortak ürünü olan faturasız giriş bulunamadı.'))}</p>`}
      <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${UI.esc(WebDil.t('Kapat'))}</button></div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
    m.addEventListener('click', UI.kilitli(async (e) => {
      const b = e.target.closest('[data-gb-bagla]');
      if (!b || b.disabled) return;
      const dugmeler = [...m.querySelectorAll('[data-gb-bagla]:not(:disabled)')];
      dugmeler.forEach((d) => { d.disabled = true; });
      const govde = { fatura_id: v.fatura_id, revizyon: v.revizyon, tedarikci_id: v.tedarikci?.id ?? (Number(tedarikciId) || null), alis_fiyati_guncelle: m.querySelector('#gb-alis').checked };
      const yol = `/api/mal-kabul/${Number(b.dataset.gbBagla)}/faturaya-bagla`;
      try {
        let r;
        while (!r) try {
          r = await Api.post(yol, govde);
        } catch (err) {
          if (err.data?.kod === 'tedarikci_secin' && err.data.tedarikci && !govde.tedarikci_secimi) {
            govde.tedarikci_secimi = await window.TedarikciSecimi.sec(err.data.tedarikci, { mesaj: WebDil.t('Giriş faturaya bağlanırken borç da yazılır. Borç hangi tedarikçinin?') });
            if (!govde.tedarikci_secimi) return;
          } else if (err.data?.kod === 'alis_dususu' && govde.alis_dususu_onay === undefined) govde.alis_dususu_onay = await dususSor(err.message);
          else if (err.data?.kod === 'fazla_teslim' && !govde.fazla_onay) {
            if (!(await UI.onay(`${err.message} ${WebDil.t('Yine de bağlansın mı?')}`, { onayMetni: 'Bağla' }))) return;
            govde.fazla_onay = true;
          } else if (err.data?.kod === 'elle_borc_var' && !govde.mukerrer_onay) {
            if (!(await UI.onay(`${err.message} ${WebDil.t('Yine de bağlansın mı?')}`, { onayMetni: 'Bağla', tehlikeli: true }))) return;
            govde.mukerrer_onay = true;
          } else throw err;
        }
        UI.closeModal(m);
        UI.toast(WebDil.t(r.tam === false ? 'Mal kabul #{no} faturaya bağlandı; eksik kutular teslim bekliyor' : 'Mal kabul #{no} faturaya bağlandı; stok değişmedi', { no: r.mal_kabul_id }), 'success');
        for (const u of r.uyarilar || []) UI.toast(u, 'info');
        await baglandi();
        if (r.fiyat_onerileri?.length) fiyatOnerisiGoster(r.fiyat_onerileri);
      } catch (err) {
        UI.toast(err.message, 'error');
      } finally {
        dugmeler.forEach((d) => { d.disabled = false; });
      }
    }));
  }

  // Aynı mal faturasız girilmiş: 'bagla' | 'kaydet' | null (vazgeç)
  function faturasizKarari(mesaj) {
    return new Promise((coz) => {
      let karar = null;
      const m = UI.openModal(`<h3>${UI.esc(WebDil.t('Bu mal daha önce girilmiş'))}</h3><p>${UI.esc(mesaj)}</p>
        <div class="modal-actions"><button type="button" class="secondary" data-karar="">${UI.esc(WebDil.t('Vazgeç'))}</button>
          <button type="button" class="danger" data-karar="kaydet">${UI.esc(WebDil.t('Yeniden stoğa kaydet'))}</button>
          <button type="button" data-karar="bagla">${UI.esc(WebDil.t('Bu girişe bağla'))}</button></div>`, { kapaninca: () => coz(karar) });
      m.addEventListener('click', (e) => {
        const b = e.target.closest('[data-karar]');
        if (!b) return;
        karar = b.dataset.karar || null;
        UI.closeModal(m);
      });
    });
  }

  // Alış fiyatı yarısından fazla düşüyor: true yeni fiyat yazılır, false eski fiyat kalır (stok iki durumda da girer)
  const dususSor = (mesaj) => UI.onay(`${mesaj} ${WebDil.t('Katalogdaki alış fiyatı yenisiyle değişsin mi?')}`, { baslik: 'Alış fiyatı çok düştü', onayMetni: 'Yeni fiyatı yaz', vazgecMetni: 'Eski fiyat kalsın' });

  function psfHtml(u, belgeId, kalemId) {
    if (!u) return kalemId ? `<div data-psf-kalem="${UI.esc(kalemId)}"></div>` : '';
    const oran = u.degisim_yuzde === null ? 'Yüzde hesaplanamaz (eski fiyat sıfır)' : `${u.degisim_yuzde < 0 ? '−' : '+'}%${Math.abs(u.degisim_yuzde).toLocaleString('tr-TR')}`;
    return `<div class="mk-psf-uyari" data-psf-kalem="${UI.esc(kalemId || '')}" role="status"><strong>PSF değişimi</strong> · ${UI.esc(u.ad)}: Eski satış ${UI.esc(UI.tl(u.eski_fiyat))} → Fatura PSF ${UI.esc(UI.tl(u.yeni_fiyat))} (${UI.esc(oran)})
      ${belgeId && kalemId ? `<button type="button" class="secondary" data-psf-guncelle data-fatura="${UI.esc(belgeId)}" data-kalem="${UI.esc(kalemId)}" data-eski="${UI.esc(u.eski_fiyat)}" data-yeni="${UI.esc(u.yeni_fiyat)}">Katalog satış fiyatını PSF’ye güncelle</button>` : '<small>Güncellemek için faturayı Alış Faturaları ekranına kaydedin.</small>'}</div>`;
  }

  function psfBagla(alan) {
    alan.addEventListener('click', UI.kilitli(async (e) => {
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
    }));
  }

  // MF'si belgede okunamamış satır: Mal Kabul'de sayının yanında durur, sessizce 0 sayılmaz
  const MF_SORU = () => `<span class="badge warn">${UI.esc(WebDil.t('MF okunamadı'))}</span><small class="form-ipucu">${UI.esc(WebDil.t('Bedelsiz kutu geldiyse önce faturaya yazın.'))}</small>`;
  const mfHtml = (s) => (s.mf_belirsiz ? `<span data-mf-belirsiz>? ${MF_SORU()}</span>` : s.mf || '-');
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
              <td><input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="0" data-i="${i}" data-alan="adet" value="${s.adet}" style="width:70px" aria-label="${UI.esc(s.ilac_adi || '')} ${WebDil.t('Adet')}" /></td>
              <td><input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="0" data-i="${i}" data-alan="mf" value="${s.mf}" style="width:60px" title="Mal fazlası (bedelsiz)" aria-label="${UI.esc(s.ilac_adi || '')} ${WebDil.t('Mal fazlası')}"${s.mf_belirsiz ? ` aria-describedby="mk-mf-${i}"` : ''} />${s.mf_belirsiz ? `<div class="mk-mf-uyari" id="mk-mf-${i}">${MF_SORU()}</div>` : ''}</td>
              <td><input type="text" inputmode="decimal" data-sayi-alan="4" min="0" step="0.01" data-i="${i}" data-alan="alis_fiyati" value="${s.alis_fiyati}" style="width:90px" aria-label="${UI.esc(s.ilac_adi || '')} ${WebDil.t('Alış Fiyatı')}" /></td>
              <td><input data-i="${i}" data-alan="parti_no" value="${UI.esc(s.parti_no || '')}" style="width:100px" aria-label="${UI.esc(s.ilac_adi || '')} ${WebDil.t('Parti No')}" /></td>
              <td><input type="date" data-i="${i}" data-alan="skt" value="${UI.esc(s.skt || '')}" aria-label="${UI.esc(s.ilac_adi || '')} ${WebDil.t('SKT')}" /><div class="mk-skt-uyari" role="status">${sktUyarisi(s.skt)}</div></td>
              <td class="num mk-birim">${UI.tl(birimMaliyet(s))}</td>
              <td class="num mk-tutar">${UI.tl(Number(s.alis_fiyati) * Number(s.adet || 0))}</td>
              <td><button type="button" class="danger" data-sil="${i}">Sil</button></td>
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

  // Geri alınan giriş geçmişte durur; rozeti, zamanı ve nedeni yanındadır, sayıları üstü çizilidir
  const geriAlindi = (k) => (k.geri_alma_tarihi
    ? `<span class="badge danger">${WebDil.t('Geri alındı')}</span> <small class="form-ipucu">${UI.tarih(k.geri_alma_tarihi)}${k.geri_alma_nedeni ? ` · ${UI.esc(k.geri_alma_nedeni)}` : ''}</small>` : '');

  async function detayGoster(id) {
    const k = await Api.get(`/api/mal-kabul/${id}`);
    const modal = UI.openModal(`
      <h3 class="modal-genis">Mal Kabul #${k.id}</h3>
      <p class="form-ipucu">${UI.esc(k.tedarikci_adi || 'Tedarikçi belirtilmedi')} · Fatura ${UI.esc(k.fatura_no || '-')} ${k.fatura_tarihi ? '(' + UI.tarih(k.fatura_tarihi) + ')' : ''} · ${UI.tarih(k.tarih)} · ${UI.esc(k.kullanici_adi || '')}${k.siparis_id ? ` · Sipariş #${k.siparis_id}` : ''}${k.sonradan_baglandi ? ` · ${UI.esc(WebDil.t('Fatura sonradan bağlandı'))}` : ''}</p>
      ${k.geri_alma_tarihi ? `<p id="mk-geri-alindi">${geriAlindi(k)}<br>${WebDil.t('Bu giriş stokta ve tedarikçi borcunda sayılmaz.')}</p>` : ''}
      <table${k.geri_alma_tarihi ? ' class="mk-geri"' : ''}><thead><tr><th>Ürün</th><th class="num">Adet</th><th class="num">MF</th><th class="num">Alış</th><th class="num">Birim Maliyet</th><th>Parti</th><th>SKT</th></tr></thead>
      <tbody>${k.kalemler
        .map(
          (x) => `<tr><td>${UI.esc(x.ilac_adi)}</td><td class="num">${x.adet}</td><td class="num">${x.mf || '-'}</td><td class="num">${UI.tl(x.alis_fiyati)}</td>
            <td class="num">${UI.tl(x.birim_maliyet)}</td><td>${UI.esc(x.parti_no || '-')}</td><td>${UI.tarih(x.skt)}</td></tr>`
        )
        .join('')}</tbody></table>
      <div class="cart-total"><span>Fatura Toplamı</span><span${k.geri_alma_tarihi ? ' class="mk-geri"' : ''}>${UI.tl(k.toplam_tutar)}</span></div>
      <div class="modal-actions"><button class="secondary" data-action="kapat">Kapat</button></div>
    `);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
  }

  const view = {
    async render(container, ctx) {
      const [rota, parametreler] = location.hash.split('?');
      const sorgu = ctx?.sorgu || new URLSearchParams(rota === '#mal-kabul' ? parametreler : '');
      satirlar = [];
      faturaVkn = null;
      faturaSatici = null;
      faturaId = null;
      faturaVade = null;
      faturaOdenecek = null;
      karsilastirma = null;
      const [tedarikciler, siparisler, gecmis, sktAyari] = await Promise.all([
        Api.get('/api/tedarikciler'),
        Api.get('/api/siparisler'),
        Api.get('/api/mal-kabul'),
        Api.get('/api/mal-kabul/skt-uyari')
      ]);
      if (Number.isInteger(sktAyari?.ay)) sktAy = sktAyari.ay;
      const bekleyen = siparisler.filter((s) => ['beklemede', 'gonderildi', 'kismi_teslim'].includes(s.durum));

      container.innerHTML = `
        <div class="sayfa-ustu-eylem"><button type="button" data-form-ac="mk-panel">Yeni Mal Kabul</button></div>
        <div id="mk-psf-sonuc" aria-live="polite"></div>
        <div class="card">
          <h3>Geçmiş Mal Kabuller</h3>
          <table><thead><tr><th>No</th><th>Tarih</th><th>Tedarikçi</th><th>Fatura</th><th class="num">Kalem</th><th class="num">Kutu</th><th class="num">Tutar</th><th></th></tr></thead>
          <tbody>${
            gecmis.length
              ? gecmis
                  .map(
                    (k) => `<tr${k.geri_alma_tarihi ? ' class="mk-geri"' : ''}><td>#${k.id}</td><td>${UI.tarih(k.tarih)}</td><td>${UI.esc(k.tedarikci_adi || '-')}${k.geri_alma_tarihi ? `<br>${geriAlindi(k)}` : ''}</td><td>${UI.esc(k.fatura_no || '-')}</td>
                      <td class="num">${k.kalem_sayisi}</td><td class="num">${k.toplam_adet}</td><td class="num">${UI.tl(k.toplam_tutar)}</td>
                      <td class="actions-col"><button class="secondary" data-detay="${k.id}">Detay</button></td></tr>`
                  )
                  .join('')
              : '<tr><td colspan="8" class="empty-state">Henüz mal kabul yok</td></tr>'
          }</tbody></table>
        </div>
        <section class="form-panel genis" id="mk-panel" data-baslik="Yeni Mal Kabul" hidden>
          <div class="form-grid">
            <div class="span-2"><label for="mk-tedarikci">Tedarikçi</label><select id="mk-tedarikci"><option value="">-</option>${tedarikciler.map((t) => `<option value="${t.id}">${UI.esc(t.firma_adi)}</option>`).join('')}</select></div>
            <div><label for="mk-fatura">Fatura / İrsaliye No</label><input id="mk-fatura" /></div>
            <div><label for="mk-tarih">Fatura Tarihi</label><input id="mk-tarih" type="date" value="${UI.bugun()}" /></div>
            <div><label for="mk-efatura">e-Fatura (XML / ZIP)</label><label class="dugme secondary"><input type="file" id="mk-efatura" accept=".xml,.zip,application/xml,text/xml,application/zip" hidden />e-Fatura yükle</label></div>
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
          <div class="form-grid">
            <div><label for="mk-okut">Karekod / Barkod Okut</label><input id="mk-okut" placeholder="Okutun ve Enter (ürün, parti, SKT dolar)" /></div>
            <div><label for="mk-ilac-ara">veya Ürün Seç</label>${window.UrunSecici.html({ id: 'mk-ilac' })}</div>
            <div class="form-actions"><button type="button" class="secondary" id="mk-ekle">+ Ekle</button></div>
          </div>
          <div class="tablo-kaydir">
            <table><thead><tr><th>Ürün</th><th>Adet</th><th>MF</th><th>Alış Fiyatı</th><th>Parti No</th><th>SKT</th><th class="num">Birim Maliyet</th><th class="num">Tutar</th><th></th></tr></thead>
            <tbody id="mk-satirlar"></tbody></table>
          </div>
          <div class="form-actions">
            <label style="margin:0"><input type="checkbox" id="mk-alis-guncelle" style="width:auto" checked /> Ürünlerin alış fiyatını birim maliyete güncelle</label>
            <div class="spacer"></div>
            <b id="mk-toplam"></b>
            <button id="mk-kaydet">Mal Kabulü Kaydet</button>
          </div>
          <div class="toolbar">
            <label for="mk-skt-ay" style="margin:0">${UI.esc(WebDil.t('SKT uyarısı: kaç aydan az kalırsa'))}</label>
            <input type="number" id="mk-skt-ay" min="0" max="60" step="1" value="${sktAy}" style="width:76px" aria-describedby="mk-skt-ay-ipucu" />
            <small class="form-ipucu" id="mk-skt-ay-ipucu">${UI.esc(WebDil.t('0 yazılırsa yalnız geçmiş SKT uyarılır.'))}</small>
          </div>
          <details class="yardim"><summary>Nasıl kullanılır?</summary><p class="form-ipucu">MF (mal fazlası): bedelsiz gelen adet. Örn. 10+1'de adet 10, MF 1 girilir; stoğa 11 girer, birim maliyet düşer.</p></details>
        </section>
      `;
      const okuyucu = document.getElementById('mk-okut');
      const belgeNo = document.getElementById('mk-fatura');
      const taslakVar = () => satirlar.length > 0 || Boolean(faturaId || okuyucu.value || belgeNo.value);
      if (typeof SayfaIsleri !== 'undefined') {
        const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
        const yeniKabul = ustMenu.querySelector('[data-form-ac="mk-panel"]');
        const panel = container.querySelector('#mk-panel');
        if (panel) {
          panel.addEventListener('form-panel:acildi', () => yeniKabul?.classList.add('secondary'));
          panel.addEventListener('form-panel:kapandi', () => yeniKabul?.classList.remove('secondary'));
        }
        SayfaIsleri.taslak?.(container, taslakVar);
      }
      const panelAc = () => window.FormPanel?.ac(container.querySelector('#mk-panel'));
      const yenile = () => {
        container.removeEventListener?.('eczam:sayfa-gosterildi', taslagiGoster);
        window.FormPanel?.kapat(kaydetDugmesi);
        return view.render(container);
      };
      const taslagiGoster = () => {
        if (taslakVar() && container.querySelector('#mk-panel')?.hidden) panelAc();
      };
      container.addEventListener('eczam:sayfa-gosterildi', taslagiGoster);
      satirlariCiz();
      psfBagla(document.getElementById('mk-satirlar'));
      psfBagla(document.getElementById('mk-psf-sonuc'));

      document.getElementById('mk-skt-ay').addEventListener('change', UI.kilitli(async (e) => {
        try {
          sktAy = (await Api.put('/api/mal-kabul/skt-uyari', { ay: e.target.value })).ay;
          satirlariCiz();
          UI.toast(WebDil.t('SKT uyarı süresi kaydedildi'), 'success');
        } catch (err) {
          e.target.value = String(sktAy);
          UI.toast(err.message, 'error');
        }
      }));
      window.UrunSecici.kur(container);
      document.getElementById('mk-ekle').addEventListener('click', () => {
        const ilac = window.UrunSecici.al(document.getElementById('mk-ilac'));
        if (ilac) satirEkle(ilac);
        else UI.toast('Ürün seçin', 'error');
      });
      okuyucu.addEventListener('keydown', async (e) => {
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
            if (sonuc.geri_cagirma) UI.toast(WebDil.t('{urun}: {parti} partisi geri çağrıldı', { urun: sonuc.ilac.ad, parti: k.parti_no }), 'error');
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
      async function siparistenDoldur() {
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
      }
      seciliSiparis.addEventListener('change', siparistenDoldur);
      document.getElementById('mk-okutmaya-basla').addEventListener('click', () => {
        fiyatTaslagi = new Map([...fiyatTaslagi, ...satirlar.map((s) => [s.ilac_id, s.alis_fiyati])]);
        if (faturaId) {
          const fiyatlar = new Map(satirlar.map((s) => [s.fatura_kalem_id, s.alis_fiyati]));
          okutmaPlani = faturaTaslagi.map((s) => ({ ...s, alis_fiyati: fiyatlar.get(s.fatura_kalem_id) ?? s.alis_fiyati }));
        }
        satirlar = [];
        satirlariCiz();
        okuyucu.focus();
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
        if (e.target.dataset.alan === 'skt') tr.querySelector('.mk-skt-uyari').innerHTML = sktUyarisi(s.skt);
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
        // Seçenek, kayıtlıysa (kaldırılabilsin) ya da bir paket satırına 1 yazılınca görünür
        const paketSorulur = () => v.paket_varsayilani || v.satirlar.some((s) => s.koli?.tur === 'paket' && s.koli.kutu_adedi === 1 && !s.koli.kilitli);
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
          <h3 class="modal-genis modal-cok-genis">${f.ettn ? 'e-Fatura önizleme' : WebDil.t('Fatura önizleme')}</h3>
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
              (s, i) => `<tr><td>${UI.esc(s.ad)}${psfHtml(s.psf_uyarisi, v.fatura_id, s.fatura_kalem_id)}</td><td>${UI.esc(s.barkod || '-')}</td><td class="num"><span data-ef-adet="${i}">${s.adet}</span>${koliHtml(s, i)}</td><td class="num" data-ef-mf="${i}">${mfHtml(s)}</td>
                <td class="num ef-fiyat" data-i="${i}">${UI.tl(s.birim_fiyat_kdv_dahil)}</td><td class="num ef-maliyet" data-i="${i}">${maliyetMetni(s, true)}</td><td class="num ef-degisim" data-i="${i}">${degisim(s, true)}</td><td>${UI.esc([s.parti_no, s.skt].filter(Boolean).join(' / ') || '-')}</td>
                <td>${window.UrunSecici.html({ id: 'ef-' + i, gerekli: false })}
                  ${!s.ilac_id && s.titck ? `<br><button type="button" class="secondary" data-ef-titck="${i}" style="margin-top:4px">TİTCK'dan kataloğa ekle</button>` : ''}
                  ${s.ilac_id && s.eslesme === 'ad' ? '<br><small class="form-ipucu">adla eşleşti, kontrol edin</small>' : ''}</td></tr>`
            )
            .join('')}</tbody></table></div>
          ${v.satirlar.some((s) => s.koli && !s.koli.kutu_adedi) ? `<p class="form-ipucu">${UI.esc(WebDil.t('Koli ya da paket yazan satırda 1 kolinin kaç kutu olduğunu bir kez girin; bu depo ve ürün için hatırlanır. Satır tutarı değişmez.'))}</p>` : ''}
          ${v.satirlar.some((s) => s.koli?.tur === 'paket') ? `<label id="ef-paket-alan" style="font-weight:normal" ${paketSorulur() ? '' : 'hidden'}><input type="checkbox" id="ef-paket" style="width:auto" ${v.paket_varsayilani ? 'checked' : ''} /> ${UI.esc(WebDil.t('Bu depoda paket = 1 kutu (bütün ürünler)'))}</label>` : ''}
          <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Vazgeç</button>${v.fatura_id && v.stoga_aktarilabilir ? `<button type="button" class="secondary" id="ef-bagla">${UI.esc(WebDil.t('Daha önce girilen mala bağla'))}</button>` : ''}<button type="button" id="ef-aktar" ${v.stoga_aktarilabilir === false ? 'disabled' : ''}>Forma aktar</button></div>`);
        psfBagla(modal);
        const seciciler = v.satirlar.map((satir, i) => {
          const secici = window.UrunSecici.bagla(modal.querySelector('#ef-' + i).closest('[data-urun-secici]'));
          if (satir.ilac_id) secici.sec({ id: satir.ilac_id, ad: satir.ilac_adi });
          return secici;
        });
        modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
        if (v.fatura_id && v.stoga_aktarilabilir) {
          modal.querySelector('#ef-bagla').addEventListener('click', () => girisSec(v.fatura_id, modal.querySelector('#ef-ted').value, async () => {
            UI.closeModal(modal);
            await yenile();
          }));
        }
        const fiyatlariCiz = () => {
          modal.querySelectorAll('.ef-fiyat').forEach((td) => {
            const s = v.satirlar[Number(td.dataset.i)];
            td.textContent = UI.tl(kdvDahil ? s.birim_fiyat_kdv_dahil : s.birim_fiyat_kdv_haric);
          });
          modal.querySelectorAll('.ef-maliyet').forEach((td) => {
            td.textContent = maliyetMetni(v.satirlar[Number(td.dataset.i)], kdvDahil);
          });
          modal.querySelectorAll('.ef-degisim').forEach((td) => (td.innerHTML = degisim(v.satirlar[Number(td.dataset.i)], kdvDahil)));
        };
        modal.querySelector('#ef-fiyat').addEventListener('change', (e) => {
          kdvDahil = e.target.value === 'dahil';
          fiyatlariCiz();
        });
        const koliYaz = (i, n) => {
          const s = v.satirlar[i];
          s.koli.kutu_adedi = n;
          koliHesapla(s);
          modal.querySelector(`[data-ef-adet="${i}"]`).textContent = s.adet;
          modal.querySelector(`[data-ef-mf="${i}"]`).innerHTML = mfHtml(s);
          // Sayı değişti: "önceki kayıttan" notu artık doğru değildir
          modal.querySelector(`[data-ef-koli="${i}"]`).closest('.mk-koli').querySelector('[data-koli-notu]')?.remove();
        };
        modal.querySelectorAll('[data-ef-koli]').forEach((alan) => alan.addEventListener('input', () => {
          const i = Number(alan.dataset.efKoli);
          const n = Number(alan.value);
          koliYaz(i, Number.isInteger(n) && n >= 1 && n <= 10000 ? n : null);
          Object.assign(v.satirlar[i].koli, { degisti: true, kaynak: null });
          const paketAlani = modal.querySelector('#ef-paket-alan');
          if (paketAlani) paketAlani.hidden = !paketSorulur();
          fiyatlariCiz();
        }));
        if (v.satirlar.some((s) => s.koli?.tur === 'paket')) modal.querySelector('#ef-paket').addEventListener('change', UI.kilitli(async (e) => {
          const kutu = e.target;
          kutu.disabled = true;
          try {
            await Api.put('/api/mal-kabul/paket-varsayilani', { acik: kutu.checked, birim: 'paket', fatura_id: v.fatura_id || null, tedarikci_vkn: f.tedarikci.vkn || null, tedarikci_ad: f.tedarikci.ad || null });
            v.paket_varsayilani = kutu.checked;
            v.satirlar.forEach((s, i) => {
              if (s.koli?.tur !== 'paket' || s.koli.kilitli) return;
              const alan = modal.querySelector(`[data-ef-koli="${i}"]`);
              // Ürünün kendi çarpanı ve elle yazılmış başka bir sayı korunur
              if (kutu.checked && s.koli.kaynak !== 'urun' && (!s.koli.kutu_adedi && !alan.value || s.koli.kutu_adedi === 1)) {
                alan.value = '1';
                koliYaz(i, 1);
                Object.assign(s.koli, { kaynak: 'depo', degisti: false });
              } else if (!kutu.checked && s.koli.kaynak === 'depo') {
                alan.value = '';
                koliYaz(i, null);
                s.koli.kaynak = null;
              }
            });
            fiyatlariCiz();
            UI.toast(WebDil.t(kutu.checked ? 'Bu depoda 1 paket, 1 kutu sayılacak' : 'Depo geneli paket kaydı kaldırıldı'), 'success');
          } catch (err) {
            kutu.checked = !kutu.checked;
            UI.toast(err.message, 'error');
          } finally {
            kutu.disabled = false;
            modal.querySelector('#ef-paket-alan').hidden = !paketSorulur();
          }
        }));
        const tedUyari = modal.querySelector('#ef-ted-uyari');
        if (tedUyari) modal.querySelector('#ef-ted').addEventListener('change', () => { tedUyari.hidden = true; });
        const tedEkle = modal.querySelector('#ef-ted-ekle');
        if (tedEkle) {
          tedEkle.addEventListener('click', UI.kilitli(async () => {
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
          }));
        }
        modal.addEventListener('click', UI.kilitli(async (e) => {
          const b = e.target.closest('[data-ef-titck]');
          if (!b) return;
          const s = v.satirlar[Number(b.dataset.efTitck)];
          const fiyat = await UI.sor(s.titck.ad + '\n' + WebDil.t('Satış fiyatı (TL):'));
          if (fiyat === null) return;
          const satis_fiyati = SayiAlani.sorulan(fiyat);
          if (satis_fiyati === null) return;
          try {
            const r = await Api.post('/api/titck/urune-ekle', { barkod: s.titck.barkod, satis_fiyati, alis_fiyati: s.birim_fiyat_kdv_dahil });
            seciciler[Number(b.dataset.efTitck)].sec(r);
            b.remove();
            UI.toast('Ürün kataloğa eklendi', 'success');
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
        modal.querySelector('#ef-aktar').addEventListener('click', UI.kilitli(async () => {
          if (SayiAlani.engel(modal)) return;
          for (const [i, secici] of seciciler.entries()) {
            const s = v.satirlar[i];
            const ilac = secici.urun();
            if (!s.koli || s.koli.kilitli || !ilac) continue;
            if (!s.koli.kutu_adedi) {
              modal.querySelector(`[data-ef-koli="${i}"]`).focus();
              return UI.toast(WebDil.t('{urun}: 1 {birim} içinde kaç kutu olduğunu girin', { urun: s.ad, birim: WebDil.t(s.koli.tur) }), 'error');
            }
            // Depo geneli kayıttan gelen 1, ürünün kendi çarpanı olarak yazılmaz (sunucu farklıysa durdurur)
            if (!s.koli.degisti && (ilac.id === s.ilac_id || s.koli.kaynak === 'depo')) continue;
            try {
              await Api.put('/api/mal-kabul/koli-carpani', { ilac_id: ilac.id, kutu_adedi: s.koli.kutu_adedi, birim: s.koli.birim,
                fatura_id: v.fatura_id || null, fatura_kalem_id: s.fatura_kalem_id || null, tedarikci_vkn: f.tedarikci.vkn || null, tedarikci_ad: f.tedarikci.ad || null, fatura_no: f.no || null, ettn: f.ettn || null });
              s.koli.degisti = false;
            } catch (err) { return UI.toast(err.message, 'error'); }
          }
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
              adet, mf, alis_fiyati: fiyat ?? (adet ? '' : 0), parti_no: s.parti_no || '', skt: s.skt || '',
              ...(s.mf_belirsiz ? { mf_belirsiz: true } : {}),
              ...(s.koli ? { koli_carpani: s.koli.kutu_adedi } : {})
            });
          });
          if (!yeni.length) return UI.toast('Aktarılacak eşleşmiş satır yok', 'error');
          satirlar = yeni;
          faturaTaslagi = yeni.map((s) => ({ ...s }));
          okutmaPlani = null;
          const tedId = modal.querySelector('#ef-ted').value;
          if (tedId) document.getElementById('mk-tedarikci').value = tedId;
          belgeNo.value = f.no || '';
          if (f.tarih) document.getElementById('mk-tarih').value = f.tarih;
          faturaVkn = f.tedarikci.vkn || null;
          faturaSatici = f.tedarikci.ad || null;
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
          if (window.FormPanel && container.querySelector('#mk-panel').hidden) panelAc();
          const atlanan = v.satirlar.length - yeni.length;
          UI.toast(`${yeni.length} satır forma aktarıldı${atlanan ? `, ${atlanan} satır atlandı` : ''}. Kontrol edip kaydedin.`, atlanan ? 'info' : 'success');
        }));
      }

      const kaydetDugmesi = document.getElementById('mk-kaydet');
      let sonIstek;
      kaydetDugmesi.addEventListener('click', UI.kilitli(async () => {
        if (!satirlar.length) {
          UI.toast('En az bir kalem ekleyin', 'error');
          return;
        }
        // Cift tiklama ayni mal kabulu iki kez gondermesin
        if (kaydetDugmesi.disabled) return;
        if (SayiAlani.engel(tbody)) return;
        if (satirlar.some((s) => Number(s.adet) > 0 && s.alis_fiyati === '')) return UI.toast('Ücretli kutular için alış fiyatını girin', 'error');
        kaydetDugmesi.disabled = true;
        const onaylar = {};
        const gonder = () => {
          const veri = {
            skt_bos_sor: true,
            pesin_sor: true,
            ...onaylar,
            tedarikci_id: Number(document.getElementById('mk-tedarikci').value) || null,
            siparis_id: Number(document.getElementById('mk-siparis').value) || null,
            fatura_no: belgeNo.value || null,
            fatura_tarihi: document.getElementById('mk-tarih').value || null,
            alis_fiyati_guncelle: document.getElementById('mk-alis-guncelle').checked,
            tedarikci_vkn: faturaVkn,
            tedarikci_ad: faturaSatici,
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
            const kod = err.data?.kod;
            if (kod === 'tedarikci_secin' && err.data.tedarikci) {
              const secim = await window.TedarikciSecimi.sec(err.data.tedarikci);
              if (!secim) return;
              onaylar.tedarikci_secimi = secim;
              continue;
            }
            if (kod === 'skt_bos' && onaylar.skt_bos_onay === undefined) {
              const karar = await UI.sktBosSor(err.message);
              if (karar === null) return;
              onaylar.skt_bos_onay = karar;
              continue;
            }
            if (kod === 'pesin_kaynak_sor' && onaylar.pesin_kaynak === undefined) {
              const kaynak = await UI.pesinKaynakSor(err.data);
              if (!kaynak) return;
              onaylar.pesin_kaynak = kaynak;
              continue;
            }
            if (kod === 'alis_dususu' && onaylar.alis_dususu_onay === undefined) {
              onaylar.alis_dususu_onay = await dususSor(err.message);
              continue;
            }
            const onay = kod === 'faturasiz_kabul_var' ? 'faturasiz_kabul_onay' : kod === 'skt_gecmis' ? 'skt_gecmis_onay' : kod === 'geri_cagirma' ? 'geri_cagirma_onay' : err.data?.mukerrer || kod === 'elle_borc_var' ? 'mukerrer_onay' : null;
            if (!onay || onaylar[onay]) throw err;
            if (faturaId && kod !== 'elle_borc_var' && onay !== 'skt_gecmis_onay' && onay !== 'geri_cagirma_onay') {
              const karar = await faturasizKarari(err.message);
              if (karar === 'bagla') return void girisSec(faturaId, document.getElementById('mk-tedarikci').value, yenile);
              if (!karar) return;
              onaylar[onay] = true;
              continue;
            }
            if (!(await UI.onay(`${err.message} ${WebDil.t('Yine de stoğa kaydedilsin mi?')}`, { onayMetni: 'Stoğa kaydet', tehlikeli: true }))) return;
            onaylar[onay] = true;
          }
          UI.toast(`Mal kabul #${k.id} kaydedildi, stoğa işlendi`, 'success');
          if (k.pesin_kasadan) UI.toast(WebDil.t('Peşin ödeme kasadan düşüldü'), 'success');
          if (k.skt_uyarilari?.length) UI.toast(WebDil.t('Miadı yakın ürün girildi: {liste}', { liste: k.skt_uyarilari.map((u) => `${u.ad} (${UI.tarih(u.skt)})`).join(', ') }), 'info');
          await yenile();
          if (k.psf_uyarilari?.length) document.getElementById('mk-psf-sonuc').innerHTML = k.psf_uyarilari.map((u) => psfHtml(u, u.fatura_id, u.fatura_kalem_id)).join('');
          if (k.fiyat_onerileri && k.fiyat_onerileri.length) fiyatOnerisiGoster(k.fiyat_onerileri);
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          if (kaydetDugmesi.isConnected) kaydetDugmesi.disabled = false;
        }
      }));
      container.querySelectorAll('[data-detay]').forEach((b) => b.addEventListener('click', () => detayGoster(Number(b.dataset.detay))));

      // Alis Faturalari ekranindan "Stoga al": faturanin satirlari onizlemeyle acilir
      let bekleyenFatura = null;
      const psfFaturasi = Number(sorgu.get('psf')) || null;
      try {
        bekleyenFatura = Number(sessionStorage.getItem('eczam:fatura-stok')) || null;
        sessionStorage.removeItem('eczam:fatura-stok');
      } catch {
        /* sessionStorage yok */
      }
      bekleyenFatura = psfFaturasi || Number(sorgu.get('fatura')) || bekleyenFatura;
      const siparis = sorgu.get('siparis') || sorgu.get('siparis_id');
      const kod = sorgu.get('karekod') || sorgu.get('barkod') || sorgu.get('kod');
      if (psfFaturasi || sorgu.has('fatura') || siparis || kod || sorgu.has('taslak') || sorgu.has('okut')) {
        if (location.hash.startsWith('#mal-kabul?')) history.replaceState(history.state, '', '#mal-kabul');
        panelAc();
      } else if (bekleyenFatura) panelAc();
      if (!bekleyenFatura && siparis && bekleyen.some((s) => String(s.id) === siparis)) {
        seciliSiparis.value = siparis;
        await siparistenDoldur();
      }
      if (!bekleyenFatura && (kod || sorgu.has('okut'))) {
        okuyucu.value = kod || '';
        okuyucu.focus();
      }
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
            <td class="num">${o.degisim_yuzde === null ? '—' : `<span class="badge ${o.degisim_yuzde > 0 ? 'danger' : 'ok'}">${o.degisim_yuzde > 0 ? '+' : ''}%${o.degisim_yuzde.toLocaleString('tr-TR')}</span>`}</td><td class="num">${UI.tl(o.satis_fiyati)}</td>
            <td><input type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="0" data-fiyat="${i}" value="${o.onerilen_satis ?? ''}" style="width:100px" aria-label="${UI.esc(o.ad)} ${WebDil.t('Yeni satış fiyatı')}" /></td></tr>`
        )
        .join('')}</tbody></table></div>
      <div class="modal-actions"><button class="secondary" data-action="kapat">Şimdilik değiştirme</button><button id="fo-uygula">Seçilenleri güncelle</button></div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
    m.querySelector('#fo-uygula').addEventListener('click', UI.kilitli(async () => {
      if (SayiAlani.engel(m)) return;
      const fiyatlar = [...m.querySelectorAll('[data-sec]:checked')].map((c) => ({ ilac_id: liste[Number(c.dataset.sec)].ilac_id, satis_fiyati: Number(m.querySelector(`[data-fiyat="${c.dataset.sec}"]`).value) }));
      if (!fiyatlar.length) return UI.closeModal(m);
      try {
        const r = await Api.post('/api/mal-kabul/satis-fiyatlari', { fiyatlar });
        UI.toast(`${r.guncellenen} ürünün satış fiyatı güncellendi`, 'success');
        UI.closeModal(m);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  Views.malKabul = view;
})();
