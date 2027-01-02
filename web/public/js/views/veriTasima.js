/* global SayfaIsleri */
// Veri tasima sihirbazi: baska eczane programlarindan alinan Excel / CSV / DBF / yedek dosyalarini
// analiz eder, tur ve sutun eslesmesini gosterir, onizleme ile kac kaydin eklenecegini soyler ve aktarir.
(function () {
  const ALAN_ADI = {
    ad: 'Ürün adı', barkod: 'Barkod', satis_fiyati: 'Satış fiyatı (PSF)', alis_fiyati: 'Alış fiyatı', stok: 'Stok adedi', kategori: 'Kategori', uretici: 'Üretici / firma',
    etken_madde: 'Etken madde', receteli: 'Reçeteli mi', recete_turu: 'Reçete türü', kritik_stok: 'Kritik stok', skt: 'SKT', raf_konumu: 'Raf yeri', parti_no: 'Parti no',
    ad_soyad: 'Ad soyad', soyad: 'Soyad', tc_no: 'TC kimlik no', telefon: 'Telefon', email: 'E-posta', adres: 'Adres', dogum_tarihi: 'Doğum tarihi', saglik_notu: 'Not / sağlık notu',
    bakiye: 'Bakiye (devir)', alacak: 'Alacak / ödenen (bakiyeden düşülür)', firma_adi: 'Firma adı', vergi_no: 'Vergi no', yetkili: 'Yetkili', vade_gun: 'Vade (gün)',
    tarih: 'Satış tarihi', adet: 'Satılan adet', tutar: 'Satır tutarı', birim_fiyat: 'Birim fiyat', odeme_tipi: 'Ödeme türü', fis_no: 'Fiş / belge no'
  };
  const TUR = { urun: 'Ürün / stok', musteri: 'Müşteri / hasta', tedarikci: 'Tedarikçi / depo', gecmis_satis: 'Geçmiş satışlar (yalnız görüntüleme)', atla: '— Aktarma —' };
  let durum = { token: null, tablolar: [], alanlar: null, uyarilar: [], firebirdDosyalari: [], oneriler: [], zipler: [], sunucular: null, aktifKaynakProfili: null };
  const AKTARIM_ANAHTARI = 'eczam:veri-tasima:son-aktarim';
  let bekleyenAktarim = null;
  const bekleyenGeriAlmalar = new Set();

  const cev = (metin, d = {}) => (typeof WebDil === 'undefined' ? metin.replace(/\{(\w+)\}/g, (_, k) => d[k]) : WebDil.t(metin, d));
  const say = (n) => Number(n || 0).toLocaleString('tr-TR');
  const seciliMi = (t) => (t.nesne_turu ? Boolean(t.secilen_tur) && t.secilen_tur !== 'atla' : (t.secilen_tur || t.tur) !== 'atla');
  // Sayı sütunundaki değer Türkçe ondalıkla gösterilir; binlik ayıracı konmaz (barkod da sayı olabilir)
  const hucreMetni = (h) => (h == null ? '' : (typeof h === 'number' ? String(h).replace('.', ',') : String(h)).slice(0, 40));
  const aramaMetni = (s) => String(s ?? '').toLocaleLowerCase('tr-TR').normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i');
  const dikkatHtml = (liste) => (liste?.length ? `<ul data-dikkat style="margin:6px 0 0;padding-left:18px;color:var(--warning)">${liste.map((x) => `<li>${UI.esc(x)}</li>`).join('')}</ul>` : '');

  const alanSecenek = (tur, secili) =>
    `<option value="">—</option>${(durum.alanlar[tur] || [])
      .filter((a) => !(tur === 'musteri' && a === 'ad'))
      .map((a) => `<option value="${a}" ${secili === a ? 'selected' : ''}>${UI.esc(ALAN_ADI[a] || a)}</option>`)
      .join('')}`;

  function pencereAc(container, html) {
    const modal = SayfaIsleri.pencereAc(container, html);
    modal.dataset.sayfadaSakla = '';
    return modal;
  }

  function onayPenceresi(container, baslik, mesaj, onayMetni = 'Onayla', tehlikeli = false, ekHtml = '') {
    return new Promise((resolve) => {
      const bitir = (sonuc) => {
        kapanis.disconnect();
        if (m.isConnected) UI.closeModal(m);
        resolve(sonuc);
      };
      const m = pencereAc(container, `<h3>${UI.esc(baslik)}</h3>
        <p>${UI.esc(mesaj)}</p>${ekHtml}
        <div class="modal-actions">
          <button class="secondary" data-action="vazgec">Vazgeç</button>
          <button class="${tehlikeli ? 'danger' : ''}" data-action="onay">${UI.esc(onayMetni)}</button>
        </div>`);
      const kapanis = new MutationObserver(() => {
        if (m.isConnected) kapanis.observe(m.parentNode, { childList: true });
        else bitir(false);
      });
      if (!m.isConnected) return bitir(false);
      kapanis.observe(document.body, { childList: true });
      kapanis.observe(m.parentNode, { childList: true });
      m.querySelector('[data-action="vazgec"]').addEventListener('click', () => bitir(false));
      m.querySelector('[data-action="onay"]').addEventListener('click', () => bitir(true));
      m.addEventListener('click', (e) => {
        if (e.target === m) bitir(false);
      });
    });
  }

  function karsilastirmaHtml(k, baslik = 'Karşılaştırma özeti') {
    if (!k || !k.dosya || !k.yazilan) return '';
    const satirlar = [
      ['Ürün sayısı', k.dosya.urun_sayisi, k.yazilan.urun_sayisi, k.fark?.urun_sayisi, false],
      ['Toplam stok adedi', k.dosya.toplam_stok, k.yazilan.toplam_stok, k.fark?.toplam_stok, false],
      ['Stok değeri (alış)', k.dosya.stok_degeri, k.yazilan.stok_degeri, k.fark?.stok_degeri, true],
      ['Müşteri sayısı', k.dosya.musteri_sayisi, k.yazilan.musteri_sayisi, k.fark?.musteri_sayisi, false],
      ['Toplam veresiye bakiyesi', k.dosya.toplam_veresiye_bakiyesi, k.yazilan.toplam_veresiye_bakiyesi, k.fark?.toplam_veresiye_bakiyesi, true],
      ['Tedarikçi sayısı', k.dosya.tedarikci_sayisi, k.yazilan.tedarikci_sayisi, k.fark?.tedarikci_sayisi, false],
      ['Toplam tedarikçi bakiyesi', k.dosya.tedarikci_bakiyesi, k.yazilan.tedarikci_bakiyesi, k.fark?.tedarikci_bakiyesi, true]
    ].filter(([, d, y]) => Number(d || 0) !== 0 || Number(y || 0) !== 0);
    if (!satirlar.length && !(k.fark_satirlari && k.fark_satirlari.length)) return '';
    const bicim = (v, para) => (para ? UI.tl(v || 0) : Number(v || 0).toLocaleString('tr-TR'));
    const farklar = Array.isArray(k.fark_satirlari) ? k.fark_satirlari : [];
    return `<div style="margin-top:12px">
      <h4 style="margin:0 0 6px">${UI.esc(baslik)}</h4>
      ${
        satirlar.length
          ? `<div class="tablo-kaydir"><table><thead><tr><th>Kalem</th><th class="num">Dosyada</th><th class="num">Yazılan</th><th class="num">Fark</th></tr></thead><tbody>
              ${satirlar
                .map(([ad, d, y, f, para]) => {
                  const farkVar = Math.abs(Number(f || 0)) > 0.001;
                  return `<tr><td>${UI.esc(ad)}</td><td class="num">${bicim(d, para)}</td><td class="num">${bicim(y, para)}</td><td class="num" style="${farkVar ? 'color:var(--warning);font-weight:600' : ''}">${bicim(f || 0, para)}</td></tr>`;
                })
                .join('')}
            </tbody></table></div>`
          : ''
      }
      ${
        farklar.length
          ? `<details style="margin-top:8px"><summary><b>Farkı oluşturan satırlar (${(k.fark_satir_sayisi || farklar.length).toLocaleString('tr-TR')})</b></summary>
              <div class="tablo-kaydir" style="margin-top:6px;max-height:220px;overflow:auto"><table><thead><tr><th>Satır</th><th>Durum</th><th>Neden</th></tr></thead><tbody>
                ${farklar
                  .slice(0, 50)
                  .map(
                    (fs) => `<tr><td class="num">${UI.esc(fs.satir)}</td><td><span class="badge ${fs.durum === 'hatali' ? 'danger' : 'warn'}">${fs.durum === 'hatali' ? 'Hatalı' : 'Atlandı'}</span></td><td>${UI.esc(fs.neden)}</td></tr>`
                  )
                  .join('')}
              </tbody></table></div>
            </details>`
          : ''
      }
    </div>`;
  }

  const gecmisMi = (t) => (t.secilen_tur || t.tur) === 'gecmis_satis';
  const gunAraligi = (a, b) => (a === b ? UI.tarih(a) : `${UI.tarih(a)} – ${UI.tarih(b)}`);
  // Geçmiş satışların dökümü (deneme ve sonuç)
  function gecmisOzetHtml(g) {
    if (!g?.satir) return '';
    const liste = g.eslesmeyen_urunler || [];
    return `<div data-gecmis-ozeti style="margin-top:8px;overflow-wrap:anywhere">
      <p class="form-ipucu" style="margin:0">${UI.esc(cev('{aralik} · {adet} adet · {tutar}', { aralik: gunAraligi(g.ilk_tarih, g.son_tarih), adet: say(g.adet), tutar: UI.tl(g.tutar_kurus / 100) }))}<br>
        ${UI.esc(cev('{n} satır ürününe, {m} satır müşterisine bağlandı.', { n: say(g.eslesen), m: say(g.musterili) }))}</p>
      ${liste.length ? `<details style="margin-top:6px"><summary>${UI.esc(cev('Eşleşmeyen ürünler ({n})', { n: say(g.eslesmeyen_urun_sayisi) }))}</summary>
        <div class="tablo-kaydir" style="max-height:200px;overflow:auto" role="region" tabindex="0" aria-label="${UI.esc(cev('Eşleşmeyen ürünler'))}">${eslesmeyenTablosu(liste)}</div></details>` : ''}
    </div>`;
  }
  const eslesmeyenTablosu = (liste) => `<table><thead><tr><th>${cev('Ürün adı')}</th><th>${cev('Barkod')}</th><th class="num">${cev('Satır')}</th><th class="num">${cev('Adet')}</th></tr></thead><tbody>
    ${liste.map((u) => `<tr><td>${UI.esc(u.urun_adi || '—')}</td><td>${UI.esc(u.barkod || '—')}</td><td class="num">${say(u.satir)}</td><td class="num">${say(u.adet)}</td></tr>`).join('')}</tbody></table>`;
  async function eslesmeyenleriGoster(container) {
    const m = pencereAc(container, `<h3 class="modal-genis">${cev('Eski program satışlarında eşleşmeyen ürünler')}</h3>
      <p class="form-ipucu">${cev('Bu satışlar kendi adıyla saklanır. Aynı barkodla ürün eklerseniz satışlar o ürünün kartında görünür; ada bakarak eşleştirme yapılmaz.')}</p>
      <div data-liste role="status">${cev('Yükleniyor…')}</div>
      <div class="modal-actions"><button type="button" class="secondary" data-onceki hidden>${cev('Önceki')}</button><button type="button" class="secondary" data-sonraki hidden>${cev('Sonraki')}</button><button data-action="kapat">${cev('Kapat')}</button></div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
    const kutu = m.querySelector('[data-liste]');
    let sayfa = 1;
    const yukle = async () => {
      try {
        const r = await Api.get(`/api/veri-tasima/gecmis-satis/eslesmeyen?sayfa=${sayfa}${cokSubeli() ? `&sube_id=${durum.subeId}` : ''}`);
        sayfa = r.sayfa;
        kutu.innerHTML = r.toplam ? `<p class="form-ipucu">${UI.esc(cev('{n} ürün · sayfa {s} / {t}', { n: say(r.toplam), s: r.sayfa, t: r.sayfa_sayisi }))}</p>
          <div class="tablo-kaydir" role="region" tabindex="0" aria-label="${UI.esc(cev('Eşleşmeyen ürünler'))}">${eslesmeyenTablosu(r.urunler)}</div>` : `<p>${cev('Eşleşmeyen ürün yok.')}</p>`;
        m.querySelector('[data-onceki]').hidden = r.sayfa <= 1;
        m.querySelector('[data-sonraki]').hidden = r.sayfa >= r.sayfa_sayisi;
      } catch (err) {
        kutu.textContent = err.message;
      }
    };
    m.querySelector('[data-onceki]').addEventListener('click', UI.kilitli(() => { sayfa--; return yukle(); }));
    m.querySelector('[data-sonraki]').addEventListener('click', UI.kilitli(() => { sayfa++; return yukle(); }));
    await yukle();
  }

  function sayiyaEk(n) {
    const abs = Math.abs(Number(n));
    const son = abs % 10;
    const sonIki = abs % 100;
    if (son === 0) {
      if (sonIki === 0) return "'ü";
      if (sonIki === 20 || sonIki === 50) return "'si";
      if (sonIki === 40 || sonIki === 60 || sonIki === 90) return "'ı";
      if (sonIki === 70 || sonIki === 80) return "'i";
      return "'u";
    }
    if (son === 1 || son === 5 || son === 8) return "'i";
    if (son === 2 || son === 7) return "'si";
    if (son === 3 || son === 4) return "'ü";
    if (son === 6) return "'sı";
    return "'u";
  }

  // Silinmiş ya da pasif işaretli satırları dışarıda bırakma önerisi
  function bayrakHtml(t) {
    if (!t.bayraklar?.length) return '';
    const secili = (b) => (t.haric || []).some((h) => h.sutun === b.sutun && h.deger === b.deger);
    return `<fieldset data-bayraklar style="margin:8px 0 0;padding:6px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);min-width:0">
      <legend class="form-ipucu" style="margin:0">${cev('Silinmiş ya da pasif kayıtlar')}</legend>
      ${t.bayraklar.map((b, i) => `<label style="display:block;margin:2px 0;font-weight:400"><input type="checkbox" data-haric="${i}" style="width:auto" ${secili(b) ? 'checked' : ''} /> ${UI.esc(cev('{sutun} = {deger} olan {adet} satırı aktarma', { sutun: b.baslik, deger: b.etiket, adet: say(b.adet) }))}</label>`).join('')}
      ${t.bayraklar.some((b) => b.belirsiz) ? `<p class="form-ipucu" style="margin:4px 0 0">${cev('Durum sütununda hangi değerin pasif olduğunu eski programdan kontrol edin.')}</p>` : ''}
    </fieldset>`;
  }

  // ---- Başka tablo ekleme (stok, barkod, fiyat ya da bakiye ayrı tablodaysa) ----
  const tabloKisaAdi = (t) => String(t.kaynak || '').split('›').pop().trim();
  function ekAdaylari(t) {
    const tur = t.secilen_tur || t.tur;
    const var_ = new Set(Object.values(t.secilen_eslestirme || t.eslestirme || {}));
    const ekli = new Set((t.birlestirme || []).map((b) => b.id));
    return durum.tablolar
      .filter((x) => x.id !== t.id && !ekli.has(x.id) && x.grup !== 'bos' && !x.onizleme_hatasi)
      .map((x) => ({ x, yeni: [...new Set(Object.values(x.oneriler?.[tur] || {}))].filter((a) => ['stok', 'barkod', 'satis_fiyati', 'alis_fiyati', 'bakiye', 'telefon', 'tc_no', 'vergi_no', 'etken_madde', 'skt', ...(tur === 'gecmis_satis' ? ['tarih', 'ad', 'adet', 'tutar', 'birim_fiyat', 'odeme_tipi', 'fis_no', 'ad_soyad'] : [])].includes(a) && !var_.has(a)) }))
      .sort((a, b) => b.yeni.length - a.yeni.length || a.x.id - b.x.id);
  }
  function birlestirHtml(t) {
    const adaylar = ekAdaylari(t);
    const bagli = t.birlestirme || [];
    if (!adaylar.length && !bagli.length) return '';
    const e = t.ekTaslak;
    const secenek = (basliklar, secili) => `<option value="">—</option>${basliklar.map((b, i) => `<option value="${i}" ${secili === i ? 'selected' : ''}>${UI.esc(b)}</option>`).join('')}`;
    return `<details data-birlestir ${t.birlestirAcik || bagli.length ? 'open' : ''} style="margin-top:8px">
      <summary>${gecmisMi(t) ? cev('Tarih, fiş ya da ürün bilgisi başka tabloda mı? Tablo ekleyin') : cev('Stok, barkod, fiyat ya da bakiye başka tabloda mı? Tablo ekleyin')}</summary>
      ${bagli.map((b, i) => `<div data-bagli="${b.id}" style="margin:8px 0;border-left:3px solid var(--border);padding-left:10px">
        <b>${UI.esc(tabloKisaAdi(b))}</b> · ${UI.esc(b.baslik)} = ${UI.esc(b.ek_baslik)}
        <button type="button" class="secondary" data-ek-kaldir="${i}" aria-label="${UI.esc(tabloKisaAdi(b))}: ${cev('Kaldır')}">${cev('Kaldır')}</button>
        <div class="form-ipucu">${UI.esc(cev('{eslesen} satır eşleşti, {eslesmeyen} satırın karşılığı yok; eklenen tabloda {kullanilmayan} satır kullanılmadı.', { eslesen: say(b.eslesen), eslesmeyen: say(b.eslesmeyen), kullanilmayan: say(b.kullanilmayan) }))}</div>
        ${b.cok ? `<div class="form-ipucu">${UI.esc(b.topla.length
    ? cev('{n} satırda birden çok kayıt eşleşti: {sutunlar} toplandı, öbür sütunlarda ilk dolu değer alındı.', { n: say(b.cok), sutunlar: b.topla.join(', ') })
    : cev('{n} satırda birden çok kayıt eşleşti: ilk dolu değer alındı.', { n: say(b.cok) }))}</div>` : ''}
        ${b.ana_tekrar ? `<div class="form-ipucu" style="color:var(--warning)">${UI.esc(cev('Aynı anahtar bu tabloda {n} satırda yineleniyor; eklenen değer hepsine yazıldı.', { n: say(b.ana_tekrar) }))}</div>` : ''}
        ${b.uyari ? `<div class="form-ipucu" style="color:var(--warning)">${UI.esc(b.uyari)}</div>` : ''}
      </div>`).join('')}
      ${adaylar.length && bagli.length < 5 ? `<div style="display:grid;gap:8px;grid-template-columns:minmax(0,1fr);max-width:460px;margin-top:8px">
        <label>${cev('Eklenecek tablo')} <select data-ek-tablo ${t.ekCalisiyor ? 'disabled' : ''}><option value="">${cev('Tablo seçin')}</option>${adaylar.map(({ x, yeni }) => `<option value="${x.id}" ${e?.id === x.id ? 'selected' : ''}>${UI.esc(tabloKisaAdi(x))}${yeni.length ? ` (${yeni.map((a) => UI.esc(ALAN_ADI[a])).join(', ')})` : ''}</option>`).join('')}</select></label>
        ${e?.sutunlar ? `<label>${UI.esc(cev('Bu tablodaki bağlantı sütunu'))} <select data-ek-sutun>${secenek(e.sutunlar, e.sutun)}</select></label>
          <label>${UI.esc(cev('Eklenen tablodaki karşılığı'))} <select data-ek-karsi>${secenek(e.ek_sutunlar, e.ek_sutun)}</select></label>
          <label>${UI.esc(cev('Birden çok kayıt eşleşirse'))} <select data-ek-kural><option value="otomatik" ${e.kural === 'ilk' ? '' : 'selected'}>${UI.esc(cev('Stok ve bakiye toplansın, öbürlerinde ilk dolu değer'))}</option><option value="ilk" ${e.kural === 'ilk' ? 'selected' : ''}>${UI.esc(cev('Hepsinde ilk dolu değer'))}</option></select></label>
          <div><button type="button" class="secondary" data-ek-birlestir ${t.ekCalisiyor ? 'disabled' : ''}>${cev('Tabloyu ekle')}</button></div>` : ''}
      </div>` : ''}
      <p class="form-ipucu" role="status" data-ek-durum>${UI.esc(t.ekDurum || '')}</p>
    </details>`;
  }
  async function ekIncele(container, t, ekId) {
    const ek = durum.tablolar.find((x) => x.id === ekId);
    const { token } = durum;
    t.birlestirAcik = true;
    t.ekTaslak = ek ? { id: ekId } : null;
    t.ekDurum = '';
    if (!ek) return kartYenile(container, t);
    const guncel = () => durum.token === token && durum.tablolar.includes(t) && t.ekTaslak?.id === ekId;
    t.ekCalisiyor = true;
    t.ekDurum = cev('Tablo okunuyor ve bağlantı sütunu aranıyor…');
    kartYenile(container, t, '[data-ek-tablo]');
    try {
      if (ek.yalniz_onizleme) {
        if (ek.sql_giris) throw new Error(cev('Bu tablo şifre istiyor. Önce kendi kartında türünü seçip satırlarını okuyun.'));
        await satirlariOku(container, ek);
        if (ek.yalniz_onizleme) throw new Error(ek.okuma_hatasi || cev('Tablo okunamadı.'));
      }
      const r = await SayfaIsleri.izle(container, () => Api.post('/api/veri-tasima/birlestir/oner', { token, id: t.id, ek: ekId }), false);
      if (!guncel()) return;
      const [o] = r.oneriler;
      Object.assign(t.ekTaslak, { sutunlar: r.sutunlar, ek_sutunlar: r.ek_sutunlar, sutun: o?.sutun, ek_sutun: o?.ek_sutun });
      t.ekDurum = o
        ? cev('Öneri: {a} = {b}. Karşılığı bulunan satır oranı: %{oran}.', { a: o.baslik, b: o.ek_baslik, oran: o.oran })
        : cev('Bağlantı sütunu bulunamadı; iki sütunu siz seçin.');
    } catch (err) {
      if (guncel()) t.ekDurum = err.message;
    } finally {
      t.ekCalisiyor = false;
      if (durum.token === token) kartYenile(container, t, '[data-ek-tablo]');
    }
  }
  async function birlestirGonder(container, t, ekler) {
    const { token } = durum;
    const tur = t.secilen_tur || t.tur;
    const onceki = t.secilen_eslestirme || t.eslestirme || {};
    const anaSayi = t.birlestirme?.length ? t.ekAnaSayi : t.basliklar.length;
    t.birlestirAcik = true;
    t.ekCalisiyor = true;
    t.ekDurum = cev('Tablolar birleştiriliyor…');
    kartYenile(container, t, '[data-birlestir] summary');
    try {
      const { tablo } = await SayfaIsleri.izle(container, () => Api.post('/api/veri-tasima/birlestir', { token, id: t.id, tur, ekler }), false);
      if (durum.token !== token || !durum.tablolar.includes(t)) return;
      Object.assign(t, tablo, { ekAnaSayi: anaSayi, ekTaslak: null, ekDurum: '' });
      // Elle yapılmış eşleştirme korunur; yalnız boşta kalan alanlar yeni sütunlardan doldurulur
      const es = Object.fromEntries(Object.entries(onceki).filter(([i, a]) => a && Number(i) < anaSayi));
      const dolu = new Set(Object.values(es));
      for (const [i, a] of Object.entries(tablo.oneriler[tur] || {})) {
        if (Number(i) >= anaSayi && !dolu.has(a)) es[i] = a;
      }
      t.secilen_eslestirme = es;
      t.haric = (t.haric || []).filter((h) => h.sutun < anaSayi);
    } catch (err) {
      t.ekDurum = err.message;
    } finally {
      t.ekCalisiyor = false;
      if (durum.token === token) kartYenile(container, t, '[data-birlestir] summary');
    }
  }

  // ---- Seçilen veritabanı tablosunun satırlarını okuma (kendiliğinden, sırayla) ----
  let okumaSirasi = Promise.resolve();
  function satirlariOku(container, t, kimlik = {}) {
    if (!t.okuma) {
      const { token } = durum;
      t.okuma_hatasi = null;
      const oku = async () => {
        try {
          if (durum.token !== token || !durum.tablolar.includes(t)) return;
          const { tablo } = await SayfaIsleri.izle(container, () => (t.yedek
            ? Api.post('/api/veri-tasima/yedek/hazirla', { token, id: t.id })
            : Api.post(`${YEREL_API}/sql/hazirla`, { token, id: t.id, ...kimlik })), false);
          if (durum.token !== token || !durum.tablolar.includes(t)) return;
          Object.assign(t, tablo);
          if (seciliMi(t) && !t.elleEslesti) t.secilen_eslestirme = { ...tablo.oneriler[t.secilen_tur] };
        } catch (err) {
          t.okuma_hatasi = err.message;
        } finally {
          t.okuma = null;
          kartYenile(container, t);
        }
      };
      t.okuma = okumaSirasi = okumaSirasi.then(oku);
    }
    return t.okuma;
  }
  const okunabilir = (t) => t.yalniz_onizleme && !t.sql_giris && !t.onizleme_hatasi && !t.okuma_hatasi && seciliMi(t);
  function otomatikOku(container) {
    for (const t of durum.tablolar) if (okunabilir(t) && !t.okuma) {
      satirlariOku(container, t);
      kartYenile(container, t);
    }
  }

  function tabloKarti(t) {
    const tur = t.secilen_tur || (t.nesne_turu ? '' : t.tur);
    const es = t.secilen_eslestirme || t.eslestirme;
    const eslestir = tur && tur !== 'atla';
    const gecmis = tur === 'gecmis_satis';
    const sayi = gecmis && !t.yalniz_onizleme ? t.gecmis_satiri : t.nesne_turu ? t.toplam_satir : t.satir_sayisi;
    const alinmaz = (i) => gecmis && t.gecmis_yasak?.includes(i);
    const oneri = { urun: 'Ürün olabilir', musteri: 'Müşteri olabilir', tedarikci: 'Tedarikçi olabilir' }[t.oneri_turu];
    return `<div class="card" data-tablo="${t.id}" style="margin-bottom:12px;min-width:0;overflow-wrap:anywhere">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <b style="flex:1 1 260px;min-width:0">${UI.esc(t.kaynak)}
          <span class="form-ipucu">${t.nesne_turu ? (t.nesne_turu === 'gorunum' ? '· Görünüm ' : '· Tablo ') : ''}· ${sayi == null ? 'Satır sayısı alınamadı' : `${sayi.toLocaleString('tr-TR')} satır`}</span>
          ${t.onerilen ? `<span class="badge ok" data-onerilen>${cev('önerilen')}</span>` : ''}
        </b>
        <select data-tur aria-label="Aktarım türü" style="width:auto;max-width:100%">
          ${t.nesne_turu ? `<option value="" disabled ${!tur ? 'selected' : ''}>Tür seçin</option>` : ''}
          ${Object.entries(TUR).map(([k, e]) => `<option value="${k}" ${tur === k ? 'selected' : ''}>${t.nesne_turu && k === 'atla' ? 'Atla' : e}</option>`).join('')}
        </select>
      </div>
      ${oneri ? `<p class="form-ipucu">${oneri}${t.oneri_nedeni ? `: ${UI.esc(t.oneri_nedeni)}` : ''}</p>` : ''}
      ${gecmis ? `<p class="form-ipucu" data-gecmis-bilgi>${cev('Yalnız görüntülenir: stok, kasa, veresiye, ciro, KDV, SGK ve kâr raporlarına girmez. Müşteri yalnız telefonu ve adı birlikte tutarsa bağlanır.')}</p>` : ''}
      ${!gecmis && t.gecmis_onerisi ? `<p class="form-ipucu" data-gecmis-oneri>${cev('Bu tablo satış dökümüne benziyor.')} <button type="button" class="secondary" data-gecmis-sec>${cev('Geçmiş satış olarak al')}</button></p>` : ''}
      ${t.kesme_uyarisi && !(gecmis && t.gecmis_satiri >= t.toplam_satir) ? `<div class="form-ipucu" style="color:var(--warning)">${UI.esc(t.kesme_uyarisi)}</div>` : ''}
      ${t.hareket_uyarisi && !gecmis ? `<div class="form-ipucu vt-hareket-uyari" style="color:var(--warning)">${UI.esc(t.hareket_uyarisi)}</div>` : ''}
      ${(t.okuma_uyarilari || []).map((u) => `<div class="form-ipucu" data-okuma-uyari style="color:var(--warning)">${UI.esc(u)}</div>`).join('')}
      ${tur === 'atla' ? '<p class="form-ipucu">Bu tablo aktarılmayacak.</p>' : ''}
      ${t.onizleme_hatasi ? '<p class="form-ipucu" role="status">Önizleme okunamadı.</p>' : ''}
      ${t.nesne_turu && sayi === 0 ? '<p class="form-ipucu">Kayıt yok.</p>' : ''}
      ${eslestir && !t.yalniz_onizleme ? bayrakHtml(t) + birlestirHtml(t) : ''}
      ${eslestir ? '<div class="form-ipucu" data-onizleme-uyari hidden style="color:var(--warning);background:var(--warning-soft);padding:6px 10px;border-radius:var(--radius-sm);margin-top:8px"></div>' : ''}
      ${eslestir || t.nesne_turu ? `<div class="tablo-kaydir" style="margin-top:8px;max-width:100%;overflow-x:auto" role="region" aria-label="İlk 5 satır" tabindex="0"><table class="vt-tablo"><thead><tr>${t.basliklar
              .map((b, i) => `<th scope="col"><div class="form-ipucu" style="font-weight:600">${UI.esc(b)}</div>${eslestir && alinmaz(i) ? `<span class="form-ipucu" data-alinmaz>${cev('Alınmaz (kimlik ya da sağlık bilgisi)')}</span>` : eslestir ? `<select data-kolon="${i}" aria-label="${UI.esc(b)} eşleştirmesi" class="${es[i] ? 'vt-esli' : ''}">${alanSecenek(tur, es[i])}</select>` : ''}</th>`)
              .join('')}</tr></thead>
            <tbody>${t.ornek.slice(0, 5)
              .map((s, si) => `<tr data-satir="${si + 2}">${s.map((h, hi) => `<td data-kolon-hucre="${hi}">${UI.esc(hucreMetni(h))}</td>`).join('')}</tr>`)
              .join('')}</tbody></table></div>` : ''}
      ${eslestir && t.yalniz_onizleme ? `
        <form data-sql-hazirla style="margin-top:8px">
          ${t.sql_giris ? `<label>SQL kullanıcı adı <input data-sql-kullanici maxlength="128" required /></label>
            <label>Şifre <input data-sql-sifre type="password" maxlength="128" autocomplete="new-password" required /></label>` : ''}
          ${t.okuma ? '' : '<button type="submit" class="secondary">Aktarım satırlarını oku</button>'}
          <p class="form-ipucu" role="status" data-sql-durum>${t.okuma ? 'Satırlar okunuyor…' : UI.esc(t.okuma_hatasi || '')}</p>
        </form>` : ''}
      ${eslestir && !t.yalniz_onizleme ? `<div class="toolbar" style="margin:6px 0">
              <div class="form-ipucu" data-onizleme></div>
              <div class="spacer"></div>
              <span class="form-ipucu" data-profil>${t.profil_adi ? UI.esc(t.profil_adi) : ''}</span>
              <button class="secondary" data-profil-kaydet>Profili kaydet</button>
            </div>` : ''}
    </div>`;
  }

  async function onizle(container, t) {
    const kart = container.querySelector(`[data-tablo="${t.id}"]`);
    const kutu = kart && kart.querySelector('[data-onizleme]');
    const uyariKutu = kart && kart.querySelector('[data-onizleme-uyari]');
    const tur = t.secilen_tur || t.tur;
    if (!kutu || tur === 'atla') return;
    kutu.textContent = 'Hesaplanıyor…';
    if (uyariKutu) {
      uyariKutu.hidden = true;
      uyariKutu.innerHTML = '';
    }
    kart.querySelectorAll('tbody tr[data-satir]').forEach((tr) => {
      tr.style.background = '';
      tr.removeAttribute('title');
      tr.querySelectorAll('td[data-kolon-hucre]').forEach((td) => {
        td.style.color = '';
        td.style.fontWeight = '';
        td.removeAttribute('title');
      });
    });
    const es = t.secilen_eslestirme || t.eslestirme;
    const sube = durum.subeId;
    const sira = t.onizlemeSirasi = (t.onizlemeSirasi || 0) + 1;
    try {
      const r = await SayfaIsleri.istek(container, () =>
        Api.post('/api/veri-tasima/onizle', { token: durum.token, id: t.id, tur, eslestirme: es, haric: t.haric || [], ...secenekler(container) })
      );
      // Bu arada şube değiştiyse eski şubenin sayıları yazılmaz
      if (sube !== durum.subeId || sira !== t.onizlemeSirasi) return;
      kutu.innerHTML = tur === 'gecmis_satis' ? `${UI.esc(cev('Kuru çalıştırma: {n} satır eklenecek, {a} satır zaten var, {h} satır hatalı.', { n: say(r.eklendi), a: say(r.atlandi), h: say(r.hatali) }))}${gecmisOzetHtml(r.gecmis)}${dikkatHtml(r.dikkat)}` : `Kuru çalıştırma: <b>${r.eklendi.toLocaleString('tr-TR')}</b> yeni, <b>${r.guncellendi.toLocaleString('tr-TR')}</b> güncellenecek${r.atlandi ? `, ${r.atlandi.toLocaleString('tr-TR')} atlanacak` : ''}${r.hatali ? `, <span style="color:var(--danger)"><b>${r.hatali.toLocaleString('tr-TR')}</b> hatalı</span>` : ''}.${r.onceki_aktarim ? ` <span style="color:var(--warning)">Bu dosya daha önce (${UI.tarih(r.onceki_aktarim.zaman)}) aktarılmış.</span>` : ''}${dikkatHtml(r.dikkat)}`;
      const uyarilar = Array.isArray(r.uyarilar) ? r.uyarilar : [];
      if (uyariKutu && r.onizleme_uyarili_satir > 0) {
        const ozetMetin = `${r.onizleme_incelenen.toLocaleString('tr-TR')} satırdan ${r.onizleme_uyarili_satir.toLocaleString('tr-TR')}${sayiyaEk(r.onizleme_uyarili_satir)} uyarılı`;
        const ilkler = uyarilar
          .slice(0, 5)
          .map((u) => `Satır ${u.satir} (${UI.esc(ALAN_ADI[u.alan] || u.alan)}): "${UI.esc(String(u.ham || '').slice(0, 30))}" — ${UI.esc(u.neden)}`)
          .join('<br>');
        const kalan = uyarilar.length > 5 ? `<br>… ve ${(uyarilar.length - 5).toLocaleString('tr-TR')} uyarı daha` : '';
        uyariKutu.innerHTML = `<b>${ozetMetin}</b>${ilkler ? `<div style="margin-top:4px">${ilkler}${kalan}</div>` : ''}`;
        uyariKutu.hidden = false;
      }
      // Ornek tablodaki uyarili satirlari ve ilgili hucreleri isaretle
      const alanKolon = {};
      for (const [ci, alan] of Object.entries(es || {})) if (alan) alanKolon[alan] = ci;
      const satirUyarilari = new Map();
      for (const u of uyarilar) {
        if (!satirUyarilari.has(u.satir)) satirUyarilari.set(u.satir, []);
        satirUyarilari.get(u.satir).push(u);
      }
      for (const [satirNo, liste] of satirUyarilari) {
        const tr = kart.querySelector(`tbody tr[data-satir="${satirNo}"]`);
        if (!tr) continue;
        tr.style.background = 'var(--warning-soft)';
        tr.title = liste.map((u) => `${ALAN_ADI[u.alan] || u.alan}: ${u.neden}`).join(' | ');
        for (const u of liste) {
          const ci = alanKolon[u.alan];
          const td = ci !== undefined ? tr.querySelector(`td[data-kolon-hucre="${ci}"]`) : null;
          if (td) {
            td.style.color = 'var(--warning)';
            td.style.fontWeight = '600';
            td.title = u.neden;
          }
        }
      }
    } catch (err) {
      if (sira !== t.onizlemeSirasi) return;
      kutu.innerHTML = `<span style="color:var(--danger)">${UI.esc(err.message)}</span>`;
    }
  }
  // Birden çok şubeli kurulumda hedef şube seçilir; tek şubede alan hiç görünmez
  const cokSubeli = () => (durum.subeler?.length || 0) > 1;
  const subeAdi = () => durum.subeler?.find((s) => s.id === durum.subeId)?.ad || '';
  const subeGovdesi = () => (cokSubeli() ? { sube_id: durum.subeId } : {});

  async function subeleriAl() {
    try {
      const subeler = await Api.get('/api/subeler');
      durum.subeler = Array.isArray(subeler) ? subeler : [];
    } catch {
      durum.subeler = []; // liste alınamazsa kullanıcının şubesine aktarılır
    }
  }
  function subeAlaniKur(container) {
    const kutu = container.querySelector('#vt-sube-alani');
    if (!kutu || !cokSubeli()) return;
    if (!durum.subeler.some((s) => s.id === durum.subeId)) {
      const kendi = typeof CURRENT_USER === 'undefined' ? null : CURRENT_USER?.sube_id;
      durum.subeId = durum.subeler.some((s) => s.id === kendi) ? kendi : durum.subeler[0].id;
    }
    kutu.innerHTML = `<div class="card" style="margin-bottom:12px">
      <label for="vt-sube">${cev('Hedef şube')}</label>
      <select id="vt-sube" style="max-width:100%">${durum.subeler.map((s) => `<option value="${s.id}" ${s.id === durum.subeId ? 'selected' : ''}>${UI.esc(s.ad)}</option>`).join('')}</select>
      <p class="form-ipucu" style="margin:4px 0 0">${cev('Stok ve bakiyeler bu şubeye yazılır. Geçmiş aktarımlar ve geri alma da bu şubeye göre gösterilir.')}</p>
    </div>`;
    kutu.querySelector('#vt-sube').addEventListener('change', (e) => {
      durum.subeId = Number(e.target.value);
      for (const t of durum.tablolar) onizle(container, t);
      gecmisiYukle(container);
    });
  }

  const secenekler = (c) => ({
    ...subeGovdesi(),
    stok_uzerine_yaz: (c.querySelector('#vt-stok') || {}).value !== 'ekle',
    mevcut_stok_kalsin: (c.querySelector('#vt-stok') || {}).value === 'kalsin',
    stoga_dokunma: Boolean(c.querySelector('#vt-stoga-dokunma')?.checked),
    fiyat_guncelle: Boolean((c.querySelector('#vt-fiyat') || {}).checked)
  });

  // Sunucunun onerdigi otomatik secimi uygula: secilmeyen tablolar "aktarma"
  function otomatikUygula(otomatik) {
    durum.otomatik = otomatik || [];
    const secili = new Map(durum.otomatik.map((o) => [o.id, o]));
    for (const t of durum.tablolar) {
      if (t.nesne_turu) continue;
      const o = secili.get(t.id);
      if (o) {
        t.secilen_tur = o.tur;
        t.secilen_eslestirme = { ...o.eslestirme };
      } else t.secilen_tur = 'atla';
    }
  }

  const SEBEP_ROZET = {
    klasor_yok: ['warn', 'Klasör yok'],
    izin_yok: ['danger', 'İzin yok'],
    klasor_okunamadi: ['danger', 'Okunamadı'],
    dosya_yok: ['warn', 'Dosya yok'],
    dosya_cok_buyuk: ['warn', 'Boyut sınırı'],
    dosya_siniri: ['warn', 'Dosya sınırı'],
    klasor_siniri: ['warn', 'Klasör sınırı'],
    program_klasoru_yok: ['warn', 'Klasör bulunamadı'],
    sql_servisi_yok: ['warn', 'SQL servisi yok'],
    baglanti_reddedildi: ['danger', 'Bağlantı reddedildi'],
    zaman_asimi: ['danger', 'Zaman aşımı'],
    veritabani_yok: ['warn', 'Veritabanı yok'],
    veritabani_taranamadi: ['danger', 'Taranamadı'],
    powershell_hatasi: ['danger', 'Tarama hatası']
  };

  function taramaSebepleriHtml(sebepler, acik) {
    const liste = Array.isArray(sebepler) ? sebepler : [];
    if (!liste.length) return '';
    return `<details id="vt-tarama-sebepleri" ${acik ? 'open' : ''} style="margin-top:10px;border-left:3px solid var(--warning);padding-left:10px">
      <summary style="cursor:pointer"><b>Tarama nedenleri ve atlanan kaynaklar (${liste.length})</b></summary>
      <ul style="list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px">
        ${liste
          .map((s) => {
            const [sinif, etiket] = SEBEP_ROZET[s.kod] || ['warn', 'Atlandı'];
            return `<li data-sebep-kod="${UI.esc(s.kod || '')}" style="display:flex;flex-wrap:wrap;gap:6px;align-items:baseline;overflow-wrap:anywhere;word-break:break-word">
              <span class="badge ${sinif}">${UI.esc(etiket)}</span>
              ${s.hedef ? `<b>${UI.esc(s.hedef)}:</b>` : ''}
              <span class="form-ipucu" style="margin:0">${UI.esc(s.neden || '')}</span>
            </li>`;
          })
          .join('')}
      </ul>
    </details>`;
  }

  const YUKLEME_SINIRI = 150 * 1024 * 1024;
  const YEREL_API = '/api/veri-tasima/yerel';
  const KAYNAK_PROFIL_ADLARI = { eski: 'Eski program', ana: 'Ana program' };
  const sqlOnerilenVt = new WeakMap();

  function kaynakProfilTabloTurleriniUygula(tablolar, profil) {
    const turler = profil?.tablo_turleri;
    if (!turler || typeof turler !== 'object') return false;
    let degisti = false;
    for (const t of tablolar || []) {
      const kayitliTur = turler[t.kaynak];
      if (!kayitliTur || !Object.hasOwn(TUR, kayitliTur)) continue;
      t.secilen_tur = kayitliTur;
      t.secilen_eslestirme = kayitliTur === 'atla' ? {} : { ...(t.oneriler?.[kayitliTur] || t.eslestirme || {}) };
      degisti = true;
    }
    return degisti;
  }

  function kaynakProfilOzetiMetni(profil) {
    if (!profil) return 'Henüz kayıtlı değil.';
    const parcalar = [];
    if (profil.klasorler?.length) parcalar.push(`${profil.klasorler.length} klasör (derinlik ${profil.derinlik ?? 2})`);
    if (profil.sql?.sunucu) {
      const vtSayi = profil.sql.veritabanlari?.length || 0;
      parcalar.push(`SQL: ${profil.sql.sunucu}${vtSayi ? ` (${profil.sql.veritabanlari.join(', ')})` : ''}`);
    }
    const turSayi = Object.keys(profil.tablo_turleri || {}).length;
    if (turSayi) parcalar.push(`${turSayi} tablo türü`);
    return parcalar.length ? parcalar.join(' · ') : 'Kayıtlı seçim yok.';
  }

  function firebirdYonergesiHtml(dosyaAdlari) {
    const adlar = [...new Set((Array.isArray(dosyaAdlari) ? dosyaAdlari : []).filter(Boolean))];
    if (!adlar.length) return '';
    return `<div id="vt-firebird-yonerge" class="card" style="margin-top:10px;border-left:4px solid var(--warning);min-width:0;overflow-wrap:anywhere">
      <b>Firebird veritabanı (.fdb / .gdb) bulundu — önce Excel'e aktarın</b>
      <p class="form-ipucu" style="margin:6px 0">Bulunan dosyalar: ${adlar.map((a) => `<code>${UI.esc(a)}</code>`).join(', ')}</p>
      <p class="form-ipucu" style="margin:6px 0">Firebird veritabanı doğrudan okunamaz. Verilerinizi eski programdan Excel'e aktarıp yükleyin:</p>
      <ol class="form-ipucu" style="margin:6px 0 8px 18px;padding:0;line-height:1.6">
        <li>Eski eczane programında <b>ürün/stok listesi</b>, <b>müşteri/hasta (cari) listesi</b> ve <b>tedarikçi/depo listesi</b> ekranlarını açın.</li>
        <li>Her listede tüm kayıtları gösterip <b>Excel'e aktar</b> (<code>.xlsx</code> / <code>.xls</code>) veya <b>CSV / Dosyaya kaydet</b> seçeneğiyle kaydedin.</li>
        <li>Kaydettiğiniz dosyaları aşağıdaki <b>"…ya da dosya yükleyin"</b> alanına sürükleyin ya da seçin; sütunlar otomatik eşleştirilir.</li>
      </ol>
      <button type="button" class="secondary" data-firebird-yukle style="max-width:100%">Dosya yükleme alanına git</button>
    </div>`;
  }

  function firebirdYukleBagla(kutu, container) {
    kutu?.querySelector?.('[data-firebird-yukle]')?.addEventListener('click', () => {
      const birak = container.querySelector('#vt-birak');
      if (birak && typeof birak.scrollIntoView === 'function') birak.scrollIntoView({ behavior: 'smooth' });
    });
  }

  function sqlIpucuUygula(container, ipucu) {
    const kutu = container.querySelector('#vt-sql');
    if (!kutu || !ipucu?.sunucu) return;
    kutu.open = true;
    const sunucu = kutu.querySelector('#vt-sql-sunucu');
    const secenekler = kutu.querySelector('#vt-sql-sunucular');
    const durumKutu = kutu.querySelector('#vt-sql-durum');
    const liste = kutu.querySelector('#vt-sql-veritabanlari');
    if (secenekler && Array.isArray([...(secenekler.options || [])])) {
      const mevcut = [...(secenekler.options || [])].find((o) => o.value === ipucu.sunucu);
      if (!mevcut && typeof secenekler.add === 'function' && typeof Option === 'function') {
        secenekler.add(new Option(ipucu.sunucu, ipucu.sunucu));
      }
      secenekler.value = ipucu.sunucu;
    }
    if (sunucu) sunucu.value = ipucu.sunucu;
    if (liste) liste.innerHTML = '';
    if (ipucu.veritabani) sqlOnerilenVt.set(container, ipucu.veritabani);
    else sqlOnerilenVt.delete(container);
    if (durumKutu) {
      durumKutu.textContent = ipucu.veritabani
        ? `Önerilen sunucu (${ipucu.sunucu}) ve veritabanı (${ipucu.veritabani}) seçildi. Bağlantıyı deneyin.`
        : `Önerilen sunucu (${ipucu.sunucu}) dolduruldu. Bağlantıyı deneyin.`;
    }
    if (typeof kutu.scrollIntoView === 'function' && container.getRootNode?.() === document) {
      kutu.scrollIntoView({ behavior: 'smooth' });
    }
  }

  function sqlIpuclariHtml(ipuclari) {
    const liste = Array.isArray(ipuclari) ? ipuclari : [];
    if (!liste.length) return '';
    return `<div id="vt-sql-ipuclari" style="margin-top:10px;border-left:3px solid var(--btn-bg);padding-left:10px;min-width:0;overflow-wrap:anywhere">
      <b>Ayar dosyalarından bulunan SQL Server ipuçları (${liste.length})</b>
      <p class="form-ipucu" style="margin:4px 0 6px">Yalnızca sunucu ve veritabanı adı önerilir; şifreler okunmaz ve gösterilmez.</p>
      <ul style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px">
        ${liste
          .map((ip, i) => `<li data-sql-ipucu-satir="${i}" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;overflow-wrap:anywhere;word-break:break-word">
            <span>${ip.sunucu ? `<b>${UI.esc(ip.sunucu)}</b>` : '<span class="form-ipucu">Sunucu belirtilmemiş</span>'}${ip.veritabani ? ` · Veritabanı: <b>${UI.esc(ip.veritabani)}</b>` : ''} <small class="form-ipucu">(${UI.esc(ip.dosya || '')})</small></span>
            ${ip.sunucu ? `<button type="button" class="secondary" data-sql-ipucu="${i}">SQL Server alanına doldur</button>` : ''}
          </li>`)
          .join('')}
      </ul>
    </div>`;
  }

  function yanitiEkle(v) {
    if (durum.token !== v.token) Object.assign(durum, { oneriler: [], zipler: [] });
    durum.token = v.token;
    // Önerilen veritabanı tabloları seçili gelir; aynı türden seçili tablo varsa ikincisi seçilmez
    for (const t of v.tablolar) {
      if (t.onerilen && !durum.tablolar.some((x) => seciliMi(x) && (x.secilen_tur || x.tur) === t.onerilen)) {
        t.secilen_tur = t.onerilen;
        t.secilen_eslestirme = { ...t.oneriler[t.onerilen] };
      }
      durum.tablolar.push(t);
    }
    durum.uyarilar.push(...v.uyarilar);
    durum.oneriler.push(...(v.sunucu_onerileri || []));
    durum.zipler.push(...(v.sifreli_zipler || []));
  }

  // ---- Şifreli ZIP ve doğrudan okunamayan SQL Server yedeği ----
  function ozelKaynaklarHtml() {
    const kart = 'class="card" style="margin-bottom:12px;overflow-wrap:anywhere"';
    const zipler = durum.zipler.map((z) => `<form ${kart} data-zip="${UI.esc(z.id)}" autocomplete="off">
      <h3 style="margin-top:0">${UI.esc(z.ad)}: şifreli ZIP</h3>
      <label>ZIP şifresi <input data-zip-sifre type="password" maxlength="256" autocomplete="new-password" required /></label>
      <p class="form-ipucu">Şifre yalnız bu dosyayı açmak için bir kez kullanılır, kaydedilmez.</p>
      <button type="submit">ZIP'i aç</button>
      <p role="status" data-durum></p>
    </form>`);
    const oneriler = durum.oneriler.map((a) => `<section ${kart} data-sunucuda="${UI.esc(a.id)}" aria-label="${UI.esc(a.ad)}">
      <h3 style="margin-top:0">${UI.esc(a.ad)}</h3>
      <p>${UI.esc(a.neden)}</p>
      ${durum.sunucular === null ? '<p role="status">Bu bilgisayardaki SQL Server aranıyor…</p>' : durum.sunucular.length ? `<form autocomplete="off" style="display:grid;gap:8px;grid-template-columns:minmax(0,1fr);max-width:420px">
        <p style="margin:0">Yedek, bu bilgisayardaki SQL Server ile açılabilir. Bunun için geçici bir veritabanı oluşturulur ve sonra kaldırılır.</p>
        <label>SQL Server <select data-sunucu>${durum.sunucular.map((s) => `<option>${UI.esc(s)}</option>`).join('')}</select></label>
        <label>Giriş türü <select data-giris><option value="windows">Windows kullanıcısı</option><option value="sql">SQL kullanıcı adı ve şifre</option></select></label>
        <div data-kimlik hidden>
          <label>SQL kullanıcı adı <input data-kullanici maxlength="128" /></label>
          <label>Şifre <input data-sifre type="password" maxlength="128" autocomplete="new-password" /></label>
          <p class="form-ipucu">Şifre kaydedilmez; geçici veritabanı kaldırılana kadar yalnız bellekte tutulur.</p>
        </div>
        <div><button type="submit">SQL Server ile aç</button></div>
      </form>` : '<p>Bu bilgisayarda SQL Server bulunamadı. Yedeği eski programın SQL Server\'ının çalıştığı bilgisayarda Eczam ile açın ya da orada aşağıdaki komutla okunabilir yedek alın.</p>'}
      <p role="status" data-durum></p>
      <details><summary>Okunabilir yedek nasıl alınır?</summary>
        <p class="form-ipucu">Eski programın bilgisayarında SQL Server Management Studio'da yeni sorgu açın, VERITABANI_ADI yerine veritabanının adını yazıp çalıştırın. Oluşan <b>eczam-okunur.bak</b> dosyasını burada seçin.</p>
        <textarea data-tsql readonly rows="4" aria-label="Okunabilir yedek komutu" style="width:100%;font-family:monospace">${UI.esc(a.tsql)}</textarea>
        <button type="button" class="secondary" data-tsql-kopyala>Komutu kopyala</button>
      </details>
    </section>`);
    const gecici = durum.tablolar.some((t) => t.gecici) ? `<div ${kart} id="vt-gecici-vt">
      <p style="margin-top:0">Yedek, SQL Server'da geçici bir veritabanında açık. İşiniz bitince kaldırın; kaldırmazsanız aktarım bitince ya da bir saat kullanılmayınca kendiliğinden kaldırılır.</p>
      <button type="button" class="secondary">Geçici veritabanını kaldır</button> <span role="status" data-durum></span>
    </div>` : '';
    return zipler.join('') + oneriler.join('') + gecici;
  }

  async function sunuculariBul(container) {
    if (durum.sunucular || !durum.oneriler.length || durum.sunucuAraniyor) return;
    durum.sunucuAraniyor = true;
    let liste = [];
    try {
      liste = (await SayfaIsleri.istek(container, () => Api.get(`${YEREL_API}/sql/sunucular`))).sunucular;
    } catch { /* bulutta ya da keşif başarısızken yalnız yedek alma yönergesi gösterilir */ }
    durum.sunucular = liste;
    durum.sunucuAraniyor = false;
    ciz(container);
  }

  function ozelKaynaklariBagla(govde, container) {
    // İş sürerken gelen sonuç başka analize aitse eklenmez.
    const ekle = (v, token) => {
      if (durum.token !== token) return false;
      yanitiEkle(v);
      otomatikUygula(v.otomatik);
      kaynakProfilTabloTurleriniUygula(durum.tablolar, durum.aktifKaynakProfili);
      return true;
    };
    govde.querySelectorAll('[data-zip]').forEach((form) => form.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const dugme = form.querySelector('button');
      if (dugme.disabled) return;
      const girdi = form.querySelector('[data-zip-sifre]');
      const { token } = durum;
      const veri = { token, id: form.dataset.zip, sifre: girdi.value };
      girdi.value = '';
      dugme.disabled = true;
      form.querySelector('[data-durum]').textContent = 'ZIP açılıyor…';
      try {
        const v = await SayfaIsleri.izle(container, () => Api.post('/api/veri-tasima/zip/ac', veri));
        if (!ekle(v, token)) return;
        durum.zipler = durum.zipler.filter((z) => z.id !== veri.id);
        ciz(container);
      } catch (err) {
        form.querySelector('[data-durum]').textContent = err.message;
        girdi.focus();
      } finally {
        dugme.disabled = false;
      }
    })));
    govde.querySelectorAll('[data-sunucuda]').forEach((kart) => {
      const alan = kart.querySelector('[data-tsql]');
      kart.querySelector('[data-tsql-kopyala]').addEventListener('click', async () => {
        try {
          if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(alan.value);
          else {
            alan.focus();
            alan.select();
            if (!document.execCommand('copy')) throw new Error();
          }
          UI.toast('Komut kopyalandı', 'success');
        } catch {
          alan.focus();
          alan.select();
          UI.toast('Kopyalanamadı; seçili metni Ctrl+C ile kopyalayın.', 'error');
        }
      });
      const form = kart.querySelector('form');
      if (!form) return;
      const giris = form.querySelector('[data-giris]');
      const kimlik = form.querySelector('[data-kimlik]');
      const kullanici = form.querySelector('[data-kullanici]');
      const sifre = form.querySelector('[data-sifre]');
      giris.addEventListener('change', () => {
        kimlik.hidden = giris.value !== 'sql';
        kullanici.required = sifre.required = !kimlik.hidden;
        sifre.value = '';
      });
      form.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const dugme = form.querySelector('button');
        if (dugme.disabled) return;
        const kutu = kart.querySelector('[data-durum]');
        const { token } = durum;
        const veri = { token, aday: kart.dataset.sunucuda, sunucu: form.querySelector('[data-sunucu]').value, giris: giris.value, onay: true };
        if (giris.value === 'sql') Object.assign(veri, { kullanici: kullanici.value, sifre: sifre.value });
        dugme.disabled = true;
        kutu.textContent = '';
        try {
          if (!(await onayPenceresi(container, 'Yedek SQL Server ile açılsın mı?', `${veri.sunucu} sunucusunda adı EczamGecici_ ile başlayan geçici bir veritabanı oluşturulacak, tablolar okunacak ve sonra kaldırılacak. Var olan veritabanlarına dokunulmaz.`, 'Oluştur ve aç'))) return;
          const gonder = () => {
            kutu.textContent = 'Yedek SQL Server ile açılıyor… Büyük yedeklerde birkaç dakika sürebilir; sayfayı kapatmayın.';
            return SayfaIsleri.izle(container, () => Api.post(`${YEREL_API}/sunucuda/ac`, veri));
          };
          let v;
          try {
            v = await gonder();
          } catch (err) {
            if (err.data?.kod !== 'klasor' || !(await onayPenceresi(container, 'Yedek kopyalansın mı?', err.message, 'Kopyala ve aç'))) throw err;
            veri.kopyala = true;
            v = await gonder();
          }
          if (!ekle(v, token)) return;
          durum.oneriler = durum.oneriler.filter((a) => a.id !== veri.aday);
          ciz(container);
        } catch (err) {
          kutu.textContent = err.message;
        } finally {
          delete veri.sifre;
          sifre.value = '';
          dugme.disabled = false;
        }
      }));
    });
    govde.querySelector('#vt-gecici-vt button')?.addEventListener('click', UI.kilitli(async (e) => {
      const dugme = e.currentTarget;
      const { token } = durum;
      dugme.disabled = true;
      dugme.parentNode.querySelector('[data-durum]').textContent = 'Kaldırılıyor…';
      try {
        const r = await SayfaIsleri.izle(container, () => Api.post(`${YEREL_API}/sunucuda/kapat`, { token }));
        if (durum.token !== token) return;
        // Satırları okunmuş tablolar aktarılabilir; okunmamış olanların kaynağı kalmadı.
        durum.tablolar = durum.tablolar.filter((t) => !t.gecici || !t.yalniz_onizleme);
        for (const t of durum.tablolar) t.gecici = false;
        if (!r.kaldirildi) durum.uyarilar.push(`Geçici veritabanı şu anda kaldırılamadı (${r.adlar.join(', ')}). Eczam bir sonraki açılışta yeniden dener.`);
        ciz(container);
      } catch (err) {
        dugme.disabled = false;
        dugme.parentNode.querySelector('[data-durum]').textContent = err.message;
      }
    }));
    sunuculariBul(container);
  }

  async function yerelAnaliz(container, yol, veri, guncel = () => true) {
    const v = await Api.post(`${YEREL_API}${yol}`, { ...veri, token: durum.token });
    if (!guncel()) return;
    yanitiEkle(v);
    otomatikUygula(v.otomatik);
    kaynakProfilTabloTurleriniUygula(durum.tablolar, durum.aktifKaynakProfili);
    ciz(container);
    if (container.getRootNode() === document) container.querySelector('#vt-govde').scrollIntoView({ behavior: 'smooth' });
  }

  async function yerelTara(container, secim) {
    const kutu = container.querySelector('#vt-yerel');
    kutu.innerHTML = '<div class="form-ipucu">Bilgisayar taranıyor (program klasörleri, SQL Server, Access)… bu 1 dakika sürebilir.</div>';
    let r;
    try {
      r = secim ? await Api.post(`${YEREL_API}/tara`, secim) : await Api.get(`${YEREL_API}/tara`);
    } catch (err) {
      kutu.innerHTML = `<div class="form-ipucu" style="color:var(--danger)">${UI.esc(err.message)}</div>`;
      return false;
    }
    if (!r.destek) {
      kutu.innerHTML = `<div class="form-ipucu">${UI.esc(r.neden)}</div>`;
      return;
    }
    const TUR_AD = { sqlserver: 'SQL Server veritabanı', access: 'Access veritabanı', dosya: 'Veri dosyası' };
    const turAdi = (k) => (k.bicim === 'sqlyedek' || k.sunucu_ile ? 'SQL Server yedeği' : TUR_AD[k.tur]);
    const boyut = (b) => (b > 1048576 ? `${(b / 1048576).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB` : `${Math.ceil(b / 1024).toLocaleString('tr-TR')} KB`);
    // Varsayilan secim: veritabanlari + okunabilir veri dosyalarinin ilk 10'u
    // SQL Server yedekleri büyük olabilir: canlı veritabanı yoksa yalnızca en yeni olan seçilir
    let dosyaSayisi = 0;
    const enYeniYedek = r.kaynaklar.some((k) => k.tur === 'sqlserver') ? null : r.kaynaklar.find((k) => k.bicim === 'sqlyedek' && !/\.ndf$/i.test(k.ad));
    const onSecili = (k) => (k.bicim === 'sqlyedek' ? k === enYeniYedek : k.okunur && (k.tur !== 'dosya' || (dosyaSayisi++ < 10 && !/\.(txt|json)$/i.test(k.ad))));
    const sebepler = Array.isArray(r.sebepler) ? r.sebepler : [];
    const sqlIpuclari = Array.isArray(r.sql_ipuclari) ? r.sql_ipuclari : [];
    const firebirdAdlari = r.kaynaklar.filter((k) => k.bicim === 'firebird' || /\.(fdb|gdb)$/i.test(k.ad || '')).map((k) => k.ad);
    const onemliSebep = sebepler.some((s) => s.kod !== 'klasor_yok');
    kutu.innerHTML = `
      <div style="margin-top:12px">${
        secim ? '<b>Seçilen klasörlerin tarama sonuçları</b>' : r.programlar.length
          ? `<b>Bulunan eczane programları:</b> ${r.programlar.map((p) => `<span class="badge ok">${UI.esc(p.ad)}${p.surum ? ' ' + UI.esc(p.surum) : ''}</span>`).join(' ')}`
          : '<b>Bilinen bir eczane programı klasörü bulunamadı.</b> Aşağıdan dosya yükleyebilirsiniz.'
      }</div>
      ${firebirdYonergesiHtml(firebirdAdlari)}
      ${sqlIpuclariHtml(sqlIpuclari)}
      ${
        r.kaynaklar.length
          ? `<div class="tablo-kaydir" style="margin-top:8px;max-height:320px;overflow:auto"><table><thead><tr><th></th><th>Kaynak</th><th>Tür</th><th>Ayrıntı</th></tr></thead><tbody>
            ${r.kaynaklar
              .map(
                (k) => `<tr style="${k.okunur || k.sunucu_ile ? '' : 'opacity:.55'}"><td><input type="checkbox" class="vt-kaynak" value="${k.id}" aria-label="${UI.esc(k.ad)}" ${k.okunur || k.sunucu_ile ? '' : 'disabled'} ${onSecili(k) ? 'checked' : ''} style="width:auto" /></td>
                  <td><b>${UI.esc(k.ad)}</b>${k.program ? `<br><small class="form-ipucu">${UI.esc(k.program)}</small>` : ''}</td><td>${turAdi(k)}</td>
                  <td><small class="form-ipucu">${
                    k.tur === 'sqlserver'
                      ? `${k.tablo_sayisi} tablo ve görünüm`
                      : k.okunur
                        ? `${boyut(k.boyut || 0)} · ${UI.tarih(k.degisme)}`
                        : UI.esc(k.neden || '')
                  }</small></td></tr>`
              )
              .join('')}</tbody></table></div>
            ${r.kaynaklar.some((k) => k.bicim === 'sqlyedek') ? '<p class="form-ipucu">SQL Server yedeklerinden yalnızca kullanacağınızı işaretleyin; büyük yedeklerin okunması birkaç dakika sürebilir. Bölünmüş yedekte bütün parçaları birlikte işaretleyin.</p>' : ''}
            <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button id="vt-yerel-oku">Seçilen kaynakları oku</button></div>`
          : sqlIpuclari.length
            ? ''
            : '<p class="form-ipucu">Okunabilecek veri kaynağı bulunamadı. Eski programdan listeleri Excel\'e aktarıp aşağıdan yükleyin.</p>'
      }
      ${taramaSebepleriHtml(sebepler, (!r.kaynaklar.length && !sqlIpuclari.length) || onemliSebep)}`;
    firebirdYukleBagla(kutu, container);
    kutu.querySelectorAll?.('[data-sql-ipucu]')?.forEach((btn) =>
      btn.addEventListener('click', () => {
        const ip = sqlIpuclari[Number(btn.dataset.sqlIpucu)];
        if (ip) sqlIpucuUygula(container, ip);
      })
    );
    const oku = kutu.querySelector('#vt-yerel-oku');
    if (oku)
      oku.addEventListener('click', async () => {
        const kaynaklar = [...kutu.querySelectorAll('.vt-kaynak:checked')].map((c) => c.value);
        if (!kaynaklar.length) return UI.toast('En az bir kaynak seçin', 'error');
        oku.disabled = true;
        oku.textContent = 'Okunuyor…';
        try {
          await yerelAnaliz(container, '/oku', { kaynaklar });
        } catch (err) {
          UI.toast(err.message, 'error');
        }
        oku.disabled = false;
        oku.textContent = 'Seçilenleri oku ve otomatik eşleştir';
      });
  }

  function klasorSecimi(container, kokler) {
    const kutu = container.querySelector('#vt-klasor');
    const liste = kutu.querySelector('#vt-klasor-liste');
    const secilen = kutu.querySelector('#vt-klasor-secimler');
    const derinlik = kutu.querySelector('#vt-klasor-derinlik');
    const secimler = new Map();
    const konumlar = [];
    const tara = kutu.querySelector('#vt-klasor-tara');
    let istek = 0;
    const dugmeler = (girdiler) => girdiler.map((g, i) => g.yol
      ? `<div><button type="button" class="secondary" data-klasor="${i}" style="white-space:normal;text-align:left;max-width:100%">${UI.esc(g.ad)}</button></div>`
      : `<div>${UI.esc(g.ad)}</div>`).join('');
    const secimleriCiz = () => {
      const satirlar = [...secimler];
      secilen.innerHTML = satirlar.map(([yol, dahil], i) => `<div>${dahil ? 'Taranacak' : 'Hariç'} · ${UI.esc(yol)} <button type="button" class="secondary" data-kaldir="${i}">Kaldır</button></div>`).join('');
      secilen.querySelectorAll('[data-kaldir]').forEach((d) => d.addEventListener('click', () => {
        secimler.delete(satirlar[Number(d.dataset.kaldir)][0]);
        secimleriCiz();
        kutu.querySelectorAll('[data-klasor-sec]').forEach((girdi) => {
          girdi.checked = secimler.get(konumlar.at(-1)?.yol) === (girdi.dataset.klasorSec === 'dahil');
        });
      }));
      tara.disabled = !satirlar.some(([, dahil]) => dahil);
    };
    async function goster() {
      const sira = ++istek;
      const konum = konumlar.at(-1);
      let girdiler = kokler;
      let mesaj = '';
      if (konum) {
        liste.textContent = 'Klasör okunuyor…';
        try {
          girdiler = (await Api.post(`${YEREL_API}/klasor`, { yol: konum.yol })).girdiler;
        } catch (err) {
          girdiler = [];
          mesaj = err.message;
        }
      }
      if (sira !== istek) return;
      liste.innerHTML = `${konum ? `
        <button type="button" class="secondary" id="vt-klasor-geri">Üst klasör</button>
        <p>${UI.esc(konum.yol)}</p>
        ${mesaj ? '' : `<div><label><input type="checkbox" data-klasor-sec="dahil" ${secimler.get(konum.yol) === true ? 'checked' : ''} /> Bu klasörü tara</label></div>
        <div><label><input type="checkbox" data-klasor-sec="haric" ${secimler.get(konum.yol) === false ? 'checked' : ''} /> Bu klasörü hariç tut</label></div>`}` : ''}
        ${mesaj ? `<p role="status">${UI.esc(mesaj)}</p>` : ''}
        <div style="display:grid;gap:5px;max-height:240px;overflow:auto;margin-top:8px">${dugmeler(girdiler) || (mesaj ? '' : 'Klasör veya dosya bulunamadı.')}</div>`;
      liste.querySelector('#vt-klasor-geri')?.addEventListener('click', () => {
        konumlar.pop();
        goster();
      });
      liste.querySelectorAll('[data-klasor]').forEach((d) => d.addEventListener('click', () => {
        konumlar.push(girdiler[Number(d.dataset.klasor)]);
        goster();
      }));
      const isaretler = [...liste.querySelectorAll('[data-klasor-sec]')];
      isaretler.forEach((girdi) => girdi.addEventListener('change', () => {
        if (girdi.checked) {
          secimler.set(konum.yol, girdi.dataset.klasorSec === 'dahil');
          for (const diger of isaretler) if (diger !== girdi) diger.checked = false;
        } else secimler.delete(konum.yol);
        secimleriCiz();
      }));
    }
    tara.addEventListener('click', () => {
      if (!derinlik.reportValidity()) return;
      const secim = { klasorler: [], haric: [], derinlik: derinlik.valueAsNumber };
      for (const [yol, dahil] of secimler) secim[dahil ? 'klasorler' : 'haric'].push(yol);
      SayfaIsleri.izle(container, () => yerelTara(container, secim));
    });
    goster();
    return {
      oku() {
        const klasorler = [];
        const haric = [];
        for (const [yol, dahil] of secimler) (dahil ? klasorler : haric).push(yol);
        const d = Number.parseInt(derinlik.value, 10);
        return { klasorler, haric, derinlik: Number.isInteger(d) && d >= 0 && d <= 8 ? d : 2 };
      },
      uygula(profil) {
        secimler.clear();
        for (const yol of profil?.klasorler || []) secimler.set(yol, true);
        for (const yol of profil?.haric || []) secimler.set(yol, false);
        derinlik.value = String(Number.isInteger(profil?.derinlik) ? profil.derinlik : 2);
        secimleriCiz();
        if (profil?.klasorler?.length) kutu.open = true;
        goster();
      }
    };
  }

  function sqlSecimi(container) {
    const kutu = container.querySelector('#vt-sql');
    const form = kutu.querySelector('form');
    const sunucu = form.querySelector('#vt-sql-sunucu');
    const giris = form.querySelector('#vt-sql-giris');
    const kimlik = form.querySelector('#vt-sql-kimlik');
    const kullanici = form.querySelector('#vt-sql-kullanici');
    const sifre = form.querySelector('#vt-sql-sifre');
    const durumKutu = kutu.querySelector('#vt-sql-durum');
    const liste = kutu.querySelector('#vt-sql-veritabanlari');
    const dene = form.querySelector('button');
    let sunucularYuklendi = false;
    let istek = 0;
    let sonVeritabanlari = [];
    let profilVeritabanlari = [];
    function temizle() {
      istek++;
      dene.disabled = false;
      durumKutu.textContent = '';
      liste.innerHTML = '';
    }
    kutu.addEventListener('toggle', async () => {
      if (!kutu.open) {
        sifre.value = '';
        sqlOnerilenVt.delete(container);
        temizle();
        return;
      }
      if (sunucularYuklendi) return;
      sunucularYuklendi = true;
      const secenekler = kutu.querySelector('#vt-sql-sunucular');
      try {
        const { sunucular } = await Api.get(`${YEREL_API}/sql/sunucular`);
        for (const ad of sunucular) secenekler.add(new Option(ad, ad));
        if (!sunucular.length) secenekler.options[0].textContent = 'Sunucu bulunamadı · Elle yazın';
      } catch (err) {
        secenekler.options[0].textContent = err.message;
      }
    });
    kutu.querySelector('#vt-sql-sunucular').addEventListener('change', (e) => {
      sunucu.value = e.target.value;
      profilVeritabanlari = [];
      sqlOnerilenVt.delete(container);
      sifre.value = '';
      temizle();
    });
    giris.addEventListener('change', () => {
      kimlik.hidden = giris.value !== 'sql';
      if (kimlik.hidden) sifre.value = '';
    });
    form.addEventListener('input', (e) => {
      if (e?.target === sunucu) {
        sqlOnerilenVt.delete(container);
        profilVeritabanlari = [];
        sifre.value = '';
      }
      temizle();
    });
    form.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      temizle();
      const sira = istek;
      const veri = { sunucu: sunucu.value.trim(), giris: giris.value };
      if (giris.value === 'sql') {
        veri.kullanici = form.querySelector('#vt-sql-kullanici').value;
        veri.sifre = sifre.value;
        sifre.value = '';
      }
      dene.disabled = true;
      durumKutu.textContent = 'Bağlantı deneniyor…';
      try {
        const deneme = Api.post(`${YEREL_API}/sql/dene`, veri);
        delete veri.sifre;
        const r = await deneme;
        if (sira !== istek) return;
        durumKutu.textContent = r.mesaj;
        if (r.durum !== 'baglandi') return;
        if (!r.veritabanlari.length) {
          liste.textContent = 'Listelenebilen veritabanı yok.';
          return;
        }
        const onerilenVt = (sqlOnerilenVt.get(container) || '').toLocaleLowerCase('tr-TR');
        const profilVtKume = new Set(profilVeritabanlari.map((ad) => ad.toLocaleLowerCase('tr-TR')));
        sonVeritabanlari = r.veritabanlari;
        // Kullanıcı tüm kutuları kaldırırsa eski profil seçimini geri yükleme.
        profilVeritabanlari = [];
        liste.innerHTML = `<div style="max-height:240px;overflow:auto;margin-bottom:8px">${r.veritabanlari.map((d, i) => {
          const adKucuk = (d.ad || '').toLocaleLowerCase('tr-TR');
          const onerilen = Boolean(onerilenVt && adKucuk === onerilenVt);
          const secili = onerilen || profilVtKume.has(adKucuk);
          return `<div><label><input type="checkbox" data-veritabani="${i}" ${d.durum === 'baglandi' ? (secili ? 'checked' : '') : 'disabled'} /> ${UI.esc(d.ad)}${onerilen ? ' <span class="badge ok">Önerilen</span>' : ''} · ${d.satir == null ? UI.esc(d.mesaj) : `${d.satir.toLocaleString('tr-TR')} satır`}</label></div>`;
        }).join('')}</div>
          ${veri.giris === 'sql' && r.veritabanlari.some((d) => d.durum === 'baglandi') ? '<label>Önizleme için SQL şifresi <input data-sql-okuma-sifre type="password" autocomplete="new-password" maxlength="128" /></label>' : ''}
          <button type="button" id="vt-sql-oku" ${r.veritabanlari.some((d) => d.durum === 'baglandi') ? '' : 'disabled'}>Tablo ve görünümleri listele</button>`;
        liste.querySelector('#vt-sql-oku').addEventListener('click', async (olay) => {
          const veritabanlari = [...liste.querySelectorAll('[data-veritabani]:checked')].map((g) => r.veritabanlari[Number(g.dataset.veritabani)].ad);
          if (!veritabanlari.length || veritabanlari.length > 20) return UI.toast('1–20 veritabanı seçin.', 'error');
          const dugme = olay.currentTarget;
          const okumaSifresi = liste.querySelector('[data-sql-okuma-sifre]');
          if (okumaSifresi && !okumaSifresi.value) return UI.toast('Önizleme için SQL şifresini girin.', 'error');
          dugme.disabled = true;
          durumKutu.textContent = 'Seçilen veritabanları okunuyor…';
          try {
            await SayfaIsleri.izle(container, () => {
              const sifre = okumaSifresi?.value;
              if (okumaSifresi) okumaSifresi.value = '';
              return yerelAnaliz(container, '/sql/oku', { ...veri, veritabanlari, sifre }, () => sira === istek);
            });
            if (sira === istek) durumKutu.textContent = 'Okuma tamamlandı. Sonuçları aşağıda inceleyin.';
          } catch (err) {
            if (sira === istek) durumKutu.textContent = err.message;
          } finally {
            dugme.disabled = false;
          }
        });
      } catch (err) {
        if (sira === istek) durumKutu.textContent = err.message;
      } finally {
        if (sira === istek) dene.disabled = false;
      }
    }));
    return {
      oku() {
        const sunucuAdi = sunucu.value.trim();
        if (!sunucuAdi) return null;
        const seciliKutular = [...liste.querySelectorAll('[data-veritabani]:checked')];
        const veritabanlari = seciliKutular.length
          ? seciliKutular.map((g) => sonVeritabanlari[Number(g.dataset.veritabani)]?.ad).filter(Boolean)
          : [...profilVeritabanlari];
        return {
          sunucu: sunucuAdi,
          giris: giris.value === 'sql' ? 'sql' : 'windows',
          kullanici: giris.value === 'sql' ? (kullanici?.value || '').trim() : '',
          veritabanlari
        };
      },
      uygula(profil) {
        const sql = profil?.sql;
        sqlOnerilenVt.delete(container);
        profilVeritabanlari = [...(sql?.veritabanlari || [])];
        sonVeritabanlari = [];
        sifre.value = '';
        if (!sql?.sunucu) {
          sunucu.value = '';
          giris.value = 'windows';
          kimlik.hidden = true;
          if (kullanici) kullanici.value = '';
          temizle();
          return;
        }
        kutu.open = true;
        sunucu.value = sql.sunucu;
        giris.value = sql.giris === 'sql' ? 'sql' : 'windows';
        kimlik.hidden = giris.value !== 'sql';
        if (kullanici) kullanici.value = giris.value === 'sql' ? (sql.kullanici || '') : '';
        temizle();
        durumKutu.textContent = sql.giris === 'sql'
          ? 'Profil yüklendi. Şifre saklanmaz; SQL şifresini girip "Bağlantıyı dene" ile devam edin.'
          : `Profil yüklendi (${sql.sunucu}${profilVeritabanlari.length ? ` · ${profilVeritabanlari.join(', ')}` : ''}).`;
      },
      async calistir(profil) {
        const sql = profil?.sql;
        if (!sql?.sunucu) return;
        this.uygula(profil);
        if (sql.giris === 'sql') {
          sifre.focus?.();
          return;
        }
        if (!sql.veritabanlari?.length) {
          durumKutu.textContent = 'Profilde kayıtlı veritabanı yok; "Bağlantıyı dene" ile veritabanı seçin.';
          return;
        }
        const sira = istek;
        durumKutu.textContent = 'Profildeki veritabanları okunuyor…';
        try {
          await SayfaIsleri.izle(container, () => yerelAnaliz(container, '/sql/oku', {
            sunucu: sql.sunucu,
            giris: 'windows',
            veritabanlari: sql.veritabanlari
          }, () => sira === istek));
          if (sira !== istek) return;
          durumKutu.textContent = 'Profildeki veritabanları okundu. Deneme (kuru çalıştırma) veya gerçek aktarım yapabilirsiniz.';
        } catch (err) {
          if (sira === istek) durumKutu.textContent = err.message;
        }
      }
    };
  }

  function kaynakProfilSecimi(container, baslangicProfiller, klasorKontrol, sqlKontrol) {
    const kutu = container.querySelector('#vt-kaynak-profilleri');
    if (!kutu?.querySelector) return;
    let profiller = { eski: baslangicProfiller?.eski || null, ana: baslangicProfiller?.ana || null };
    const secici = kutu.querySelector('#vt-profil-anahtar');
    const ozetKutu = kutu.querySelector('#vt-profil-ozet');
    const kaydetDugme = kutu.querySelector('#vt-profil-kaydet');
    const yukleDugme = kutu.querySelector('#vt-profil-yukle');
    const calistirDugme = kutu.querySelector('#vt-profil-calistir');
    const silDugme = kutu.querySelector('#vt-profil-sil');
    if (!secici || !ozetKutu || !kaydetDugme || !yukleDugme || !calistirDugme || !silDugme) return;

    const aktifAnahtar = () => (secici.value === 'ana' ? 'ana' : 'eski');
    const guncelle = () => {
      const anahtar = aktifAnahtar();
      const profil = profiller[anahtar] || null;
      durum.aktifKaynakProfili = profil;
      ozetKutu.textContent = `${KAYNAK_PROFIL_ADLARI[anahtar]}: ${kaynakProfilOzetiMetni(profil)}`;
      yukleDugme.disabled = !profil;
      calistirDugme.disabled = !profil || (!profil.klasorler?.length && !profil.sql?.sunucu);
      silDugme.disabled = !profil;
    };

    secici.addEventListener('change', guncelle);

    kaydetDugme.addEventListener('click', UI.kilitli(async () => {
      const anahtar = aktifAnahtar();
      const mevcut = profiller[anahtar];
      const klasorVeri = klasorKontrol?.oku?.() || { klasorler: [], haric: [], derinlik: 2 };
      const sqlVeri = sqlKontrol?.oku?.() || null;
      const tabloTurleri = { ...(mevcut?.tablo_turleri || {}) };
      for (const t of durum.tablolar) {
        const tur = t.secilen_tur || (!t.nesne_turu ? t.tur : '');
        if (tur && ['urun', 'musteri', 'tedarikci', 'atla'].includes(tur)) tabloTurleri[t.kaynak] = tur;
      }
      kaydetDugme.disabled = true;
      try {
        const r = await Api.put(`${YEREL_API}/profiller/${anahtar}`, {
          ad: KAYNAK_PROFIL_ADLARI[anahtar],
          klasorler: klasorVeri.klasorler,
          haric: klasorVeri.haric,
          derinlik: klasorVeri.derinlik,
          sql: sqlVeri,
          tablo_turleri: tabloTurleri
        });
        profiller = r.profiller || profiller;
        guncelle();
        UI.toast(`${KAYNAK_PROFIL_ADLARI[anahtar]} profili kaydedildi (şifre saklanmaz).`, 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
      } finally {
        kaydetDugme.disabled = false;
      }
    }));

    yukleDugme.addEventListener('click', () => {
      const profil = profiller[aktifAnahtar()];
      if (!profil) return;
      durum.aktifKaynakProfili = profil;
      klasorKontrol?.uygula?.(profil);
      sqlKontrol?.uygula?.(profil);
      if (kaynakProfilTabloTurleriniUygula(durum.tablolar, profil)) ciz(container);
      UI.toast(`${profil.ad} profili yüklendi.`, 'success');
    });

    calistirDugme.addEventListener('click', async () => {
      const profil = profiller[aktifAnahtar()];
      if (!profil) return;
      durum.aktifKaynakProfili = profil;
      klasorKontrol?.uygula?.(profil);
      sqlKontrol?.uygula?.(profil);
      calistirDugme.disabled = true;
      try {
        if (profil.klasorler?.length) {
          await SayfaIsleri.izle(container, () => yerelTara(container, {
            klasorler: profil.klasorler,
            haric: profil.haric || [],
            derinlik: Number.isInteger(profil.derinlik) ? profil.derinlik : 2
          }));
        }
        if (profil.sql?.sunucu) {
          await sqlKontrol?.calistir?.(profil);
        }
      } finally {
        guncelle();
      }
    });

    silDugme.addEventListener('click', UI.kilitli(async () => {
      const anahtar = aktifAnahtar();
      silDugme.disabled = true;
      try {
        const r = await Api.del(`${YEREL_API}/profiller/${anahtar}`);
        profiller = r.profiller || { ...profiller, [anahtar]: null };
        guncelle();
        UI.toast(`${KAYNAK_PROFIL_ADLARI[anahtar]} profili silindi.`, 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
        guncelle();
      }
    }));

    guncelle();
  }

  function yerelSeceneklerHtml() {
    return `<div style="min-width:0;overflow-wrap:anywhere">
      <div id="vt-kaynak-profilleri" style="margin-bottom:10px;padding:8px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);min-width:0;overflow-wrap:anywhere">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <label for="vt-profil-anahtar" style="margin:0;font-weight:600">Kaynak profili</label>
          <select id="vt-profil-anahtar" style="width:auto;max-width:100%">
            <option value="eski">Eski program</option>
            <option value="ana">Ana program</option>
          </select>
          <button type="button" class="secondary" id="vt-profil-yukle" disabled>Profili yükle</button>
          <button type="button" class="secondary" id="vt-profil-calistir" disabled>Profille tekrar çalıştır</button>
          <button type="button" class="secondary" id="vt-profil-kaydet">Seçimleri profile kaydet</button>
          <button type="button" class="secondary" id="vt-profil-sil" disabled>Sil</button>
        </div>
        <p id="vt-profil-ozet" class="form-ipucu" role="status" style="margin:6px 0 0;overflow-wrap:anywhere;word-break:break-word"></p>
        <p class="form-ipucu" style="margin:2px 0 0">Klasör, sunucu, veritabanı ve tablo türleri saklanır; şifre saklanmaz. Deneme ve gerçek aktarım aynı seçimlerle tekrar çalıştırılabilir.</p>
      </div>
      <details id="vt-klasor" style="margin-bottom:10px">
        <summary>Klasör seç</summary>
        <div id="vt-klasor-liste" style="margin:8px 0"></div>
        <div id="vt-klasor-secimler" aria-live="polite"></div>
        <label for="vt-klasor-derinlik">Alt klasör derinliği (0–8)</label>
        <input type="number" id="vt-klasor-derinlik" style="width:7em;max-width:100%" min="0" max="8" value="2" required />
        <div class="form-ipucu" style="margin:4px 0 8px">0 seçilirse yalnızca işaretlenen klasör taranır.</div>
        <button type="button" class="secondary" id="vt-klasor-tara" disabled>Seçilen klasörleri tara</button>
      </details>
      <details id="vt-sql" style="margin-bottom:10px">
        <summary>SQL Server seç</summary>
        <form autocomplete="off" style="display:grid;gap:8px;grid-template-columns:minmax(0,1fr);max-width:420px;margin:8px 0">
          <label>Bulunan sunucular <select id="vt-sql-sunucular"><option value="">Sunucu seçin veya elle yazın</option></select></label>
          <label>Sunucu adı <input id="vt-sql-sunucu" placeholder=".\\SQLEXPRESS" maxlength="256" required /></label>
          <div class="form-ipucu">Örnekler · .\\SQLEXPRESS, localhost\\ECZANE, (localdb)\\MSSQLLocalDB</div>
          <label>Giriş türü <select id="vt-sql-giris"><option value="windows">Windows kullanıcısı</option><option value="sql">SQL kullanıcı adı ve şifre</option></select></label>
          <div id="vt-sql-kimlik" hidden>
            <label>SQL kullanıcı adı <input id="vt-sql-kullanici" maxlength="128" /></label>
            <label>Şifre <input id="vt-sql-sifre" type="password" autocomplete="new-password" maxlength="128" /></label>
          </div>
          <div><button type="submit" class="secondary">Bağlantıyı dene</button></div>
        </form>
        <p id="vt-sql-durum" role="status"></p>
        <div id="vt-sql-veritabanlari"></div>
      </details>
      <button type="button" id="vt-yerel-tara">Bilgisayarı tara</button>
    </div>`;
  }

  async function yerelSecenekleriYukle(container) {
    const kutu = container.querySelector('#vt-yerel-secim');
    try {
      const r = await Api.get(`${YEREL_API}/secenekler`);
      if (!r.destek) {
        kutu.textContent = r.neden;
        return;
      }
      kutu.innerHTML = yerelSeceneklerHtml();
      const klasorKontrol = klasorSecimi(container, r.kokler);
      const sqlKontrol = sqlSecimi(container);
      kaynakProfilSecimi(container, r.profiller, klasorKontrol, sqlKontrol);
      container.querySelector('#vt-yerel-tara').addEventListener('click', () => SayfaIsleri.izle(container, () => yerelTara(container)));
    } catch (err) {
      kutu.textContent = err.message;
    }
  }

  async function dosyalariYukle(container, dosyalar) {
    const durumKutu = container.querySelector('#vt-durum');
    const iptal = new AbortController();
    for (const [i, d] of [...dosyalar].entries()) {
      if (iptal.signal.aborted) break;
      durumKutu.innerHTML = `<progress aria-label="${cev('Dosya okunuyor')}"></progress> <span role="status">${UI.esc(`Okunuyor: ${d.name} (${i + 1}/${dosyalar.length})…`)}</span> <button type="button" class="secondary" data-vt-vazgec>${cev('Vazgeç')}</button>`;
      durumKutu.querySelector?.('[data-vt-vazgec]')?.addEventListener('click', () => iptal.abort());
      if (/\.(fdb|gdb)$/i.test(d.name)) durum.firebirdDosyalari.push(d.name);
      if (d.size > YUKLEME_SINIRI) {
        durum.uyarilar.push(`${d.name}: 150 MB yükleme sınırından büyük. Eczam'ın kurulu olduğu bilgisayarda yukarıdaki "Klasör seç" ya da "Bilgisayarı tara" ile seçin; orada bu sınır yoktur.`);
        continue;
      }
      try {
        const adres = `/api/veri-tasima/analiz?ad=${encodeURIComponent(d.name)}${durum.token ? `&token=${durum.token}` : ''}`;
        const res = await SayfaIsleri.istek(container, () => fetch(adres, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: d,
          signal: iptal.signal
        }));
        const v = await res.json();
        if (!res.ok) throw new Error(v.error || 'Dosya okunamadı');
        yanitiEkle(v);
        durum.otomatik = v.otomatik || [];
      } catch (err) {
        if (iptal.signal.aborted) UI.toast(cev('Dosya okuma iptal edildi.'));
        else durum.uyarilar.push(`${d.name}: ${err.message}`);
      }
    }
    durumKutu.textContent = '';
    if (durum.otomatik && durum.otomatik.length) otomatikUygula(durum.otomatik);
    kaynakProfilTabloTurleriniUygula(durum.tablolar, durum.aktifKaynakProfili);
    ciz(container);
  }

  function aktarimiIzle(container, is) {
    return SayfaIsleri.izle(container, () => aktarimSonucunuBekle(container, is));
  }

  async function aktarimSonucunuBekle(container, is) {
    const govde = container.querySelector('#vt-govde');
    const dosya = container.querySelector('#vt-dosya');
    dosya.disabled = true;
    govde.innerHTML = `<div class="card">
      <h3>Veri aktarımı</h3><progress id="vt-ilerleme" aria-label="Aktarım ilerlemesi"></progress>
      <p id="vt-ilerleme-yazi" role="status"></p>
      <button id="vt-aktarim-tekrar" hidden>Durumu tekrar kontrol et</button>
      <button id="vt-aktarim-iptal" class="secondary" hidden>${cev('Aktarımı iptal et')}</button>
    </div>`;
    const cubuk = govde.querySelector('#vt-ilerleme');
    const yazi = govde.querySelector('#vt-ilerleme-yazi');
    const tekrar = govde.querySelector('#vt-aktarim-tekrar');
    tekrar.addEventListener('click', () => aktarimiIzle(container, is));
    const iptal = govde.querySelector('#vt-aktarim-iptal');
    iptal?.addEventListener('click', UI.kilitli(async () => {
      iptal.disabled = true;
      try {
        await Api.post(`/api/veri-tasima/aktarim/${is.id}/iptal`);
      } catch (err) {
        iptal.disabled = false;
        UI.toast(err.message, 'error');
      }
    }));
    try {
      // Sunucu sırayla iki onay isteyebilir: aynı dosya, dosyada geri çağrılan parti
      while (is.veri) {
        try {
          await SayfaIsleri.istek(container, () => Api.post('/api/veri-tasima/aktarim', { ...is.veri, is_id: is.id }));
          is.veri = null;
        } catch (err) {
          const onayAlani = err.status === 409 && { cift_aktarim: 'yine_de_aktar', geri_cagirma: 'geri_cagirma_onay' }[err.data?.kod];
          if (onayAlani && !is.veri[onayAlani]) {
            const onceki = err.data.onceki_aktarim || {};
            const devam = onayAlani === 'geri_cagirma_onay'
              ? await onayPenceresi(container, 'Dosyada geri çağrılan parti var', `${err.message} Yine de aktarılsın mı?`, 'Yine de aktar', true)
              : await onayPenceresi(
                container,
                'Aynı dosya daha önce aktarılmış',
                `"${onceki.dosya_adi || 'Bu dosya'}" daha önce ${onceki.zaman ? UI.tarih(onceki.zaman) : ''} tarihinde aktarılmış. Yine de aktarmak istiyor musunuz?`,
                'Yine de aktar',
                true
              );
            if (!devam) {
              bekleyenAktarim = null;
              sessionStorage.removeItem(AKTARIM_ANAHTARI);
              dosya.disabled = false;
              ciz(container);
              return;
            }
            const yeniId = Array.from(crypto.getRandomValues(new Uint8Array(18)), (n) => n.toString(16).padStart(2, '0')).join('');
            is.id = yeniId;
            is.veri = { ...is.veri, [onayAlani]: true };
            sessionStorage.setItem(AKTARIM_ANAHTARI, yeniId);
          } else {
            throw err;
          }
        }
      }
      while (cubuk.isConnected) {
        const r = await SayfaIsleri.istek(container, () => Api.get('/api/veri-tasima/aktarim/' + is.id));
        if (!cubuk.isConnected) return;
        cubuk.max = Math.max(1, r.toplam);
        cubuk.value = r.islenen;
        yazi.textContent = `${r.islenen.toLocaleString('tr-TR')} / ${r.toplam.toLocaleString('tr-TR')} satır işlendi`;
        if (r.iptal_istendi) yazi.textContent = cev('İptal ediliyor; yazılan geçmiş satışlar siliniyor…');
        if (iptal) iptal.hidden = !r.iptal_edilebilir;
        if (r.durum === 'tamamlandi' || r.durum === 'kesildi') {
          bekleyenAktarim = null;
          sessionStorage.removeItem(AKTARIM_ANAHTARI);
          dosya.disabled = false;
          if (durum.tablolar.some((t) => t.gecici)) Api.post(`${YEREL_API}/sunucuda/kapat`, { token: durum.token }).catch(() => {});
          sonucGoster(container, r.sonuclar, r.durum, r.duzenleme, is.id, r.karsilastirma, r.yedek_dosyasi);
          durum = { ...durum, arama: '', acikGruplar: undefined, tablolar: [], uyarilar: [], firebirdDosyalari: [], oneriler: [], zipler: [], token: null };
          ciz(container);
          await gecmisiYukle(container);
          return r.durum === 'tamamlandi' && !r.sonuclar.some((s) => s.hata);
        }
        // Saniyede bir; sekme arkadayken 5 sn (istek bütçesi), öne gelince hemen güncel durum
        await SayfaIsleri.yoklamaBekle(1000);
      }
    } catch (err) {
      yazi.textContent = err.message;
      tekrar.hidden = false;
      if (err.status && [400, 403, 404, 409, 500].includes(err.status)) {
        const kapat = document.createElement('button');
        kapat.className = 'secondary';
        kapat.textContent = 'Dosya seçimine dön';
        kapat.addEventListener('click', () => {
          bekleyenAktarim = null;
          sessionStorage.removeItem(AKTARIM_ANAHTARI);
          dosya.disabled = false;
          ciz(container);
        });
        tekrar.after(kapat);
      }
    }
    return false;
  }

  const kuruCalistir = (container, islemler, secim = secenekler(container)) => Api.post('/api/veri-tasima/kuru-calistir', { token: durum.token, islemler, ...secim });
  function kuruRaporHtml(r) {
    const hataliSatirlar = (r.tablolar || []).flatMap((t) =>
      (t.hatali_satirlar || []).map((h) => ({ kaynak: t.kaynak, ...h }))
    );
    const dikkat = (r.tablolar || []).flatMap((t) => (t.dikkat || []).map((x) => `${tabloKisaAdi(t)}: ${x}`));
    return `${
      r.onceki_aktarim
        ? `<div class="card" style="border-left:4px solid var(--warning);margin-bottom:10px">Bu dosya daha önce <b>${UI.tarih(r.onceki_aktarim.zaman)}</b> tarihinde aktarılmış (${UI.esc(r.onceki_aktarim.dosya_adi)}).</div>`
        : ''
    }
      <div class="tablo-kaydir"><table><thead><tr><th>Tür</th><th class="num">Eklenecek</th><th class="num">Güncellenecek</th><th class="num">Atlanacak</th><th class="num">Hatalı</th></tr></thead><tbody>
      ${Object.entries(r.turler || {})
        .map(
          ([tur, s]) =>
            `<tr><td>${TUR[tur] || UI.esc(tur)}</td><td class="num">${s.eklendi.toLocaleString('tr-TR')}</td><td class="num">${s.guncellendi.toLocaleString('tr-TR')}</td><td class="num">${s.atlandi.toLocaleString('tr-TR')}</td><td class="num" style="${s.hatali ? 'color:var(--danger);font-weight:600' : ''}">${s.hatali.toLocaleString('tr-TR')}</td></tr>`
        )
        .join('')}
      </tbody></table></div>
      ${r.tablolar?.length ? `<p class="form-ipucu" data-deneme-tablolar style="overflow-wrap:anywhere">${cev('Okunan tablolar')}: ${r.tablolar.map((t) => UI.esc(t.kaynak)).join(', ')}</p>` : ''}
      ${dikkatHtml(dikkat)}
      ${(r.tablolar || []).map((t) => gecmisOzetHtml(t.gecmis)).join('')}
      ${karsilastirmaHtml(r.karsilastirma, 'Tahmini karşılaştırma özeti')}
      ${
        hataliSatirlar.length
          ? `<h4 style="margin:12px 0 6px">Hatalı / uyarılı satırlar (${hataliSatirlar.length})</h4>
             <div class="tablo-kaydir" style="max-height:200px;overflow:auto"><table><thead><tr><th>Tablo</th><th class="num">Satır</th><th>Alan</th><th>Neden</th></tr></thead><tbody>
               ${hataliSatirlar
                 .slice(0, 50)
                 .map(
                   (h) => `<tr><td>${UI.esc(h.kaynak)}</td><td class="num">${UI.esc(h.satir)}</td><td>${UI.esc(ALAN_ADI[h.alan] || h.alan)}</td><td>${UI.esc(h.neden)}</td></tr>`
                 )
                 .join('')}
             </tbody></table></div>`
          : ''
      }`;
  }
  async function kuruRaporGoster(container, islemler) {
    try {
      const r = await kuruCalistir(container, islemler);
      const m = pencereAc(container, `<h3 class="modal-genis">Kuru çalıştırma raporu (değişiklik yapılmadı)</h3>
        ${kuruRaporHtml(r)}
        <div class="modal-actions"><button data-action="kapat">Kapat</button></div>`);
      m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  // Dosya tabloları ve seçili veritabanı tabloları üstte; öbürleri kapanabilen gruplarda
  const GRUPLAR = [['diger', 'Diğer tablolar'], ['sistem', 'Sistem ve geçici tablolar'], ['bos', 'Boş tablolar']];
  function tablolarHtml() {
    const ust = durum.tablolar.filter((t) => !t.nesne_turu || seciliMi(t));
    const kalan = durum.tablolar.filter((t) => t.nesne_turu && !seciliMi(t));
    durum.acikGruplar ??= new Set(ust.some((t) => t.nesne_turu) ? [] : ['diger']);
    return `${durum.tablolar.length > 5 ? `<div class="card" style="margin-bottom:12px">
        <label for="vt-ara">${cev('Tablo ara')}</label>
        <input type="search" id="vt-ara" value="${UI.esc(durum.arama || '')}" placeholder="${UI.esc(cev('Tablo ya da sütun adı (örnek: stok, barkod)'))}" autocomplete="off" />
        <p class="form-ipucu" role="status" id="vt-ara-durum" style="margin:4px 0 0"></p>
      </div>` : ''}
      ${ust.map(tabloKarti).join('')}
      ${GRUPLAR.map(([g, ad]) => {
        const liste = kalan.filter((t) => (t.grup || 'diger') === g);
        return liste.length ? `<details data-grup="${g}" ${durum.acikGruplar.has(g) ? 'open' : ''} style="margin-bottom:12px"><summary style="cursor:pointer;padding:6px 0"><b>${cev(ad)} (${say(liste.length)})</b></summary><div style="margin-top:8px">${liste.map(tabloKarti).join('')}</div></details>` : '';
      }).join('')}`;
  }
  function aramayiUygula(govde) {
    const kutu = govde.querySelector('#vt-ara');
    if (!kutu) return;
    const aranan = aramaMetni(kutu.value).trim();
    durum.arama = kutu.value;
    let bulunan = 0;
    for (const t of durum.tablolar) {
      const uyar = !aranan || aramaMetni(`${t.kaynak} ${t.basliklar.join(' ')}`).includes(aranan);
      if (uyar) bulunan++;
      const kart = govde.querySelector(`[data-tablo="${t.id}"]`);
      if (kart) kart.hidden = !uyar;
    }
    govde.querySelectorAll('[data-grup]').forEach((d) => {
      d.hidden = Boolean(aranan) && !d.querySelector('[data-tablo]:not([hidden])');
      d.open = aranan ? !d.hidden : durum.acikGruplar.has(d.dataset.grup);
    });
    govde.querySelector('#vt-ara-durum').textContent = aranan ? cev('{n} tablo bulundu.', { n: say(bulunan) }) : '';
  }

  // Tek kartı yeniler: yüzlerce tabloda bütün ekran yeniden çizilmez, açık gruplar ve kaydırma yerinde kalır
  function kartYenile(container, t, odak) {
    const eski = container.querySelector?.(`[data-tablo="${t.id}"]`);
    if (!eski) return;
    const odakVar = eski.contains(document.activeElement);
    const sablon = document.createElement('template');
    sablon.innerHTML = tabloKarti(t).trim();
    const yeni = sablon.content.firstElementChild;
    yeni.hidden = eski.hidden;
    eski.replaceWith(yeni);
    kartBagla(container, yeni, t);
    if (odak && odakVar) yeni.querySelector(odak)?.focus();
    onizle(container, t);
  }

  function kartBagla(container, kart, t) {
    kart.querySelector('[data-sql-hazirla]')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (t.okuma) return;
      const sifre = kart.querySelector('[data-sql-sifre]');
      const kimlik = { kullanici: kart.querySelector('[data-sql-kullanici]')?.value, sifre: sifre?.value };
      if (sifre) sifre.value = '';
      satirlariOku(container, t, kimlik);
      kartYenile(container, t);
    });
    kart.querySelectorAll('[data-haric]').forEach((kutu) => kutu.addEventListener('change', () => {
      const { sutun, deger } = t.bayraklar[Number(kutu.dataset.haric)];
      t.haric = (t.haric || []).filter((h) => h.sutun !== sutun || h.deger !== deger);
      if (kutu.checked) t.haric.push({ sutun, deger });
      onizle(container, t);
    }));
    kart.querySelector('[data-birlestir]')?.addEventListener('toggle', (e) => { t.birlestirAcik = e.target.open; });
    kart.querySelector('[data-ek-tablo]')?.addEventListener('change', (e) => ekIncele(container, t, e.target.value === '' ? null : Number(e.target.value)));
    for (const [secici, alan] of [['[data-ek-sutun]', 'sutun'], ['[data-ek-karsi]', 'ek_sutun']]) {
      kart.querySelector(secici)?.addEventListener('change', (e) => { t.ekTaslak[alan] = e.target.value === '' ? undefined : Number(e.target.value); });
    }
    kart.querySelector('[data-ek-kural]')?.addEventListener('change', (e) => { t.ekTaslak.kural = e.target.value; });
    const bagliEkler = () => (t.birlestirme || []).map(({ id, sutun, ek_sutun, kural }) => ({ id, sutun, ek_sutun, kural }));
    kart.querySelector('[data-ek-birlestir]')?.addEventListener('click', () => {
      const { id, sutun, ek_sutun, kural } = t.ekTaslak;
      if (sutun === undefined || ek_sutun === undefined) return UI.toast(cev('İki tabloyu bağlayan sütunları seçin.'), 'error');
      birlestirGonder(container, t, [...bagliEkler(), { id, sutun, ek_sutun, kural }]);
    });
    kart.querySelectorAll('[data-ek-kaldir]').forEach((dugme) => dugme.addEventListener('click', () => {
      birlestirGonder(container, t, bagliEkler().filter((_, i) => i !== Number(dugme.dataset.ekKaldir)));
    }));
    const profilDugme = kart.querySelector('[data-profil-kaydet]');
    profilDugme?.addEventListener('click', UI.kilitli(async () => {
      const ad = await UI.sor('Eşleştirme profili adı', { varsayilan: t.profil_adi || '' });
      if (!ad?.trim()) return;
      profilDugme.disabled = true;
      try {
        const tur = t.secilen_tur || t.tur;
        const eslestirme = t.secilen_eslestirme || t.eslestirme;
        const p = await Api.post('/api/veri-tasima/profil', { token: durum.token, id: t.id, ad, tur, eslestirme });
        t.profil_adi = p.ad;
        t.oneriler[tur] = { ...eslestirme };
        kart.querySelector('[data-profil]').textContent = p.ad;
        UI.toast('Eşleştirme profili kaydedildi', 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
      } finally {
        profilDugme.disabled = false;
      }
    }));
    kart.querySelector('[data-gecmis-sec]')?.addEventListener('click', () => {
      const tur = kart.querySelector('[data-tur]');
      tur.value = 'gecmis_satis';
      tur.focus();
      tur.dispatchEvent(new Event('change'));
    });
    kart.querySelector('[data-tur]').addEventListener('change', (e) => {
      t.secilen_tur = e.target.value;
      // Tur degisince o turun onerilen eslesmesi kullanilir
      t.secilen_eslestirme = e.target.value === 'atla' ? {} : { ...t.oneriler[e.target.value] };
      t.elleEslesti = false;
      t.okuma_hatasi = null;
      if (okunabilir(t)) satirlariOku(container, t);
      kartYenile(container, t, '[data-tur]');
    });
    kart.querySelectorAll('[data-kolon]').forEach((sel) =>
      sel.addEventListener('change', () => {
        const es = { ...(t.secilen_eslestirme || t.eslestirme) };
        // Ayni alan iki sutuna verilemez
        for (const k of Object.keys(es)) if (es[k] === sel.value) delete es[k];
        if (sel.value) es[sel.dataset.kolon] = sel.value;
        else delete es[sel.dataset.kolon];
        t.secilen_eslestirme = es;
        t.elleEslesti = true;
        kart.querySelectorAll('[data-kolon]').forEach((s2) => {
          s2.value = es[s2.dataset.kolon] || '';
          s2.classList.toggle('vt-esli', Boolean(es[s2.dataset.kolon]));
        });
        onizle(container, t);
      })
    );
  }

  function ciz(container) {
    const govde = container.querySelector('#vt-govde');
    const { stok_uzerine_yaz: stokYaz, mevcut_stok_kalsin: stokKalsin, stoga_dokunma: stogaDokunma, fiyat_guncelle: fiyatGuncelle } = secenekler(container);
    const fiyatSecildi = !govde.querySelector('#vt-fiyat') || fiyatGuncelle;
    const duzenle = govde.querySelector('#vt-duzenle')?.checked;
    govde.innerHTML = `
      ${firebirdYonergesiHtml(durum.firebirdDosyalari)}
      ${durum.uyarilar.length ? `<div class="card" style="border-left:4px solid var(--warning);margin-bottom:12px">${durum.uyarilar.map((u) => `<div>• ${UI.esc(u)}</div>`).join('')}</div>` : ''}
      ${ozelKaynaklarHtml()}
      ${
        durum.tablolar.length
          ? `<div class="card" style="margin-bottom:12px;display:flex;gap:14px;flex-wrap:wrap;align-items:center">
              <b style="flex:1 1 200px;min-width:0">${durum.tablolar.length} kaynak bulundu. Aktarım türünü ve sütun eşleştirmelerini seçin.</b>
              <label style="margin:0;min-width:0;max-width:100%;display:flex;flex-wrap:wrap;align-items:center;gap:6px">
                Stok <select id="vt-stok" style="width:auto;min-width:0;max-width:100%" ${stogaDokunma ? 'disabled' : ''}>
                  <option value="yaz" ${stokYaz && !stokKalsin ? 'selected' : ''}>Dosyadaki stok olsun (üzerine yaz)</option>
                  <option value="ekle" ${stokYaz ? '' : 'selected'}>Mevcut stoğa ekle</option>
                  <option value="kalsin" ${stokKalsin ? 'selected' : ''}>Eczam'daki stok kalsın</option>
                </select>
              </label>
              <label style="margin:0;max-width:100%">
                <input type="checkbox" id="vt-stoga-dokunma" style="width:auto" ${stogaDokunma ? 'checked' : ''} /> Stoğa dokunma
              </label>
              <label style="margin:0"><input type="checkbox" id="vt-fiyat" style="width:auto" ${fiyatSecildi ? 'checked' : ''} /> Mevcut ürünlerin fiyatlarını güncelle</label>
              <label style="margin:0"><input type="checkbox" id="vt-duzenle" style="width:auto" ${duzenle ? 'checked' : ''} /> TİTCK ile kataloğu ayrıca düzenle (geri alma kapsamı dışında)</label>
              <button class="secondary" id="vt-kuru">Kuru çalıştırma</button>
              <button id="vt-aktar">Seçilenleri aktar</button>
            </div>
            ${
              durum.otomatik && durum.otomatik.length
                ? `<div class="card" style="margin-bottom:12px;border-left:4px solid var(--success);overflow-wrap:anywhere"><b>Otomatik seçilen dosya tabloları</b> ${durum.otomatik.map((o) => `${TUR[o.tur]} ← <i>${UI.esc(o.kaynak)}</i> (${o.satir.toLocaleString('tr-TR')} satır)`).join(' · ')}</div>`
                : ''
            }
            ${tablolarHtml()}`
          : ''
      }`;
    firebirdYukleBagla(govde, container);
    ozelKaynaklariBagla(govde, container);
    for (const t of durum.tablolar) onizle(container, t);
    govde.querySelectorAll('[data-tablo]').forEach((kart) => {
      const t = durum.tablolar.find((x) => x.id === Number(kart.dataset.tablo));
      kartBagla(container, kart, t);
    });
    govde.querySelectorAll('[data-grup]').forEach((g) => g.addEventListener('toggle', () => {
      if (govde.querySelector('#vt-ara')?.value.trim()) return;
      durum.acikGruplar[g.open ? 'add' : 'delete'](g.dataset.grup);
    }));
    govde.querySelector('#vt-ara')?.addEventListener('input', () => aramayiUygula(govde));
    aramayiUygula(govde);
    otomatikOku(container);
    const tekrar = () => durum.tablolar.forEach((t) => onizle(container, t));
    const stokSec = govde.querySelector('#vt-stok');
    if (stokSec) stokSec.addEventListener('change', tekrar);
    const stogaDokunmaSec = govde.querySelector('#vt-stoga-dokunma');
    if (stokSec && stogaDokunmaSec) stogaDokunmaSec.addEventListener('change', () => {
      stokSec.disabled = stogaDokunmaSec.checked;
      tekrar();
    });
    const fiyat = govde.querySelector('#vt-fiyat');
    if (fiyat) fiyat.addEventListener('change', tekrar);
    const seciliIslemler = () =>
      durum.tablolar
        .filter(seciliMi)
        .map((t) => ({ id: t.id, tur: t.secilen_tur || t.tur, eslestirme: t.secilen_eslestirme || t.eslestirme, haric: t.haric || [] }));
    const kuruDugme = govde.querySelector('#vt-kuru');
    if (kuruDugme)
      kuruDugme.addEventListener('click', async () => {
        const islemler = seciliIslemler();
        if (!islemler.length) return UI.toast('Aktarılacak tablo yok', 'error');
        if (durum.tablolar.some((t) => t.yalniz_onizleme && t.secilen_tur && t.secilen_tur !== 'atla')) return UI.toast('Önce seçilen tabloların aktarım satırlarını okuyun.', 'error');
        kuruDugme.disabled = true;
        try {
          await SayfaIsleri.izle(container, () => kuruRaporGoster(container, islemler), false);
        } finally {
          kuruDugme.disabled = false;
        }
      });
    const aktar = govde.querySelector('#vt-aktar');
    if (aktar)
      aktar.addEventListener('click', async () => {
        const islemler = seciliIslemler();
        if (!islemler.length) return UI.toast('Aktarılacak tablo yok', 'error');
        if (durum.tablolar.some((t) => t.yalniz_onizleme && t.secilen_tur && t.secilen_tur !== 'atla')) return UI.toast('Önce seçilen tabloların aktarım satırlarını okuyun.', 'error');
        // Kuru çalıştırma zorunludur: onay penceresi bu seçimin deneme sonucunu gösterir
        // Deneme ve aktarım aynı seçimle (şube dahil) yapılır; deneme sürerken şube değiştirilemez
        const secim = secenekler(container);
        const hedef = cokSubeli() ? subeAdi() : '';
        const subeKutusu = container.querySelector('#vt-sube');
        aktar.disabled = true;
        if (subeKutusu) subeKutusu.disabled = true;
        let deneme;
        try {
          deneme = await SayfaIsleri.izle(container, () => kuruCalistir(container, islemler, secim), false);
        } catch (err) {
          UI.toast(err.message, 'error');
          return;
        } finally {
          aktar.disabled = false;
          if (subeKutusu) subeKutusu.disabled = false;
        }
        const onay = await onayPenceresi(
          container,
          'Veri aktarımını başlat',
          `${hedef ? cev('Hedef şube: {sube}.', { sube: hedef }) + ' ' : ''}${islemler.length} tablo aktarılacak. Aktarımdan önce otomatik güvenlik yedeği alınır; yedek alınamazsa aktarım başlamaz. Devam edilsin mi?`,
          'Aktarımı başlat',
          false,
          `<div data-deneme><h4 class="modal-genis" style="margin:0 0 6px">${cev('Deneme sonucu (henüz hiçbir şey yazılmadı)')}</h4>${kuruRaporHtml(deneme)}</div>`
        );
        if (!onay) return;
        const id = Array.from(crypto.getRandomValues(new Uint8Array(18)), (n) => n.toString(16).padStart(2, '0')).join('');
        bekleyenAktarim = { id, veri: { token: durum.token, islemler, ...secim, duzenle: Boolean((container.querySelector('#vt-duzenle') || {}).checked) } };
        sessionStorage.setItem(AKTARIM_ANAHTARI, id);
        aktarimiIzle(container, bekleyenAktarim);
      });
  }

  function sonucGoster(container, sonuclar, durumKod, duzenleme, isId, karsilastirma, yedekDosyasi) {
    const baslik = durumKod === 'kesildi' ? 'Aktarım kesildi' : sonuclar.some((s) => s.iptal) ? cev('Aktarım iptal edildi') : sonuclar.some((s) => s.hata) ? 'Aktarım hatalarla tamamlandı' : 'Aktarım tamamlandı';
    const m = pencereAc(container, `<h3 class="modal-genis">${baslik}</h3>
      ${durumKod === 'kesildi' ? '<p>Tablo sonuçlarını ve kaydedilen verileri kontrol edin.</p>' : ''}
      ${yedekDosyasi ? `<p class="form-ipucu">Aktarım öncesi otomatik yedek alındı: <b>${UI.esc(yedekDosyasi)}</b></p>` : ''}
      <div class="tablo-kaydir"><table><thead><tr><th>Tablo</th><th>Tür</th><th class="num">Yeni</th><th class="num">Güncellenen</th><th class="num">Atlanan</th><th class="num">Hatalı</th><th>Ek</th></tr></thead><tbody>
      ${sonuclar
        .map((s, idx) => {
          const hataSayisi = s.hata_sayisi ?? s.hatalar?.length ?? 0;
          const indirBaglanti =
            hataSayisi && isId
              ? `<br><a href="/api/veri-tasima/aktarim/${encodeURIComponent(isId)}/hatalar.csv?tablo=${idx}" download="aktarim-hatalari.csv" style="color:inherit">Tümünü indir (${hataSayisi.toLocaleString('tr-TR')} hata kaydı, CSV)</a>`
              : '';
          return `<tr><td>${UI.esc(s.kaynak)}</td><td>${TUR[s.tur]}</td>${
            s.hata
              ? `<td colspan="5" style="color:var(--danger)">${UI.esc(s.hata)}</td>`
              : `<td class="num">${(s.eklendi || 0).toLocaleString('tr-TR')}</td><td class="num">${(s.guncellendi || 0).toLocaleString('tr-TR')}</td><td class="num">${(s.atlandi || 0).toLocaleString('tr-TR')}</td><td class="num" style="${s.hatali ? 'color:var(--danger);font-weight:600' : ''}">${(s.hatali || 0).toLocaleString('tr-TR')}</td>
                <td>${s.stok_girisi ? `Stok farkı (net): ${s.stok_girisi > 0 ? '+' : ''}${s.stok_girisi} adet` : ''}${s.bakiye_aktarilan ? `Devir bakiyesi: ${UI.tl(s.bakiye_aktarilan)}` : ''}${s.kesme_uyarisi ? `<br><small style="color:var(--warning)">${UI.esc(s.kesme_uyarisi)}</small>` : ''}${hataSayisi ? `<br><small style="color:var(--warning)">${(s.hatalar || []).slice(0, 5).map(UI.esc).join('<br>')}</small>${indirBaglanti}` : ''}${gecmisOzetHtml(s.gecmis)}${dikkatHtml(s.dikkat)}</td>`
          }</tr>`;
        })
        .join('')}</tbody></table></div>
      ${karsilastirmaHtml(karsilastirma)}
      ${
        duzenleme
          ? `<p class="form-ipucu" style="margin-top:10px">Düzenleme: ${duzenleme.titck_tamamlanan} ürünün bilgisi TİTCK listesinden tamamlandı (${duzenleme.recete_turu} reçete türü, ${duzenleme.kategori} kategori), ${duzenleme.ad_duzeltilen} ürün adı temizlendi.${duzenleme.titck_yuklu ? '' : ' TİTCK listesi yüklü değil; İlaç Kartı sayfasından indirip "Düzenle"yi tekrar çalıştırırsanız etken madde, firma ve reçete türü de tamamlanır.'}</p>`
          : ''
      }
      <div class="modal-actions"><button data-action="kapat">Tamam</button></div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
  }

  // Devir bakiyesi olan müşteri ve tedarikçiler geri almada silinmez: kaç kayıt ve ne kadar bakiye kaldığı
  function kalanDevirHtml(kalan) {
    const satirlar = [
      kalan?.tedarikciler && cev('{n} tedarikçi, devir bakiyesiyle birlikte silinmeden kaldı. Kalan toplam bakiye: {tutar}.', { n: say(kalan.tedarikciler.adet), tutar: UI.tl(kalan.tedarikciler.toplam) }),
      kalan?.musteriler && cev('{n} müşteri, devir bakiyesiyle birlikte silinmeden kaldı. Kalan toplam bakiye: {tutar}.', { n: say(kalan.musteriler.adet), tutar: UI.tl(kalan.musteriler.toplam) }),
      kalan?.musteriler && cev('Yanlış müşteri açılış borcunu Veresiye Defteri’nde müşterinin hesabını açıp “Açılış borcunu düzelt” düğmesiyle düzeltebilirsiniz.'),
      kalan?.tedarikciler && cev('Yanlış tedarikçi bakiyesini Muhasebe sayfasının Alış faturaları sekmesinde, o kaydın “Ters kayıt” düğmesiyle sıfırlayabilirsiniz.')
    ].filter(Boolean);
    return satirlar.length ? `<div id="kalan-devir" role="alert">${satirlar.map((x) => `<p><b>${UI.esc(x)}</b></p>`).join('')}</div>` : '';
  }

  function geriAlmaSonucGoster(container, sonuc) {
    const korunanlar = Array.isArray(sonuc.korunanlar) ? sonuc.korunanlar : [];
    const m = pencereAc(container, `<h3 class="modal-genis">${korunanlar.length ? 'Aktarım kısmen geri alındı' : 'Aktarım geri alındı'}</h3>
      <p><b>${sonuc.silinen}</b> yeni kayıt silindi, <b>${sonuc.eski_haline_donen}</b> güncellenen kayıt eski değerine döndürüldü${korunanlar.length ? `, <b>${sonuc.korunan_sayisi}</b> kayıt korundu` : ''}.</p>
      ${kalanDevirHtml(sonuc.kalan_devir)}
      ${sonuc.gecmis_satis === undefined ? '' : `<p>${UI.esc(cev('Eski programdan gelen {n} satış satırı kaldırıldı.', { n: say(sonuc.gecmis_satis) }))}</p>`}
      ${sonuc.suresi_dolan ? `<p>${cev('Aktarımın üzerinden 90 gün geçtiği için ürün, müşteri ve tedarikçi kayıtlarına dokunulmadı.')}</p>` : ''}
      ${
        korunanlar.length
          ? `<div class="tablo-kaydir" style="max-height:240px;overflow:auto"><table><thead><tr><th>Tablo</th><th>Kayıt</th><th>Neden korundu</th></tr></thead><tbody>
              ${korunanlar
                .map((k) => `<tr><td>${UI.esc(k.tablo)}</td><td>${UI.esc(k.ad || k.kayit_id)}</td><td>${UI.esc(k.neden)}</td></tr>`)
                .join('')}
            </tbody></table></div>`
          : ''
      }
      <div class="modal-actions"><button data-action="kapat">Tamam</button></div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
  }

  const DURUM_ROZET = {
    tamamlandi: ['ok', 'Tamamlandı'],
    geri_alindi: ['warn', 'Geri alındı'],
    kismi_geri_alindi: ['warn', 'Kısmi geri alındı'],
    hatali: ['danger', 'Hatalı']
  };

  function sayilarMetni(sayilar) {
    if (!sayilar || typeof sayilar !== 'object') return '—';
    const parcalar = [];
    for (const [tur, s] of Object.entries(sayilar)) {
      if (!s || typeof s !== 'object') continue;
      const ad = { urun: 'Ürün', musteri: 'Müşteri', tedarikci: 'Tedarikçi', gecmis_satis: cev('Geçmiş satış') }[tur] || tur;
      parcalar.push(`${ad}: +${s.eklendi || 0} / ↻${s.guncellendi || 0}`);
    }
    return parcalar.length ? parcalar.join(' · ') : '—';
  }

  function geriAlmaDokumHtml(o) {
    const g = o.gecmis_satis;
    const satirlar = [
      ['Geçmiş satış satırı', g?.satir], ['Eklenen ürün', o.suresi_dolan ? 0 : o.eklenen.ilaclar],
      ['Eklenen müşteri', o.suresi_dolan ? 0 : o.eklenen.musteriler], ['Eklenen tedarikçi', o.suresi_dolan ? 0 : o.eklenen.tedarikciler]
    ].filter(([, n]) => n);
    return `<div data-geri-alma-dokumu style="overflow-wrap:anywhere"><h4 style="margin:0 0 6px">${cev('Bu aktarımdan gelenler')}</h4>
      <ul style="margin:0;padding-left:18px">${satirlar.map(([ad, n]) => `<li>${cev(ad)}: <b>${say(n)}</b></li>`).join('') || `<li>${cev('Kaldırılacak yeni kayıt yok')}</li>`}</ul>
      ${g?.satir ? `<p class="form-ipucu">${UI.esc(cev('Geçmiş satışlar: {aralik} · {urun} ürün · {musteri} müşteri · {adet} adet · {tutar}', { aralik: gunAraligi(g.ilk_tarih, g.son_tarih), urun: say(g.urun), musteri: say(g.musteri), adet: say(g.adet), tutar: UI.tl(g.tutar_kurus / 100) }))}</p>` : ''}
      ${g?.sonraki_atlanan ? `<p style="color:var(--warning)">${UI.esc(cev('Sonraki aktarımlarda {n} satır "zaten var" diye yazılmamıştı. Bunların bir bölümü bu aktarımda olabilir; geri alırsanız o dosyayı yeniden aktarın.', { n: say(g.sonraki_atlanan) }))}</p>` : ''}
      ${o.suresi_dolan ? `<p style="color:var(--warning)">${cev('90 gün geçtiği için yalnız geçmiş satışlar kaldırılır; ürün, müşteri ve tedarikçi kayıtları kalır.')}</p>` : ''}
    </div>`;
  }

  async function gecmisiYukle(container) {
    const kutu = container.querySelector('#vt-gecmis');
    if (!kutu) return;
    const sube = durum.subeId;
    const baslik = cokSubeli() ? `Geçmiş aktarımlar — ${UI.esc(subeAdi())}` : 'Geçmiş aktarımlar';
    try {
      const { aktarimlar } = await SayfaIsleri.istek(container, () => Api.get('/api/veri-tasima/aktarimlar' + (cokSubeli() ? `?sube_id=${sube}` : '')));
      if (!kutu.isConnected || sube !== durum.subeId) return;
      if (!aktarimlar || !aktarimlar.length) {
        kutu.innerHTML = `<div class="card" style="margin-top:12px"><h3 style="margin-top:0">${baslik}</h3><p class="form-ipucu">Henüz kaydedilmiş bir aktarım yok.</p></div>`;
        return;
      }
      kutu.innerHTML = `<div class="card" style="margin-top:12px">
        <h3 style="margin-top:0">${baslik}</h3>
        <div class="tablo-kaydir"><table><thead><tr><th>Tarih</th><th>Dosya</th><th>Sayılar</th><th>Durum</th><th>İşlem</th></tr></thead><tbody>
        ${aktarimlar
          .map((a) => {
            const [sinif, etiket] = a.iptal_edildi && ['tamamlandi', 'hatali'].includes(a.durum) ? ['warn', cev('İptal edildi')] : DURUM_ROZET[a.durum] || ['', a.durum];
            return `<tr>
              <td>${UI.tarih(a.zaman)}</td>
              <td><b>${UI.esc(a.dosya_adi)}</b>${a.kullanici_adi ? `<br><small class="form-ipucu">${UI.esc(a.kullanici_adi)}</small>` : ''}</td>
              <td><small>${UI.esc(sayilarMetni(a.sayilar))}</small></td>
              <td><span class="badge ${sinif}">${UI.esc(etiket)}</span></td>
              <td style="white-space:nowrap">
                ${a.karsilastirma ? `<button class="secondary" data-gecmis-ozet="${a.id}">Özet</button> ` : ''}
                ${a.geri_alinabilir ? `<button class="danger" data-geri-al="${a.id}">Geri al</button>` : '<span class="form-ipucu">—</span>'}
              </td>
            </tr>`;
          })
          .join('')}
        </tbody></table></div>
        ${aktarimlar.some((a) => a.sayilar?.gecmis_satis) ? `<button type="button" class="secondary" data-eslesmeyen style="margin-top:8px">${cev('Eşleşmeyen ürünleri göster')}</button>` : ''}
      </div>`;
      kutu.querySelectorAll('[data-eslesmeyen]').forEach((btn) => btn.addEventListener('click', UI.kilitli(() => eslesmeyenleriGoster(container))));
      kutu.querySelectorAll('[data-gecmis-ozet]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const a = aktarimlar.find((x) => x.id === Number(btn.dataset.gecmisOzet));
          if (!a) return;
          const m = pencereAc(container, `<h3 class="modal-genis">Aktarım özeti — ${UI.esc(a.dosya_adi)}</h3>
            <p class="form-ipucu">Tarih: ${UI.tarih(a.zaman)}${a.yedek_dosyasi ? ` · Yedek: ${UI.esc(a.yedek_dosyasi)}` : ''}</p>
            ${karsilastirmaHtml(a.karsilastirma)}
            <div class="modal-actions"><button data-action="kapat">Kapat</button></div>`);
          m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
        });
      });
      kutu.querySelectorAll('[data-geri-al]').forEach((btn) => {
        btn.addEventListener('click', UI.kilitli(async () => {
          const a = aktarimlar.find((x) => x.id === Number(btn.dataset.geriAl));
          if (!a || bekleyenGeriAlmalar.has(a.id)) return;
          bekleyenGeriAlmalar.add(a.id);
          btn.disabled = true;
          try {
            // Geçmiş satış varsa ne kalkacağı önce gösterilir
            const onizleme = a.sayilar?.gecmis_satis && await Api.get(`/api/veri-tasima/aktarimlar/${a.id}/geri-al-onizleme${cokSubeli() ? `?sube_id=${sube}` : ''}`);
            const onay = await onayPenceresi(
              container,
              'Aktarımı geri al',
              `${cokSubeli() ? cev('Hedef şube: {sube}.', { sube: subeAdi() }) + ' ' : ''}"${a.dosya_adi}" aktarımı geri alınacak: yeni eklenen kayıtlar silinir, güncellenen kayıtlar eski değerine döner. Satış yapılan, değişen veya mali hareketi olan kayıtlar korunur. Devam edilsin mi?`,
              'Evet, geri al',
              true,
              onizleme ? geriAlmaDokumHtml(onizleme) : ''
            );
            if (!onay) return;
            await SayfaIsleri.izle(container, async () => {
              const r = await Api.post(`/api/veri-tasima/aktarimlar/${a.id}/geri-al`, cokSubeli() ? { sube_id: sube } : {});
              geriAlmaSonucGoster(container, r);
              await gecmisiYukle(container);
            }, false);
          } catch (err) {
            UI.toast(err.message, 'error');
          } finally {
            bekleyenGeriAlmalar.delete(a.id);
            btn.disabled = false;
          }
        }));
      });
    } catch {
      // Yonetici yetkisi yoksa veya gecici hata varsa sessiz gec
    }
  }

  const view = {
    async render(container) {
      SayfaIsleri.taslak(container, () => durum.tablolar.length > 0 || Boolean(bekleyenAktarim));
      if (!durum.alanlar) durum.alanlar = (await Api.get('/api/veri-tasima/alanlar')).alanlar;
      await subeleriAl();
      container.innerHTML = `
        <div class="card" style="margin-bottom:12px;border-left:4px solid var(--btn-bg);min-width:0;overflow-wrap:anywhere">
          <h3 style="margin-top:0">Nereye bakılsın?</h3>
          <p class="form-ipucu">Bir klasör veya SQL Server seçin ya da bilgisayarı otomatik tarayın. Kaynaklar salt okunur açılır.</p>
          <div id="vt-yerel-secim">Yerel kaynak seçenekleri yükleniyor…</div>
          <div id="vt-yerel"></div>
        </div>
        <div class="card" style="margin-bottom:12px">
          <h3 style="margin-top:0">…ya da dosya yükleyin</h3>
          <p>Eski eczane programınızdan ya da Excel listelerinizden <b>ürün/stok</b>, <b>müşteri/hasta (veresiye bakiyesiyle)</b> ve <b>tedarikçi/depo (borç bakiyesiyle)</b> bilgilerini tekrar yazmadan aktarın. Dosyanın türü ve sütunları otomatik tanınır; aynı kayıt barkod, TC, telefon, vergi no ya da adla eşleşir, tekrar aktarımda kopya oluşmaz.</p>
          <p>${cev('Eski programın satış dökümünü de alabilirsiniz (geçmiş satışlar): yalnız ürün ve müşteri kartında görünür, stok, kasa ve raporları değiştirmez.')}</p>
          <label class="vt-birak" id="vt-birak">
            <input type="file" id="vt-dosya" multiple hidden accept=".xlsx,.xlsm,.xls,.csv,.txt,.dbf,.zip,.json,.sql,.db,.sqlite,.s3db,.htm,.html,.bak,.mdf" />
            <b>Dosyaları buraya sürükleyin ya da tıklayıp seçin</b>
            <span class="form-ipucu">Excel (.xlsx, eski .xls), CSV/TXT, dBase (.dbf), SQLite yedeği (.db), SQL dökümü (.sql), JSON ve bunları içeren .zip · SQL Server yedeği (.bak, .mdf; en çok 150 MB) · birden fazla dosya seçilebilir</span>
          </label>
          <div id="vt-durum" class="form-ipucu" style="margin-top:8px"></div>
          <details style="margin-top:10px"><summary><b>Eski programdan dosya nasıl alınır?</b></summary>
            <ol class="form-ipucu" style="margin:8px 0 0 18px;padding:0;line-height:1.7">
              <li>Eski programda <b>stok / ilaç listesi</b>, <b>hasta / müşteri (cari) listesi</b> ve <b>depo / firma listesi</b> ekranlarını açın.</li>
              <li>Listeyi tümüyle gösterip <b>Excel'e aktar</b> (ya da Yazdır → Excel / Dosyaya kaydet) ile kaydedin. Hangi sütunların geldiği önemli değil; burada eşleştirilir.</li>
              <li>Programın klasöründeki <b>.dbf</b> dosyaları ya da yedek klasöründeki <b>.db / .sql / .zip</b> yedekleri de doğrudan yüklenebilir.</li>
              <li><b>SQL Server yedeği (.bak)</b> ve veri dosyası (.mdf) doğrudan okunur; SQL Server kurmanız gerekmez. <b>Tam yedek</b> seçin; sıkıştırılmış yedek ve ZIP içindeki (şifreli ZIP dahil) yedek de açılır. Şifreli yedek yalnız sertifikasının bulunduğu SQL Server ile açılır. 150 MB'tan büyük yedeği yukarıdaki <b>Klasör seç</b> ile bulun.</li>
              <li>Access (.mdb) dosyası bu alandan yüklenemez, yukarıdaki tarama ile okunur. Firebird (.fdb) yedeği doğrudan okunamaz; bu durumda listeleri Excel'e aktarın ya da programın destek hattından "Excel/CSV dışa aktarım" isteyin.</li>
            </ol></details>
        </div>
        <div id="vt-sube-alani"></div>
        <div id="vt-govde"></div>
        <div id="vt-gecmis"></div>`;
      subeAlaniKur(container);
      yerelSecenekleriYukle(container);
      const girdi = container.querySelector('#vt-dosya');
      const birak = container.querySelector('#vt-birak');
      const yukle = (dosyalar) => SayfaIsleri.izle(container, () => dosyalariYukle(container, dosyalar), false);
      girdi.addEventListener('change', () => girdi.files.length && yukle(girdi.files).then(() => (girdi.value = '')));
      birak.addEventListener('dragover', (e) => {
        e.preventDefault();
        birak.classList.add('uzerinde');
      });
      birak.addEventListener('dragleave', () => birak.classList.remove('uzerinde'));
      birak.addEventListener('drop', (e) => {
        e.preventDefault();
        birak.classList.remove('uzerinde');
        if (!girdi.disabled && e.dataTransfer.files.length) yukle(e.dataTransfer.files);
      });
      const isId = sessionStorage.getItem(AKTARIM_ANAHTARI);
      if (bekleyenAktarim || isId) aktarimiIzle(container, bekleyenAktarim || { id: isId });
      else ciz(container);
      gecmisiYukle(container);
    }
  };
  Views.veriTasima = view;
})();
