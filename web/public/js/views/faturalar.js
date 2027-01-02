// Alis faturalari: telefondan taranan (yapay zekayla okunan) ve e-fatura XML'inden gelen faturalar.
// Liste -> fatura ayrintisi (sayfa fotograflari + duzenlenebilir kalem tablosu) -> Excel.
/* global SayfaIsleri, module, FaturaTopluOnay, FaturaTablo */
(function () {
  const DURUM = {
    bekliyor: ['Elle girilecek', 'warn'],
    okunuyor: ['Okunuyor…', ''],
    okundu: ['Okundu', 'ok'],
    kontrol: ['Kontrol et', 'warn'],
    hata: ['Okunamadı', 'danger'],
    mukerrer: ['Mükerrer', 'warn'],
    onaylandi: ['Onaylandı', 'ok']
  };
  // Yükleme anı UTC saklanır; gün Türkiye takvimine göredir (sunucudaki süzgeçle aynı)
  const yuklemeGunu = (x) => {
    const ms = Date.parse(`${String(x.olusturma || '').slice(0, 19).replace(' ', 'T')}Z`);
    return Number.isNaN(ms) ? String(x.olusturma || '').slice(0, 10) : new Date(ms + 3 * 3600000).toISOString().slice(0, 10);
  };
  const KAYNAK = { foto: 'Fotoğraf', xml: 'e-Fatura', elle: 'Elle' };
  const rozet = (d) => `<span class="badge ${(DURUM[d] || ['', ''])[1]}">${UI.esc((DURUM[d] || [d])[0])}</span>`;
  const sayi = (v) => (v === null || v === undefined || v === '' ? '' : String(v));
  const bugun = () => UI.bugun();
  const ayBasi = () => bugun().slice(0, 8) + '01';

  // Sorunsuz okunan fatura kendiliğinden onaylanıp stoğa girer (sahip kararı 2027-01-02); bu bilgisayarda kapatılabilir.
  // İki seçim de hatırlanır.
  const OTOMATIK_STOK_ANAHTAR = 'eczam:fatura-kendi-onay';
  const ONAY_STOK_ANAHTAR = 'eczam:fatura-onay-stok';
  function secimOku(anahtar, varsayilan) {
    try { return { 1: true, 0: false }[localStorage.getItem(anahtar)] ?? varsayilan; } catch { return varsayilan; }
  }
  function secimYaz(anahtar, secili) {
    try { localStorage.setItem(anahtar, secili ? '1' : '0'); } catch { /* depolama kapalı: seçim bu oturumda geçerli */ }
  }
  const onaylayanMetni = (onay) => onay.otomatik ? `Otomatik onaylandı (yükleyen: ${UI.esc(onay.kullanici)})` : `Onaylayan: ${UI.esc(onay.kullanici)}`;

  // Tablo durumu ve çoklu belge ekranı ayrı betikte (Paket 21); sayfa betiğiyle aynı sürüm sorgusuyla yüklenir
  const BETIK_SURUMU = typeof document !== 'undefined' && document.currentScript?.src ? new URL(document.currentScript.src).search : '';
  let tabloYukleniyor = null;
  function tabloModulu() {
    if (window.FaturaTablo) return Promise.resolve(window.FaturaTablo);
    if (!tabloYukleniyor) {
      tabloYukleniyor = new Promise((coz, reddet) => {
        const s = document.createElement('script');
        s.src = `js/faturaTablo.js${BETIK_SURUMU}`;
        s.onload = () => (window.FaturaTablo ? coz(window.FaturaTablo) : reddet(new Error('Fatura tablosu yüklenemedi.')));
        s.onerror = () => {
          tabloYukleniyor = null;
          s.remove();
          reddet(new Error('Fatura tablosu yüklenemedi; bağlantıyı kontrol edin.'));
        };
        document.head.appendChild(s);
      });
    }
    return tabloYukleniyor;
  }

  // Satın alma kontrol paneli, işlevli sekmeler ve Ay Sonu Alış Özeti (Paket 23)
  let panelYukleniyor = null;
  function panelModulu() {
    if (window.FaturaPanel) return Promise.resolve(window.FaturaPanel);
    if (!panelYukleniyor) {
      panelYukleniyor = new Promise((coz, reddet) => {
        const s = document.createElement('script');
        s.src = `js/views/faturaPanel.js${BETIK_SURUMU}`;
        s.onload = () => (window.FaturaPanel ? coz(window.FaturaPanel) : reddet(new Error('Satın alma paneli yüklenemedi.')));
        s.onerror = () => {
          panelYukleniyor = null;
          s.remove();
          reddet(new Error('Satın alma paneli yüklenemedi; bağlantıyı kontrol edin.'));
        };
        document.head.appendChild(s);
      });
    }
    return panelYukleniyor;
  }

  let ayrintiOturumu = 0;
  const oturumDamgasi = (kullanici) => (kullanici ? `${kullanici.id}-${kullanici.sube_id || ''}` : '');
  const sayfaUrl = (id, n, f, kullanici) => {
    const p = new URLSearchParams();
    const surum = f?.revizyon || f?.guncelleme || f?.olusturma || '';
    if (surum) p.set('v', String(surum));
    const u = oturumDamgasi(kullanici);
    if (u) p.set('u', u);
    const qs = p.toString();
    return `/api/faturalar/${id}/sayfa/${n}${qs ? '?' + qs : ''}`;
  };

  const KAREKOD_BEKLEME_MS = 3000;
  async function yerelOcrOku(container, view, f, oturum) {
    const dugme = container.querySelector('#fa-yerel-oku');
    const durum = container.querySelector('#fa-ocr-durum');
    const ayniGorunumMu = () =>
      ayrintiOturumu === oturum &&
      view.kok === container &&
      view.acik === f.id &&
      container.isConnected &&
      (!dugme || dugme.isConnected) &&
      (!durum || durum.isConnected);
    const aktifMi = () => ayniGorunumMu() && container.getRootNode() === document;
    if (!aktifMi()) return false;
    if (f.kalemler.length && !(await UI.onay('Yerel OCR çalıştırılınca mevcut satırlar güncellenir. Devam edilsin mi?', { onayMetni: 'Yerel OCR çalıştır', tehlikeli: true }))) return false;
    if (!aktifMi()) return false;
    const yaz = (metin) => {
      if (!aktifMi() || !durum) return;
      durum.hidden = false;
      durum.textContent = metin;
    };
    if (dugme) dugme.disabled = true;
    yaz('Yerel OCR modülü hazırlanıyor…');
    try {
      if (!window.FaturaOCR || typeof window.FaturaOCR.oku !== 'function') {
        throw new Error('Yerel OCR modülü yüklenemedi.');
      }
      const sayfalar = Array.from({ length: f.sayfa_sayisi || 0 }, (_, i) => sayfaUrl(f.id, i + 1, f, view.kullanici));
      // Karekod aramak OCR'yi ve isteği bekletmez: OCR ile birlikte arka planda başlar
      const kd = {};
      const karekodIsi = f.qr ? null : karekodAra(sayfalar, kd);
      // Satır konumları ve motorun ölçtüğü güven alan kaynağına bağlanır (Paket 18)
      const okuma = typeof window.FaturaOCR.okuAyrintili === 'function'
        ? await window.FaturaOCR.okuAyrintili(sayfalar, yaz)
        : { metin: await window.FaturaOCR.oku(sayfalar, yaz) };
      if (!okuma.metin?.trim()) throw new Error('Metin okunamadı. Sayfaların netliğini ve yönünü kontrol edin.');
      if (okuma.metin.length > 200000) throw new Error('Okunan metin çok uzun. Sayfaları kontrol edip her faturayı ayrı yükleyin.');
      const govde = { metin: okuma.metin, revizyon: f.revizyon };
      if (view.stokSec === true) govde.otomatik_stok = true;
      if (okuma.konumlar?.length) govde.konumlar = okuma.konumlar;
      if (okuma.motor) govde.motor = okuma.motor;
      // Kayıtlı karekod yoksa sayfalarda aranır; bulunursa sunucu doğrulayıp başlığa uygular
      // OCR sonrası en çok KAREKOD_BEKLEME_MS beklenir; yetişmezse istek karekodsuz gider. Eski/iptal iş de isteği gönderir
      // (sunucu revizyonu denetler), yalnız ekranı çizmez.
      if (karekodIsi) {
        const karekod = await Promise.race([karekodIsi, new Promise((c) => setTimeout(() => c(null), KAREKOD_BEKLEME_MS))]);
        if (karekod) govde.qr = karekod;
        else if (kd.qrBenzeri && aktifMi()) UI.toast(KAREKOD_OKUNAMADI);
      }
      yaz('Okunan satırlar ayrıştırılıyor…');
      const r = await SayfaIsleri.istek(container, () => Api.post(`/api/faturalar/${f.id}/yerel-oku`, govde));
      if (!aktifMi()) {
        if (ayniGorunumMu() && durum) durum.hidden = true;
        return false;
      }
      if (!stokBildir(r)) UI.toast(`Yerel OCR tamamlandı: ${r.kalem_sayisi} satır okundu`, 'success');
      await ayrintiCiz(container, view);
      return true;
    } catch (err) {
      if (ayniGorunumMu() && durum) durum.hidden = true;
      if (aktifMi()) UI.toast(err.message || 'Yerel OCR tamamlanamadı', 'error');
      return false;
    } finally {
      if (ayniGorunumMu() && dugme) dugme.disabled = false;
    }
  }

  // Belge kamerası, kırpma ve kalite ölçümü (Paket 20) ilk kullanımda yüklenir
  let taramaSozu = null;
  function taramaModulu() {
    if (window.FaturaTarama) return Promise.resolve(window.FaturaTarama);
    if (!taramaSozu) {
      taramaSozu = new Promise((tamam, hata) => {
        const s = document.createElement('script');
        s.src = 'js/fatura-tarama.js';
        s.onload = () => (window.FaturaTarama ? tamam(window.FaturaTarama) : hata(new Error('Belge kamerası yüklenemedi.')));
        s.onerror = () => { taramaSozu = null; hata(new Error('Belge kamerası yüklenemedi.')); };
        document.head.appendChild(s);
      });
    }
    return taramaSozu;
  }
  // e-Fatura / e-Arşiv karekodu tarayıcıda çözülür (yalnız metni gider; sunucu yeniden doğrular). Yüklenemezse
  // karekodsuz devam edilir.
  let karekodSozu = null;
  function karekodModulu() {
    if (window.FaturaKarekod) return Promise.resolve(window.FaturaKarekod);
    if (!karekodSozu) {
      karekodSozu = new Promise((tamam, hata) => {
        const s = document.createElement('script');
        s.src = `js/fatura-karekod.js${BETIK_SURUMU}`;
        s.onload = () => (window.FaturaKarekod ? tamam(window.FaturaKarekod) : hata(new Error('Karekod modülü yüklenemedi.')));
        s.onerror = () => { karekodSozu = null; s.remove(); hata(new Error('Karekod modülü yüklenemedi.')); };
        document.head.appendChild(s);
      });
    }
    return karekodSozu;
  }
  const KAREKOD_OKUNAMADI = 'Karekod okunamadı; karekodu yakından ve net çekip tekrar deneyin.';
  async function karekodAra(kaynaklar, durum = null) {
    try {
      return await (await karekodModulu()).oku(kaynaklar, durum ? { durum } : undefined);
    } catch {
      return null;
    }
  }

  // Fotoğraf kalitesi: uyarı metinleri (yüklemeyi engellemez)
  async function kaliteMesajlari(kaynak) {
    try {
      const FT = await taramaModulu();
      const s = await FT.analizEt(kaynak);
      return s.hazir ? [] : s.mesajlar;
    } catch {
      return [];
    }
  }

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

  // PDF faturanin sayfalari tarayicida JPEG'e cevrilir (en fazla `enFazla` sayfa); boylece goruntuleyici,
  // kucuk resim ve yapay zeka okumasi fotografla ayni yoldan gider.
  let pdfKutuphanesi = null;
  async function pdfSayfalari(dosya, enFazla, sayfaIsle = null) {
    if (!pdfKutuphanesi) {
      pdfKutuphanesi = await import(new URL('pdf/pdf.min.mjs', location.href).href);
      pdfKutuphanesi.GlobalWorkerOptions.workerSrc = new URL('pdf/pdf.worker.min.mjs', location.href).href;
    }
    const yukleme = pdfKutuphanesi.getDocument({ data: new Uint8Array(await dosya.arrayBuffer()), isEvalSupported: false });
    const sayfalar = [];
    try {
      const belge = await yukleme.promise;
      if (belge.numPages > enFazla) {
        throw new Error(`PDF ${belge.numPages} sayfa; bu yüklemede ${enFazla} sayfa için yer var (en fazla 6). Eksik sayfayla fatura gönderilemez; hiçbir sayfa gönderilmedi.`);
      }
      for (let n = 1; n <= belge.numPages; n++) {
        const sayfa = await belge.getPage(n);
        const ham = sayfa.getViewport({ scale: 1 });
        const viewport = sayfa.getViewport({ scale: Math.min(3, 1800 / Math.max(ham.width, ham.height)) });
        const c = document.createElement('canvas');
        c.width = Math.round(viewport.width);
        c.height = Math.round(viewport.height);
        const g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        await sayfa.render({ canvasContext: g, viewport }).promise;
        // Karekod JPEG'e çevrilmeden, kayıpsız tuvalden aranır
        if (sayfaIsle) await sayfaIsle(c);
        sayfalar.push(c.toDataURL('image/jpeg', 0.85));
      }
      return { sayfalar, toplam: belge.numPages };
    } finally {
      await yukleme.destroy().catch(() => {});
    }
  }

  // 409 "kesin_mukerrer": ayni belge daha once yuklenmis. Hata, mevcut faturanin kimligini (faturaId) tasir.
  // Diger hatalarda sunucunun metni gosterilir.
  function yuklemeHatasi(durum, d) {
    const kesin = durum === 409 && d?.kod === 'kesin_mukerrer';
    let faturaId = null;
    if (kesin) faturaId = Number.isInteger(d.fatura_id) ? d.fatura_id : (Number.isInteger(d.adaylar?.[0]?.id) ? d.adaylar[0].id : null);
    const mesaj = kesin ? 'Bu belge daha önce yüklenmiş.' : (d && d.error) || 'Fatura gönderilemedi';
    return Object.assign(new Error(mesaj), { status: durum, kod: d?.kod, faturaId, adaylar: Array.isArray(d?.adaylar) ? d.adaylar : [] });
  }

  // Mükerrer belge bildirimi: kapanmayan satır; mevcut faturayı açar. Kesin değilse belge ayrı fatura olarak da eklenebilir.
  function mukerrerKutusu(kok, adaylar, ac, ayriEkle) {
    kok.querySelector('#fa-mukerrer')?.remove();
    const kutu = document.createElement('div');
    kutu.id = 'fa-mukerrer';
    kutu.className = 'card';
    kutu.setAttribute('role', 'alert');
    kutu.style.cssText = 'margin-bottom:12px;border-left:4px solid var(--warning);display:flex;gap:10px;align-items:center;flex-wrap:wrap';
    const dugme = (metin, ad, is) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.className = 'secondary';
      d.textContent = metin;
      if (ad) d.setAttribute('aria-label', `${metin}: ${ad}`);
      d.addEventListener('click', is);
      return d;
    };
    const yazi = document.createElement('span');
    kutu.append(yazi);
    const adi = (x) => [x.fatura_no || `#${x.id}`, x.tedarikci_ad].filter(Boolean).join(' · ');
    if (ayriEkle) {
      yazi.style.flexBasis = '100%';
      yazi.textContent = 'Bu belge eklenmedi: benzer fatura var. Aynı faturaysa açın, değilse ayrı fatura olarak ekleyin.';
      for (const x of adaylar) kutu.append(dugme(`${adi(x)} – Aç`, '', () => ac(x.id)));
      kutu.append(dugme('Ayrı fatura olarak ekle', '', () => { kutu.remove(); ayriEkle(); }));
    } else {
      yazi.style.flex = '1';
      yazi.textContent = adaylar.length ? `Bu belge zaten var: ${adaylar.map(adi).join(', ')}` : 'Bu belge zaten var.';
      for (const x of adaylar) kutu.append(dugme('Aç', adi(x), () => ac(x.id)));
    }
    const yukleme = kok.querySelector('#fa-yukleme');
    if (yukleme) yukleme.before(kutu);
    else kok.prepend(kutu);
    kutu.scrollIntoView({ block: 'nearest' });
  }

  // Yükleme 409 ile döndüyse kutuyu gösterir ve true döner; başka hatada false
  async function mukerrerGoster(kok, err, ac, ayriEkle) {
    if (err.kod === 'olasi_mukerrer' && err.adaylar?.length) {
      mukerrerKutusu(kok, err.adaylar, ac, ayriEkle);
      return true;
    }
    if (err.kod !== 'kesin_mukerrer') return false;
    let adaylar = err.adaylar || [];
    if (!adaylar.length && err.faturaId) {
      const f = await Api.get(`/api/faturalar/${err.faturaId}?kalemler=gerektiginde`).catch(() => null);
      adaylar = [{ id: err.faturaId, fatura_no: f?.fatura_no, tedarikci_ad: f?.tedarikci_ad }];
    }
    if (kok.isConnected) mukerrerKutusu(kok, adaylar, ac);
    return true;
  }

  // Yukleme ilerlemesi gosterilebilsin diye XMLHttpRequest (fetch yukleme ilerlemesi vermez)
  function ilerlemeliGonder(url, govde, ilerleme) {
    return new Promise((coz, reddet) => {
      const x = new XMLHttpRequest();
      x.open('POST', url);
      x.setRequestHeader('Content-Type', 'application/json');
      x.upload.onprogress = (e) => e.lengthComputable && ilerleme(e.loaded / e.total);
      x.onload = () => {
        let d = null;
        try {
          d = JSON.parse(x.responseText);
        } catch {
          /* bos yanit */
        }
        if (x.status >= 200 && x.status < 300) coz(d);
        else reddet(yuklemeHatasi(x.status, d));
      };
      x.onerror = () => reddet(new Error('Sunucuya ulaşılamıyor; bağlantıyı kontrol edin'));
      x.send(JSON.stringify(govde));
    });
  }

  let yoklama = null;
  const izlenenFaturalar = new Set();
  function yoklamayiKur(container, fn) {
    clearTimeout(yoklama);
    yoklama = setTimeout(() => {
      if (container.isConnected) fn();
    }, 3000);
  }

  // Okunan fatura yokken de başka cihazdan yükleme olabilir: açık liste kısa imzayı sorar, yalnız değişince yenilenir.
  let yeniKayitSaati = null;
  // Bu sekmenin izlemediği bir fatura okunurken daha sık sorulur; okuma bitince imza değişir.
  function yeniKayitIzle(container, view, bilinen, araMs = 10000) {
    clearTimeout(yeniKayitSaati);
    yeniKayitSaati = setTimeout(async () => {
      const acikListe = () => container.isConnected && !view.acik && view.listeGorunumu?.container === container;
      if (!acikListe()) return;
      // Toplu seçim sürerken satırlar yeniden çizilmez
      const bekle = view.secimAcik || globalThis.document?.hidden;
      const imza = bekle ? bilinen : (await Api.get('/api/faturalar/son-durum').catch(() => null))?.imza ?? bilinen;
      if (!acikListe()) return;
      if (imza !== bilinen) view.listeGorunumu.yenile();
      else yeniKayitIzle(container, view, bilinen, araMs);
    }, araMs);
  }

  // Yüklemeler ve biten okumalar aynı yoklamada birleştirilir; yalnız hâlâ açık liste yenilenir.
  function listeYenilemesiniIste(kok, view) {
    if (!kok.isConnected || view.kok !== kok || view.acik || !view.listeGorunumu?.container.isConnected) return;
    const sahip = view.sahip;
    yoklamayiKur(kok, () => {
      const liste = view.listeGorunumu;
      if (view.kok === kok && view.sahip === sahip && !view.acik && liste?.container.isConnected) liste.yenile();
    });
  }

  async function ocrSonucunuBekle(container, view, id) {
    izlenenFaturalar.add(id);
    try {
      if (view.acik === id) await view.render(container);
      let f;
      do {
        // Sekme arkadayken seyrek sorulur, öne gelince beklemeden
        await SayfaIsleri.yoklamaBekle(2500);
        f = await Api.get(`/api/faturalar/${id}`);
      } while (f.durum === 'okunuyor');
      if (view.acik === id) await view.render(container);
      listeYenilemesiniIste(container, view);
      if (f.durum === 'hata') UI.toast(f.hata || 'Fatura okunamadı', 'error');
      const okunamadi = f.durum === 'bekliyor' && !f.kalemler.length && f.uyarilar[0];
      if (okunamadi) UI.toast(WebDil.t(okunamadi), 'error');
      return f.durum !== 'hata' && !okunamadi;
    } finally {
      izlenenFaturalar.delete(id);
    }
  }

  async function depodanFaturaAc(container, view, yenile) {
    const depolar = await Api.get('/api/tedarikciler');
    if (!container.isConnected) return;
    const t = (v) => UI.esc(WebDil.t(v));
    const admin = view.kullanici?.rol === 'admin';
    const m = SayfaIsleri.pencereAc(view.kok, `<h3>${t('Depodan fatura al')}</h3>
      <form class="form-grid">
        <label>${t('Depo')}<select name="depo" required><option value="">—</option>
          ${depolar.map((d) => `<option value="${d.id}">${UI.esc(d.firma_adi)}</option>`).join('')}</select></label>
        <label>${t('Başlangıç')}<input type="date" name="baslangic" value="${ayBasi()}" required></label>
        <label>${t('Bitiş')}<input type="date" name="bitis" value="${bugun()}" required></label>
        ${admin ? `<label>${t('Bağlantı modu')}<select name="mod"><option value="kapali">${t('Kapalı')}</option>
          <option value="deneme">${t('Deneme')}</option></select></label>
          <label data-servis hidden>${t('Onaylı depo servisi')}<select name="servis" disabled></select></label>
          <button type="button" data-ayar disabled>${t('Ayarı kaydet')}</button>` : ''}
        <button type="submit" id="fa-depo-cek">${t('Faturaları kontrol et')}</button>
      </form><p class="form-ipucu" data-canli hidden>${t('Canlı depo faturası bağlantısı henüz desteklenmiyor.')}</p><div id="fa-depo-son"></div>
      <button class="secondary" type="button" data-kapat>${t('Kapat')}</button>`);
    const f = m.querySelector('form');
    const sonuc = m.querySelector('#fa-depo-son');
    const canliBilgi = m.querySelector('[data-canli]');
    const servisAlani = m.querySelector('[data-servis]');
    const kaydet = m.querySelector('[data-ayar]');
    let durumIstegi = 0;
    function servisleriGoster(servisler) {
      canliBilgi.hidden = servisler === null || servisler.length > 0;
      if (!admin) return;
      const destekVar = Boolean(servisler?.length);
      f.mod.querySelector('option[value="canli"]')?.remove();
      if (destekVar) f.mod.add(new Option(WebDil.t('Canlı'), 'canli'));
      servisAlani.hidden = f.servis.disabled = !destekVar;
      f.servis.innerHTML = '<option value="">—</option>' + (servisler || []).map((k) => `<option value="${UI.esc(k)}">${UI.esc(k)}</option>`).join('');
    }
    async function durumAl() {
      const istek = ++durumIstegi;
      if (kaydet) kaydet.disabled = true;
      servisleriGoster(null);
      sonuc.textContent = '';
      if (!f.depo.value) return;
      const id = f.depo.value;
      const d = await Api.get('/api/faturalar/depo/' + encodeURIComponent(id));
      if (istek !== durumIstegi || id !== f.depo.value) return;
      servisleriGoster(d.servisler);
      if (admin) {
        f.mod.value = d.mod;
        f.servis.value = d.servis || '';
        kaydet.disabled = false;
      }
      sonuc.textContent = WebDil.t({ kapali: 'Depo bağlantısı kapalı', deneme: 'Depo bağlantısı deneme modunda', canli: 'Depo bağlantısı canlı modda' }[d.mod]);
    }
    f.depo.addEventListener('change', () => durumAl().catch((e) => UI.toast(e.message, 'error')));
    m.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(m));
    kaydet?.addEventListener('click', UI.kilitli(async () => {
      if (!f.depo.value) return;
      const id = f.depo.value;
      const istek = durumIstegi;
      kaydet.disabled = true;
      try {
        await Api.put('/api/faturalar/depo/' + encodeURIComponent(id), { mod: f.mod.value, servis: f.servis.value });
        if (istek === durumIstegi) await durumAl();
      } catch (e) {
        if (istek === durumIstegi) kaydet.disabled = false;
        UI.toast(e.message, 'error');
      }
    }));
    f.addEventListener('submit', UI.kilitli(async (e) => {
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
    }));
  }

  // ---- Fatura goruntuleyici: buyut / kucult / sigdir / dondur, sayfa ve fatura gecisi ----
  // liste: [{ id, baslik, sayfa_sayisi, guncelleme }]; konum: listedeki sira. Esc kapatir, ←/→ sayfa, ↑/↓ fatura.
  function goruntuleyiciAc(container, liste, konum, sayfa = 1) {
    document.querySelector('body > .fa-gorucu [data-g=kapat]')?.click();
    const d = { konum, sayfa, olcek: 1, aci: 0, tekrar: 0, hata: false };
    const kok = document.createElement('div');
    kok.className = 'fa-gorucu';
    kok.setAttribute('role', 'dialog');
    kok.setAttribute('aria-modal', 'true');
    kok.setAttribute('aria-label', WebDil.t('Fatura görüntüleyici'));
    kok.innerHTML = `
      <div class="fa-gorucu-ust">
        <b class="fa-gorucu-baslik"></b>
        <span class="fa-gorucu-sayfa form-ipucu"></span>
        <span style="flex:1"></span>
        <button type="button" class="secondary" data-g="onceki-fatura" title="Önceki fatura (↑)">« Fatura</button>
        <button type="button" class="secondary" data-g="onceki" title="Önceki sayfa (←)">‹</button>
        <button type="button" class="secondary" data-g="sonraki" title="Sonraki sayfa (→)">›</button>
        <button type="button" class="secondary" data-g="sonraki-fatura" title="Sonraki fatura (↓)">Fatura »</button>
        <button type="button" class="secondary" data-g="kucult" title="Küçült (-)">−</button>
        <button type="button" class="secondary" data-g="sigdir" title="Sığdır (0)">Sığdır</button>
        <button type="button" class="secondary" data-g="buyut" title="Büyüt (+)">+</button>
        <button type="button" class="secondary" data-g="dondur" title="Döndür (R)">⟳ Döndür</button>
        <a class="dugme secondary" data-g="tam" target="_blank" rel="noopener" title="Yeni sekmede tam boyut">Tam boyut</a>
        <button type="button" data-g="kapat" title="Kapat (Esc)">✕ Kapat</button>
      </div>
      <div class="fa-gorucu-alan">
        <div class="fa-gorucu-kutu"><img alt="" draggable="false" /></div>
        <div class="fa-gorucu-hata card" role="alert" hidden style="display:none;max-width:360px;margin:auto;text-align:center">
          <p class="fa-gorucu-hata-metin" style="margin:0 0 10px"></p>
          <button type="button" data-g="tekrar">Tekrar dene</button>
        </div>
      </div>`;
    const img = kok.querySelector('img');
    const alan = kok.querySelector('.fa-gorucu-alan');
    const kutu = kok.querySelector('.fa-gorucu-kutu');
    const hataKutusu = kok.querySelector('.fa-gorucu-hata');
    const hataMetni = kok.querySelector('.fa-gorucu-hata-metin');
    let aktifAdres = '';
    let tekrarNo = 0;
    const hataGoster = (varMi) => {
      d.hata = varMi;
      if (varMi) {
        const f = liste[d.konum];
        hataMetni.textContent = `${f.baslik} — sayfa ${d.sayfa} yüklenemedi.`;
      } else if (hataKutusu.contains(document.activeElement)) {
        kok.querySelector('[data-g=kapat]')?.focus();
      }
      kok.dataset.hata = varMi ? '1' : '0';
      hataKutusu.hidden = !varMi;
      hataKutusu.style.display = varMi ? '' : 'none';
      kutu.hidden = varMi;
      kutu.style.display = varMi ? 'none' : '';
    };
    // Resim alana sigdirilir; dondurulunce en ve boy yer degistirir, buyutunce kaydirma cubuklari cikar
    // (scale yerine gercek boyut: buyutulen resim ekranin disina kacmaz, kaydirarak gezilir)
    const yerlestir = () => {
      if (d.hata || !alan.clientWidth || !alan.clientHeight) return;
      const gw = img.naturalWidth || 600;
      const gh = img.naturalHeight || 800;
      const yan = d.aci % 180 !== 0;
      const ew = yan ? gh : gw;
      const eh = yan ? gw : gh;
      const sigma = Math.min((alan.clientWidth - 24) / ew, (alan.clientHeight - 24) / eh, 2);
      const o = Math.max(0.05, sigma) * d.olcek;
      kutu.style.width = `${Math.round(ew * o)}px`;
      kutu.style.height = `${Math.round(eh * o)}px`;
      img.style.width = `${Math.round(gw * o)}px`;
      img.style.height = `${Math.round(gh * o)}px`;
      img.style.transform = `translate(-50%, -50%) rotate(${d.aci}deg)`;
    };
    img.addEventListener('load', () => {
      if (!kok.isConnected || img.getAttribute('src') !== aktifAdres) return;
      hataGoster(false);
      yerlestir();
    });
    img.addEventListener('error', () => {
      if (!kok.isConnected || img.getAttribute('src') !== aktifAdres) return;
      hataGoster(true);
    });
    const cizim = () => {
      const f = liste[d.konum];
      const temelAdres = sayfaUrl(f.id, d.sayfa, f, view.kullanici);
      const adres = d.tekrar ? `${temelAdres}${temelAdres.includes('?') ? '&' : '?'}tekrar=${d.tekrar}` : temelAdres;
      if (img.getAttribute('src') !== adres) {
        hataGoster(false);
        aktifAdres = adres;
        img.src = adres;
      }
      img.alt = `${f.baslik} — sayfa ${d.sayfa}`;
      kok.dataset.aci = String(d.aci);
      kok.dataset.olcek = String(d.olcek);
      yerlestir();
      kok.querySelector('.fa-gorucu-baslik').textContent = f.baslik;
      kok.querySelector('.fa-gorucu-sayfa').textContent = `Sayfa ${d.sayfa} / ${f.sayfa_sayisi} · Fatura ${d.konum + 1} / ${liste.length} · %${Math.round(d.olcek * 100)}`;
      kok.querySelector('[data-g=tam]').href = adres;
      kok.querySelector('[data-g=onceki]').disabled = d.sayfa <= 1;
      kok.querySelector('[data-g=sonraki]').disabled = d.sayfa >= f.sayfa_sayisi;
      kok.querySelector('[data-g=onceki-fatura]').disabled = d.konum <= 0;
      kok.querySelector('[data-g=sonraki-fatura]').disabled = d.konum >= liste.length - 1;
    };
    const islem = {
      'onceki': () => { if (d.sayfa > 1) { d.sayfa--; d.tekrar = 0; } },
      'sonraki': () => { if (d.sayfa < liste[d.konum].sayfa_sayisi) { d.sayfa++; d.tekrar = 0; } },
      'onceki-fatura': () => { if (d.konum > 0) Object.assign(d, { konum: d.konum - 1, sayfa: 1, olcek: 1, aci: 0, tekrar: 0 }); },
      'sonraki-fatura': () => { if (d.konum < liste.length - 1) Object.assign(d, { konum: d.konum + 1, sayfa: 1, olcek: 1, aci: 0, tekrar: 0 }); },
      'kucult': () => { d.olcek = Math.max(0.25, Math.round((d.olcek - 0.25) * 100) / 100); },
      'buyut': () => { d.olcek = Math.min(5, Math.round((d.olcek + 0.25) * 100) / 100); },
      'sigdir': () => { d.olcek = 1; d.aci = 0; alan.scrollTo(0, 0); },
      'dondur': () => { d.aci = (d.aci + 90) % 360; },
      'tekrar': () => { d.tekrar = ++tekrarNo; }
    };
    const onceki = document.activeElement;
    const kapat = () => {
      document.removeEventListener('keydown', tus, true);
      window.removeEventListener('resize', boyut);
      kok.remove();
      if (onceki && onceki.isConnected) onceki.focus();
    };
    function tus(e) {
      if (!kok.isConnected) return document.removeEventListener('keydown', tus, true);
      if (kok.getRootNode() !== document || e.target.closest?.('select')) return;
      const eslesme = { Escape: 'kapat', ArrowLeft: 'onceki', ArrowRight: 'sonraki', ArrowUp: 'onceki-fatura', ArrowDown: 'sonraki-fatura', '+': 'buyut', '=': 'buyut', '-': 'kucult', '0': 'sigdir', r: 'dondur', R: 'dondur' }[e.key];
      if (!eslesme) return;
      e.preventDefault();
      e.stopPropagation();
      if (eslesme === 'kapat') return kapat();
      islem[eslesme]();
      cizim();
    }
    kok.addEventListener('click', (e) => {
      const b = e.target.closest('[data-g]');
      if (!b) {
        if (e.target === kok) kapat();
        return;
      }
      if (b.dataset.g === 'tam') return;
      if (b.dataset.g === 'kapat') return kapat();
      islem[b.dataset.g]();
      cizim();
    });
    // Fare tekerlegi + Ctrl ile buyut/kucult
    alan.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      islem[e.deltaY < 0 ? 'buyut' : 'kucult']();
      cizim();
    }, { passive: false });
    document.addEventListener('keydown', tus, true);
    const boyut = () => (kok.isConnected ? yerlestir() : window.removeEventListener('resize', boyut));
    window.addEventListener('resize', boyut);
    document.body.appendChild(kok);
    SayfaIsleri.pencereBagla(container, kok);
    cizim();
    kok.querySelector('[data-g=kapat]').focus();
    return kok;
  }

  // Yapay zeka bagli degilse fotograf okunamaz: sessizce "Okunamadi" demek yerine acikca soylenir
  // Yapay zekâ kapalıyken tek satır bilgi; kapatılınca bu tarayıcıda bu kullanıcıya bir daha gösterilmez

  const DURUM_SECENEK = [['', 'Tüm durumlar'], ['onay_bekleyen', 'Onay bekleyen (hepsi)'], ['kontrol', 'Kontrol edilecek'], ['okunuyor', 'Okunuyor'], ['okunamayan', 'Okunamadı ya da elle girilecek'], ['hata', 'Okunamadı'], ['mukerrer', 'Mükerrer'], ['okundu', 'Okundu'], ['onaylandi', 'Onaylandı (stoğa alınmadı)'], ['stokta', 'Stoğa alındı']];
  const ONAY_ROLLERI = ['admin', 'eczaci'];
  // Stoğa ya da borca işlenmiş fatura silinmez; geçmişi olanı sunucu nedeniyle geri çevirir
  const silinebilirMi = (x) => !x.mal_kabul_id && !x.tedarikci_hareket_id && x.durum !== 'okunuyor';
  const silmeAdi = (x) => `${x.tedarikci_ad || WebDil.t('Tedarikçi belirtilmemiş')} · ${x.fatura_no || '#' + x.id}`;
  const DURUM_CIPLERI = [
    ['', 'Tümü', 'adet', ''],
    ['onay_bekleyen', 'Onay bekleyen', 'onay_bekleyen', 'warn'],
    ['okunamayan', 'Okunamadı', 'okunamayan_hepsi', 'danger'],
    ['mukerrer', 'Mükerrer', 'mukerrer', 'warn'],
    ['stokta', 'Stoğa alındı', 'stokta', 'ok']
  ];
  // Ödeme şekli (peşin / vadeli / haftalık / belirsiz): liste rozeti, süzgeç ve ayrıntı seçimi
  const ODEME_SEKLI = { pesin: ['ok', 'Peşin'], vadeli: ['warn', 'Vadeli'], haftalik: ['operasyon-mavi', 'Haftalık'], belirsiz: ['muted', 'Belirsiz'] };
  const ODEME_SEKLI_KAYNAK = { ubl: 'e-Fatura', ocr: 'Okunan metin', tedarikci_varsayilan: 'Tedarikçi varsayılanı', kullanici: 'Elle seçildi' };
  const SIRALAR = [['tarih', 'Tarih'], ['tedarikci', 'Tedarikçi'], ['fatura_no', 'Fatura no'], ['toplam', 'Toplam'], ['kdv_haric', 'KDV hariç'], ['kdv', 'KDV'], ['kalem', 'Kalem sayısı'], ['durum', 'Durum']];
  const ODEME_HIZLI = [['odenmemis_vadeli', 'Ödenmemiş'], ['bu_hafta', 'Bu hafta ödenecek'], ['gecikmis', 'Gecikmiş']];
  const odemeSekliRozeti = (x) => {
    const [sinif, ad] = ODEME_SEKLI[x.odeme_sekli] || ODEME_SEKLI.belirsiz;
    const kaynak = ODEME_SEKLI_KAYNAK[x.odeme_sekli_kaynak];
    return `<span class="badge ${sinif} fa-odeme-sekli" title="${UI.esc(kaynak ? 'Ödeme şekli: ' + kaynak : 'Ödeme şekli')}">${ad}</span>`;
  };
  const odemeSekliSecenekleri = (secili) => Object.entries(ODEME_SEKLI)
    .map(([k, [, ad]]) => `<option value="${k}" ${(secili || 'belirsiz') === k ? 'selected' : ''}>${ad}</option>`).join('');
  const odemeDayanagi = (f) => (f.odeme_sekli_dayanak || f.odeme_sekli_kaynak
    ? `<small class="form-ipucu fa-odeme-dayanak" style="display:block;margin-top:4px">Tespit: ${UI.esc(f.odeme_sekli_dayanak || 'Belirtilmemiş')}${ODEME_SEKLI_KAYNAK[f.odeme_sekli_kaynak] ? ` · ${UI.esc(ODEME_SEKLI_KAYNAK[f.odeme_sekli_kaynak])}` : ''}</small>`
    : '');
  // Faturada yazan vade: stoga alinmamis ve vadesi gecmis faturada uyari (stoktakinin odemesi cari hesapta izlenir)
  const vadeYazisi = (x) => {
    if (!x.vade_tarihi) return '';
    const gecti = !x.mal_kabul_id && x.vade_tarihi < bugun();
    return `<small class="fa-vade ${gecti ? 'badge warn' : 'form-ipucu'}" title="Faturada yazan son ödeme günü">Vade ${UI.esc(UI.tarih(x.vade_tarihi))}${gecti ? ' · geçti' : ''}</small>`;
  };
  // Stoga alinmis faturanin tedarikci cari hesabindaki durumu (Tedarikciler ekranindaki odemelere gore)
  const CARI_DURUM = { odendi: ['ok', 'Ödendi'], acik: ['muted', 'Açık'], gecikti: ['danger', 'Vadesi geçti'] };
  const cariSatiri = (c) => {
    if (!c) return '';
    const [sinif, ad] = CARI_DURUM[c.durum] || CARI_DURUM.acik;
    return `<div id="fa-cari" style="margin-top:6px">Cari hesap: <span class="badge ${sinif}">${ad}</span> · borç ${UI.tl(c.tutar)}${c.kalan > 0 ? ` · kalan <b>${UI.tl(c.kalan)}</b>` : ''}${c.vade_tarihi ? ` · vade ${UI.esc(UI.tarih(c.vade_tarihi))}` : ''} · <a href="#tedarikciler">Tedarikçiler</a></div>`;
  };
  const BELGE_TURU_ETIKET = {
    alis: 'Alış faturası',
    iade: 'İade faturası',
    fiyat_farki: 'Fiyat farkı faturası',
    irsaliye: 'İrsaliye',
    genel_gider: 'Genel gider faturası',
    hizmet: 'Hizmet faturası'
  };
  const IADE_NEDENLERI = [
    ['hasarli_urun', 'Hasarlı ürün'],
    ['yanlis_urun', 'Yanlış ürün'],
    ['eksik_hatali_teslimat', 'Eksik veya hatalı teslimat'],
    ['skt', 'Son kullanma tarihi'],
    ['fiyat_uyusmazligi', 'Fiyat uyuşmazlığı'],
    ['fazla_gonderim', 'Fazla gönderim'],
    ['diger', 'Diğer']
  ];
  const UYUSMAZLIK_DURUMLARI = {
    incelenecek: ['İncelenecek', 'warn'],
    depoya_bildirilecek: ['Depoya bildirilecek', 'danger'],
    yanit_bekleniyor: ['Yanıt bekleniyor', 'warn'],
    duzeltme_bekleniyor: ['Düzeltme bekleniyor', 'warn'],
    cozuldu: ['Çözüldü', 'ok']
  };
  const UYUSMAZLIK_KATEGORI_AD = {
    farkli: 'Tutarı farklı',
    hareket_farki: 'Cari hareket farkı',
    sadece_ekstrede: 'Yalnızca ekstrede',
    sadece_bizde: 'Yalnızca sistemde',
    eksik_odeme: 'Eksik ödeme',
    eksik_iade: 'Eksik iade',
    mukerrer: 'Ekstrede mükerrer',
    mukerrer_bizde: 'Sistemde mükerrer',
    belirsiz: 'Belirsiz eşleşme'
  };
  const TL_BICIM = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const paraYaz = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : `${TL_BICIM.format(Number(n))} TL`);
  function ekstreKaynakMetni(kaynak) {
    if (!kaynak || typeof kaynak !== 'object') return '';
    if (kaynak.ham_satir) {
      const yer = kaynak.satir_no ? `Satır ${kaynak.satir_no}` : 'Kaynak satırı';
      const dosya = kaynak.dosya_adi ? `${kaynak.dosya_adi} · ` : '';
      return `${dosya}${yer}: ${String(kaynak.ham_satir).trim()}`;
    }
    if (Array.isArray(kaynak.hucreler)) {
      const tablo = kaynak.tablo ? `Tablo ${kaynak.tablo} · ` : '';
      const yer = kaynak.tablo_satir_no ? `Satır ${kaynak.tablo_satir_no}` : 'Satır';
      const icerik = kaynak.hucreler.map((h) => (h === null || h === undefined ? '' : String(h).trim())).filter(Boolean).join(' | ');
      return `${tablo}${yer}: ${icerik}`;
    }
    return '';
  }
  function ekstreMesajTaslagoHazirla({ tedarikci, kategori, kanit, durum, not, belge_referansi } = {}) {
    const k = kanit || {};
    const katAd = UYUSMAZLIK_KATEGORI_AD[kategori] || kategori || 'Uyuşmazlık';
    const ek = k.ekstre || (kategori === 'sadece_ekstrede' ? k : null);
    const fat = k.fatura || (kategori === 'sadece_bizde' ? k : null);
    const har = k.hareket || null;
    const belgeNo = belge_referansi || ek?.belge_no || fat?.fatura_no || har?.fatura_no || 'Belirtilmemiş';
    const tarih = ek?.tarih || fat?.tarih || har?.tarih || '';
    const kaynakSatir = ekstreKaynakMetni(ek?.kaynak || k.satirlar?.[0]?.kaynak);
    const satirlar = [
      `Sayın ${tedarikci || 'Tedarikçi Yetkilisi'},`,
      '',
      `Cari hesap ekstresi kontrolümüzde aşağıdaki uyuşmazlık tespit edilmiştir (${katAd}):`,
      `- Belge / Fatura No: ${belgeNo}${tarih ? ` (${tarih})` : ''}`
    ];
    if (k.sistem_tutari !== undefined && k.ekstre_tutari !== undefined) {
      satirlar.push(`- Eczam kayıtlı tutar: ${paraYaz(k.sistem_tutari)}`);
      satirlar.push(`- Depo ekstresi tutarı: ${paraYaz(k.ekstre_tutari)}`);
      if (k.fark !== undefined) satirlar.push(`- Fark (Eczam − Ekstre): ${paraYaz(k.fark)}`);
      if (k.aciklama) satirlar.push(`- Değerlendirme: ${k.aciklama}`);
    } else if (ek) {
      const tutar = (ek.borc || 0) - (ek.alacak || 0);
      satirlar.push(`- Ekstre satır tutarı: ${paraYaz(tutar)}`);
    } else if (fat || har) {
      satirlar.push(`- Eczam kayıtlı tutar: ${paraYaz((fat || har).toplam)}`);
    }
    if (Array.isArray(k.adaylar) && k.adaylar.length) {
      satirlar.push(`- Sistemdeki aday kayıtlar: ${k.adaylar.map((a) => `${a.fatura_no || '#' + a.id} (${a.tarih || '—'}, ${paraYaz(a.toplam)})`).join(', ')}`);
    }
    if (kaynakSatir) satirlar.push(`- Ekstre kaynak satırı: ${kaynakSatir}`);
    if (durum && UYUSMAZLIK_DURUMLARI[durum]) satirlar.push(`- Takip durumu: ${UYUSMAZLIK_DURUMLARI[durum][0]}`);
    if (not && String(not).trim()) satirlar.push(`- Not: ${String(not).trim()}`);
    satirlar.push('', 'İlgili kaydın kontrol edilerek mutabakat sağlanmasını rica ederiz.');
    return satirlar.join('\n');
  }
  const TIP_SECENEK = [['', 'Tümü'], ...Object.entries(BELGE_TURU_ETIKET)];
  const IADE_ROZETI = '<span class="badge warn fa-iade" title="İade faturası: stoğa alınmaz, toplamlarda alıştan düşer">İade</span>';
  const FIYAT_FARKI_ROZETI = '<span class="badge muted fa-fiyat-farki" title="Fiyat farkı faturası: mal gelmez, stoğa alınmaz; borcu Tedarikçiler ekranında işlenir">Fiyat farkı</span>';
  const IRSALIYE_ROZETI = '<span class="badge muted fa-irsaliye" title="İrsaliye: mal stok girişi ve cari borç olarak işlenmez">İrsaliye</span>';
  const GIDER_ROZETI = '<span class="badge muted fa-gider" title="Genel gider faturası: mal stoğuna alınmaz, işletme giderine bağlanabilir">Genel gider</span>';
  const HIZMET_ROZETI = '<span class="badge muted fa-hizmet" title="Hizmet faturası: mal stoğuna alınmaz, işletme giderine bağlanabilir">Hizmet</span>';
  const belgeRozeti = (tip, yon) => {
    if (tip === 'iade') return ' ' + IADE_ROZETI;
    if (tip === 'fiyat_farki') {
      const yonEtiket = yon === 'borc_azaltan' ? '− Borç azaltan' : yon === 'borc_artiran' ? '+ Borç artıran' : 'Fiyat farkı';
      return yon ? ` <span class="badge ${yon === 'borc_azaltan' ? 'ok' : 'warn'} fa-fiyat-farki" title="Fiyat farkı faturası: mal gelmez, stoğa alınmaz">${yonEtiket}</span>` : ' ' + FIYAT_FARKI_ROZETI;
    }
    if (tip === 'irsaliye') return ' ' + IRSALIYE_ROZETI;
    if (tip === 'genel_gider') return ' ' + GIDER_ROZETI;
    if (tip === 'hizmet') return ' ' + HIZMET_ROZETI;
    return '';
  };

  // Özgün belge (Paket 16): değiştirilmeden saklanan dosya, özet, okuma yolu ve indirme
  const OKUMA_YOLU = { pdf_metin: ['PDF metin katmanından okundu', 'ok'], ocr: ['Metin katmanı yok: OCR ile okunmalı', 'warn'], xml: ['e-Fatura XML', 'ok'] };
  const METIN_DURUMU = { metinli: 'Metinli PDF', metinsiz: 'Taranmış PDF (metin katmanı yok)', karma: 'Bazı sayfalarda metin katmanı yok' };
  const boyutYazisi = (n) => (n >= 1048576 ? `${(n / 1048576).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  function ozgunKart(f) {
    const liste = f.ozgun_belgeler || [];
    return `<div class="card" id="fa-ozgun" style="margin-bottom:12px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><b style="flex:1">Özgün belge (${liste.length})</b>
        ${f.iptal_tarihi ? '' : '<label class="dugme secondary" title="PDF, fotoğraf ya da e-Fatura XML/ZIP; dosya değiştirilmeden saklanır">＋ Özgün belge ekle<input id="fa-ozgun-ekle" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.xml,.zip,application/pdf,image/jpeg,image/png,image/webp,application/xml,text/xml,application/zip" hidden /></label>'}</div>
      ${liste.length ? `<ul class="fa-ozgun-liste" style="margin:8px 0 0;padding-left:18px">${liste.map((b) => {
        const yol = OKUMA_YOLU[b.okuma_yolu];
        return `<li data-ozgun="${b.id}"><a href="/api/faturalar/${f.id}/ozgun/${b.id}" download>${UI.esc(b.ad)}</a>
          <small class="form-ipucu">· ${UI.esc(b.uzanti.toLocaleUpperCase('tr-TR'))} · ${boyutYazisi(b.boyut)}${b.sayfa_sayisi ? ` · ${b.sayfa_sayisi} sayfa` : ''}${METIN_DURUMU[b.metin_durumu] ? ` · ${METIN_DURUMU[b.metin_durumu]}` : ''}</small>
          ${yol ? `<span class="badge ${yol[1]}">${yol[0]}</span>` : ''}
          <br><small class="form-ipucu" title="SHA-256 özeti: dosya her indirmede bu özetle denetlenir">Özet ${UI.esc(b.sha256.slice(0, 16))}…</small></li>`;
      }).join('')}</ul>` : '<p class="form-ipucu" style="margin:6px 0 0">Bu faturanın özgün dosyası saklanmıyor. PDF ya da XML ile yüklenen yeni faturalarda özgün dosya kendiliğinden saklanır.</p>'}
    </div>`;
  }
  // Dosyanın baytları base64'e (özgün PDF fotoğraf sayfalarıyla aynı istekte gider)
  async function base64Oku(dosya) {
    const ham = new Uint8Array(await dosya.arrayBuffer());
    let ikili = '';
    for (let i = 0; i < ham.length; i += 0x8000) ikili += String.fromCharCode.apply(null, ham.subarray(i, i + 0x8000));
    return btoa(ikili);
  }
  function stokBildir(r) {
    if (r?.mal_kabul_id) UI.toast([`Stoğa ${r.stok_adedi} adet eklendi · Mal kabul #${r.mal_kabul_id}`, window.TedarikciSecimi?.fiyatKaldi(r)].filter(Boolean).join('. '), 'success');
    else if (r?.stok_bekleme_nedeni) UI.toast('Stok bekliyor. ' + r.stok_bekleme_nedeni);
    else return false;
    return true;
  }
  const stokYetkisi = (view) => ['admin', 'eczaci'].includes(view.kullanici?.rol);
  const mukerrerFaturaId = (x) => {
    if (x.durum !== 'hata') return null;
    const id = x.mukerrer_fatura_id ?? Number(/^Bu belge #([1-9]\d*) numaralı faturayla eşleşiyor\.$/.exec(x.hata || '')?.[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  };
  const faturaAdi = (x) => mukerrerFaturaId(x) ? 'Mükerrer belge' : (x.fatura_no || 'Numarasız fatura');
  const mukerrerBaglantisi = (x) => {
    const id = mukerrerFaturaId(x);
    return id ? `<a href="#faturalar?fatura=${UI.esc(id)}">Mevcut faturayı aç (#${UI.esc(id)})</a>` : '';
  };
  const durumRozeti = (x) => mukerrerFaturaId(x) ? rozet('mukerrer') : (x.mal_kabul_id ? `<span class="badge ok" title="Mal kabul #${x.mal_kabul_id}">Stokta</span>` : rozet(x.durum));

  const belgeParasi = (deger, kod) => {
    if (deger == null || deger === '') return '—';
    if (!kod || kod === 'TRY') return UI.tl(deger);
    return `${TL_BICIM.format(deger)} ${UI.esc(kod)}`;
  };
  const faturaSayisi = (deger) => (deger == null || deger === '' ? '—' : Number(deger).toLocaleString('tr-TR', { maximumFractionDigits: 4 }));

  function malKabuleGit(id) {
    try {
      sessionStorage.setItem('eczam:fatura-stok', String(id));
    } catch {
      /* sessionStorage kapaliysa mal kabul ekrani bos acilir */
    }
    location.hash = '#mal-kabul';
  }

  function yzKullanimHtml(d) {
    if (!d?.satirlar?.length) return '';
    const tl = d.maliyet_kurus === null ? 'Fiyat veya kullanım bilgisi eksik; TL hesaplanmadı.' : `${(BigInt(d.maliyet_kurus) / 100n).toString()},${(BigInt(d.maliyet_kurus) % 100n).toString().padStart(2, '0')} TL (güncel fiyatlarla tahmin)`;
    return `<section class="card" aria-label="Faturanın yapay zekâ kullanımı"><h3>Yapay zekâ kullanımı</h3>
      <p>${UI.esc(d.cagri)} çağrı · Bildirilen ${UI.esc(d.giris)} giriş / ${UI.esc(d.cikis)} çıkış tokenı · ${UI.esc(d.basarisiz)} başarısız (${UI.esc(d.basarisiz_tokenlu)} token bildirilen). Eksik kullanım: ${UI.esc(d.eksik_kullanim)}.</p>
      <p>${UI.esc(tl)}</p>${d.satirlar.map((r) => `<p>${UI.esc(r.olusturma)} — ${UI.esc(r.model || 'Model bildirilmedi')} (${UI.esc(r.saglayici)}) — ${r.basarili ? 'Başarılı' : 'Başarısız'}<br>
      Giriş: ${UI.esc(r.giris ?? 'Bildirilmedi')} · Çıkış: ${UI.esc(r.cikis ?? 'Bildirilmedi')} · Önbellek okuma: ${UI.esc(r.onbellek_okuma ?? 'Bildirilmedi')} · Önbellek yazma: ${UI.esc(r.onbellek_yazma ?? 'Bildirilmedi')}</p>`).join('')}</section>`;
  }

  // Listede tek satırlık neden; tam cümle ekran okuyucuda, ipucunda ve yan panelde
  function okumaNotuHtml(not) {
    const tam = WebDil.t(not);
    const kisa = /okunabilir yazı/.test(not) ? 'Yazı bulunamadı' : /bellek az/.test(not) ? 'Bellek bekleniyor' : not.length <= 30 ? not : 'Nedeni için faturayı seçin';
    return `<small class="fa-hucre-alt form-ipucu fa-okuma-notu" title="${UI.esc(tam)}"><span aria-hidden="true">${UI.esc(WebDil.t(kisa))}</span><span class="gizli-metin">${UI.esc(tam)}</span></small>`;
  }

  // Okunmayı bekleyen, okunan ya da okunamayan belge: önizlemede önce durum, neden ve yeniden okutma düğmeleri görünür
  const okunmamisMi = (f) => ['bekliyor', 'hata', 'okunuyor'].includes(f.durum) && !f.kalemler.length && f.kaynak !== 'elle' && !f.iptal_tarihi;
  function okumaDurumuHtml(f) {
    const suruyor = f.durum === 'okunuyor';
    const cumle = !suruyor ? 'Bu fatura okunmadı.' : f.okuma_notu ? UI.esc(f.okuma_notu)
      : /^sunucu-ocr/.test(f.okuyan || '') ? 'Fatura bu eczanenin bilgisayarında okunuyor; bitince burada görünür.' : 'Yapay zekâ faturayı okuyor; bitince burada görünür.';
    const nedenler = suruyor ? [] : [...new Set([f.hata, ...(f.uyarilar || [])])].filter(Boolean).slice(0, 3);
    const okunur = !suruyor && f.kaynak === 'foto' && f.sayfa_sayisi > 0 && !mukerrerFaturaId(f);
    return `<div id="fa-onizleme-okuma">
        <p role="status" style="margin:0"><strong>${cumle}</strong></p>
        ${nedenler.map((n) => `<p class="form-ipucu" style="margin:6px 0 0">${UI.esc(n)}</p>`).join('')}
        <div class="fa-liste-araclari">
          ${okunur ? '<button type="button" data-onizleme-oku="#fa-yerel-oku">Yerel OCR ile oku</button><button type="button" class="secondary" data-onizleme-oku="#fa-oku">Yapay zekâ ile oku</button>' : ''}
          <button type="button" class="secondary" id="fa-onizleme-ac">Faturayı aç</button>
        </div>
      </div>`;
  }

  // Kilitli dönemdeki faturada stok düğmesi nedeniyle birlikte kapalıdır
  const kilitNedeni = (f) => (f.stok_bekleme_kodu === 'donem_kilidi' ? ` disabled title="${UI.esc(WebDil.t(f.stok_bekleme_nedeni))}"` : '');

  function faturaOnizlemeHtml(f) {
    const okunmamis = okunmamisMi(f);
    // Karekoddan gelen bilgi varsa tarih ve tutarlar yine gösterilir
    const bilgiVar = !okunmamis || Boolean(f.tarih) || f.toplam != null;
    const kalemler = f.kalemler;
    const adet = kalemler.reduce((toplam, k) => toplam + Number(k.miktar || 0), 0);
    const mf = kalemler.reduce((toplam, k) => toplam + Number(k.mf || 0), 0);
    const brut = kalemler.length && kalemler.every((k) => k.maliyet?.brut_tutar != null)
      ? kalemler.reduce((kurus, k) => kurus + Math.round(k.maliyet.brut_tutar * 100), 0) / 100
      : null;
    const para = (n) => belgeParasi(n, f.para_birimi);
    const tarih = (v) => (v ? UI.esc(UI.tarih(v)) : '—');
    const belgeTuru = f.belge_turu || f.belge_tipi || 'alis';
    const stokEylemi = belgeTuru === 'alis' && f.durum === 'onaylandi' && !f.mal_kabul_id && !f.iptal_tarihi && kalemler.length;
    const alan = (etiket, deger, sinif = '') => `<div class="${sinif}"><dt>${etiket}</dt><dd>${deger}</dd></div>`;
    return `<header class="fa-calisma-baslik">
        <div><h2 id="fa-detay-baslik">${UI.esc(faturaAdi(f))}</h2>${mukerrerBaglantisi(f)}
          <span class="form-ipucu">${UI.esc(f.tedarikci_ad || 'Tedarikçi belirtilmemiş')}${KAYNAK[f.kaynak] ? ' · ' + KAYNAK[f.kaynak] : ''}${f.okuyan === 'depo' ? ' · ' + WebDil.t('Depodan gelen') : ''}${f.klasorden ? ' · Klasörden gelen' : ''}${f.epostadan ? ' · ' + WebDil.t('E-postadan gelen') : ''}${f.sayfa_sayisi > 1 ? ` · ${f.sayfa_sayisi} sayfa` : ''}</span></div>
        <div>${durumRozeti(f)}${belgeRozeti(belgeTuru, f.fiyat_farki_yonu)}</div>
      </header>
      ${okunmamis ? okumaDurumuHtml(f) : ''}
      ${f.stok_bekleme_nedeni ? `<div class="fa-panel-neden">${window.TedarikciSecimi?.stokNotu(f, false, { birimDugmesi: stokYetkisi(view) }) || ''}</div>` : ''}
      ${bilgiVar ? `<dl class="fa-detay-meta">
        ${alan('Fatura tarihi', tarih(f.tarih))}
        ${alan('Vade tarihi', tarih(f.vade_tarihi) + (f.vade_tarihi && f.vade_hesaplanan ? ' <small class="form-ipucu">(varsayılan vade)</small>' : ''))}
        ${f.vade_gunu !== null && f.vade_gunu !== undefined ? alan('Vade günü', `${faturaSayisi(f.vade_gunu)} gün`) : ''}
        ${alan('Toplam adet', kalemler.some((k) => k.miktar == null) || !kalemler.length ? '—' : faturaSayisi(adet) + (mf ? ` + ${faturaSayisi(mf)} MF` : ''))}
      </dl>` : ''}
      ${f.qr ? '<p class="fa-detay-karekod form-ipucu">Belge karekodu kayıtlı.</p>' : ''}
      ${kalemler.length ? `<ul class="fa-detay-kalemler" aria-label="Fatura kalemleri">${kalemler.map((k) => `<li>
          <strong>${UI.esc(k.urun_adi || '—')}</strong><strong class="num">${para(k.tutar)}</strong>
          <span>${[
            `${faturaSayisi(k.miktar)}${Number(k.mf) > 0 ? ` <span class="fa-mf">+${faturaSayisi(k.mf)} MF</span>` : ''} × ${para(k.birim_fiyat)}`,
            Number(k.iskonto_orani) > 0 && `İskonto %${faturaSayisi(k.iskonto_orani)}`,
            k.kdv_orani != null && `KDV %${faturaSayisi(k.kdv_orani)}${k.kdv_tutari == null ? '' : ` (${para(k.kdv_tutari)})`}`,
            k.skt && `Miat ${tarih(k.skt)}`,
            k.psf != null && `PSF ${para(k.psf)}`,
            k.barkod && UI.esc(k.barkod),
            k.koli?.onceki_kayittan && UI.esc(koliMetni(k.koli))
          ].filter(Boolean).join(' · ')}</span>
        </li>`).join('')}</ul>` : okunmamis ? '' : '<p class="fa-detay-bos form-ipucu">Bu faturada görüntülenecek kalem yok.</p>'}
      ${bilgiVar ? `<dl class="fa-detay-toplam">
        ${alan('Brüt tutar', para(brut))}
        ${f.mal_hizmet_toplam == null ? '' : alan('Mal/hizmet toplamı', para(f.mal_hizmet_toplam))}
        ${alan('İskonto', para(f.iskonto))}
        ${f.kdv_haric == null ? '' : alan('KDV hariç toplam', para(f.kdv_haric))}
        ${(f.kdv_dilimleri || []).map((d) => alan(`%${faturaSayisi(d.oran)} KDV`, `matrah ${d.matrah == null ? '—' : para(d.matrah)} · KDV ${d.kdv == null ? '—' : para(d.kdv)}`)).join('')}
        ${alan('KDV', para(f.kdv))}
      </dl>
      <div class="fa-detay-alt">
        <dl>${alan('Genel toplam', para(f.toplam), 'fa-genel-toplam')}</dl>
        ${okunmamis ? '' : `<div class="fa-liste-araclari">
          ${stokEylemi ? `<button type="button" id="fa-onizleme-stok"${kilitNedeni(f)}>Stoğa al</button>` : ''}
          <button type="button" id="fa-onizleme-ac" class="${stokEylemi ? 'secondary' : ''}">Faturayı aç</button>
        </div>`}
      </div>` : ''}
      ${yzKullanimHtml(f.yz_kullanimi)}`;
  }

  const panelKapatIste = () => {
    if (history.state?.faPanel) history.back();
    else view.listeGorunumu?.panelKapat?.();
  };
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('popstate', () => {
      if (view.panelAcik && !history.state?.faPanel) view.listeGorunumu?.panelKapat?.();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !document.querySelector('#fa-secili-detay:not([hidden])')) return;
      if (!document.querySelector('.modal-backdrop, dialog[open], .fa-gorucu, details.satir-menu[open], #zil-panel:not([hidden]), #asistan-panel:not([hidden])')) panelKapatIste();
    });
  }
  const listeIstekleri = new WeakMap();
  // Başlık satırına taşınan "Fatura ekle" ve "Diğer" menülerinin öğeleri
  const ustOge = (kok, secici) => kok.querySelector(secici) || view.ustEylem?.querySelector(secici);
  let aktifFotoYukleme = null;
  let netlikBakiliyor = false;

  function fotoYuklemeDurumunuYansit(kok) {
    if (!kok) return;
    const is = aktifFotoYukleme && aktifFotoYukleme.kok === kok ? aktifFotoYukleme : null;
    const girdi = kok.querySelector('#fa-foto');
    if (girdi) {
      girdi.disabled = Boolean(is);
      const etiket = girdi.closest('label');
      if (etiket) {
        if (is) etiket.setAttribute('aria-disabled', 'true');
        else etiket.removeAttribute('aria-disabled');
      }
    }
    const durum = kok.querySelector('#fa-yukleme');
    if (!durum) return;
    if (!is || !is.metin) {
      durum.hidden = true;
      return;
    }
    const cubuk = durum.querySelector('progress');
    const yazi = durum.querySelector('span');
    durum.hidden = false;
    if (yazi) yazi.textContent = is.metin;
    if (cubuk) {
      if (is.oran == null) cubuk.removeAttribute('value');
      else cubuk.value = is.oran;
    }
  }

  async function listeCiz(container, view, hedefImlecler, otomatik = false) {
    const gorunum = view.listeGorunumu?.container === container
      ? view.listeGorunumu
      : (view.listeGorunumu = { container, sonAramaDegisikligi: 0 });
    gorunum.yenile = () => listeCiz(container, view, undefined, true).catch((e) => UI.toast(e.message, 'error'));
    const aramaSuruyor = () => {
      const alan = container.querySelector('#fa-q');
      return alan && container.getRootNode().activeElement === alan && Date.now() - gorunum.sonAramaDegisikligi < 1000;
    };
    // Yazarken otomatik yenileme bekler; aramanın kendi gecikmeli isteği sürebilir.
    if (otomatik && aramaSuruyor()) {
      yoklamayiKur(container, gorunum.yenile);
      return;
    }
    const istek = {};
    listeIstekleri.set(container, istek);
    const f = view.filtre || (view.filtre = { bas: ayBasi(), bit: bugun(), q: '' });
    f.sirala = f.sirala || 'tarih';
    f.yon = f.yon || 'azalan';
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    const imlecler = hedefImlecler || (view.listeSayfasi?.qs === qs ? view.listeSayfasi.imlecler : [null]);
    const listeSorgu = new URLSearchParams(qs);
    listeSorgu.set('sayfali', '1');
    if (imlecler.at(-1)) listeSorgu.set('imlec', imlecler.at(-1));
    // Onay bekleyen fatura seçili dönemin dışında kalsa da gösterilir ve sayılır
    const bekleyenQs = (f.bas || f.bit) && !f.durum
      ? new URLSearchParams(Object.entries({ ...f, bas: '', bit: '', durum: 'onay_bekleyen' }).filter(([, v]) => v)).toString() : '';
    // Bekleyenlerin tamamı ilk sayfaya sığdıysa sayısı oradan bilinir (kopyalar sayılmaz); yalnız taşarsa ayrıca sorulur
    const bekleyenleriAl = async () => {
      const sayfa = await Api.get(`/api/faturalar?${bekleyenQs}&sayfali=1`);
      const adet = sayfa.sonraki_imlec ? (await Api.get(`/api/faturalar/ozet?${bekleyenQs}`)).adet : sayfa.kayitlar.filter((x) => !x.mukerrer_fatura_id).length;
      return { ...sayfa, adet };
    };
    const [{ kayitlar: donemListesi, sonraki_imlec: sonrakiImlec }, klasor, o, bekleyenler] = await Promise.all([
      Api.get(`/api/faturalar?${listeSorgu}`), Api.kisaSureli('/api/faturalar/klasor'), Api.get(`/api/faturalar/ozet?${qs}`),
      bekleyenQs ? bekleyenleriAl() : null
    ]);
    if (bekleyenler) o.onay_bekleyen = bekleyenler.adet;
    else if (f.durum === 'onay_bekleyen') o.onay_bekleyen = o.adet;
    const donemDisi = (x) => {
      const gun = x.tarih || yuklemeGunu(x);
      return Boolean(f.bas && gun < f.bas || f.bit && gun > f.bit);
    };
    const onceden = imlecler.length === 1 ? (bekleyenler?.kayitlar || []).filter(donemDisi).slice(0, 5) : [];
    const liste = [...onceden, ...donemListesi];
    if (!container.isConnected || listeIstekleri.get(container) !== istek) return;
    // İstek sürerken başlayan yazma da geç gelen yanıtın çizilmesini erteler.
    if (otomatik && aramaSuruyor()) {
      yoklamayiKur(container, gorunum.yenile);
      return;
    }
    view.listeSayfasi = { qs, imlecler };
    // Yan menüdeki sayı bu listeninkiyle aynı kalır
    if (typeof CustomEvent === 'function' && (bekleyenQs || !f.bas && !f.bit) && (!f.durum || f.durum === 'onay_bekleyen') && !f.q && !f.tip && !f.tedarikci && !f.odeme_sekli && !f.odeme_durumu) {
      document.dispatchEvent(new CustomEvent('eczam:onay-bekleyen', { detail: Number(o.onay_bekleyen) || 0 }));
    }
    const siralamaDugmesi = ([a, e]) => {
      const aktif = f.sirala === a;
      const ok = aktif ? (f.yon === 'artan' ? ' ▲' : ' ▼') : '';
      return `<button type="button" class="fa-sirala" data-sirala="${a}" title="${e} alanına göre sırala">${e}${ok}</button>`;
    };
    const baslik = (sinif, ...alanlar) => {
      const aktif = alanlar.some(([a]) => f.sirala === a);
      const sira = f.yon === 'artan' ? 'ascending' : 'descending';
      return `<th scope="col" class="${sinif}"${aktif ? ` aria-sort="${sira}"` : ''}>${alanlar.map(siralamaDugmesi).join('')}</th>`;
    };
    const resimli = liste.filter((x) => x.sayfa_sayisi > 0);
    const arama = container.querySelector('#fa-q');
    const ilkCizim = !arama;
    // Farklı para birimleri toplanmaz; her birinin toplamı yan yana yazılır
    const toplamlar = o.toplamlar?.length ? o.toplamlar : [{ ...o, para_birimi: 'TRY' }];
    const tutarlar = (alan, sayi) => toplamlar.filter((t) => !sayi || t[sayi]).map((t) => belgeParasi(t[alan], t.para_birimi)).join(' · ');
    const listeHtml = `
          <header class="fa-calisma-baslik">
            <h2 id="fa-liste-baslik" class="gizli-metin">Gelen faturalar (${faturaSayisi(o.adet)})</h2>
          </header>
          ${f.q || suzgecOzeti(f).length ? `<p class="fa-suzgec-etkin" id="fa-suzgec-etkin"><span>Süzgeç etkin: ${UI.esc(suzgecOzeti(f).join(' · '))}</span> <button type="button" class="secondary" data-fa-temizle>Temizle</button></p>` : ''}
          ${onceden.length && !(ilkCizim ? o.aralik_disi : container.querySelector('#fa-aralik-disi')) ? `<p class="fa-suzgec-etkin" id="fa-bekleyen-notu"><span>İlk ${onceden.length} fatura başka dönemden; onayınızı beklediği için gösteriliyor, toplama girmez.</span> <button type="button" class="secondary" data-fa-bekleyenler>Onay bekleyenlerin hepsi (${faturaSayisi(o.onay_bekleyen)})</button></p>` : ''}
          ${
          liste.length
            ? `<div class="tablo-kaydir fa-calisma-tablo" tabindex="0" role="region" aria-label="Gelen faturalar tablosu"><table aria-label="Gelen faturalar">
              <thead><tr>${baslik('', ['tedarikci', 'Tedarikçi'], ['fatura_no', 'Fatura no'])}${baslik('', ['tarih', 'Tarih ve vade'])}${baslik('num', ['toplam', 'Toplam'])}${baslik('', ['durum', 'Durum'])}</tr></thead><tbody>
              ${liste
                .map(
                  (x) => `<tr data-id="${x.id}" tabindex="-1">
                    <td><div class="fa-fatura-kimlik">${x.sayfa_sayisi > 0
                      ? `<button type="button" class="fa-kucuk-resim secondary" data-gor="${x.id}" title="Faturayı büyük aç"><img loading="lazy" src="${sayfaUrl(x.id, 1, x, view.kullanici)}" alt="${UI.esc((x.tedarikci_ad || 'Fatura') + ' ' + (x.fatura_no || ''))} küçük resim" /></button>`
                      : ''}<div><button type="button" class="fa-fatura-sec" aria-pressed="false" aria-controls="fa-secili-detay">
                        ${UI.esc(x.tedarikci_ad || 'Tedarikçi belirtilmemiş')}<small class="fa-hucre-alt form-ipucu">${UI.esc(faturaAdi(x))}</small></button>
                      ${mukerrerBaglantisi(x)}
                      ${belgeRozeti(x.belge_turu || x.belge_tipi, x.fiyat_farki_yonu)}</div></div></td>
                    <td>${UI.esc(listeTarihi(x))}<div class="fa-vade-satiri">${odemeSekliRozeti(x)}${vadeYazisi(x)}</div></td>
                    <td class="num"><b>${belgeParasi(x.toplam, x.para_birimi)}</b>${x.kalan != null ? `<small class="fa-hucre-alt fa-kalan">Kalan ${belgeParasi(x.kalan, x.kalan_para_birimi)}</small>` : ''}</td>
                    <td><div class="fa-durum-hucre">${durumRozeti(x)}${!x.kalem_sayisi && x.okuma_notu && !mukerrerFaturaId(x) ? okumaNotuHtml(x.okuma_notu) : ''}${globalThis.TedarikciSecimi?.stokNotu({ ...x, ...(x.mal_kabul_id ? null : view.stokNedenleri?.[x.id]) }, stokYetkisi(view), { kisa: true }) || ''}</div>${silinebilirMi(x) ? `<button type="button" class="secondary fa-satir-sil" data-fatura-sil="${x.id}" aria-label="${UI.esc(WebDil.t('Sil: {ad}', { ad: silmeAdi(x) }))}">${WebDil.t('Sil')}</button>` : ''}</td></tr>`
                )
                .join('')}
            </tbody></table></div>
            <div class="fa-liste-toplam form-ipucu">
              <span>${faturaSayisi(o.adet)} fatura</span> ${o.kalan
                ? `<strong>Kalan toplam ${o.kalan.toplamlar.map((t) => belgeParasi(t.tutar, t.para_birimi)).join(' · ') || UI.tl(0)}</strong>`
                : `<strong>${o.iade_adet ? 'Net toplam (iade düşüldü)' : 'Toplam'} ${tutarlar('toplam')}</strong>
              <small class="fa-hucre-alt">KDV ${tutarlar('kdv')}${o.iade_adet ? ` · İade faturası (${o.iade_adet}) ${tutarlar('iade_toplam', 'iade_adet')}` : ''}${o.fiyat_farki_adet ? ` · Fiyat farkı (${o.fiyat_farki_adet}) ${tutarlar('fiyat_farki_toplam', 'fiyat_farki_adet')}` : ''}</small>`}
            </div>
            `
            : suzgecOzeti(f).length || f.q ? '<p class="fa-detay-bos form-ipucu">Süzgeç açık olduğu için liste boş görünüyor. <button type="button" class="secondary" data-fa-temizle>Bütün faturaları göster</button></p>'
            : '<p class="fa-detay-bos form-ipucu">Bu dönemde fatura yok. Dönemi değiştirin ya da "Fatura ekle" ile yeni fatura yükleyin; fotoğrafı buraya da sürükleyebilirsiniz.</p>'
        }
        ${imlecler.length > 1 || sonrakiImlec ? `<div class="modal-actions">
          <button type="button" class="secondary" id="fa-liste-onceki" ${imlecler.length === 1 ? 'disabled' : ''}>Önceki</button>
          <span class="form-ipucu" role="status">Sayfa ${imlecler.length} · ${o.adet} fatura</span>
          <button type="button" class="secondary" id="fa-liste-sonraki" ${sonrakiImlec ? '' : 'disabled'}>Sonraki</button>
        </div>` : ''}
`;
    if (ilkCizim) container.innerHTML = `
      <div class="fa-liste-filtre">
        <div class="fa-arac-satiri">
          <div class="fa-filtre-ara"><label for="fa-q" class="gizli-metin">Ara</label><input id="fa-q" data-sayfa-gecisi placeholder="Tedarikçi, fatura no, VKN, ürün ya da barkod" value="${UI.esc(f.q || '')}" /></div>
          <label for="fa-donem" class="gizli-metin">Dönem</label>
          <select id="fa-donem">${DONEMLER.map(([k, ad]) => `<option value="${k}" ${donemBul(f) === k ? 'selected' : ''}>${ad}</option>`).join('')}</select>
          <button type="button" class="secondary" id="fa-suzgec-ac" aria-expanded="${Boolean(view.suzgecAcik)}" aria-controls="fa-suzgec"><span>Süzgeç</span> <span class="badge" id="fa-suzgec-sayi" ${suzgecSayisi(f) ? '' : 'hidden'}>${suzgecSayisi(f)}</span></button>
          ${ONAY_ROLLERI.includes(view.kullanici?.rol) ? `<button type="button" class="secondary" id="fa-sec" aria-pressed="${Boolean(view.secimAcik)}">Seç</button>` : ''}
          <div class="sayfa-ustu-eylem"><details class="satir-menu islem-menu" id="fa-diger" data-kaydirirken-konumla><summary>Diğer</summary><div class="satir-menu-liste">
            <a class="dugme secondary" id="fa-excel" href="/api/faturalar/excel?${qs}" download>Excel'e aktar</a>
            <a class="dugme secondary" id="fa-csv" href="/api/faturalar/csv?${qs}" download title="Kalemler, tek dosya">CSV'ye aktar</a>
            <button class="secondary" type="button" id="fa-ay-sonu-btn">Ay sonu raporunu aç</button>
          </div></details>
          <details class="satir-menu islem-menu islem-menu--ana" id="fa-ekle" data-kaydirirken-konumla><summary>Fatura ekle</summary><div class="satir-menu-liste">
            <button class="secondary" type="button" data-fa-dosya="fa-foto">Fotoğraf / PDF yükle</button>
            <button class="secondary" type="button" id="fa-kamera" title="Bilgisayar kamerasıyla sayfa sayfa çekin: canlı köşe, bulanıklık ve ışık kontrolü, kırpma ve döndürme">Kamerayla tara</button>
            <button class="secondary" type="button" id="fa-coklu" title="Birden çok faturayı ya da uzun faturaları kuyrukla yükle; sayfaları önizlemede faturalara dağıt">Çoklu belge yükle</button>
            <button class="secondary" type="button" data-fa-dosya="fa-xml">e-Fatura XML</button>
            <button class="secondary" type="button" id="fa-depodan">${WebDil.t('Depodan fatura al')}</button>
            <button class="secondary" type="button" id="fa-elle">Elle fatura gir</button>
            <div class="islem-menu-ayar">
              <label><input type="checkbox" id="fa-otomatik-stok" ${view.stokSec ? 'checked' : ''} /> Sorunsuz faturayı kendiliğinden onayla ve stoğa ekle</label>
              <span class="form-ipucu">Seçiminiz bu bilgisayarda hatırlanır.</span>
              ${!o.yapay_zeka ? '' : o.yz_kalici_izin ? '<span class="form-ipucu" id="fa-yz-kalici" title="Ayarı Sistem sayfasındadır">Faturaları yapay zekâ okuyor</span>' : '<label title="İşaretlenirse yalnız bu yüklemenin sayfaları yapay zekâ hizmetine gönderilir; işaretsizse belge cihazdan çıkmaz"><input type="checkbox" id="fa-dis-okuma" /> Yapay zekâ ile oku</label>'}
            </div>
          </div></details></div>
          <input id="fa-foto" type="file" accept="image/*,application/pdf,.pdf" multiple hidden />
          <input id="fa-xml" type="file" accept=".xml,.zip,application/xml,text/xml,application/zip" hidden />
        </div>
        <div class="fa-cip-satiri"><div class="fa-durum-cipleri" role="group" aria-label="Fatura durumu hızlı filtreleri">
          ${DURUM_CIPLERI.map(([k, ad, sayac, sinif]) => `<button type="button" class="secondary fa-durum-cip badge ${sinif}"
            data-fa-durum="${k}" data-bos="${k && !o[sayac] ? '1' : ''}" aria-pressed="${(f.durum || '') === k}">${ad} <span ${!f.durum || f.durum === k ? '' : 'hidden'}>${faturaSayisi(o[sayac])}</span></button>`).join('')}
        </div></div>
        <div class="fa-filtre-alanlari" id="fa-suzgec" role="group" aria-label="Süzgeç" ${view.suzgecAcik ? '' : 'hidden'}>
          <div><label for="fa-bas">Başlangıç</label><input id="fa-bas" type="date" value="${UI.esc(f.bas || '')}" /></div>
          <div><label for="fa-bit">Bitiş</label><input id="fa-bit" type="date" value="${UI.esc(f.bit || '')}" /></div>
          <div><label for="fa-durum">Durum</label><select id="fa-durum">${DURUM_SECENEK.map(([k, e]) => `<option value="${k}" ${f.durum === k || (!f.durum && !k) ? 'selected' : ''}>${e}</option>`).join('')}</select></div>
          <div><label for="fa-tip">Belge tipi</label><select id="fa-tip">${TIP_SECENEK.map(([k, e]) => `<option value="${k}" ${(f.tip || '') === k ? 'selected' : ''}>${e}</option>`).join('')}</select></div>
          <div><label for="fa-tedarikci">Tedarikçi</label><select id="fa-tedarikci"><option value="">Tümü</option>${f.tedarikci && !o.tedarikciler.some((t) => t.ad === f.tedarikci) ? `<option value="${UI.esc(f.tedarikci)}" selected>${UI.esc(f.tedarikci)}</option>` : ''}${o.tedarikciler.map((t) => `<option value="${UI.esc(t.ad)}" ${f.tedarikci === t.ad ? 'selected' : ''}>${UI.esc(t.ad)} (${t.adet})</option>`).join('')}</select></div>
          <div><label for="fa-odeme-sekli">Ödeme şekli</label><select id="fa-odeme-sekli"><option value="">Tümü</option>${Object.entries(ODEME_SEKLI).map(([k, [, ad]]) => `<option value="${k}" ${f.odeme_sekli === k ? 'selected' : ''}>${ad}</option>`).join('')}</select></div>
          <div><label for="fa-sirala">Sırala</label><select id="fa-sirala">${SIRALAR.map(([k, ad]) => `<option value="${k}" ${f.sirala === k ? 'selected' : ''}>${ad}</option>`).join('')}</select></div>
          <div><label for="fa-yon">Sıra yönü</label><select id="fa-yon"><option value="azalan" ${f.yon === 'artan' ? '' : 'selected'}>Büyükten küçüğe</option><option value="artan" ${f.yon === 'artan' ? 'selected' : ''}>Küçükten büyüğe</option></select></div>
          <div class="fa-odeme-cipleri" role="group" aria-label="Ödeme hızlı filtreleri">
            ${ODEME_HIZLI.map(([k, ad]) => `<button type="button" class="secondary fa-durum-cip badge muted" data-fa-odeme="${k}" aria-pressed="${f.odeme_durumu === k}">${ad}</button>`).join('')}
          </div>
          <button type="button" class="secondary" id="fa-suzgec-temizle">Süzgeci temizle</button>
        </div>
      </div>
        <div id="fa-yukleme" role="status" hidden><div style="display:flex;gap:8px;align-items:center;margin-bottom:10px"><progress max="1" style="flex:1" aria-label="Yükleme"></progress><span class="form-ipucu"></span></div></div>
        ${o.aralik_disi ? `<div class="fa-suzgec-etkin" id="fa-aralik-disi"><span>Bu tarih aralığında yüklenen <b>${o.aralik_disi}</b> faturanın fatura tarihi başka bir döneme düşüyor${onceden.length ? '; onayınızı bekleyenler listenin başında, toplama girmez' : ', bu yüzden listede görünmüyor'}.</span> <button type="button" class="secondary" id="fa-tarihsiz">Tarih süzgecini kaldır</button></div>` : ''}
        ${klasor.aktif ? `<p class="form-ipucu" id="fa-klasor-durum">Gelen fatura klasörü açık.${klasor.son ?
          ` Son tarama: ${UI.tarih(klasor.son.tarih)} · ${klasor.son.alinan} alındı · ${klasor.son.tekrar} tekrar · ${klasor.son.hatali} hatalı.${klasor.son.hata ? ' ' + UI.esc(klasor.son.hata) : ''}` : ' Henüz tarama yapılmadı.'}</p>` : ''}
      <div class="fa-calisma-alani" data-secim="${view.secimAcik ? '1' : ''}">
        <section class="fa-calisma-kart" id="fa-liste-kart" aria-labelledby="fa-liste-baslik">
          ${listeHtml}
        </section>
        <aside class="fa-calisma-kart fa-yan-panel" id="fa-secili-detay" tabindex="-1" aria-label="Seçili faturanın detayları" hidden></aside>
      </div>
      <div id="fa-panel-alan"></div>
      <details class="card" id="fa-aylik-kart" ${view.aylikAcik ? 'open' : ''}><summary><b>Tedarikçi bazında aylık toplam</b></summary><div id="fa-aylik" style="margin-top:10px"></div></details>
      <details class="card" id="fa-hafiza-kart"><summary><b>Ürün eşleşme hafızası</b></summary><div id="fa-hafiza" style="margin-top:10px"></div></details>`;
    else {
      // Yalnız sonuç kartı değişir; filtreler, dosya girdileri ve yükleme durumu DOM'da kalır.
      const listeKarti = container.ownerDocument.createElement('section');
      listeKarti.id = 'fa-liste-kart';
      listeKarti.className = 'fa-calisma-kart';
      listeKarti.setAttribute('aria-labelledby', 'fa-liste-baslik');
      listeKarti.innerHTML = listeHtml;
      container.querySelector('#fa-liste-kart').replaceWith(listeKarti);
      for (const dugme of container.querySelectorAll('[data-fa-durum]')) {
        const k = dugme.dataset.faDurum;
        dugme.setAttribute('aria-pressed', String((f.durum || '') === k));
        const sayac = dugme.querySelector('span');
        sayac.hidden = Boolean(f.durum && f.durum !== k);
        const adet = o[DURUM_CIPLERI.find(([durum]) => durum === k)[2]];
        sayac.textContent = faturaSayisi(adet);
        dugme.dataset.bos = k && !adet ? '1' : '';
      }
      for (const dugme of container.querySelectorAll('[data-fa-odeme]')) {
        dugme.setAttribute('aria-pressed', String(f.odeme_durumu === dugme.dataset.faOdeme));
      }
      if (!otomatik) {
        for (const [id, alan] of [['#fa-bas', 'bas'], ['#fa-bit', 'bit'], ['#fa-durum', 'durum'], ['#fa-tip', 'tip'], ['#fa-tedarikci', 'tedarikci'], ['#fa-odeme-sekli', 'odeme_sekli'], ['#fa-sirala', 'sirala'], ['#fa-yon', 'yon']]) {
          container.querySelector(id).value = f[alan] || '';
        }
      }
      container.querySelector('#fa-donem').value = donemBul(f);
      const etkin = container.querySelector('#fa-suzgec-sayi');
      etkin.hidden = !suzgecSayisi(f);
      etkin.textContent = String(suzgecSayisi(f));
      ustOge(container, '#fa-excel').href = `/api/faturalar/excel?${qs}`;
      ustOge(container, '#fa-csv').href = `/api/faturalar/csv?${qs}`;
    }

    if (ilkCizim) {
      // Görünüm menüsü süzgeç satırına, telefonda dönem de "Süzgeç" içine taşınır
      if (view.gorunumMenusu) container.querySelector('.fa-cip-satiri').append(view.gorunumMenusu);
      if (globalThis.matchMedia?.('(max-width: 600px)').matches) {
        const donemAlani = container.ownerDocument.createElement('div');
        donemAlani.append(container.querySelector('label[for="fa-donem"]'), container.querySelector('#fa-donem'));
        donemAlani.firstElementChild.className = '';
        container.querySelector('#fa-suzgec').prepend(donemAlani);
      }
      // Tedarikci bazinda aylik toplamlar: kart acilinca yuklenir (fatura tarihine gore; okunamayan faturalar sayilmaz)
      const AYLAR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
      const aylikCiz = async () => {
        const yer = container.querySelector('#fa-aylik');
        const buYil = new Date().getFullYear();
        view.aylikYil = view.aylikYil || buYil;
        const d = await Api.get(`/api/faturalar/aylik?yil=${view.aylikYil}`);
        const tl = (n, kod) => (n ? belgeParasi(n, kod) : '<span class="form-ipucu">—</span>');
        yer.innerHTML = `
          <div class="toolbar" style="margin:0 0 8px"><label for="fa-aylik-yil" style="margin:0">Yıl</label>
            <select id="fa-aylik-yil" style="width:auto">${Array.from({ length: 6 }, (_, i) => buYil - i).map((y) => `<option ${y === d.yil ? 'selected' : ''}>${y}</option>`).join('')}</select>
            <small class="form-ipucu">Fatura tarihine göre; okunamayan faturalar sayılmaz.</small></div>
          ${
            d.tedarikciler.length
              ? `<div class="tablo-kaydir"><table><thead><tr><th>Tedarikçi</th>${AYLAR.map((a) => `<th class="num">${a}</th>`).join('')}<th class="num">Toplam</th></tr></thead><tbody>
                ${d.tedarikciler.map((t) => `<tr><td>${UI.esc(t.ad)}${t.vkn ? `<br><small class="form-ipucu">VKN ${UI.esc(t.vkn)} · ${t.adet} fatura</small>` : `<br><small class="form-ipucu">${t.adet} fatura</small>`}</td>${t.aylar.map((x) => `<td class="num">${tl(x, t.para_birimi)}</td>`).join('')}<td class="num"><b>${belgeParasi(t.toplam, t.para_birimi)}</b></td></tr>`).join('')}
                </tbody><tfoot>${d.toplamlar.map((g) => `<tr><td><b>Toplam${g.para_birimi === 'TRY' ? '' : ` (${UI.esc(g.para_birimi)})`}</b></td>${g.aylar.map((x) => `<td class="num"><b>${tl(x, g.para_birimi)}</b></td>`).join('')}<td class="num"><b>${belgeParasi(g.toplam, g.para_birimi)}</b></td></tr>`).join('')}</tfoot></table></div>
                ${d.kalan ? `<p class="form-ipucu">+${d.kalan} tedarikçi daha (en yüksek toplamlı ${d.tedarikciler.length} tedarikçi gösteriliyor).</p>` : ''}`
              : `<p class="form-ipucu">${d.yil} yılında fatura yok.</p>`
          }`;
        yer.querySelector('#fa-aylik-yil').addEventListener('change', (e) => {
          view.aylikYil = Number(e.target.value);
          aylikCiz().catch((err) => UI.toast(err.message, 'error'));
        });
      };
      const aylikKart = container.querySelector('#fa-aylik-kart');
      aylikKart.addEventListener('toggle', () => {
        view.aylikAcik = aylikKart.open;
        if (aylikKart.open) aylikCiz().catch((err) => UI.toast(err.message, 'error'));
      });
      if (view.aylikAcik) aylikCiz().catch((err) => UI.toast(err.message, 'error'));
      // Paket 19 hafızası: şubenin öğrenilmiş eşleşmeleri, Unut ve geçmişten geri alma (kart açılınca yüklenir)
      const hafizaKart = container.querySelector('#fa-hafiza-kart');
      hafizaKart.addEventListener('toggle', () => {
        if (hafizaKart.open) tabloModulu().then((FT) => FT.hafizaCiz(container.querySelector('#fa-hafiza'))).catch((err) => UI.toast(err.message, 'error'));
      });
      container.querySelector('#fa-coklu').addEventListener('click', () => {
        view.sekme = 'kuyruk';
        view.render(view.kok || container);
      });
      container.querySelector('#fa-ay-sonu-btn')?.addEventListener('click', () => {
        view.sekme = 'raporlar';
        view.render(view.kok || container);
      });

      // Satın alma kontrol paneli (4 öncelikli kart + açılabilir 8 gösterge): ortak veri sözleşmesiyle asenkron yüklenir
      const panelAlan = container.querySelector('#fa-panel-alan');
      if (panelAlan && typeof panelModulu === 'function') {
        panelModulu().then(async (FP) => {
          if (!panelAlan.isConnected || container.querySelector('#fa-panel-alan') !== panelAlan) return;
          FP.panelIskeletCiz(panelAlan);
          const bugunStr = bugun();
          const ay = FP.ayAraligi(bugunStr);
          const admin = view.kullanici?.rol === 'admin';
          const [raporYanit, ayOzet, bugunOzet, vade] = await SayfaIsleri.baglantisiz(() => Promise.all([
            admin ? Api.get('/api/aylik-rapor/alis?suzgec=bu_ay').catch(() => null) : Promise.resolve(null),
            Api.get(`/api/faturalar/ozet?bas=${ay.bas}&bit=${ay.bit}`).catch(() => null),
            Api.get(`/api/faturalar/ozet?bas=${bugunStr}&bit=${bugunStr}`).catch(() => null),
            admin
              ? Promise.resolve(null)
              : Promise.all([
                Api.get('/api/tedarikciler/vadeler/liste?aralik=30').catch(() => null),
                Api.get('/api/tedarikciler/vadeler/liste?aralik=gecikmis').catch(() => null)
              ]).then(([v30, vGec]) => ({ toplamlar: v30?.toplamlar || [], gecikmisToplamlar: vGec?.toplamlar || [] }))
          ]));
          if (!panelAlan.isConnected || container.querySelector('#fa-panel-alan') !== panelAlan) return;
          const panelVerisi = FP.kartlariKur({
            rapor: raporYanit?.rapor || null,
            ayOzet,
            bugunOzet,
            vade,
            bugun: bugunStr,
            admin
          });
          FP.panelCiz(panelAlan, panelVerisi, {
            acik: Boolean(view.panelDigerAcik),
            onToggle: (acik) => { view.panelDigerAcik = acik; },
            onKartTikla: (kart) => {
              const sonraki = FP.kartHedefiUygula(kart.hedef, view.filtre);
              view.filtre = sonraki.filtre;
              view.sekme = sonraki.sekme;
              if (sonraki.vadeAralik) view.vadeAralik = sonraki.vadeAralik;
              view.raporBolum = sonraki.bolum || null;
              view.render(view.kok || container);
            }
          });
        }).catch(() => { /* panel yüklenemezse fatura listesi çalışmaya devam eder */ });
      }

    }
    const yenile = () => listeCiz(container, view, [null]).catch((e) => UI.toast(e.message, 'error'));
    // Onay bekleyenler dönemden bağımsız listelenir; başka duruma geçince önceki dönem geri gelir
    const durumSec = (k) => {
      if (k === 'onay_bekleyen') {
        view.oncekiDonem = [f.bas, f.bit];
        f.bas = f.bit = '';
      } else if (f.durum === 'onay_bekleyen' && view.oncekiDonem) {
        [f.bas, f.bit] = view.oncekiDonem;
        view.oncekiDonem = null;
      }
      f.durum = k;
    };
    const suzgeciTemizle = () => {
      durumSec('');
      Object.assign(f, { tip: '', tedarikci: '', odeme_sekli: '', odeme_durumu: '', q: '' });
      const alan = container.querySelector('#fa-q');
      if (alan) alan.value = '';
      return yenile();
    };
    container.querySelectorAll('[data-fa-temizle]').forEach((b) => b.addEventListener('click', () => suzgeciTemizle().then(() => container.querySelector('#fa-q')?.focus())));
    container.querySelector('[data-fa-bekleyenler]')?.addEventListener('click', () => {
      durumSec('onay_bekleyen');
      yenile().then(() => container.querySelector('[data-fa-durum="onay_bekleyen"]')?.focus());
    });
    if (ilkCizim) {
      // Yazılmış süzgeç sayfayla saklanır ama fatura bağlantılarını engellemez
      container.querySelectorAll('.fa-liste-filtre :is(input, select), #fa-otomatik-stok').forEach((el) => { el.dataset.suzgec = ''; });
      // Arama metni yalnız bu ziyarette kalır: sayfa saklanıp geri gelirse de boş başlar
      view.kok?.addEventListener?.('eczam:sayfa-gosterildi', () => {
        const alan = container.querySelector('#fa-q');
        if (!alan || !view.filtre?.q) return;
        alan.value = view.filtre.q = '';
        yenile();
      });
      for (const dugme of container.querySelectorAll('[data-fa-dosya]')) {
        dugme.addEventListener('click', () => container.querySelector(`#${dugme.dataset.faDosya}`).click());
      }
      container.querySelectorAll('[data-fa-durum]').forEach((dugme) =>
        dugme.addEventListener('click', () => {
          if ((f.durum || '') === dugme.dataset.faDurum) return;
          durumSec(dugme.dataset.faDurum);
          yenile().then(() => container.querySelector(`[data-fa-durum="${f.durum}"]`)?.focus());
        })
      );
      container.querySelectorAll('[data-fa-odeme]').forEach((dugme) =>
        dugme.addEventListener('click', () => {
          const k = dugme.dataset.faOdeme;
          f.odeme_durumu = f.odeme_durumu === k ? '' : k;
          yenile().then(() => container.querySelector(`[data-fa-odeme="${k}"]`)?.focus());
        })
      );
    }
    const sayfayaGit = (hedef, odakId) => {
      listeCiz(container, view, hedef).then(() => {
        const dugme = container.querySelector(odakId);
        if (dugme && !dugme.disabled) dugme.focus();
        else container.querySelector('tr[data-id]')?.focus();
      }).catch((e) => UI.toast(e.message, 'error'));
    };
    container.querySelector('#fa-liste-onceki')?.addEventListener('click', () => sayfayaGit(imlecler.slice(0, -1), '#fa-liste-onceki'));
    container.querySelector('#fa-liste-sonraki')?.addEventListener('click', () => sayfayaGit([...imlecler, sonrakiImlec], '#fa-liste-sonraki'));
    if (ilkCizim) {
      const suzgecAc = (acik) => {
        view.suzgecAcik = acik;
        container.querySelector('#fa-suzgec').hidden = !acik;
        container.querySelector('#fa-suzgec-ac').setAttribute('aria-expanded', String(acik));
      };
      container.querySelector('#fa-sec')?.addEventListener('click', (e) => {
        view.secimAcik = !view.secimAcik;
        e.currentTarget.setAttribute('aria-pressed', String(view.secimAcik));
        container.querySelector('.fa-calisma-alani').dataset.secim = view.secimAcik ? '1' : '';
      });
      container.querySelector('#fa-suzgec-ac').addEventListener('click', () => suzgecAc(!view.suzgecAcik));
      container.querySelector('#fa-suzgec-temizle').addEventListener('click', suzgeciTemizle);
      container.querySelector('#fa-donem').addEventListener('change', (e) => {
        if (e.target.value === 'ozel') {
          suzgecAc(true);
          container.querySelector('#fa-bas').focus();
          return;
        }
        [f.bas, f.bit] = donemAraligi(e.target.value);
        yenile();
      });
      container.querySelector('#fa-tarihsiz')?.addEventListener('click', () => {
        f.bas = '';
        f.bit = '';
        yenile();
      });
      container.querySelector('#fa-depodan').addEventListener('click', () =>
        depodanFaturaAc(container, view, yenile).catch((e) => UI.toast(e.message, 'error')));
      for (const [id, alan] of [['#fa-bas', 'bas'], ['#fa-bit', 'bit'], ['#fa-durum', 'durum'], ['#fa-tip', 'tip'], ['#fa-tedarikci', 'tedarikci'], ['#fa-odeme-sekli', 'odeme_sekli'], ['#fa-sirala', 'sirala'], ['#fa-yon', 'yon']])
        container.querySelector(id).addEventListener('change', (e) => {
          if (alan === 'durum') durumSec(e.target.value);
          else f[alan] = e.target.value;
          yenile();
        });
    }
    container.querySelectorAll('[data-sirala]').forEach((b) =>
      b.addEventListener('click', () => {
        if (f.sirala === b.dataset.sirala) f.yon = f.yon === 'artan' ? 'azalan' : 'artan';
        else Object.assign(f, { sirala: b.dataset.sirala, yon: ['tedarikci', 'fatura_no', 'durum'].includes(b.dataset.sirala) ? 'artan' : 'azalan' });
        yenile().then(() => container.querySelector(`[data-sirala="${f.sirala}"]`)?.focus());
      })
    );
    if (ilkCizim) {
      let gecikme;
      container.querySelector('#fa-q').addEventListener('input', (e) => {
        gorunum.sonAramaDegisikligi = Date.now();
        f.q = e.target.value.trim();
        clearTimeout(gecikme);
        gecikme = setTimeout(() => {
          if (container.isConnected) SayfaIsleri.istek(view.kok, yenile);
        }, 350);
      });
    }
    const gorucuListesi = resimli.map((x) => ({ id: x.id, baslik: `${x.tedarikci_ad || 'Fatura'}${x.fatura_no ? ' · ' + x.fatura_no : ''}`, sayfa_sayisi: x.sayfa_sayisi, olusturma: x.olusturma }));
    container.querySelectorAll('[data-gor]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        goruntuleyiciAc(view.kok || container, gorucuListesi, gorucuListesi.findIndex((x) => x.id === Number(b.dataset.gor)));
      })
    );
    container.querySelectorAll('[data-fatura-sil]').forEach((b) => b.addEventListener('click', UI.kilitli(async (e) => {
      e.stopPropagation(); // satır tıklaması yan paneli açmasın
      const x = liste.find((s) => s.id === Number(b.dataset.faturaSil));
      if (!(await UI.confirmSil(WebDil.t('{ad} silinsin mi? Fotoğrafları da silinir, geri alınamaz.', { ad: silmeAdi(x) })))) return;
      try {
        await Api.del(`/api/faturalar/${x.id}`, { revizyon: x.revizyon });
        UI.toast(WebDil.t('Fatura silindi'));
      } catch (err) {
        UI.toast(err.message, 'error');
      }
      if (container.isConnected && !view.acik) await listeCiz(container, view);
    })));
    if (typeof FaturaTopluOnay !== 'undefined') FaturaTopluOnay.bagla({
      view, liste, anahtar: listeSorgu.toString(), kart: container.querySelector('#fa-liste-kart'),
      faturayiAc: (id) => {
        view.donusFaturaId = id;
        view.acik = id;
        view.render(view.kok || container);
      },
      yenile: () => {
        if (container.querySelector('#fa-liste-kart') && !view.acik) listeCiz(container, view).catch((e) => UI.toast(e.message, 'error'));
      }
    });
    const notuBagla = (kok) => globalThis.TedarikciSecimi?.stokNotuBagla(kok, (id) => liste.find((x) => x.id === id)?.revizyon,
      () => listeCiz(container, view));
    notuBagla(container.querySelector('#fa-liste-kart'));
    // "Stoğa alınmadı" nedenleri ağır hesaplanır: liste beklemez, gelince yalnız değişen satırın notu yenilenir
    const nedenSorulacak = liste.filter((x) => !x.mal_kabul_id && !x.iptal_tarihi && ['bekliyor', 'kontrol', 'okundu', 'onaylandi'].includes(x.durum));
    if (nedenSorulacak.length) Promise.resolve(Api.get('/api/faturalar/stok-nedenleri?idler=' + nedenSorulacak.map((x) => x.id).join(','))).then((nedenler) => {
      if (!container.isConnected || listeIstekleri.get(container) !== istek) return;
      const eski = view.stokNedenleri || {};
      view.stokNedenleri = nedenler;
      for (const x of liste) {
        if (JSON.stringify(eski[x.id]) === JSON.stringify(nedenler[x.id])) continue;
        const hucre = container.querySelector(`#fa-liste-kart tr[data-id="${Number(x.id)}"] .fa-durum-hucre`);
        if (!hucre) continue;
        hucre.querySelector('[data-stok-notu]')?.remove();
        hucre.insertAdjacentHTML('beforeend', globalThis.TedarikciSecimi?.stokNotu({ ...x, ...nedenler[x.id] }, stokYetkisi(view), { kisa: true }) || '');
        notuBagla(hucre);
      }
    }).catch(() => {}); // neden gelmezse liste yine kullanılır; ayrıntı ekranı nedeni kendisi yazar
    const detay = container.querySelector('#fa-secili-detay');
    const satirlar = [...container.querySelectorAll('#fa-liste-kart tr[data-id]')];
    let gosterilenId = null;
    // Yan panel satıra basınca açılır; Esc, "Kapat" ve tarayıcının geri düğmesi kapatır, odak satıra döner
    gorunum.panelKapat = () => {
      const satir = container.querySelector(`#fa-liste-kart tr[data-id="${view.seciliFaturaId}"]`);
      gorunum.detayIstegi = null;
      view.panelAcik = false;
      view.seciliFaturaId = null;
      gosterilenId = null;
      const panel = container.querySelector('#fa-secili-detay');
      if (!panel) return;
      panel.hidden = true;
      satir?.classList.remove('fa-liste-secili');
      satir?.querySelector('.fa-fatura-sec').setAttribute('aria-pressed', 'false');
      satir?.querySelector('.fa-fatura-sec').focus();
    };
    const sec = async (satir, basildi = false) => {
      const id = Number(satir.dataset.id);
      if (basildi && !view.panelAcik) {
        view.panelAcik = true;
        history.pushState({ faPanel: 1 }, '');
      }
      detay.hidden = false;
      if (gosterilenId === id) return;
      gosterilenId = id;
      const detayIstegi = {};
      gorunum.detayIstegi = detayIstegi;
      view.seciliFaturaId = id;
      for (const tr of satirlar) {
        tr.classList.toggle('fa-liste-secili', tr === satir);
        tr.querySelector('.fa-fatura-sec').setAttribute('aria-pressed', String(tr === satir));
      }
      detay.setAttribute('aria-busy', 'true');
      detay.innerHTML = '<p class="fa-detay-bos form-ipucu" role="status">Fatura detayları yükleniyor…</p>';
      try {
        const fatura = await SayfaIsleri.baglantisiz(() => Api.get(`/api/faturalar/${id}`));
        if (!detay.isConnected || gorunum.detayIstegi !== detayIstegi) return;
        detay.innerHTML = '<button type="button" class="secondary" id="fa-panel-kapat">Kapat</button>' + faturaOnizlemeHtml(fatura);
        detay.querySelector('#fa-panel-kapat').addEventListener('click', panelKapatIste);
        detay.querySelector('#fa-onizleme-stok')?.addEventListener('click', () => malKabuleGit(id));
        window.TedarikciSecimi?.stokNotuBagla(detay, () => fatura.revizyon, () => {
          gosterilenId = null;
          return listeCiz(container, view);
        });
        view.seciliDurum = fatura.durum;
        const ac = () => {
          view.donusFaturaId = id;
          view.acik = id;
          return view.render(view.kok || container);
        };
        detay.querySelector('#fa-onizleme-ac').addEventListener('click', ac);
        // Okuma faturanın kendi ekranında sürer: onay sorusu, ilerleme ve sonuç oradaki düğmeyle aynıdır
        detay.querySelectorAll('[data-onizleme-oku]').forEach((b) => b.addEventListener('click', async () => {
          await ac();
          if (view.acik === id) (view.kok || container).querySelector(b.dataset.onizlemeOku)?.click();
        }));
      } catch {
        if (!detay.isConnected || gorunum.detayIstegi !== detayIstegi) return;
        gosterilenId = null;
        detay.innerHTML = '<p class="fa-detay-bos form-ipucu" role="status">Fatura detayları yüklenemedi. Yeniden denemek için faturayı seçin.</p>';
      } finally {
        if (gorunum.detayIstegi === detayIstegi) detay.removeAttribute('aria-busy');
      }
    };
    // İlk tıkta açılan yan panel satırın üstüne gelebilir: çift tıkın ikincisi panele düşse de fatura açılır
    let sonTik = 0;
    detay.ondblclick = () => {
      if (Date.now() - sonTik > 700 || !view.seciliFaturaId) return;
      view.donusFaturaId = view.seciliFaturaId;
      view.acik = view.donusFaturaId;
      view.render(view.kok || container);
    };
    for (const satir of satirlar) {
      satir.addEventListener('click', () => {
        if (!view.panelAcik) sonTik = Date.now();
        sec(satir, true);
      });
      // Çift tık ya da Enter faturayı doğrudan açar; tek tık ve boşluk yandaki özeti gösterir
      const ac = (e) => {
        if (e.target.closest('a, input, [data-gor], [data-stok-tedarikci]') || (e.type === 'keydown' && (e.key !== 'Enter' || e.repeat))) return;
        e.preventDefault();
        view.donusFaturaId = Number(satir.dataset.id);
        view.acik = view.donusFaturaId;
        view.render(view.kok || container);
      };
      satir.addEventListener('dblclick', ac);
      satir.addEventListener('keydown', ac);
    }
    const secili = satirlar.find((tr) => Number(tr.dataset.id) === (view.donusFaturaId || view.seciliFaturaId)) || satirlar[0];
    if (otomatik) {
      // Otomatik yenileme seçili ayrıntıyı da yeniden çizmez.
      if (secili && Number(secili.dataset.id) === view.seciliFaturaId) {
        gosterilenId = view.seciliFaturaId;
        secili.classList.add('fa-liste-secili');
        secili.querySelector('.fa-fatura-sec').setAttribute('aria-pressed', 'true');
        // Önizlemesi "okunuyor" kalan faturanın okuması bitti: sonuç gösterilir
        if (view.seciliDurum === 'okunuyor' && liste.find((x) => x.id === gosterilenId)?.durum !== 'okunuyor') {
          gosterilenId = null;
          sec(secili);
        }
      }
    } else if (secili && view.panelAcik) sec(secili);
    else {
      gorunum.detayIstegi = null;
      if (!view.panelAcik) detay.hidden = true;
      view.seciliFaturaId = null;
      detay.innerHTML = '<p class="fa-detay-bos form-ipucu">Görüntülenecek fatura yok.</p>';
    }
    if (!otomatik && view.donusFaturaId) {
      const hedefSatir = container.querySelector(`tr[data-id="${view.donusFaturaId}"]`);
      view.donusFaturaId = null;
      if (hedefSatir) hedefSatir.focus();
    }
    const kok = view.kok || container;
    const mevcutuAc = (id) => {
      view.acik = id;
      view.render(kok).catch((e) => UI.toast(e.message, 'error'));
    };
    async function fotoGonder(dosyalar, is, kilidiAc, secim) {
      const goster = (metin, oran) => {
        is.metin = metin;
        is.oran = oran;
        fotoYuklemeDurumunuYansit(kok);
      };
      try {
        // Kameradan gelen sayfalar hazırdır: { hazir: true, gorsel, ozgun, ad, duzenleme }
        const secilen = dosyalar.filter((d) => d.hazir || /^image\//.test(d.type) || d.type === 'application/pdf' || /\.pdf$/i.test(d.name));
        if (!secilen.length) {
          UI.toast('Yalnızca fotoğraf (JPEG, PNG, WebP) ya da PDF gönderilebilir. e-Fatura için "e-Fatura XML" düğmesini kullanın.', 'error');
          return;
        }
        const sayfalar = [];
        // Özgün PDF'ler değiştirilmeden sunucuda saklanır ve metin katmanı orada okunur (en çok 3 dosya, toplam 10 MB)
        const ozgunler = [];
        let ozgunBoyut = 0;
        let ozgunDisarida = 0;
        let ozgunFoto = 0;
        let ozgunFotoDisarida = 0;
        const kaliteNotlari = [];
        // İlk geçerli e-Fatura karekodu (sayfa başına bir kez aranır, bulununca durulur)
        let karekod = null;
        const kd = {};
        const karekodDene = async (...kaynaklar) => {
          if (karekod) return;
          goster('Fatura karekodu aranıyor…', null);
          karekod = await karekodAra(kaynaklar, kd);
        };
        for (const d of secilen) {
          const kalan = 6 - sayfalar.length;
          if (kalan <= 0) {
            throw new Error('En fazla 6 sayfa görüntüsü yüklenebilir. Sayfa sınırı aşıldığı için fatura gönderilmedi; hiçbir sayfa atlanmadı.');
          }
          if (d.hazir) {
            sayfalar.push(d.gorsel);
            await karekodDene(d.gorsel, d.ozgun);
            // Kırpılan/döndürülen sayfanın kameradan gelen özgün karesi değiştirilmeden ayrıca saklanır
            if (d.duzenleme && d.ozgun) {
              if (ozgunler.length < 3 && ozgunBoyut + d.ozgun.size <= 10 * 1024 * 1024) {
                ozgunler.push({ ad: d.ad, veri: await base64Oku(d.ozgun) });
                ozgunBoyut += d.ozgun.size;
                ozgunFoto++;
              } else ozgunFotoDisarida++;
            }
          } else if (/^image\//.test(d.type)) {
            goster(`Fotoğraf hazırlanıyor: ${d.name}`, null);
            let gorsel;
            try {
              gorsel = await kucult(d);
            } catch (e) {
              if (/\.hei[cf]$/i.test(d.name) || /hei[cf]/i.test(d.type)) throw new Error('Bu tarayıcı HEIC/HEIF fotoğrafı açamıyor. Fotoğrafı JPEG olarak kaydedip yükleyin.', { cause: e });
              throw e;
            }
            sayfalar.push(gorsel);
            // Küçültülmemiş özgün fotoğrafta aranır: telefon fotoğrafında karekod küçüktür
            await karekodDene(d);
            const notlar = await kaliteMesajlari(gorsel);
            if (notlar.length) kaliteNotlari.push(`Sayfa ${sayfalar.length}: ${notlar.join(' ')}`);
          } else {
            goster(`PDF sayfaları hazırlanıyor: ${d.name}`, null);
            const p = await pdfSayfalari(d, kalan, (tuval) => karekodDene(tuval));
            sayfalar.push(...p.sayfalar);
            if (ozgunler.length < 3 && ozgunBoyut + d.size <= 10 * 1024 * 1024) {
              ozgunler.push({ ad: d.name, veri: await base64Oku(d) });
              ozgunBoyut += d.size;
            } else {
              ozgunDisarida++;
            }
          }
        }
        if (ozgunDisarida) UI.toast(`${ozgunDisarida} PDF özgün dosya olarak saklanamadı (en çok 3 dosya, toplam 10 MB); yalnız sayfa görüntüleri gönderildi.`, 'error');
        if (ozgunFoto) UI.toast(`${ozgunFoto} düzenlenmiş sayfanın özgün kamera karesi ayrıca saklanıyor; okuma düzenlenmiş sayfadan yapılır.`);
        if (ozgunFotoDisarida) UI.toast(`${ozgunFotoDisarida} düzenlenmiş sayfanın özgün karesi saklanamadı (en çok 3 dosya, toplam 10 MB); yalnız düzenlenmiş görüntü gönderildi.`, 'error');
        if (kaliteNotlari.length) UI.toast(`Görüntü kalitesi: ${kaliteNotlari.join(' · ')} Okuma sonucunu kontrol edin ya da daha net bir fotoğraf yükleyin.`);
        if (!karekod && kd.qrBenzeri) UI.toast(KAREKOD_OKUNAMADI);
        goster(`Gönderiliyor (${sayfalar.length} sayfa)… %0`, 0);
        const govde = ozgunler.length ? { sayfalar, ozgun_belgeler: ozgunler } : { sayfalar };
        if (view.stokSec === true) govde.otomatik_stok = true;
        // Telefon yolundaki gibi: karekod metni gider, sunucu doğrulayıp başlık ve toplamları ondan doldurur
        if (karekod) govde.qr = karekod;
        // Belge bazında dış aktarım onayı: kutu yalnız bu yükleme için geçerlidir, gönderimden sonra temizlenir
        const disOnay = ustOge(kok, '#fa-dis-okuma');
        if (disOnay?.checked) govde.dis_aktarim_onayi = true;
        if (disOnay) disOnay.checked = false;
        const r = await ilerlemeliGonder(`/api/faturalar${secim}`, govde, (o) => goster(`Gönderiliyor (${sayfalar.length} sayfa)… %${Math.round(o * 100)}`, o));
        listeYenilemesiniIste(kok, view);
        if (r.sunucuda_okunuyor) UI.toast('Fatura bilgisayarda yerel OCR ile okunuyor; yapay zekâya gönderilmedi.');
        else if (r.dis_aktarim_onayi_gerekli) UI.toast('Belge yapay zekâya gönderilmedi; yerel OCR ile okuyabilir ya da onay vererek yapay zekâyla okutabilirsiniz.');
        if (!stokBildir(r) && r.okuma_yolu === 'pdf_metin') UI.toast('PDF metin katmanından okundu; satırları kontrol edin.', 'success');
        else if (r.okuma_yolu === 'ocr' && r.durum !== 'okunuyor') UI.toast('PDF’te kullanılabilir metin katmanı yok; fatura OCR ile okunmalı.');
        view.acik = r.id;
        if (r.durum === 'okunuyor') {
          kilidiAc();
          return await ocrSonucunuBekle(kok, view, r.id);
        }
        await view.render(kok);
      } catch (err) {
        if (await mukerrerGoster(kok, err, mevcutuAc, () => gonder(dosyalar, '?ayri_belge=1'))) return false;
        let mesaj = err.message;
        if (err.name === 'PasswordException') mesaj = 'PDF parola korumalı. Parolasız bir kopya seçin.';
        else if (/PDF|Invalid/i.test(err.name + err.message) && !/gönderil|Sunucu/.test(err.message)) mesaj = 'PDF açılamadı (dosya bozuk olabilir).';
        UI.toast(mesaj, 'error');
        return false;
      } finally {
        kilidiAc();
      }
    }
    const gonder = (dosyalar, secim = '') => {
      const secilecek = [...(dosyalar || [])];
      if (!secilecek.length || aktifFotoYukleme) return;
      const is = { kok, metin: '', oran: null };
      kok.querySelector('#fa-mukerrer')?.remove();
      aktifFotoYukleme = is;
      fotoYuklemeDurumunuYansit(kok);
      const kilidiAc = () => {
        if (aktifFotoYukleme !== is) return;
        aktifFotoYukleme = null;
        const girdi = kok.querySelector('#fa-foto');
        if (girdi) girdi.value = '';
        fotoYuklemeDurumunuYansit(kok);
      };
      try {
        return SayfaIsleri.izle(kok, () => fotoGonder(secilecek, is, kilidiAc, secim));
      } catch (err) {
        kilidiAc();
        throw err;
      }
    };
    // Seçilen fotoğraf gönderilmeden önce ölçülür (bulanık / küçük); yalnız PDF seçildiyse doğrudan gider
    const netlikliGonder = async (dosyalar) => {
      const secilecek = [...(dosyalar || [])];
      if (!secilecek.some((d) => /^image\//.test(d.type))) return gonder(secilecek);
      if (netlikBakiliyor || aktifFotoYukleme) return;
      netlikBakiliyor = true;
      let devam;
      try {
        devam = await taramaModulu().then((FT) => FT.yuklemeOnayi(secilecek, UI.onay)).catch(() => true);
      } finally {
        netlikBakiliyor = false;
      }
      const girdi = kok.querySelector('#fa-foto');
      if (!girdi) return; // ölçüm sürerken başka ekrana geçildi
      return devam ? gonder(secilecek) : girdi.click();
    };
    if (ilkCizim) {
      fotoYuklemeDurumunuYansit(kok);
      // Bilgisayar kamerası: canlı yönlendirme, çok sayfa, önizleme, kırpma/döndürme; sayfalar aynı yükleme yolundan gider.
      // Kamera yoksa ya da izin verilmezse "Fotoğraf / PDF yükle" yolu aynen sürer.
      container.querySelector('#fa-kamera').addEventListener('click', async (e) => {
        if (aktifFotoYukleme) return;
        const dugme = e.currentTarget;
        dugme.disabled = true;
        let FT = null;
        try {
          FT = await taramaModulu();
          if (!FT.yetenekler().canliKamera) throw Object.assign(new Error(), { name: 'NotFoundError' });
          const cekilen = await FT.kameraOturumu({ enFazla: 6, baslik: 'Fatura sayfası çek' });
          if (cekilen.length) await gonder(cekilen.map((s) => ({ hazir: true, ...s })));
        } catch (err) {
          UI.toast(FT && err?.name && err.name !== 'Error' ? FT.kameraHataMesaji(err) : err?.message || 'Kamera açılamadı', 'error');
        } finally {
          if (dugme.isConnected) dugme.disabled = false;
        }
      });
      container.querySelector('#fa-otomatik-stok').addEventListener('change', (e) => {
        view.stokSec = e.target.checked;
        secimYaz(OTOMATIK_STOK_ANAHTAR, view.stokSec);
      });
      container.querySelector('#fa-foto').addEventListener('change', (e) => {
        const dosyalar = [...(e.target.files || [])];
        e.target.value = '';
        if (!dosyalar.length) return;
        netlikliGonder(dosyalar);
      });
      container.querySelector('#fa-elle').addEventListener('click', () => {
        // Kayıt ilk "Kaydet"te açılır: vazgeçilen boş fatura listede kalmaz
        view.acik = YENI_ELLE;
        view.elleBasla = true;
        view.render(view.kok || container).catch((e) => UI.toast(e.message, 'error'));
      });
      container.querySelector('#fa-xml').addEventListener('change', async (e) => {
        const dosya = e.target.files[0];
        e.target.value = ''; // aynı dosya yeniden seçilebilsin
        if (dosya) await xmlGonder(dosya);
      });
      const xmlGonder = async (dosya, secim = '') => {
        kok.querySelector('#fa-mukerrer')?.remove();
        try {
          const headers = { 'Content-Type': 'application/octet-stream' };
          if (ustOge(kok, '#fa-otomatik-stok').checked) headers['X-Eczam-Otomatik-Stok'] = '1';
          const res = await fetch(`/api/faturalar/xml${secim}`, { method: 'POST', credentials: 'same-origin', headers, body: dosya });
          const d = await res.json();
          if (!res.ok) throw yuklemeHatasi(res.status, d);
          listeYenilemesiniIste(kok, view);
          if (!stokBildir(d)) UI.toast('e-Fatura eklendi', 'success');
          view.acik = d.id;
          view.render(view.kok || container);
        } catch (err) {
          if (!(await mukerrerGoster(kok, err, mevcutuAc, () => xmlGonder(dosya, '?ayri_belge=1')))) UI.toast(err.message, 'error');
        }
      };
    }
    if (ilkCizim) view.ustEylem = SayfaIsleri.ustEylem?.(view.kok || container, container);
    // Sonuç kartı her çizimde yenidir; sürükle-bırak da güncel karta bağlanır.
    const birakma = container.querySelector('#fa-liste-kart');
    birakma.addEventListener('dragover', (e) => {
      if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
      e.preventDefault();
      if (!aktifFotoYukleme) birakma.classList.add('fa-birak');
    });
    birakma.addEventListener('dragleave', (e) => {
      if (!birakma.contains(e.relatedTarget)) birakma.classList.remove('fa-birak');
    });
    birakma.addEventListener('drop', (e) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      birakma.classList.remove('fa-birak');
      netlikliGonder(e.dataTransfer.files);
    });
    const okunuyor = o.okunuyor || liste.some((x) => x.durum === 'okunuyor');
    if (o.imza) yeniKayitIzle(container, view, o.imza, okunuyor && !(o.okunuyor <= izlenenFaturalar.size) ? 3000 : 10000);
    else if (okunuyor) yoklamayiKur(container, gorunum.yenile);
  }

  // Dönem seçimi yalnız başlangıç/bitiş tarihlerini doldurur; elle girilen aralık "Özel tarih" görünür
  const DONEMLER = [['bu_ay', 'Bu ay'], ['gecen_ay', 'Geçen ay'], ['son_90', 'Son 90 gün'], ['bu_yil', 'Bu yıl'], ['tum', 'Tüm tarihler'], ['ozel', 'Özel tarih…']];
  function donemAraligi(k) {
    if (k === 'tum') return ['', ''];
    const son = bugun();
    const gunEkle = (tarih, n) => new Date(Date.parse(`${tarih}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
    if (k === 'bu_ay') return [ayBasi(), son];
    if (k === 'bu_yil') return [son.slice(0, 4) + '-01-01', son];
    if (k === 'son_90') return [gunEkle(son, -89), son];
    const oncekiSon = gunEkle(ayBasi(), -1);
    return [oncekiSon.slice(0, 8) + '01', oncekiSon];
  }
  function donemBul(f) {
    if (!f.bas && !f.bit) return 'tum';
    return ['bu_ay', 'gecen_ay', 'son_90', 'bu_yil'].find((k) => donemAraligi(k).join() === `${f.bas || ''},${f.bit || ''}`) || 'ozel';
  }
  // Kapalı panelde kalan etkin seçimler; çiplerde zaten görünen durum sayılmaz
  const suzgecSayisi = (f) => [f.tip, f.tedarikci, f.odeme_sekli, f.odeme_durumu, f.durum && !DURUM_CIPLERI.some(([k]) => k === f.durum)].filter(Boolean).length;
  // Listenin üstünde yazan etkin arama ve süzgeçler
  const suzgecOzeti = (f) => [
    f.q && `arama “${f.q}”`,
    f.durum && DURUM_SECENEK.find(([k]) => k === f.durum)?.[1],
    f.tip && TIP_SECENEK.find(([k]) => k === f.tip)?.[1],
    f.tedarikci,
    f.odeme_sekli && ODEME_SEKLI[f.odeme_sekli]?.[1],
    f.odeme_durumu && ODEME_HIZLI.find(([k]) => k === f.odeme_durumu)?.[1]
  ].filter(Boolean);

  // Belgede tarih yoksa yükleme günü fatura tarihi gibi gösterilmez
  function listeTarihi(x) {
    if (x.tarih) return UI.tarih(x.tarih);
    return ['okundu', 'kontrol', 'onaylandi'].includes(x.durum) ? WebDil.t('tarih okunamadı') : WebDil.t('yüklendi {gun}', { gun: UI.tarih(yuklemeGunu(x)) });
  }

  const KOLON = [
    ['urun_adi', 'Ürün', 'text', '140px'],
    ['barkod', 'Barkod', 'text', '114px'],
    ['miktar', 'Miktar', 'sayi', '42px', '2'],
    ['mf', 'MF', 'sayi', '30px', '2'],
    ['birim', 'Birim', 'text', '46px'],
    ['birim_fiyat', 'Birim fiyat', 'sayi', '66px', '6', 'data-para'],
    ['iskonto_orani', 'İsk. %', 'sayi', '40px', '4', 'data-kesin'],
    ['kdv_orani', 'KDV %', 'sayi', '38px', '2'],
    ['kdv_tutari', 'KDV', 'sayi', '62px', '2', 'data-para'],
    ['tutar', 'Tutar', 'sayi', '74px', '2', 'data-para'],
    ['psf', 'PSF', 'sayi', '60px', '2', 'data-para']
  ];
  // Katalogdaki alis fiyatina gore degisim (MF dahil birim maliyet)
  const degisimRozeti = (k) =>
    k.alis_degisim === null || k.alis_degisim === undefined || Math.abs(k.alis_degisim) < 1
      ? ''
      : `<span class="badge ${k.alis_degisim >= 20 ? 'danger' : 'muted'}" title="Katalogdaki alış ${UI.tl(k.katalog_alis)} → bu faturada ${UI.tl(k.birim_maliyet)} (KDV ve MF dahil)">Alış ${k.alis_degisim > 0 ? '+' : '−'}%${Math.abs(k.alis_degisim).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}</span> `;
  const OTOMATIK = ['tutar', 'kdv_tutari'];
  // Sunucudaki kuruş yuvarlamasıyla aynı ondalık dönüşüm; alt kuruşlarda float sapmaz.
  const psfKurusu = (v) => {
    const metin = String(v).trim();
    if (metin.length > 80) return null;
    const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(metin);
    if (!m || !(m[2] || m[3]) || Math.abs(Number(m[4] || 0)) > 100) return null;
    const n = BigInt((m[2] || '') + (m[3] || ''));
    const kayma = Number(m[4] || 0) + 2 - (m[3] || '').length;
    const bolen = kayma < 0 ? 10n ** BigInt(-kayma) : 1n;
    const kurus = kayma < 0 ? (n + bolen / 2n) / bolen : n * 10n ** BigInt(kayma);
    return m[1] === '-' ? -kurus : kurus;
  };
  const koliMetni = (koli) => WebDil.t('1 {birim} = {n} kutu, önceki kayıttan', { birim: WebDil.t(koli.tur), n: koli.kutu_adedi.toLocaleString('tr-TR') });
  const koliNotu = (k) => (k.koli?.onceki_kayittan
    ? `<span class="form-ipucu" data-koli-notu title="${UI.esc(WebDil.t('Bu adet daha önce kaydedilen bir stok girişinden hatırlandı. Farklıysa stoğa almadan önce Mal Kabul ekranında düzeltin.'))}">${UI.esc(koliMetni(k.koli))}</span>`
    : '');
  const psfRozeti = (k) => {
    if (!k.ilac_id || k.psf == null || k.katalog_satis == null || k.maliyet?.para_birimi !== 'TRY') return '';
    const eski = psfKurusu(k.katalog_satis), yeni = psfKurusu(k.psf);
    if (eski === null || eski < 0n || yeni === null || yeni <= 0n || yeni > 1_000_000_000n) return '';
    const fark = yeni > eski ? yeni - eski : eski - yeni;
    if (fark <= 1n) return '';
    const yuzde = eski > 0n ? (Number((fark * 10000n + eski / 2n) / eski) / 100).toLocaleString('tr-TR') : null;
    return `<div class="fa-psf-uyari" role="status">PSF: katalogda ${UI.esc(UI.tl(Number(eski) / 100))} → faturada ${UI.esc(UI.tl(Number(yeni) / 100))}${yuzde === null ? '' : UI.esc(` (${yeni > eski ? '+' : '−'}%${yuzde})`)}${k.fatura_id ? ` <a href="#mal-kabul?psf=${UI.esc(k.fatura_id)}">Katalog fiyatını güncelle</a>` : ''}</div>`;
  };
  // Onceki faturadan (hafizadan) baglanan satirda baglanti sunucuda yeniden kurulur: kaydederken ilac_id gonderilmez
  const katalogRozeti = (k) =>
    !k.ilac_id ? ''
      : k.ilac_kaynak === 'hafiza'
        ? `<span class="badge muted fa-hafiza" title="Bu tedarikçinin önceki faturasında bu ürün elle bağlanmıştı; kendiliğinden bağlandı">Önceki faturadan</span>${k.sira ? ` <button type="button" class="secondary" data-unut="${k.sira}" title="Bu bağlantıyı kaldır ve bu tedarikçi için unut">Unut</button>` : ''}`
        : '<span class="badge ok" title="Katalogdaki ürüne bağlı (barkodla ya da elle)">Katalog</span>';
  // Satırın katalog bağı: bağlı ürünün adı faturadaki addan farklıysa yazar, "Değiştir" ile başka ürün seçilir.
  // Barkodla bağlanan satırda bağı barkod belirler (sunucu değiştirtmez), düğme çıkmaz.
  // secilenUrunler: seçilmiş ama henüz kaydedilmemiş ürünlerin adı; ekran yeniden çizilince de bilinsin.
  const secilenUrunler = new Map();
  const sadeAd = (v) => String(v ?? '').toLocaleLowerCase('tr-TR').replace(/[^0-9a-zçğıöşüâîû]+/g, ' ').trim();
  const baglantiHtml = (k, kilitli) => {
    if (!k.ilac_id) return kilitli ? '' : '<button type="button" class="fa-urun-sec" data-urun-sec title="Bu satırı katalogdaki bir ürüne bağla ya da yeni ürün aç">Ürün seç</button>';
    const barkodla = k.ilac_kaynak === 'barkod' || Boolean(k.barkod && secilenUrunler.get(Number(k.ilac_id))?.barkod === k.barkod);
    return `${katalogRozeti(k)}${k.katalog_ad && sadeAd(k.katalog_ad) !== sadeAd(k.urun_adi) ? `<span class="form-ipucu fa-bagli-urun" title="${UI.esc(k.katalog_ad)}"><span>Bağlı ürün:</span> <b>${UI.esc(k.katalog_ad)}</b></span>` : ''}${kilitli || barkodla ? '' : '<button type="button" class="secondary" data-urun-degistir title="Satırı katalogdaki başka bir ürüne bağla">Değiştir</button>'}`;
  };
  const BAYRAK_ETIKET = {
    tutar_uyusmaz: 'Tutar?',
    kdv_supheli: 'KDV?',
    miktar_eksik: 'Miktar?',
    mf_belirsiz: 'MF?',
    fiyat_eksik: 'Fiyat?',
    barkod_eksik: 'Barkod?',
    barkod_kontrol_hatali: 'Barkod hatalı',
    katalog_yok: 'Katalog?',
    fiyat_farki: 'Fiyat farkı',
    son_alis_fiyat_artisi: 'Son alış farkı',
    skt_gecmis: 'SKT geçmiş'
  };
  // Eşleşmeyen satırda uyarı rozeti yerine doğrudan "Ürün seç" düğmesi vardır
  const bayrakRozetleri = (k) =>
    (Array.isArray(k.uyari_bayraklari) ? k.uyari_bayraklari : [])
      .filter((b) => b.kod !== 'katalog_yok' && !(b.kod === 'fiyat_farki' && degisimRozeti(k)))
      .slice(0, 3)
      .map((b) => `<span class="badge ${b.seviye === 'dusuk' ? 'danger' : 'warn'} fa-bayrak" data-kod="${UI.esc(b.kod)}" title="${UI.esc(b.metin)}">${UI.esc(BAYRAK_ETIKET[b.kod] || 'Kontrol edin')}</span>`)
      .join('');
  // e-Fatura birim kodu ekranda adıyla görünür; dokunulmazsa kayda faturadaki kod gider
  const BIRIM_ADI = { NIU: 'ADET', C62: 'ADET', PCE: 'ADET', EA: 'ADET', BX: 'KUTU', CT: 'KOLİ' };
  const birimAdi = (v) => BIRIM_ADI[String(v || '').trim().toUpperCase()] || v;
  const kutuDegeri = (el) => (el?.dataset.ham && el.value === birimAdi(el.dataset.ham) ? el.dataset.ham : el?.value ?? '');
  const satirHtml = (k, kilitli = false) => {
    const guvenSinif = k.guven === 'dusuk' ? 'fa-satir-dusuk' : k.guven === 'orta' ? 'fa-satir-orta' : '';
    const partiBilgi = [k.parti_no && `Parti ${k.parti_no}`, k.skt && `SKT ${UI.tarih(k.skt)}`].filter(Boolean).join(' · ');
    const altBilgi = [
      `<span class="fa-bag-urun">${baglantiHtml(k, kilitli)}</span>`,
      bayrakRozetleri(k), degisimRozeti(k),
      partiBilgi ? `<span class="form-ipucu">${UI.esc(partiBilgi)}</span>` : '', koliNotu(k), psfRozeti(k)
    ].join('');
    // Okunamayan MF hücresinde "?" durur; sayı yazılınca kaybolur
    const mfSoru = (a) => a === 'mf' && k.mf_belirsiz;
    // Ürün adı kutuya sığmayınca kesilmez: kutunun üstündeki yazı satıra bölünür, kutuya girince düzenlenir
    const hucre = ([a, etiket, tur, gen, basamak, ek = '']) => `<td>${a === 'urun_adi' ? `<div class="fa-ad"><span class="fa-ad-yazi" aria-hidden="true">${UI.esc(k[a] || '')}</span>` : ''}<input data-a="${a}" aria-label="${etiket}${mfSoru(a) ? `, ${WebDil.t('belgede okunamadı')}` : ''}"${mfSoru(a) ? ' placeholder="?" data-mf-belirsiz' : ''} ${tur === 'sayi' ? `type="text" inputmode="decimal" ${a === 'iskonto_orani' ? '' : 'data-nokta'} step="any" data-sayi-alan="${basamak}" ${ek}` : 'type="text"'} value="${UI.esc(sayi(a === 'birim' ? birimAdi(k[a]) : k[a]))}" style="min-width:${gen}"${a === 'birim' && k[a] ? ` data-ham="${UI.esc(k[a])}"` : ''}${a === 'urun_adi' ? ` list="fa-urun-listesi" autocomplete="off" title="${UI.esc(k[a] || '')}"` : ''}${a === 'barkod' ? ' inputmode="numeric" title="Barkodu okutun ya da yazın: katalogdaki ürün ve son alış bilgisi dolar"' : ''}${OTOMATIK.includes(a) && sayi(k[a]) !== '' ? ' data-elle="belge"' : ''}${OTOMATIK.includes(a) ? ' placeholder="otomatik"' : ''} />${a === 'urun_adi' ? '</div>' : ''}${a === 'tutar' ? '<div class="fa-tutar-fark" hidden></div>' : ''}${a === 'urun_adi' && altBilgi.trim() ? `<div class="fa-bag">${altBilgi}</div>` : ''}</td>`;
    const islemler = kilitli ? '' : `<input type="checkbox" data-sec class="fa-satir-sec" aria-label="Satırı seç (toplu düzenleme ve kopyalama)" title="Toplu düzenleme ve kopyalama için seç" /> <details class="satir-menu islem-menu" data-kaydirirken-konumla><summary aria-label="Satır işlemleri" title="Satır işlemleri">⋯</summary><div class="satir-menu-liste">
        <button type="button" class="secondary" data-bol title="Miktar, MF, tutar ve KDV paylaştırılır">Satırı ikiye böl</button>
        <button type="button" class="secondary" data-birlestir title="Miktar, MF, tutar ve KDV toplanır">Üstteki satırla birleştir</button>
        <button type="button" class="secondary" data-sil>Satırı sil</button></div></details>`;
    // data-sira: alan kaynağı (Paket 18) kalem sırasıyla bağlanır; data-bagli: hafızadan bağlı satır da eşleşmiş sayılır
    return `<tr${window.SayiOku.iskontoFiyatta(k) ? ' data-net="1"' : ''} data-kalem-id="${Number(k.id) || ''}" data-sira="${Number(k.sira) || ''}" data-anahtar="${UI.esc(k._anahtar ?? (Number(k.id) || ''))}" data-bagli="${k.ilac_id ? '1' : ''}" data-ilac="${k.ilac_kaynak === 'hafiza' ? '' : Number(k.ilac_id) || ''}" data-parti="${UI.esc(k.parti_no || '')}" data-skt="${UI.esc(k.skt || '')}" data-guven="${UI.esc(k.guven || 'yuksek')}" class="${guvenSinif}">${KOLON.map(hucre).join('')}<td class="fa-satir-islem">${islemler}</td></tr>`;
  };

  // ---- Onaydan önce kontrol listesi ----
  // Bütün uyarılar tek listede, düz cümleyle durur; cümleye basınca ilgili satıra ya da alana gidilir.
  // Sorunlu her madde işaretlenmeden "Kaydet ve onayla" açılmaz (sunucu da denetler).
  const MADDE_ALANI = { toplam: 'toplam', mukerrer: 'fatura_no', benzer_fatura: 'fatura_no', vade: 'vade_tarihi' };
  function kontrolKartiHtml(maddeler, kilitli, { kurallar = [], uyarilar = [], kalemler = [], onayli = false, onaylandi = false } = {}) {
    const git = (metin, satir, alan) => satir || alan
      ? `<button type="button" class="fa-satira-git" data-satir="${Number(satir) || ''}" data-alan="${UI.esc(alan || '')}">${UI.esc(metin)}</button>`
      : `<span>${UI.esc(metin)}</span>`;
    const satirBul = (metin) => Number(/^(\d+)\. satır/.exec(metin)?.[1]) || null;
    const satisFiyati = (sira) => {
      const k = kalemler.find((x) => x.sira === sira);
      return k?.katalog_satis == null ? '' : ` · satış ${UI.tl(k.katalog_satis)}`;
    };
    const yazilan = new Set();
    // Aynı tutarları yazan okuma uyarısı ikinci kez yazılmaz; ne ile ne arasında fark olduğunu açıkça söylediği için o cümle kalır
    const tutarlar = (metin) => metin.match(/\d[\d.]*,\d{2}/g) || [];
    const okumaCumlesi = (d) => uyarilar.find((u) => /^Satırların /.test(u) && tutarlar(u).length > 1 && tutarlar(u).slice(0, 2).every((t) => tutarlar(d).includes(t)));
    const cumleler = (m) => {
      const liste = kurallar.filter((x) => x.madde === m.kod);
      return (m.detay || []).map((d) => {
        const cumle = okumaCumlesi(d) || d;
        yazilan.add(d).add(cumle);
        const kural = liste.find((x) => String(x.gerekce || '').startsWith(d));
        const satir = kural?.satir ?? satirBul(d);
        return `<li>${git(cumle + (m.kod === 'fiyat' ? satisFiyati(satir) : ''), satir, MADDE_ALANI[m.kod])}</li>`;
      }).join('');
    };
    const baglanacak = (m) => m.satirlar.map((s) => `<li>${git(`${s.sira}. satır: ${s.urun_adi}`, s.sira)}
        <div class="fa-oneriler">${s.oneriler.length ? '<span class="form-ipucu">Katalogdaki karşılığı:</span>' + s.oneriler.map((o) => `<button type="button" class="secondary" data-bagla="${s.sira}" data-ilac-id="${o.id}" title="Bu satırı katalogdaki ürüne bağla">${UI.esc(o.ad)}</button>`).join('') : ''}
          <button type="button" class="secondary" data-urun-sec="${s.sira}">${s.oneriler.length ? 'Başka ürün' : 'Ürün seç'}</button></div>${
      // Dozu, formu ya da ambalajı farklı adaylar tek tıkla bağlanmaz; neden farklı sayıldıkları yazılır
      (s.farkli_adaylar || []).map((o) => `<small class="form-ipucu fa-farkli-aday">${UI.esc(o.ad)}: ${UI.esc(o.gerekce || '')}</small>`).join('')}</li>`).join('') + (m.kalan ? `<li class="form-ipucu">+${m.kalan} satır daha</li>` : '');
    // Uzun listede satırlar kapalı durur: aynı satırlar tabloda işaretli, sayısı başlıkta yazılıdır
    const satirSayisi = (m) => (m.satirlar?.length || 0) + (m.kalan || 0);
    const baglanacakListesi = (m) => (satirSayisi(m) > 3
      ? `<li><details><summary class="fa-satir-goster">${WebDil.t('Satırları göster')} (${satirSayisi(m)})</summary><ul>${baglanacak(m)}</ul></details></li>` : baglanacak(m));
    const madde = (m) => `<li class="fa-kontrol-madde"><label>
        <input type="checkbox" data-kontrol="${UI.esc(m.kod)}" ${kilitli ? 'disabled' : ''} />
        <b>${UI.esc(m.sorun_baslik || m.baslik)}${m.kod === 'fiyat' ? ' (KDV dahil)' : ''}</b></label>
        <ul>${m.kod === 'katalog' && m.satirlar?.length && !kilitli ? baglanacakListesi(m) : cumleler(m)}</ul></li>`;
    const sorunlular = maddeler.filter((m) => m.sorun);
    const sorunluHtml = sorunlular.map(madde).join('');
    const sorunluSatir = sorunlular.reduce((t, m) => t + satirSayisi(m), 0);
    const tamam = maddeler.filter((m) => !m.sorun && !m.bilgi);
    const tamamHtml = tamam.map((m) => `<li class="form-ipucu"><label><input type="checkbox" data-kontrol="${UI.esc(m.kod)}" checked disabled /> ${UI.esc(m.baslik)}</label></li>`).join('');
    const ekler = [...maddeler.filter((m) => !m.sorun && m.bilgi).flatMap((m) => [m.bilgi, ...(m.detay || [])]).map((metin) => ({ metin })), ...kurallar.filter((x) => !x.madde).map((x) => ({ metin: x.gerekce, satir: x.satir })), ...uyarilar.map((u) => ({ metin: u }))]
      .filter((x) => x.metin && !yazilan.has(x.metin) && yazilan.add(x.metin));
    const alanBul = (metin) => /^Vade/.test(metin) ? 'vade_tarihi' : /^KDV hariç/.test(metin) ? 'kdv_haric' : '';
    // Onaylı ya da kilitli faturada yapılacak iş kalmadığı için "gözden geçirilecek" denmez
    const ozet = sorunlular.length ? onayli ? `<span class="badge ok">${WebDil.t('{n} madde onayda gözden geçirildi', { n: sorunlular.length })}</span>`
      : kilitli ? `<span class="badge muted">${WebDil.t('{n} maddede uyarı var', { n: sorunlular.length })}</span>` : `<span class="badge warn">${sorunlular.length} konu gözden geçirilecek${sorunluSatir ? ` · ${sorunluSatir} satır` : ''}</span>`
      : maddeler.some((m) => m.bilgi) ? '<span class="badge muted">Bilgi notu var</span>' : `<span class="badge ok">${onaylandi || kilitli ? 'Sorun bulunmadı' : WebDil.t('Onaya engel yok')}</span>`;
    return `<div class="fa-kontrol-baslik"><b>${onaylandi ? 'Kontrol listesi' : 'Onaydan önce kontrol listesi'}</b> ${ozet}<span class="badge warn fa-kontrol-eski" hidden>Kaydedince yeniden denetlenecek</span></div>
      ${sorunlular.length && !kilitli && !onayli ? '<small class="form-ipucu">Belgeyle karşılaştırıp işaretleyin; hepsi işaretlenince onay düğmesi açılır.</small>' : ''}
      <div id="fa-kurallar" class="fa-kurallar">
        ${sorunluHtml ? `<ul>${sorunluHtml}</ul>` : ''}
        ${ekler.length ? `<b class="fa-kontrol-ara">Kontrol edin</b><ul>${ekler.map((x) => `<li>${git(x.metin, x.satir ?? satirBul(x.metin), alanBul(x.metin))}</li>`).join('')}</ul>` : ''}
        ${tamamHtml ? `<details class="fa-kontrol-tamam"><summary>${tamam.length} madde uygun</summary><ul>${tamamHtml}</ul></details>` : ''}
      </div>`;
  }

  // ---- Elle satir girisi: otomatik hesap, barkoddan urun, ada gore katalog, tedarikci listesi ----
  const y2 = (n) => Math.round(Number((n * 100).toPrecision(12))) / 100;
  const deger = (tr, a) => tr.querySelector(`[data-a=${a}]`);
  const bos = (el) => el.value.trim() === '';
  // Belgede ya da elle yazılı tutar ile miktar varken boş birim fiyat = tutar ÷ miktar. Tutar iskontoludur, fiyat da net sayılır:
  // iskonto ikinci kez düşülmez. Yazılan fiyata dokunulmaz; kendiliğinden dolan (data-oto) miktar değişince yeniden hesaplanır.
  const fiyatTuretilir = (tr) => bos(deger(tr, 'birim_fiyat')) || Boolean(deger(tr, 'birim_fiyat').dataset.oto);
  function fiyatiTuret(tr) {
    const [miktarEl, fiyat, tutarEl] = ['miktar', 'birim_fiyat', 'tutar'].map((a) => deger(tr, a));
    if (!fiyatTuretilir(tr) || fiyat === document.activeElement || !tutarEl.dataset.elle || bos(tutarEl)) return;
    const [miktar, tutar] = [Number(miktarEl.value), Number(tutarEl.value)];
    if (!(miktar > 0) || !(tutar > 0) || !Number.isFinite(tutar / miktar)) {
      if (fiyat.dataset.oto) (fiyat.value = '', delete fiyat.dataset.oto);
      return;
    }
    // Miktarla çarpılınca tutarı kuruşu kuruşuna veren en kısa yazım
    const basamak = [2, 3, 4, 5].find((b) => y2(miktar * Number((tutar / miktar).toFixed(b))) === y2(tutar)) ?? 6;
    fiyat.value = String(Number((tutar / miktar).toFixed(basamak)));
    fiyat.dataset.oto = '1';
    if (Number(deger(tr, 'iskonto_orani').value) > 0) tr.dataset.net = '1';
  }
  // Tutar = miktar x birim fiyat x (1 - iskonto); KDV = tutar x oran. Elle yazilan tutar/KDV ezilmez (alan bosaltilinca yeniden otomatik).
  function satiriHesapla(tr) {
    fiyatiTuret(tr);
    const sayiAl = (a) => (bos(deger(tr, a)) ? null : Number(deger(tr, a).value));
    const tutar = deger(tr, 'tutar');
    const kdv = deger(tr, 'kdv_tutari');
    const miktar = sayiAl('miktar');
    const fiyat = sayiAl('birim_fiyat');
    // İmleç kutudayken boşaltılan alan hemen doldurulmaz: yazılan sayı otomatik değerle birleşirdi. Kutudan çıkınca dolar.
    const yaziliyor = (el) => el === document.activeElement && bos(el);
    if (!tutar.dataset.elle && !yaziliyor(tutar) && miktar !== null && fiyat !== null && Number.isFinite(miktar * fiyat)) {
      const isk = tr.dataset.net ? 0 : sayiAl('iskonto_orani') || 0;
      tutar.value = String(y2(miktar * fiyat * (1 - isk / 100)));
    }
    const oran = sayiAl('kdv_orani');
    if (!kdv.dataset.elle && !yaziliyor(kdv) && oran !== null && !bos(tutar) && Number.isFinite(Number(tutar.value) * oran)) kdv.value = String(y2((Number(tutar.value) * oran) / 100));
  }
  // Yazılan tutar ile miktar × fiyat − iskonto arasındaki fark (TL); eksik alanda 0
  function tutarFarki(tr) {
    const [miktar, fiyat, tutar] = ['miktar', 'birim_fiyat', 'tutar'].map((a) => (bos(deger(tr, a)) ? NaN : Number(deger(tr, a).value)));
    const fark = tutar - y2(miktar * fiyat * (1 - (tr.dataset.net ? 0 : Number(deger(tr, 'iskonto_orani').value) || 0) / 100));
    return Number.isFinite(fark) ? y2(fark) : 0;
  }
  // Yeni ürün formu: barkod resmî ilaç listesinden, satış fiyatı yüklenen fiyat listesinden gelir. Yalnız tek ve tam eşleşen
  // kendiliğinden yazılır, kalanı seçtirilir; elle yazılan kutuya dokunulmaz.
  function yeniUrunBul(m, { ad, barkod }) {
    const kutu = m.querySelector('#fa-us-bulunan');
    const form = m.querySelector('#fa-us-form');
    const yazildi = new Set();
    form.addEventListener('input', (e) => { yazildi.add(e.target.name); });
    // Faturada yazan PSF listedekinden önce gelir
    if (form.elements.satis_fiyati.value) yazildi.add('satis_fiyati');
    const koy = (alan, v) => { if (!yazildi.has(alan)) form.elements[alan].value = v ?? ''; };
    const sec = (a) => {
      koy('ad', a.ad);
      koy('barkod', a.barkod);
      koy('satis_fiyati', a.satis_fiyati);
      form.dataset.resmi = `${a.barkod}|${a.ad}`;
    };
    const dugme = (kimlik, metin) => `<label class="dugme secondary"><input type="file" id="${kimlik}" accept=".xlsx,.csv" hidden />${WebDil.t(metin)}</label>`;
    const ciz = (d, secilen) => {
      const satir = [];
      if (secilen) satir.push(`<p class="form-ipucu"><b>${UI.esc(secilen.ad)}</b> ${WebDil.t('resmî ilaç listesinde bulundu. Barkodu kutuyla karşılaştırın.')}</p>`);
      else if (d.adaylar.length) satir.push(`<p class="form-ipucu">${WebDil.t('Resmî listede birden çok olası ürün var. Kutudaki barkoda bakıp seçin:')}</p>
        <div class="fa-us-liste">${d.adaylar.map((a, i) => `<button type="button" class="secondary" data-aday="${i}"><span>${UI.esc(a.ad)}</span><small class="form-ipucu">${UI.esc(a.barkod)}</small></button>`).join('')}</div>`);
      else if (d.liste_yuklu && !barkod) satir.push(`<p class="form-ipucu">${WebDil.t('Resmî ilaç listesinde bulunamadı. Barkodu kutudan okutun.')}</p>`);
      if (!d.liste_yuklu) satir.push(`<p class="form-ipucu">${WebDil.t('Barkod kendiliğinden gelsin diye resmî ilaç listesini bir kez indirin.')}</p>
        <button type="button" class="secondary" id="fa-us-indir">${WebDil.t('İlaç listesini indir')}</button> ${dugme('fa-us-titck', 'Dosyadan yükle')}`);
      if (secilen?.satis_fiyati || d.satis_fiyati) satir.push(`<p class="form-ipucu">${WebDil.t('Satış fiyatı {tarih} tarihinde yüklenen listeden.', { tarih: UI.tarih(secilen?.fiyat_tarihi || d.fiyat_tarihi) })}</p>`);
      else if (!form.elements.satis_fiyati.value) satir.push(`<p class="form-ipucu">${WebDil.t(d.fiyat_yuklu ? 'Bu ürünün fiyatı yüklenen listede yok.' : 'Satış fiyatı kendiliğinden gelsin diye deponuzun ya da resmî fiyat listesini yükleyin.')}</p>
        ${dugme('fa-us-fiyat', 'Fiyat listesi yükle')}`);
      kutu.innerHTML = satir.join('');
      const dosya = (kimlik, yol) => kutu.querySelector(kimlik)?.addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        try {
          const r = await fetch(yol, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await f.arrayBuffer() });
          const v = await r.json();
          if (!r.ok) throw new Error(v.error || 'Yüklenemedi');
          await getir();
        } catch (err) { UI.toast(err.message, 'error'); }
      });
      dosya('#fa-us-titck', '/api/titck/yukle');
      dosya('#fa-us-fiyat', '/api/fiyat-listesi/yukle');
      kutu.querySelector('#fa-us-indir')?.addEventListener('click', UI.kilitli(async (e) => {
        const b = e.target.closest('button');
        b.disabled = true;
        b.textContent = WebDil.t('İndiriliyor… (yarım dakika sürebilir)');
        try { await Api.post('/api/titck/indir', {}); await getir(); } catch (err) { UI.toast(err.message, 'error'); ciz(d, secilen); }
      }));
      kutu.querySelectorAll('[data-aday]').forEach((b) => b.addEventListener('click', () => { const a = d.adaylar[Number(b.dataset.aday)]; sec(a); ciz(d, a); }));
    };
    async function getir() {
      const d = await Api.get(`/api/faturalar/yardim/yeni-urun?${new URLSearchParams({ ad, barkod })}`).catch(() => null);
      if (!d || !m.isConnected) return;
      if (d.kesin) sec(d.kesin);
      else if (d.satis_fiyati) koy('satis_fiyati', d.satis_fiyati);
      ciz(d, d.kesin);
    }
    getir();
    // Kullanıcının listeden seçtiği ürün: adı ve barkodu kesin yazılır, sonradan gelen öneri ezmez
    return (a) => {
      form.elements.ad.value = a.ad;
      form.elements.barkod.value = a.barkod;
      yazildi.add('ad').add('barkod');
      koy('satis_fiyati', a.satis_fiyati);
      form.dataset.resmi = `${a.barkod}|${a.ad}`;
      kutu.innerHTML = '';
    };
  }
  function satirYardimcilari(form, govde, ozet, baglantiYenile) {
    const urunListesi = form.querySelector('#fa-urun-listesi');
    const bulunan = new Map();
    // Bos alanlari doldurur; yazilmis bir degere dokunmaz
    const doldur = (tr, a, v) => {
      const el = deger(tr, a);
      if (el && bos(el) && v !== null && v !== undefined && v !== '') el.value = String(v);
    };
    async function bilgiGetir(tr, sorgu) {
      try {
        const d = await Api.get(`/api/faturalar/yardim/urun?${new URLSearchParams(sorgu)}`);
        if (!tr.isConnected) return;
        const u = d.urun;
        const son = u ? u.son_alim : d.son_alim;
        if (u) {
          // Barkod düzeltilip satır başka ürüne geçtiyse eski ürünün katalog adı satırda kalmasın; belgeden okunan ad korunur
          const eskiIlac = tr.dataset.ilac;
          if (sorgu.barkod && eskiIlac && eskiIlac !== String(u.id) && !bos(deger(tr, 'urun_adi'))) {
            const eski = await Api.get(`/api/faturalar/yardim/urun?ilac_id=${Number(eskiIlac)}`).catch(() => null);
            if (!tr.isConnected || deger(tr, 'barkod').value.trim() !== sorgu.barkod) return;
            if (eski?.urun?.ad === deger(tr, 'urun_adi').value.trim()) deger(tr, 'urun_adi').value = u.ad;
          }
          doldur(tr, 'urun_adi', u.ad);
          doldur(tr, 'barkod', u.barkod);
          tr.dataset.ilac = String(u.id);
          secilenUrunler.set(u.id, { ad: u.ad, barkod: u.barkod });
          baglantiYenile(tr);
        }
        if (son) {
          doldur(tr, 'birim_fiyat', son.birim_fiyat);
          doldur(tr, 'iskonto_orani', son.iskonto_orani);
          doldur(tr, 'kdv_orani', son.kdv_orani);
          doldur(tr, 'birim', son.birim);
          deger(tr, 'birim_fiyat').title = `Son alış: ${UI.tl(son.birim_fiyat)}${son.tedarikci_ad ? ' · ' + son.tedarikci_ad : ''}${son.tarih ? ' · ' + son.tarih : ''}`;
        }
        if (!u && !son && sorgu.barkod) UI.toast('Bu barkod katalogda yok; ürün adını yazın.');
        satiriHesapla(tr);
        ozet();
      } catch {
        /* yardim alinamazsa elle girise devam edilir */
      }
    }
    let aramaGecikme;
    govde.addEventListener('input', (e) => {
      const el = e.target.closest('[data-a]');
      if (!el) return;
      if (SayiAlani.hatali(el)) return; // yazım bitmeden ("1.") satır yeniden hesaplanıp yazılan silinmesin
      const tr = el.closest('tr');
      const a = el.dataset.a;
      if (OTOMATIK.includes(a)) {
        if (bos(el)) delete el.dataset.elle;
        else el.dataset.elle = '1';
      }
      if (a === 'birim_fiyat') delete el.dataset.oto;
      if (['birim_fiyat', 'iskonto_orani'].includes(a)) delete tr.dataset.net;
      if (['miktar', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'tutar'].includes(a)) {
        const elle = Object.fromEntries(OTOMATIK.map((x) => [x, deger(tr, x).dataset.elle]));
        const kalan = window.FaturaTablo.alanDegisti({ _elle: elle }, a)._elle;
        // Fiyat tutardan bulunuyorsa belgedeki tutar yerinde kalır
        if (elle.tutar && fiyatTuretilir(tr)) kalan.tutar = elle.tutar;
        for (const x of OTOMATIK) if (elle[x] && !kalan[x]) delete deger(tr, x).dataset.elle;
        satiriHesapla(tr);
      }
      if (a === 'urun_adi') {
        // Ad degisince eski katalog baglantisi gecerli degil (barkod katalogdaysa sunucu yine baglar)
        if (!bulunan.has(el.value)) {
          const bagliydi = tr.dataset.ilac || tr.dataset.bagli;
          delete tr.dataset.ilac;
          delete tr.dataset.bagli;
          if (bagliydi) baglantiYenile(tr);
        }
        // Listeden secildi: urun bilgisi hemen dolar (alandan cikmayi beklemeden)
        else if (tr.dataset.ilac !== String(bulunan.get(el.value).id)) {
          tr.dataset.ilac = String(bulunan.get(el.value).id);
          bilgiGetir(tr, { ilac_id: bulunan.get(el.value).id });
        }
        clearTimeout(aramaGecikme);
        const q = el.value.trim();
        if (q.length >= 2 && !bulunan.has(el.value))
          aramaGecikme = setTimeout(async () => {
            const sonuc = await Api.get(`/api/faturalar/yardim/urun-ara?q=${encodeURIComponent(q)}`).catch(() => []);
            for (const u of sonuc) bulunan.set(u.ad, u);
            urunListesi.innerHTML = sonuc.map((u) => `<option value="${UI.esc(u.ad)}">${UI.esc(u.barkod || '')}</option>`).join('');
          }, 250);
      }
    });
    govde.addEventListener('focusout', (e) => {
      const el = e.target.closest('[data-a]');
      if (!el || ![...OTOMATIK, 'birim_fiyat'].includes(el.dataset.a) || !bos(el)) return;
      satiriHesapla(el.closest('tr'));
      ozet();
    });
    govde.addEventListener('change', (e) => {
      const el = e.target.closest('[data-a]');
      if (!el) return;
      const tr = el.closest('tr');
      if (el.dataset.a === 'barkod' && !bos(el)) bilgiGetir(tr, { barkod: el.value.trim() });
      if (el.dataset.a === 'urun_adi' && bulunan.has(el.value) && tr.dataset.ilac !== String(bulunan.get(el.value).id)) {
        const u = bulunan.get(el.value);
        tr.dataset.ilac = String(u.id);
        bilgiGetir(tr, { ilac_id: u.id });
      }
    });
    // Barkod alaninda Enter (okuyucu Enter gonderir): formu gondermesin, miktara gecsin
    govde.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('[data-a=barkod]')) {
        e.preventDefault();
        e.target.dispatchEvent(new Event('change', { bubbles: true }));
        deger(e.target.closest('tr'), 'miktar').focus();
        return;
      }
      // Diger kalem alanlarinda Enter: formu gondermeden alttaki gorunur satirin ayni sutununa gec (son satirda yeni satir ac)
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && e.target.matches('[data-a]')) {
        e.preventDefault();
        const alan = e.target.dataset.a;
        let sonraki = e.target.closest('tr').nextElementSibling;
        while (sonraki && sonraki.hidden) sonraki = sonraki.nextElementSibling;
        if (sonraki) deger(sonraki, alan).focus();
        else form.querySelector('#fa-ekle').click();
      }
    });
    form.querySelector('#fa-toplam-doldur').addEventListener('click', () => {
      const satirlar = [...govde.querySelectorAll('tr')].map((tr) =>
        ({ ...Object.fromEntries(['miktar', 'birim_fiyat', 'iskonto_orani', 'tutar', 'kdv_tutari'].map((a) => [a, deger(tr, a).value])), _ds: { net: tr.dataset.net } }));
      const { net, kdv, dusuldu } = FaturaTablo.satirToplamlari(satirlar, form.elements.iskonto.value);
      form.elements.kdv_haric.value = String(net);
      form.elements.kdv.value = String(kdv);
      form.elements.toplam.value = String(y2(net + kdv));
      form.elements.toplam.dispatchEvent(new Event('change', { bubbles: true }));
      form.elements.toplam.dispatchEvent(new Event('input', { bubbles: true }));
      UI.toast(dusuldu ? 'Fatura toplamları satırlardan dolduruldu; toplam iskonto düşüldü' : 'Fatura toplamları satırlardan dolduruldu', 'success');
    });
    // Tedarikci listesi: secilince VKN bossa doldurulur
    const tedarikciler = new Map();
    Api.get('/api/faturalar/yardim/tedarikciler')
      .then((liste) => {
        for (const t of liste) tedarikciler.set(t.ad.toLocaleLowerCase('tr-TR'), t);
        const dl = form.querySelector('#fa-tedarikci-listesi');
        if (dl) dl.innerHTML = liste.map((t) => `<option value="${UI.esc(t.ad)}">${t.vkn ? 'VKN ' + UI.esc(t.vkn) : ''}</option>`).join('');
      })
      .catch(() => {});
    form.elements.tedarikci_ad.addEventListener('change', () => {
      const t = tedarikciler.get(form.elements.tedarikci_ad.value.trim().toLocaleLowerCase('tr-TR'));
      if (t && t.vkn && !form.elements.tedarikci_vkn.value.trim()) form.elements.tedarikci_vkn.value = t.vkn;
    });
  }

  // Henüz kaydedilmemiş elle fatura; kayıt ilk "Kaydet"te açılır
  const YENI_ELLE = 'yeni';

  // korunan: aynı faturada kaydedilmemiş yazılanlar; yeniden çizimden sonra (ürün bağlama, belge ekleme) forma geri konur
  async function ayrintiCiz(container, view, korunan = null) {
    const beklenenId = view.acik;
    if (!beklenenId) return;
    const oturum = ++ayrintiOturumu;
    if (korunan) view.kalemleriAcikId = beklenenId; // yazılanlar forma döneceği için uzun fatura da açık çizilir
    const sorgu = view.kalemleriAcikId === beklenenId ? '' : '?kalemler=gerektiginde';
    const f = beklenenId === YENI_ELLE
      ? { id: YENI_ELLE, kaynak: 'elle', durum: 'bekliyor', belge_turu: 'alis', para_birimi: 'TRY', kalemler: [], uyarilar: [] }
      : await Api.get(`/api/faturalar/${beklenenId}${sorgu}`);
    const kayitli = () => f.id !== YENI_ELLE;
    if (!container.isConnected || view.kok !== container || view.acik !== beklenenId || ayrintiOturumu !== oturum) return;
    if (f.kalemler_bekliyor) {
      const baslik = [f.tedarikci_ad, f.fatura_no].filter(Boolean).join(' · ') || `Fatura #${f.id}`;
      container.innerHTML = `<div class="card">
        <button type="button" class="secondary" id="fa-uzun-geri">← Listeye dön</button>
        <h2>${UI.esc(baslik)}</h2>
        <p class="form-ipucu">${f.kalem_sayisi} kalem${f.tarih ? ' · ' + UI.esc(UI.tarih(f.tarih)) : ''}</p>
        ${f.sayfa_sayisi ? '<button type="button" class="secondary" id="fa-uzun-onizle">Belgeyi görüntüle</button>' : ''}
        <button type="button" id="fa-uzun-kalemler">Kalemleri aç</button>
      </div>`;
      container.querySelector('#fa-uzun-geri').addEventListener('click', () => {
        view.acik = null;
        view.render(container);
      });
      container.querySelector('#fa-uzun-onizle')?.addEventListener('click', () => goruntuleyiciAc(container, [{ ...f, baslik }], 0));
      const dugme = container.querySelector('#fa-uzun-kalemler');
      dugme.addEventListener('click', async () => {
        dugme.disabled = true;
        view.kalemleriAcikId = f.id;
        try {
          await ayrintiCiz(container, view);
        } catch (err) {
          if (view.kalemleriAcikId === f.id) view.kalemleriAcikId = null;
          dugme.disabled = false;
          if (dugme.isConnected) UI.toast(err.message, 'error');
        }
      });
      dugme.focus();
      return;
    }
    const FT = await tabloModulu();
    if (!container.isConnected || view.kok !== container || view.acik !== beklenenId || ayrintiOturumu !== oturum) return;
    const sayfalar = Array.from({ length: f.sayfa_sayisi || 0 }, (_, i) => sayfaUrl(f.id, i + 1, f, view.kullanici));
    const cariKilitli = Boolean(f.tedarikci_hareket_id && !f.ters_islem_hareket_id);
    const stokBagli = Boolean(f.mal_kabul_id || f.bagli_mal_kabul_id);
    const kilitli = Boolean(stokBagli || cariKilitli || f.iptal_tarihi);
    // Çakışan fatura bu arada kilitlendiyse yazılanlar ekranda kalır, form yeniden çizilmez
    if (kilitli && korunan?.temel) return UI.toast(WebDil.t('Fatura başka yerde işlendi, artık değiştirilemez. Yazdıklarınız kaydedilmedi; gerekiyorsa not alın.'), 'error');
    const belgeTuru = f.belge_turu || f.belge_tipi || 'alis';
    const ustIslemDugmesi = () => {
      if (f.mal_kabul_id) return `<button type="button" class="secondary" id="fa-stok-alindi" disabled title="Bu fatura mal kabul #${f.mal_kabul_id} ile stoğa işlendi">Stoğa alındı (mal kabul #${f.mal_kabul_id})</button>`;
      if (belgeTuru === 'irsaliye') return '<button type="button" class="secondary" id="fa-stok-irsaliye" disabled title="İrsaliye mal stok girişi ve cari borç olarak işlenmez">İrsaliye · stoğa alınmaz</button>';
      if (belgeTuru === 'iade') {
        return cariKilitli
          ? '<button type="button" class="secondary" id="fa-ff-islendi" disabled title="İade faturası tedarikçi cari hesabına işlendi">✓ Cariye işlendi</button>'
          : '<button type="button" class="secondary" id="fa-stok-iade" disabled title="İade faturası stoğa alınmaz. Ürünleri depoya geri gönderdiyseniz Depoya İade ekranından işleyin.">İade · stoğa alınmaz</button><button type="button" id="fa-ff-isle" title="İade tutarını tedarikçi cari hesabından düşer (gerçek ödeme sayılmaz)">Cariye işle</button>';
      }
      if (belgeTuru === 'fiyat_farki') {
        return cariKilitli
          ? '<button type="button" class="secondary" id="fa-ff-islendi" disabled title="Tedarikçi cari hesabına işlendi">✓ Tedarikçi hesabına işlendi</button>'
          : '<button type="button" id="fa-ff-isle" title="Mal gelmediği için stoğa alınmaz; seçilen yöne göre tedarikçi cari hesabına işlenir">Tedarikçi hesabına işle</button>';
      }
      if (belgeTuru === 'genel_gider' || belgeTuru === 'hizmet') {
        return cariKilitli
          ? '<button type="button" class="secondary" id="fa-ff-islendi" disabled title="Tedarikçi cari hesabına işlendi">✓ Tedarikçi hesabına işlendi</button>'
          : '<button type="button" id="fa-ff-isle" title="Mal stoğuna alınmaz; tutar tedarikçi cari hesabına işlenir">Tedarikçi hesabına işle</button>';
      }
      if (!f.kalemler.length) return '';
      if (f.stok_bekleme_kodu === 'donem_kilidi') return `<button type="button" id="fa-stok" class="secondary"${kilitNedeni(f)}>Stoğa al</button>`;
      if (f.durum !== 'onaylandi') return '<button type="button" id="fa-stok" class="secondary" disabled title="Önce faturayı onaylayın">Stoğa al</button>';
      return '<button type="button" id="fa-stok">Stoğa al</button>';
    };
    const alan = (ad, etiket, tur = 'text', ek = '') => `<div><label for="fa-a-${ad}">${etiket}</label><input id="fa-a-${ad}" name="${ad}" ${tur === 'tutar' ? 'type="text" inputmode="decimal" data-sayi-alan="2" data-nokta data-para' : `type="${tur}"`} value="${UI.esc(sayi(f[ad]))}" ${ek} /></div>`;
    // Okunmuş faturada okuma düğmeleri "Diğer" menüsündedir; satırı olmayan belgede açıkta durur
    const okuDugmeleri = `${f.kaynak === 'foto' && (f.sayfa_sayisi || 0) > 0 && !kilitli && f.durum !== 'okunuyor' ? '<button type="button" class="secondary" id="fa-yerel-oku" title="Yapay zekâ olmadan tarayıcıda yerel OCR ile oku">Yerel OCR ile oku</button>' : ''}
        ${f.kaynak === 'foto' && !kilitli ? '<button type="button" class="secondary" id="fa-oku">Yeniden oku</button>' : ''}`;
    // Aynı fatura kaydedilince yeniden çizilir; kullanıcının açtığı bölümler açık kalır
    const acikBolumler = view.cizilenAyrinti === f.id ? [...container.querySelectorAll('details[id^="fa-ay-"][open]')].map((d) => d.id) : [];
    view.cizilenAyrinti = f.id;
    container.innerHTML = `
      <div class="fa-ay-ust">
        <button type="button" class="secondary" id="fa-geri">← Faturalar</button>
        <h3>${UI.esc(f.tedarikci_ad || 'Fatura')} ${f.fatura_no ? `· ${UI.esc(f.fatura_no)}` : ''} ${rozet(f.durum)}${belgeRozeti(belgeTuru, f.fiyat_farki_yonu)}</h3>
        <span class="form-ipucu fa-ay-kaynak">${KAYNAK[f.kaynak] || ''}${f.klasorden ? ' · Klasörden gelen' : ''}${f.epostadan ? ' · ' + WebDil.t('E-postadan gelen') : ''}${f.okuyan && f.durum !== 'okunuyor' ? ` · okuyan: ${UI.esc(f.okuyan)}` : ''}${f.qr ? ' · karekodlu' : ''}</span>
        ${f.ters_islem_hareket_id ? `<span class="badge muted" title="Bu faturanın cari hareketi ters kayıt #${f.ters_islem_hareket_id} ile düzeltildi">Ters kayıt (#${f.ters_islem_hareket_id})</span>` : ''}
        ${f.kalemler.length ? '' : okuDugmeleri}
        ${ustIslemDugmesi()}
        ${!kayitli() ? '' : `<details class="satir-menu islem-menu" id="fa-ay-diger" data-kaydirirken-konumla><summary>Diğer</summary><div class="satir-menu-liste">
          ${f.kalemler.length ? okuDugmeleri : ''}
          <a class="dugme secondary" href="/api/faturalar/${f.id}/excel" download>Excel</a>
          ${stokBagli && !f.iptal_tarihi ? '<button type="button" class="secondary" id="fa-stok-geri-al" title="Stoğa giren ürünleri düşer ve tedarikçi borcunu ters kayıtla kapatır; fatura yeniden düzenlenip stoğa alınabilir">Stok girişini geri al</button>' : ''}
          ${cariKilitli && !stokBagli && !f.iptal_tarihi ? '<button type="button" class="secondary" id="fa-ters-islem" title="Cari hareketi silmeden ters kayıtla düzeltir">Cari ters kayıt</button>' : ''}
          ${stokBagli || f.tedarikci_hareket_id || f.bagli_gecmis || f.durum === 'okunuyor' ? '' : '<button type="button" class="secondary" id="fa-sil">Sil</button>'}
        </div></details>`}
      </div>
      <div class="card" id="fa-ocr-durum" role="status" hidden></div>
      ${f.durum === 'okunuyor' ? '<div class="card">' + (f.okuma_notu ? UI.esc(f.okuma_notu) : /^sunucu-ocr/.test(f.okuyan || '') ? 'Fatura bu eczanenin bilgisayarında yerel OCR ile okunuyor; bitince sayfa kendini yenileyecek.' : 'Yapay zekâ faturayı okuyor; sayfa birkaç saniyede kendini yenileyecek.') + '</div>' : ''}
      ${f.hata ? `<div class="card fa-ay-hata" role="alert">${UI.esc(f.hata)}</div>` : ''}
      ${!f.kalemler.length && f.durum !== 'okunuyor' && !kilitli ? `<div class="card" id="fa-elle-kart">
        <span>${f.kaynak === 'elle' ? 'Bu fatura elle giriliyor.' : 'Bu faturanın satırları okunamadı ya da henüz okunmadı.'} Tedarikçi, fatura no ve tutarları yazıp satırları tek tek girebilirsiniz.</span>
        <button type="button" class="secondary" id="fa-elle-gir">Satırları elle gir</button></div>` : ''}
      ${stokBagli ? `<div class="card fa-ay-not">${f.mal_kabul_id ? 'Bu fatura stoğa alındı' : `Bu fatura kısmen stoğa alındı (mal kabul #${f.bagli_mal_kabul_id})`}; satırları ve tutarları artık değiştirilemez.${f.onay_kontrol ? ` ${onaylayanMetni(f.onay_kontrol)} (${UI.tarih(f.onay_kontrol.zaman)}).` : ''}${cariSatiri(f.cari)}${f.borc_yazilmadi && !f.iptal_tarihi ? `<div id="fa-borc-yok" role="alert" class="fa-borc-yok"><span class="badge danger">Borç yazılmadı</span> <span>${UI.esc(WebDil.t('Ürünler stokta, ama {tutar} borç hiçbir tedarikçinin hesabında yok.', { tutar: UI.tl(f.borc_yazilmadi) }))}</span> <button type="button" id="fa-borc-yaz">Borcu yaz</button></div>` : ''}</div>` : ''}
      ${!f.kalemler.length && f.uyarilar.length ? `<div class="card"><b>Kontrol edin</b><ul>${f.uyarilar.map((u) => `<li>${UI.esc(u)}</li>`).join('')}</ul></div>` : ''}
      ${window.TedarikciSecimi?.fiyatNotu(f, stokYetkisi(view)) || ''}
      ${f.stok_bekleme_nedeni ? `<div class="card" id="fa-stok-nedeni">${window.TedarikciSecimi?.stokNotu(f, stokYetkisi(view)) || ''}</div>` : ''}
      <div class="fa-izgara${sayfalar.length ? ' fa-izgara--resimli' : ''}">
        <div class="fa-ay-yan">
        ${f.kalemler.length && f.durum !== 'okunuyor' ? '<div class="card" id="fa-kontrol"><span class="form-ipucu">Kontrol listesi hazırlanıyor…</span></div>' : ''}
        ${sayfalar.length ? `<div class="card fa-onizleme-kart" data-secili-sayfa="1" data-aci="0" data-olcek="1">
          <div class="fa-onizleme-ust">
            <div class="fa-onizleme-baslik">
              <span class="fa-onizleme-durum form-ipucu" aria-live="polite">Sayfa 1 / ${sayfalar.length} · %100</span>
              <button type="button" class="secondary fa-onizleme-tam" data-onizleme="tam-ekran" aria-label="Seçili sayfayı tam ekran aç" title="Seçili sayfayı tam ekran aç">Tam ekran</button>
            </div>
            <div class="fa-onizleme-araclar" role="toolbar" aria-label="Fatura önizleme araçları">
              ${sayfalar.length > 1 ? '<button type="button" class="secondary" data-onizleme="onceki" aria-label="Önceki sayfa" title="Önceki sayfa" disabled>‹</button><button type="button" class="secondary" data-onizleme="sonraki" aria-label="Sonraki sayfa" title="Sonraki sayfa">›</button>' : ''}
              <button type="button" class="secondary" data-onizleme="kucult" aria-label="Uzaklaştır" title="Uzaklaştır">−</button>
              <button type="button" class="secondary" data-onizleme="sigdir" aria-label="Önizlemeyi sığdır" title="Sığdır">Sığdır</button>
              <button type="button" class="secondary" data-onizleme="buyut" aria-label="Yakınlaştır" title="Yakınlaştır">+</button>
              <button type="button" class="secondary" data-onizleme="dondur" aria-label="90 derece döndür" title="90° döndür">⟳</button>
            </div>
          </div>
          <div class="fa-onizleme-alan" role="region" tabindex="0" aria-label="Seçili fatura sayfası önizlemesi"><${sayfalar.length === 1 ? 'button type="button" data-sayfa="1" aria-label="Fatura sayfasını tam ekran aç"' : 'div'} class="fa-onizleme-kutu"><img src="${sayfalar[0]}" alt="Fatura sayfa 1" draggable="false" /><span class="fa-vurgu-katman" aria-hidden="true" hidden><span class="fa-vurgu-kutu"></span></span></${sayfalar.length === 1 ? 'button' : 'div'}></div>
          <p class="fa-kaynak-bilgi form-ipucu" id="fa-kaynak-bilgi" aria-live="polite">Bir alana tıklayın; belgedeki yeri burada gösterilir.</p>
          ${sayfalar.length > 1 ? `<div class="fa-onizleme-kucukler" role="group" aria-label="Fatura sayfaları">${sayfalar.map((u, i) => `<button type="button" class="fa-sayfa-resim secondary${i === 0 ? ' aktif' : ''}" data-sayfa="${i + 1}" aria-label="Sayfa ${i + 1}" aria-pressed="${i === 0 ? 'true' : 'false'}" title="Sayfa ${i + 1}">${sayfalar.length <= 10 ? `<img src="${u}" alt="" loading="lazy" decoding="async" /><span class="fa-sayfa-no">${i + 1}</span>` : i + 1}</button>`).join('')}</div>` : ''}
        </div>` : ''}
        ${kilitli ? `<div class="card" id="fa-odeme-kilitli"><label for="fa-odeme-sekli-sec">Ödeme şekli</label>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><select id="fa-odeme-sekli-sec" style="width:auto">${odemeSekliSecenekleri(f.odeme_sekli)}</select><button type="button" class="secondary" id="fa-odeme-kaydet">Kaydet</button></div>${odemeDayanagi(f)}</div>` : ''}
        </div>
        <form id="fa-form" class="card">
          <div class="fa-ay-kunye">
            ${alan('tedarikci_ad', 'Tedarikçi', 'text', 'maxlength="200" list="fa-tedarikci-listesi" autocomplete="off"')}<datalist id="fa-tedarikci-listesi"></datalist><datalist id="fa-urun-listesi"></datalist>
            ${alan('fatura_no', 'Fatura no', 'text', 'maxlength="40"')}
            ${alan('tarih', 'Tarih', 'date')}
            ${alan('toplam', 'Ödenecek toplam', 'tutar')}
          </div>
          <details class="fa-ay-bilgi" id="fa-ay-bilgi" ${f.kalemler.length ? '' : 'open'}><summary>Diğer fatura bilgileri <small class="form-ipucu">${UI.esc([
            BELGE_TURU_ETIKET[belgeTuru], f.vade_tarihi && `vade ${UI.tarih(f.vade_tarihi)}`, ODEME_SEKLI[f.odeme_sekli]?.[1], f.kdv != null && `KDV ${belgeParasi(f.kdv, f.para_birimi)}`, f.notlar && 'not var'].filter(Boolean).join(' · '))}</small></summary>
          <div class="form-grid">
            ${alan('tedarikci_vkn', 'VKN / TCKN', 'text', 'inputmode="numeric" maxlength="11"')}
            ${alan('vade_tarihi', 'Vade tarihi', 'date', 'title="Faturada yazan son ödeme günü; stoğa alınınca tedarikçi cari hesabına bu vadeyle işlenir"')}
            ${kilitli ? '' : `<div><label for="fa-odeme-sekli-sec">Ödeme şekli</label><select id="fa-odeme-sekli-sec" name="odeme_sekli">${odemeSekliSecenekleri(f.odeme_sekli)}</select>${odemeDayanagi(f)}</div>`}
            <div><label for="fa-belge-tipi">Belge türü</label><select id="fa-belge-tipi" name="belge_turu" title="İade, fiyat farkı, irsaliye, genel gider ve hizmet belgeleri mal stoğuna alınmaz.">
              ${Object.entries(BELGE_TURU_ETIKET).map(([k, ad]) => `<option value="${k}" ${belgeTuru === k ? 'selected' : ''}>${ad}</option>`).join('')}</select></div>
            <div data-tur-alan="kaynak" ${belgeTuru === 'iade' || belgeTuru === 'fiyat_farki' ? '' : 'hidden'}>${window.KaynakFatura.html(f)}</div>
            <div data-tur-alan="iade_nedeni" ${belgeTuru === 'iade' ? '' : 'hidden'}><label for="fa-iade-nedeni">İade nedeni</label><select id="fa-iade-nedeni" name="iade_nedeni">
              <option value="">Seçin…</option>
              ${IADE_NEDENLERI.map(([k, ad]) => `<option value="${k}" ${f.iade_nedeni === k ? 'selected' : ''}>${ad}</option>`).join('')}</select></div>
            <div data-tur-alan="fiyat_farki_yonu" ${belgeTuru === 'fiyat_farki' ? '' : 'hidden'}><label for="fa-ff-yon">Fiyat farkı yönü</label><select id="fa-ff-yon" name="fiyat_farki_yonu">
              <option value="borc_artiran" ${f.fiyat_farki_yonu !== 'borc_azaltan' ? 'selected' : ''}>+ Borç artıran (borca eklenir)</option>
              <option value="borc_azaltan" ${f.fiyat_farki_yonu === 'borc_azaltan' ? 'selected' : ''}>− Borç azaltan (borçtan düşer)</option></select></div>
            ${alan('ettn', 'ETTN', 'text', 'maxlength="60"')}
            ${alan('para_birimi', 'Para birimi', 'text', 'maxlength="3"')}
            ${alan('vade_gunu', 'Vade günü', 'number', 'min="0" max="1000" step="1" title="Faturada yazan vade gün sayısı; fatura ve vade tarihinden de hesaplanır"')}
            ${alan('mal_hizmet_toplam', 'Mal/hizmet toplamı', 'tutar')}
            ${alan('iskonto', 'Toplam iskonto', 'tutar')}
            ${alan('kdv_haric', 'KDV hariç toplam', 'tutar')}
            ${alan('kdv', 'KDV toplamı', 'tutar')}
            <fieldset id="fa-kdv-dilimleri" style="grid-column:1/-1;border:1px solid var(--border);border-radius:6px;padding:6px 10px"><legend>KDV oranına göre matrah ve KDV</legend>
              <div style="display:flex;flex-direction:column;gap:4px">${[0, 1, 2, 3].map((n) => {
      const d = (f.kdv_dilimleri || [])[n] || {};
      return `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><input name="kdv_dilim_${n}_oran" type="text" inputmode="decimal" data-sayi-alan="4" data-kesin data-nokta step="any" min="0" max="100" aria-label="${n + 1}. KDV oranı (%)" placeholder="KDV %" value="${UI.esc(sayi(d.oran))}" style="width:80px" /><input name="kdv_dilim_${n}_matrah" type="text" inputmode="decimal" data-sayi-alan="2" data-nokta data-para step="any" aria-label="${n + 1}. matrah" placeholder="Matrah" value="${UI.esc(sayi(d.matrah))}" style="width:120px" /><input name="kdv_dilim_${n}_kdv" type="text" inputmode="decimal" data-sayi-alan="2" data-nokta data-para step="any" aria-label="${n + 1}. KDV tutarı" placeholder="KDV tutarı" value="${UI.esc(sayi(d.kdv))}" style="width:120px" /></div>`;
    }).join('')}</div></fieldset>
            <div style="grid-column:1/-1"><label>Not</label><input name="notlar" value="${UI.esc(f.notlar || '')}" maxlength="300" /></div>
          </div>
          </details>
          <div class="fa-tablo-araclar" role="toolbar" aria-label="Kalem tablosu araçları">
            <h4>Kalemler (${f.kalemler.length})</h4>
            ${kilitli ? '' : `<button type="button" class="secondary" id="fa-ekle" title="Alt+N">Satır ekle</button>
            <button type="button" class="secondary" data-satir-araci id="fa-tablo-geri" title="Geri al (Ctrl+Z)" disabled>Geri al</button>
            <button type="button" class="secondary" data-satir-araci id="fa-tablo-ileri" title="İleri al (Ctrl+Y)" disabled>İleri al</button>
            <button type="button" class="secondary" data-satir-araci id="fa-sonraki-hata" title="Sonraki hatalı alan (F8; önceki: Shift+F8)">Sonraki hata</button>
            <button type="button" class="secondary" data-satir-araci id="fa-yalniz-hatali" aria-pressed="false" title="Yalnız hatalı alanı olan satırları göster">Yalnız hatalılar</button>`}
            ${(() => {
              const supheli = f.kalemler.filter((k) => k.guven && k.guven !== 'yuksek').length;
              return supheli
                ? `<button type="button" class="secondary" data-satir-araci id="fa-supheli-suz">Yalnız şüpheliler (${supheli})</button><button type="button" class="secondary" data-satir-araci id="fa-supheli-uste">Şüphelileri üste al</button>`
                : '';
            })()}
            <details class="satir-menu islem-menu" id="fa-satir-araclari" data-kaydirirken-konumla hidden><summary>${WebDil.t('Satır araçları')}</summary><div class="satir-menu-liste"></div></details>
            ${kilitli ? '' : `<span class="fa-toplu"><label for="fa-toplu-alan">Seçili satırlarda</label>
              <select id="fa-toplu-alan">${KOLON.map(([a, e]) => `<option value="${a}"${a === 'kdv_orani' ? ' selected' : ''}>${e}</option>`).join('')}</select>
              <input id="fa-toplu-deger" aria-label="Seçili satırlara yazılacak değer" placeholder="Yeni değer" autocomplete="off" />
              <button type="button" class="secondary" id="fa-toplu-uygula">Uygula</button></span>`}
          </div>
          <div class="tablo-kaydir"><table id="fa-kalemler"><thead><tr>${KOLON.map(([, e, tur]) => `<th${tur === 'sayi' ? ' class="num"' : ''}>${e}</th>`).join('')}<th></th></tr></thead>
            <tbody>${f.kalemler.map((k) => satirHtml(k, kilitli)).join('')}</tbody></table></div>
          <div class="fa-ay-altlik"><span id="fa-ozet" class="form-ipucu"></span> <button type="button" class="secondary" id="fa-toplam-doldur" title="Faturanın KDV hariç, KDV ve ödenecek toplam alanlarını satırların toplamıyla doldurur">Toplamları satırlardan doldur</button></div>
          <div class="fa-kaydet-cubuk">
            <div class="fa-sabit-toplam" id="fa-sabit-toplam" role="group" aria-label="Fatura toplam özeti">
              <span data-t="faturada"></span><span data-t="hesaplanan"></span><span data-t="fark"></span><span data-t="tutarsiz"></span><span data-t="kontrol"></span><span data-t="eslesmeyen"></span><span data-t="adet"></span>
            </div>
            ${kilitli ? '' : '<p class="form-ipucu fa-hata-bilgi" id="fa-hata-bilgi" role="status" aria-live="polite"></p>'}
            ${!kilitli && belgeTuru === 'alis' ? `<label class="form-ipucu"><input type="checkbox" id="fa-stok-sec" ${view.onayStokSec && ['foto', 'xml'].includes(f.kaynak) ? 'checked' : ''} /> Onaylayınca tüm ürünleri stoğa ekle</label>` : ''}
            ${f.durum === 'onaylandi' && f.onay_kontrol && !kilitli ? `<small class="form-ipucu">${onaylayanMetni(f.onay_kontrol)} · ${UI.tarih(f.onay_kontrol.zaman)}</small>` : ''}
            <span class="fa-kaydet-dugmeler"><button type="button" class="secondary" id="fa-onay-bekleyen" hidden></button><button type="submit" class="secondary" ${kilitli ? 'disabled hidden' : ''}>Kaydet</button><button type="submit" ${f.durum === 'onaylandi' ? 'class="secondary"' : ''} data-onay="1" id="fa-onayla" ${kilitli ? 'disabled hidden' : ''}>${f.durum === 'onaylandi' ? 'Kaydet ve yeniden onayla' : 'Kaydet ve onayla'}</button></span>
          </div>
        </form>
      </div>
      <div class="fa-ay-ekler">
        ${(belgeTuru === 'genel_gider' || belgeTuru === 'hizmet') && !f.iptal_tarihi ? '<div class="card" id="fa-gider-baglanti"><span class="form-ipucu">Gider bağlantısı kontrol ediliyor…</span></div>' : ''}
        ${belgeTuru === 'alis' && f.kalemler.length && f.durum !== 'okunuyor' ? '<div id="fa-kampanya-kart"></div>' : ''}
        <details class="card" id="fa-ay-belge"><summary>Özgün belge, etiketler ve kısayollar</summary>
          ${kayitli() ? ozgunKart(f) : ''}
          ${f.iptal_tarihi || !kayitli() ? '' : `<div class="card" id="fa-arsiv-meta">
            <div class="fa-ay-arsiv">
              <button type="button" class="secondary" id="fa-favori-btn" aria-pressed="${f.favori ? 'true' : 'false'}" title="Favorilere ekle / çıkar">${f.favori ? 'Favorilerden çıkar' : 'Favorilere ekle'}</button>
              <label for="fa-etiket-girdi" class="form-ipucu">Etiketler</label>
              <input id="fa-etiket-girdi" type="text" value="${UI.esc((f.etiketler || []).join(', '))}" placeholder="Örn: kampanya, acil, denetim" maxlength="400" />
              <button type="button" class="secondary" id="fa-arsiv-kaydet">Arşiv bilgisini kaydet</button>
            </div>
          </div>`}
          <p class="form-ipucu" id="fa-kisayollar">Kısayollar: Ctrl+S kaydet · Ctrl+Enter kaydet ve onayla · Alt+N satır ekle · Ctrl+Z geri al · Ctrl+Y ileri al · F8 sonraki hata · Tablodan kopyalanan hücreler yapıştırılabilir · Esc listeye dön (bir alana yazmıyorken)</p>
          ${yzKullanimHtml(f.yz_kullanimi)}
        </details>
      </div>`;
    for (const id of acikBolumler) {
      const bolum = container.querySelector('#' + id);
      if (bolum && id !== 'fa-ay-diger') bolum.open = true;
    }

    const form = container.querySelector('#fa-form');
    const govde = form.querySelector('#fa-kalemler tbody');
    const favoriBtn = container.querySelector('#fa-favori-btn');
    const etiketGirdi = container.querySelector('#fa-etiket-girdi');
    const arsivKaydetBtn = container.querySelector('#fa-arsiv-kaydet');
    if (favoriBtn) {
      let favoriDurum = Boolean(f.favori);
      favoriBtn.addEventListener('click', UI.kilitli(async () => {
        favoriBtn.disabled = true;
        try {
          const r = await Api.put(`/api/faturalar/${f.id}/arsiv`, { favori: !favoriDurum });
          favoriDurum = Boolean(r.favori);
          favoriBtn.setAttribute('aria-pressed', favoriDurum ? 'true' : 'false');
          favoriBtn.textContent = favoriDurum ? 'Favorilerden çıkar' : 'Favorilere ekle';
          UI.toast(favoriDurum ? 'Fatura favorilere eklendi' : 'Fatura favorilerden çıkarıldı', 'success');
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          favoriBtn.disabled = false;
        }
      }));
    }
    if (arsivKaydetBtn && etiketGirdi) {
      arsivKaydetBtn.addEventListener('click', UI.kilitli(async () => {
        arsivKaydetBtn.disabled = true;
        try {
          const notDeger = form.elements.notlar ? form.elements.notlar.value : (f.notlar || '');
          const r = await Api.put(`/api/faturalar/${f.id}/arsiv`, {
            etiketler: etiketGirdi.value,
            notlar: notDeger
          });
          etiketGirdi.value = (r.etiketler || []).join(', ');
          UI.toast('Arşiv etiket ve notları kaydedildi', 'success');
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          arsivKaydetBtn.disabled = false;
        }
      }));
    }
    // Dar ekranda tablo yana kaydığı için sticky başlık sayfayı izlemez: başlık üst menünün altına indirilir
    const kalemTablosu = container.querySelector('#fa-kalemler');
    if (kalemTablosu) {
      const baslikIndir = () => {
        if (!kalemTablosu.isConnected) return window.removeEventListener('scroll', baslikIndir);
        const nav = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ez-nav-yukseklik')) || 0;
        const { top, height } = kalemTablosu.getBoundingClientRect();
        kalemTablosu.style.setProperty('--fa-baslik-kay', `${Math.round(Math.max(0, Math.min(nav - top, height - 2 * kalemTablosu.tHead.offsetHeight)))}px`);
      };
      window.addEventListener('scroll', baslikIndir, { passive: true });
      new ResizeObserver(baslikIndir).observe(container); // pencere ya da içerik boyu değişince kaydırma olmadan da yeri değişir
    }
    // Yan onizleme: secili sayfa degistirme, 90 derece dondurme, yakinlastirma ve secili sayfayi tam ekranda acma (formu bozmadan)
    const onizlemeKart = container.querySelector('.fa-onizleme-kart');
    // Alan vurgusu (Paket 21): seçili hücrenin kaynağındaki satır kutusu önizlemede çizilir
    let alanVurgula = null;
    if (onizlemeKart) {
      const onizleme = { sayfa: 1, olcek: 1, aci: 0, vurgu: null };
      const alan = onizlemeKart.querySelector('.fa-onizleme-alan');
      const kutu = onizlemeKart.querySelector('.fa-onizleme-kutu');
      const img = kutu.querySelector('img');
      const katman = kutu.querySelector('.fa-vurgu-katman');
      const vurguKutusu = katman.querySelector('.fa-vurgu-kutu');
      // PDF metin katmanı konumu sayfa biriminde: sayfa boyutu özgün belgenin metin katmanından bir kez alınır
      const pdfBoyutlari = new Map();
      const pdfSayfaBoyutu = async (belgeId, n) => {
        if (!pdfBoyutlari.has(belgeId)) pdfBoyutlari.set(belgeId, Api.get(`/api/faturalar/${f.id}/ozgun/${belgeId}/metin`).then((m) => m.sayfalar || []).catch(() => []));
        const s = (await pdfBoyutlari.get(belgeId)).find((x) => x.n === n);
        return s ? { genislik: s.genislik, yukseklik: s.yukseklik } : null;
      };
      const vurguyuYerlestir = () => {
        const v = onizleme.vurgu;
        const kutuYuzde = v && v.sayfa === onizleme.sayfa && img.naturalWidth
          ? FT.konumKutusu({ konum: v.konum, yol: v.yol, gorsel: { genislik: img.naturalWidth, yukseklik: img.naturalHeight }, pdfSayfa: v.pdfSayfa })
          : null;
        katman.hidden = !kutuYuzde;
        onizlemeKart.dataset.vurgu = kutuYuzde ? '1' : '0';
        if (!kutuYuzde) return;
        Object.assign(katman.style, { width: img.style.width, height: img.style.height, transform: img.style.transform });
        Object.assign(vurguKutusu.style, { left: `${kutuYuzde.sol}%`, top: `${kutuYuzde.ust}%`, width: `${kutuYuzde.en}%`, height: `${kutuYuzde.boy}%` });
      };
      const durumEl = onizlemeKart.querySelector('.fa-onizleme-durum');
      const baslik = `${f.tedarikci_ad || 'Fatura'}${f.fatura_no ? ' · ' + f.fatura_no : ''}`;
      const yerlestir = () => {
        if (!alan.clientWidth || !alan.clientHeight) return;
        const gw = img.naturalWidth || 600;
        const gh = img.naturalHeight || 800;
        const yan = onizleme.aci % 180 !== 0;
        const ew = yan ? gh : gw;
        const eh = yan ? gw : gh;
        // Dik sayfa alanın genişliğine oturur ve aşağı kayar: bütün sayfa sığdırılırsa yazılar okunmaz
        const sigma = Math.min((alan.clientWidth - 16) / ew, yan ? (alan.clientHeight - 16) / eh : 2, 2);
        const o = Math.max(0.05, sigma) * onizleme.olcek;
        kutu.style.width = `${Math.round(ew * o)}px`;
        kutu.style.height = `${Math.round(eh * o)}px`;
        img.style.width = `${Math.round(gw * o)}px`;
        img.style.height = `${Math.round(gh * o)}px`;
        img.style.transform = `translate(-50%, -50%) rotate(${onizleme.aci}deg)`;
        vurguyuYerlestir();
      };
      img.addEventListener('load', yerlestir);
      const cizim = () => {
        const adres = sayfalar[onizleme.sayfa - 1];
        if (img.getAttribute('src') !== adres) img.src = adres;
        img.alt = `Fatura sayfa ${onizleme.sayfa}`;
        onizlemeKart.dataset.seciliSayfa = String(onizleme.sayfa);
        onizlemeKart.dataset.aci = String(onizleme.aci);
        onizlemeKart.dataset.olcek = String(onizleme.olcek);
        durumEl.textContent = `Sayfa ${onizleme.sayfa} / ${sayfalar.length} · %${Math.round(onizleme.olcek * 100)}`;
        const oncekiBtn = onizlemeKart.querySelector('[data-onizleme="onceki"]');
        const sonrakiBtn = onizlemeKart.querySelector('[data-onizleme="sonraki"]');
        if (oncekiBtn) oncekiBtn.disabled = onizleme.sayfa <= 1;
        if (sonrakiBtn) sonrakiBtn.disabled = onizleme.sayfa >= sayfalar.length;
        onizlemeKart.querySelector('[data-onizleme="kucult"]').disabled = onizleme.olcek <= 0.25;
        onizlemeKart.querySelector('[data-onizleme="buyut"]').disabled = onizleme.olcek >= 5;
        onizlemeKart.querySelectorAll('.fa-onizleme-kucukler [data-sayfa]').forEach((b) => {
          const aktif = Number(b.dataset.sayfa) === onizleme.sayfa;
          b.classList.toggle('aktif', aktif);
          b.setAttribute('aria-pressed', aktif ? 'true' : 'false');
        });
        yerlestir();
      };
      const islem = {
        onceki: () => { if (onizleme.sayfa > 1) { onizleme.sayfa--; alan.scrollTo(0, 0); } },
        sonraki: () => { if (onizleme.sayfa < sayfalar.length) { onizleme.sayfa++; alan.scrollTo(0, 0); } },
        kucult: () => { onizleme.olcek = Math.max(0.25, Math.round((onizleme.olcek - 0.25) * 100) / 100); },
        buyut: () => { onizleme.olcek = Math.min(5, Math.round((onizleme.olcek + 0.25) * 100) / 100); },
        sigdir: () => { onizleme.olcek = 1; onizleme.aci = 0; alan.scrollTo(0, 0); },
        dondur: () => { onizleme.aci = (onizleme.aci + 90) % 360; },
        'tam-ekran': () => goruntuleyiciAc(view.kok || container, [{ id: f.id, baslik, sayfa_sayisi: f.sayfa_sayisi, guncelleme: f.guncelleme }], 0, onizleme.sayfa)
      };
      onizlemeKart.addEventListener('click', (e) => {
        const b = e.target.closest('[data-onizleme]');
        if (b) {
          const fn = islem[b.dataset.onizleme];
          if (!fn) return;
          fn();
          if (b.dataset.onizleme !== 'tam-ekran') cizim();
          return;
        }
        const s = e.target.closest('[data-sayfa]');
        if (s) {
          const hedef = Number(s.dataset.sayfa);
          if (hedef >= 1 && hedef <= sayfalar.length) {
            onizleme.sayfa = hedef;
            alan.scrollTo(0, 0);
            cizim();
            islem['tam-ekran']();
          }
        }
      });
      alan.addEventListener('wheel', (e) => {
        if (!e.ctrlKey) return;
        e.preventDefault();
        islem[e.deltaY < 0 ? 'buyut' : 'kucult']();
        cizim();
      }, { passive: false });
      const boyutGozlemcisi = new ResizeObserver(() => {
        if (onizlemeKart.isConnected) yerlestir();
        else boyutGozlemcisi.disconnect();
      });
      boyutGozlemcisi.observe(alan);
      cizim();
      // kaynak: { sayfa, konum, yol, ozgun_belge_id } ya da null (vurgu kalkar). Sayfa değişirse önizleme o sayfaya geçer.
      alanVurgula = async (kaynak) => {
        const v = kaynak && kaynak.konum && kaynak.sayfa >= 1 && kaynak.sayfa <= sayfalar.length ? { ...kaynak } : null;
        if (v && v.yol === 'pdf_metin') v.pdfSayfa = v.ozgun_belge_id ? await pdfSayfaBoyutu(v.ozgun_belge_id, v.sayfa) : null;
        if (!onizlemeKart.isConnected) return false;
        onizleme.vurgu = v;
        if (v && onizleme.sayfa !== v.sayfa) {
          onizleme.sayfa = v.sayfa;
          cizim();
        } else vurguyuYerlestir();
        // Yalnız önizleme alanı kaydırılır; sayfa kaydırılmaz (telefonda yazılan hücre ekrandan kaçmasın)
        if (v && !katman.hidden) {
          const a = alan.getBoundingClientRect();
          const b = vurguKutusu.getBoundingClientRect();
          if (b.top < a.top || b.bottom > a.bottom) alan.scrollTop += b.top - a.top - a.height / 3;
          if (b.left < a.left || b.right > a.right) alan.scrollLeft += b.left - a.left - 8;
        }
        return Boolean(v && !katman.hidden);
      };
    }
    // Uzerinde calisilan kalem satiri vurgulanir: resimle tabloyu yan yana karsilastirirken satir kaybolmasin
    govde.addEventListener('focusin', (e) => {
      const tr = e.target.closest('tr');
      govde.querySelectorAll('tr.fa-secili').forEach((x) => x !== tr && x.classList.remove('fa-secili'));
      tr?.classList.add('fa-secili');
    });
    // Tablodaki tutarlar belgenin para birimiyle yazılır; kutuda değiştirildiyse yeni yazılanla
    const formParasi = (n) => belgeParasi(n, form.elements.para_birimi?.value.trim().toUpperCase() || f.para_birimi);
    const ozet = () => {
      let net = 0;
      let kdv = 0;
      govde.querySelectorAll('tr').forEach((tr) => {
        const ad = deger(tr, 'urun_adi');
        const yazi = ad.parentElement.querySelector('.fa-ad-yazi');
        if (yazi.textContent !== ad.value) yazi.textContent = ad.title = ad.value;
        net += Number(tr.querySelector('[data-a=tutar]').value) || 0;
        kdv += Number(tr.querySelector('[data-a=kdv_tutari]').value) || 0;
      });
      form.querySelector('#fa-ozet').textContent = `Satırlar: KDV hariç ${formParasi(net)} · KDV ${formParasi(kdv)} · Toplam ${formParasi(net + kdv)}`;
    };
    // ---- Paket 21: tablo durumu (geri/ileri, yapıştırma, toplu düzenleme, hata gezintisi, sabit toplam, alan kaynağı) ----
    // Tablo DOM'dan durum nesnesine okunur; yapısal işlemler (böl, birleştir, yapıştır, toplu düzenle, geri al) saf işlevle
    // yeni durumu üretir ve tablo yeniden çizilir. Rozet bilgisi kalem kimliğiyle kalemMeta'dan gelir.
    const araclar = !kilitli;
    const kalemMeta = new Map(f.kalemler.map((k) => [String(k.id), k]));
    const satirlarEl = () => [...govde.querySelectorAll('tr')];
    const trOku = (tr) => {
      const s = {
        _elle: {}, _anahtar: tr.dataset.anahtar || '',
        _ds: { net: tr.dataset.net || '', oto: deger(tr, 'birim_fiyat')?.dataset.oto || '', kalemId: tr.dataset.kalemId || '', sira: tr.dataset.sira || '', ilac: tr.dataset.ilac || '', bagli: tr.dataset.bagli || '', parti: tr.dataset.parti || '', skt: tr.dataset.skt || '', guven: tr.dataset.guven || 'yuksek' }
      };
      for (const a of FT.ALANLAR) s[a] = kutuDegeri(deger(tr, a));
      for (const a of FT.OTOMATIK) if (deger(tr, a)?.dataset.elle) s._elle[a] = deger(tr, a).dataset.elle === 'belge' ? 'belge' : true;
      return s;
    };
    const tabloDurumu = () => satirlarEl().map(trOku);
    const satirGorunumu = (s) => {
      const meta = (s._anahtar && kalemMeta.get(s._anahtar)) || {};
      const v = { ...meta, _anahtar: s._anahtar || '' };
      for (const a of FT.ALANLAR) v[a] = s[a];
      Object.assign(v, { id: Number(s._ds.kalemId) || null, sira: Number(s._ds.sira) || null, parti_no: s._ds.parti || null, skt: s._ds.skt || null, guven: s._ds.guven || 'yuksek' });
      if (s._ds.ilac) {
        v.ilac_id = Number(s._ds.ilac);
        if (meta.ilac_kaynak === 'hafiza') v.ilac_kaynak = 'elle';
      } else v.ilac_id = s._ds.bagli && meta.ilac_kaynak === 'hafiza' ? meta.ilac_id : null;
      if (v.ilac_id !== meta.ilac_id) Object.assign(v, { ilac_kaynak: null, katalog_ad: secilenUrunler.get(v.ilac_id)?.ad ?? null });
      return v;
    };
    // Yalnız satırın katalog bağı yeniden yazılır; kutulardaki yazı ve odak yerinde kalır
    const baglantiYenile = (tr) => {
      const alan = tr.querySelector('.fa-bag-urun');
      if (alan) alan.innerHTML = baglantiHtml(satirGorunumu(trOku(tr)), kilitli);
    };
    const hucreKonumu = (el) => {
      const tr = el?.closest?.('#fa-kalemler tbody tr');
      if (!tr || !el.dataset?.a) return null;
      return { satir: satirlarEl().indexOf(tr), alan: el.dataset.a };
    };
    let yalnizSupheli = false;
    let yalnizHatali = false;
    let sonHatalar = [];
    const filtreleriUygula = () => {
      const hatali = new Set(sonHatalar.map((h) => h.satir));
      satirlarEl().forEach((tr, i) => {
        tr.hidden = (yalnizSupheli && tr.dataset.guven === 'yuksek') || (yalnizHatali && !hatali.has(i));
      });
    };
    const hataBilgi = form.querySelector('#fa-hata-bilgi');
    const hatalariIsaretle = () => {
      if (!araclar) return;
      sonHatalar = FT.hatalar(tabloDurumu());
      const satirlar = satirlarEl();
      govde.querySelectorAll('[aria-invalid="true"]').forEach((el) => {
        el.removeAttribute('aria-invalid');
        el.classList.remove('fa-hucre-kritik', 'fa-hucre-uyari');
        delete el.dataset.hata;
      });
      for (const h of sonHatalar) {
        const el = satirlar[h.satir]?.querySelector(`[data-a=${h.alan}]`);
        if (!el) continue;
        el.setAttribute('aria-invalid', 'true');
        el.classList.add(`fa-hucre-${h.seviye}`);
        el.dataset.hata = el.dataset.hata ? `${el.dataset.hata}; ${h.mesaj}` : h.mesaj;
      }
      // Düzeltilen barkodun eski rozeti kaydetmeyi beklemeden kalkar; barkod yine hatalıysa durur
      satirlar.forEach((tr) => {
        const barkod = deger(tr, 'barkod');
        const eksik = tr.querySelector('[data-kod=barkod_eksik]');
        const hatali = tr.querySelector('[data-kod=barkod_kontrol_hatali]');
        if (eksik) eksik.hidden = /^\d{8,14}$/.test(barkod.value.trim());
        if (hatali) hatali.hidden = !barkod.dataset.hata;
      });
      // Elle yazılan tutar miktar × fiyatla uyuşmuyorsa fark satırda yazıyla da görünür
      satirlar.forEach((tr) => {
        const el = deger(tr, 'tutar');
        const fark = el.dataset.elle === '1' ? tutarFarki(tr) : 0;
        const not = tr.querySelector('.fa-tutar-fark');
        not.hidden = Math.abs(fark) < 0.015;
        not.textContent = not.hidden ? '' : WebDil.t('miktar × fiyat: {tutar}', { tutar: formParasi(Number(el.value) - fark) });
      });
    };
    let kaynaklar = null;
    let kaynakKontrol = 0;
    const sabitKutu = form.querySelector('#fa-sabit-toplam');
    // Faturada yazan toplam boşsa fark "hesaplanamadı" görünür; eksik değer sıfır sayılmaz
    const sabitGuncelle = () => {
      const o = FT.ozet(tabloDurumu(), form.elements.toplam.value, kaynakKontrol, form.elements.iskonto?.value);
      const yaz = (t, metin, sinif = '') => {
        const s = sabitKutu.querySelector(`[data-t=${t}]`);
        s.textContent = metin;
        s.className = sinif;
      };
      const adet = (n) => n.toLocaleString('tr-TR', { maximumFractionDigits: 2 });
      const satirlar = tabloDurumu();
      // Belge indirimi düşüldüyse iki toplamın neden farklı olduğu yazılır
      const satirToplami = satirlar.reduce((t, s) => t + (Number(s.tutar) || 0) + (Number(s.kdv_tutari) || 0), 0);
      if (!o.haric && Math.abs(satirToplami - o.hesaplanan) > 0.005) form.querySelector('#fa-ozet').textContent = WebDil.t('Satır toplamı {satir} · indirim ve KDV etkisi {etki} · ödenecek {odenecek}', { satir: formParasi(satirToplami), etki: formParasi(o.hesaplanan - satirToplami), odenecek: formParasi(o.hesaplanan) });
      yaz('faturada', `Faturada yazan: ${o.faturada === null ? 'okunmadı' : formParasi(o.faturada)}`);
      yaz('hesaplanan', `Hesaplanan: ${formParasi(o.hesaplanan)}`);
      const tutarsiz = satirlarEl().filter((tr) => !tr.querySelector('.fa-tutar-fark').hidden).length;
      const satirUyarisi = tutarsiz ? WebDil.t('{n} satırda tutar, miktar × fiyatla uyuşmuyor', { n: tutarsiz }) : '';
      // Toplam tutsa bile yanlış satır varken "Fark yok" yazılmaz; fark varken satır uyarısı onun yanında ayrıca görünür
      const farkYerine = satirUyarisi && o.fark === 0;
      yaz('tutarsiz', farkYerine ? '' : satirUyarisi, satirUyarisi && !farkYerine ? 'badge danger' : '');
      if (farkYerine) yaz('fark', satirUyarisi, 'badge danger');
      else yaz('fark', o.fark === null ? 'Fark: hesaplanamadı' : o.fark === 0 ? 'Fark yok' : `Fark: ${formParasi(o.fark)}`, `badge ${o.fark === null ? 'warn' : o.fark === 0 ? 'ok' : 'danger'}`);
      yaz('kontrol', `Bakılacak alan: ${o.kontrol}`, `badge ${o.kontrol ? 'warn' : 'ok'}`);
      // Onaylı faturada bekleyen iş yoktur; onay geri alınırsa rozet yine görünür
      sabitKutu.querySelector('[data-t=kontrol]').hidden = f.durum === 'onaylandi';
      yaz('eslesmeyen', `Eşleşmeyen ürün: ${o.eslesmeyen}`, `badge ${o.eslesmeyen ? 'warn' : 'ok'}`);
      // Koli ile kutu tek sayıda toplanmaz
      const birimler = new Map();
      for (const s of satirlar) if (Number(s.miktar)) birimler.set(birimAdi(s.birim) || '', (birimler.get(birimAdi(s.birim) || '') || 0) + Number(s.miktar));
      const miktar = birimler.size > 1 ? [...birimler].map(([b, n]) => `${adet(n)} ${b || WebDil.t('birimsiz')}`).join(' + ') : adet(o.adet);
      yaz('adet', `Toplam adet: ${miktar}${o.mf ? ` + ${adet(o.mf)} MF` : ''} (${o.urun} ürün)`);
      sabitKutu.dataset.fark = o.fark === null ? '' : String(o.fark);
      form.querySelector('.fa-tablo-araclar h4').textContent = `Kalemler (${satirlarEl().length})`;
    };
    const tabloyuYaz = (satirlar, odak = null) => {
      govde.innerHTML = satirlar.map((s) => satirHtml(satirGorunumu(s))).join('');
      satirlarEl().forEach((tr, i) => {
        const s = satirlar[i];
        for (const a of FT.OTOMATIK) {
          const el = deger(tr, a);
          if (s._elle[a] && el.value !== '') el.dataset.elle = s._elle[a] === 'belge' ? 'belge' : '1';
          else delete el.dataset.elle;
        }
        if (s._ds.net) tr.dataset.net = '1';
        else delete tr.dataset.net;
        if (s._ds.oto) deger(tr, 'birim_fiyat').dataset.oto = '1';
        tr.dataset.ilac = s._ds.ilac || '';
        tr.dataset.bagli = s._ds.bagli || '';
      });
      ozet();
      hatalariIsaretle();
      filtreleriUygula();
      sabitGuncelle();
      if (odak) satirlarEl()[odak.satir]?.querySelector(`[data-a=${odak.alan}]`)?.focus();
    };
    const BASLIK_ALANLARI = ['tedarikci_ad', 'tedarikci_vkn', 'fatura_no', 'tarih', 'vade_tarihi', 'belge_turu', 'kaynak_fatura_id', 'iade_nedeni', 'fiyat_farki_yonu', 'odeme_sekli', 'ettn', 'para_birimi', 'vade_gunu', 'mal_hizmet_toplam', 'kdv_haric', 'iskonto', 'kdv', 'toplam', 'notlar', ...[0, 1, 2, 3].flatMap((n) => ['oran', 'matrah', 'kdv'].map((a) => `kdv_dilim_${n}_${a}`))];
    const kaynakFatura = window.KaynakFatura.bagla(form, f);
    const anlik = () => ({ baslik: Object.fromEntries(BASLIK_ALANLARI.map((a) => [a, form.elements[a]?.value ?? ''])), satirlar: tabloDurumu() });
    // Sunucunun bulduğu tutarsız alanlar (satır toplamı, matrah + KDV, vade günü) işaretlenir
    for (const t of f.tutarsiz_alanlar || []) {
      const el = t.kalem_sira ? govde.querySelectorAll('tr')[t.kalem_sira - 1]?.querySelector(`[data-a=${t.alan}]`) : form.elements[t.alan === 'kdv_dilimleri' ? 'kdv_dilim_0_matrah' : t.alan];
      if (!el) continue;
      el.setAttribute('aria-invalid', 'true');
      el.style.outline = '2px solid var(--warning)';
      el.title = el.title ? `${el.title}; ${t.mesaj}` : t.mesaj;
    }
    // Dar ekranda satır araçları tek menüde toplanır; düğmeler taşınır, işleri ve kimlikleri aynı kalır
    const aracMenusu = form.querySelector('#fa-satir-araclari');
    const satirAraclari = [...form.querySelectorAll('[data-satir-araci]')];
    const darEkran = window.matchMedia('(max-width: 800px)');
    const araclariYerlestir = () => {
      if (!form.isConnected) return darEkran.removeEventListener('change', araclariYerlestir);
      aracMenusu.open = false;
      aracMenusu.hidden = !darEkran.matches || !satirAraclari.length;
      if (darEkran.matches) aracMenusu.querySelector('.satir-menu-liste').append(...satirAraclari);
      else aracMenusu.before(...satirAraclari);
    };
    araclariYerlestir();
    darEkran.addEventListener('change', araclariYerlestir);
    const geriBtn = form.querySelector('#fa-tablo-geri');
    const ileriBtn = form.querySelector('#fa-tablo-ileri');
    let gecmis = null;
    const gecmisDugmeleri = () => {
      if (!gecmis) return;
      geriBtn.disabled = !gecmis.geriVar();
      ileriBtn.disabled = !gecmis.ileriVar();
    };
    let kayitliHal = null;
    const kaydedilmemisVar = () => kayitliHal !== null && !kaydediliyor && form.isConnected && JSON.stringify(anlik()) !== kayitliHal;
    // Revizyon çakışması: korunan.temel formun ilk açıldığı hal. Satırlar iki yerde de değiştiyse seçim yapılmadan kaydedilmez.
    let satirSecimi = null;
    const yazilaniKoruyarakCiz = () => ayrintiCiz(container, view, kaydedilmemisVar() || satirSecimi ? { ...anlik(), ...(satirSecimi ? { temel: korunan.temel } : {}) } : null);
    // Sekme kapanırken ya da yenilenirken yazılanlar sessizce kaybolmasın
    const ayrilmaUyarisi = (e) => {
      if (!form.isConnected) window.removeEventListener('beforeunload', ayrilmaUyarisi);
      else if (kaydedilmemisVar()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    // Kaydedilmemiş değişiklik varken listedeki sonuçlar eski hâle aittir
    const kontrolEskisi = () => {
      const eski = container.querySelector('#fa-kontrol .fa-kontrol-eski');
      if (!eski) return;
      const degisti = kaydedilmemisVar();
      eski.hidden = !degisti;
      for (const rozet of eski.parentElement.querySelectorAll('.badge')) if (rozet !== eski) rozet.hidden = degisti;
      bekleyeniYaz();
    };
    // Kaydetme çubuğu onayı neyin beklettiğini adıyla söyler. Değişiklik varken liste eskidir: önce kaydedilir.
    function bekleyeniYaz() {
      const bekleyen = form.querySelector('#fa-onay-bekleyen');
      const kutular = kilitli ? [] : [...container.querySelectorAll('#fa-kontrol [data-kontrol]:not(:checked)')];
      const eski = container.querySelector('#fa-kontrol .fa-kontrol-eski')?.hidden === false;
      bekleyen.hidden = !kutular.length;
      bekleyen.dataset.eski = eski ? '1' : '';
      if (!kutular.length) return;
      const ad = kutular[0].closest('label').querySelector('b').textContent;
      bekleyen.innerHTML = eski ? UI.esc(WebDil.t('Önce Kaydet: yeniden denetlenecek'))
        : `${UI.esc(WebDil.t('Onay için {n} konu kaldı', { n: kutular.length }))}<span class="fa-bekleyen-ad">: ${UI.esc(ad)}${kutular.length > 1 ? '…' : ''}</span>`;
    }
    const gecmiseYaz = () => {
      kontrolEskisi();
      if (!gecmis) return;
      gecmis.kaydet(anlik());
      gecmisDugmeleri();
    };
    const gecmisiUygula = (d) => {
      if (!d) return;
      const odak = hucreKonumu(document.activeElement);
      for (const [a, v] of Object.entries(d.baslik)) if (form.elements[a]) form.elements[a].value = v;
      kaynakFatura?.esitle();
      tabloyuYaz(d.satirlar, odak && odak.satir < d.satirlar.length ? odak : null);
      gecmisDugmeleri();
      kontrolEskisi();
      UI.toast(`${d.satirlar.length} satır geri yüklendi`);
    };
    const geriAl = () => {
      gecmiseYaz();
      gecmisiUygula(gecmis?.geriAl());
    };
    const ileriAl = () => {
      gecmiseYaz();
      gecmisiUygula(gecmis?.ileriAl());
    };
    const hataGit = (geri = false) => {
      hatalariIsaretle();
      if (!sonHatalar.length) {
        hataBilgi.textContent = 'Hatalı alan yok.';
        return;
      }
      const h = FT.sonrakiHata(sonHatalar, hucreKonumu(document.activeElement), geri);
      const tr = satirlarEl()[h.satir];
      tr.hidden = false;
      const el = tr.querySelector(`[data-a=${h.alan}]`);
      el.focus();
      try {
        el.select();
      } catch {
        /* sayı alanında seçim desteklenmeyebilir */
      }
      hataBilgi.textContent = `${sonHatalar.indexOf(h) + 1}/${sonHatalar.length} · ${h.satir + 1}. satır · ${FT.ALAN_ADI[h.alan]}: ${h.mesaj}`;
    };
    const secililer = () => satirlarEl().map((tr, i) => (tr.querySelector('[data-sec]')?.checked ? i : -1)).filter((i) => i >= 0);

    ozet();
    satirYardimcilari(form, govde, ozet, baglantiYenile);
    govde.addEventListener('input', ozet);
    let denetimGecikme;
    form.addEventListener('input', () => {
      clearTimeout(denetimGecikme);
      denetimGecikme = setTimeout(() => {
        if (!form.isConnected) return;
        hatalariIsaretle();
        sabitGuncelle();
        kontrolEskisi();
      }, 150);
    });
    form.addEventListener('change', (e) => {
      if (e.target.closest?.('.fa-tablo-araclar') || e.target.matches?.('[data-sec]')) return;
      gecmiseYaz();
    });
    govde.addEventListener('click', UI.kilitli(async (e) => {
      const tr = e.target.closest('tr');
      const i = tr ? satirlarEl().indexOf(tr) : -1;
      if (e.target.closest('[data-bol]')) {
        gecmiseYaz();
        const r = FT.bol(tabloDurumu(), i);
        tabloyuYaz(r.satirlar, { satir: r.odak, alan: 'miktar' });
        gecmiseYaz();
        return;
      }
      if (e.target.closest('[data-birlestir]')) {
        const satirlar = satirlarEl();
        let ust = i - 1;
        while (ust >= 0 && satirlar[ust].hidden) ust -= 1;
        if (ust < 0) return UI.toast('Birleştirilecek üst satır yok');
        gecmiseYaz();
        const r = FT.birlestir(tabloDurumu(), i, ust);
        if (r.hata) return UI.toast(r.hata, 'error');
        tabloyuYaz(r.satirlar, { satir: r.odak, alan: 'miktar' });
        gecmiseYaz();
        return;
      }
      if (e.target.closest('[data-sil]')) {
        gecmiseYaz();
        tr.remove();
        ozet();
        hatalariIsaretle();
        sabitGuncelle();
        gecmiseYaz();
        return;
      }
      // Onceki faturadan gelen yanlis baglanti: kaldirilir ve bu tedarikci icin unutulur
      const unut = e.target.closest('[data-unut]');
      if (unut) {
        unut.disabled = true;
        try {
          await Api.put(`/api/faturalar/${f.id}/kalem/${unut.dataset.unut}/ilac`, { ilac_id: null, revizyon: f.revizyon });
          UI.toast('Bağlantı kaldırıldı; bu tedarikçi için unutuldu', 'success');
          tr.dataset.ilac = '';
          tr.dataset.bagli = '';
          await yazilaniKoruyarakCiz();
        } catch (err) {
          unut.disabled = false;
          UI.toast(err.message, 'error');
        }
      }
    }));
    form.querySelector('#fa-ekle')?.addEventListener('click', () => {
      govde.insertAdjacentHTML('beforeend', satirHtml({}));
      govde.lastElementChild.querySelector('input').focus();
      hatalariIsaretle();
      sabitGuncelle();
      gecmiseYaz();
    });
    if (araclar) {
      // Tablolama programından kopyalanan bölge odaktaki hücreden başlayarak yazılır
      govde.addEventListener('paste', (e) => {
        const hedef = e.target.closest?.('[data-a]');
        const metin = e.clipboardData?.getData('text/plain') ?? '';
        if (!hedef || !FT.cokHucreliMi(metin)) return;
        e.preventDefault();
        gecmiseYaz();
        const konum = hucreKonumu(hedef);
        const r = FT.yapistir(tabloDurumu(), konum, FT.yapistirmaCoz(metin));
        tabloyuYaz(r.satirlar, konum);
        gecmiseYaz();
        UI.toast(`${r.degisen} hücre yapıştırıldı${r.eklenen ? `, ${r.eklenen} satır eklendi` : ''}${r.atlanan ? `; ${r.atlanan} hücre sayıya çevrilemediği ya da tabloya sığmadığı için atlandı` : ''}`, r.atlanan ? 'error' : 'success');
      });
      // Seçili satırlar sekmeyle ayrılmış metin olarak kopyalanır (hücrede metin seçiliyse tarayıcının kopyalaması geçerli)
      govde.addEventListener('copy', (e) => {
        const secili = secililer();
        if (!secili.length) return;
        const el = e.target;
        if (el?.matches?.('input[data-a]') && typeof el.selectionStart === 'number' && el.selectionStart !== el.selectionEnd) return;
        e.preventDefault();
        e.clipboardData.setData('text/plain', FT.kopyalaMetni(tabloDurumu(), secili));
        UI.toast(`${secili.length} satır kopyalandı`);
      });
      govde.addEventListener('focusin', (e) => {
        if (!e.target.matches?.('[data-a]')) return;
        hataBilgi.textContent = e.target.dataset.hata ? `${FT.ALAN_ADI[e.target.dataset.a]}: ${e.target.dataset.hata}` : '';
      });
      geriBtn.addEventListener('click', geriAl);
      ileriBtn.addEventListener('click', ileriAl);
      form.querySelector('#fa-sonraki-hata').addEventListener('click', () => hataGit(false));
      form.querySelector('#fa-yalniz-hatali').addEventListener('click', (e) => {
        yalnizHatali = !yalnizHatali;
        e.currentTarget.setAttribute('aria-pressed', String(yalnizHatali));
        e.currentTarget.classList.toggle('active', yalnizHatali);
        hatalariIsaretle();
        filtreleriUygula();
      });
      const topluUygula = () => {
        const alan = form.querySelector('#fa-toplu-alan').value;
        const secili = secililer();
        gecmiseYaz();
        const r = FT.topluDuzenle(tabloDurumu(), secili, alan, form.querySelector('#fa-toplu-deger').value);
        if (r.hata) return UI.toast(r.hata, 'error');
        tabloyuYaz(r.satirlar);
        const satirlar = satirlarEl();
        for (const i of secili) {
          const kutu = satirlar[i]?.querySelector('[data-sec]');
          if (kutu) kutu.checked = true;
        }
        gecmiseYaz();
        UI.toast(`${r.degisen} satırda ${FT.ALAN_ADI[alan]} güncellendi`, 'success');
      };
      form.querySelector('#fa-toplu-uygula').addEventListener('click', topluUygula);
      // Değer kutusunda Enter formu göndermez, toplu düzenlemeyi uygular
      form.querySelector('#fa-toplu-deger').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        topluUygula();
      });
    }
    // Seçili alanın kaynağı: okuma yolu, sayfa, güven, belgedeki satır ve önizlemede satır kutusu
    const kaynakBilgi = container.querySelector('#fa-kaynak-bilgi');
    let kaynakIstegi = 0;
    form.addEventListener('focusin', async (e) => {
      if (!kaynakBilgi) return;
      const el = e.target;
      let alanAdi;
      let ad;
      let kalemSira = null;
      if (el.matches?.('#fa-kalemler [data-a]')) {
        alanAdi = el.dataset.a;
        ad = `${satirlarEl().indexOf(el.closest('tr')) + 1}. satır ${FT.ALAN_ADI[alanAdi]}`;
        kalemSira = Number(el.closest('tr').dataset.sira) || null;
        if (!kalemSira) {
          kaynakBilgi.textContent = `${ad}: bu satır elle eklendi; belgede kaynağı yok.`;
          kaynakBilgi.dataset.alan = alanAdi;
          alanVurgula?.(null);
          return;
        }
      } else if (el.name && BASLIK_ALANLARI.includes(el.name)) {
        alanAdi = el.name;
        ad = el.closest('div')?.querySelector('label')?.textContent?.trim() || alanAdi;
      } else return;
      const istek = ++kaynakIstegi;
      const k = FT.kaynakBul(kaynaklar, { kalemSira, alan: alanAdi });
      kaynakBilgi.dataset.alan = alanAdi;
      if (!kaynaklar) {
        kaynakBilgi.textContent = `${ad}: alan kaynakları yükleniyor…`;
        return;
      }
      const parcalar = k
        ? [FT.YOL_ADI[k.yol] || 'kaynağı belirsiz', k.sayfa ? `sayfa ${k.sayfa}` : null, k.guven !== null && k.guven !== undefined ? `güven %${k.guven}` : null,
          k.kontrol ? `kontrol gerekli${k.gerekce ? ': ' + k.gerekce : ''}` : null, k.xml_yolu ? `XML: ${k.xml_yolu}` : null,
          k.orijinal_metin ? `belgedeki satır: “${k.orijinal_metin}”` : null].filter(Boolean)
        : ['kaynak kaydı yok (elle girilmiş ya da eski kayıt)'];
      kaynakBilgi.textContent = `${ad}: ${parcalar.join(' · ')}`;
      const cizildi = alanVurgula ? await alanVurgula(k) : false;
      if (istek !== kaynakIstegi || !kaynakBilgi.isConnected) return;
      if (k && !cizildi) kaynakBilgi.textContent += ' · belgede konum bilgisi yok';
      kaynakBilgi.dataset.vurgu = cizildi ? '1' : '0';
    });
    if (kayitli()) Api.get(`/api/faturalar/${f.id}/kaynaklar`).then((k) => {
      if (ayrintiOturumu !== oturum || !form.isConnected) return;
      kaynaklar = k.guncel || null;
      kaynakKontrol = k.guncel?.ozet?.kontrol_sayisi || 0;
      sabitGuncelle();
    }).catch(() => {});
    const elleGir = () => {
      container.querySelector('#fa-elle-kart')?.remove();
      if (!govde.querySelector('tr')) form.querySelector('#fa-ekle')?.click();
      if (!form.elements.tarih.value) form.elements.tarih.value = bugun();
      form.elements.tedarikci_ad.focus();
    };
    container.querySelector('#fa-elle-gir')?.addEventListener('click', elleGir);
    if (view.elleBasla) {
      view.elleBasla = false;
      elleGir();
    }
    // Elle yeni faturada kilitli tarih kayıttan önce söylenir; sonradan hiçbir işlem yapılamaz
    if (!kayitli()) Api.get('/api/ayarlar/donem-kilidi').then(({ tarih: kilit }) => {
      const girdi = form.elements.tarih;
      if (!kilit || !form.isConnected) return;
      girdi.insertAdjacentHTML('afterend', '<small class="badge warn" id="fa-kilit-uyari" role="status" style="white-space:normal" hidden></small>');
      const uyari = girdi.nextElementSibling;
      const goster = () => {
        uyari.hidden = !girdi.value || girdi.value > kilit;
        uyari.textContent = uyari.hidden ? '' : WebDil.t('Dönem kilitli ({gun}): bu tarihli fatura işlenemez.', { gun: UI.tarih(kilit) });
      };
      girdi.addEventListener('input', goster);
      goster();
    }).catch(() => {});
    if (araclar && f.durum !== 'onaylandi') satirlarEl().forEach(fiyatiTuret);
    hatalariIsaretle();
    sabitGuncelle();
    if (araclar) {
      gecmis = FT.gecmisOlustur(anlik());
      kayitliHal = JSON.stringify(anlik());
      if (korunan?.temel) {
        const guncel = anlik();
        const sonuc = FT.cakismaCoz(korunan.temel, korunan, guncel);
        const yerlestir = (satirlar) => {
          for (const [a, v] of Object.entries(sonuc.baslik)) if (form.elements[a]) form.elements[a].value = v;
          kaynakFatura?.esitle();
          tabloyuYaz(satirlar);
          gecmis.kaydet(anlik()); // seçilmeyen satırlara "Geri al" ile dönülür
          gecmisDugmeleri();
        };
        yerlestir(sonuc.satirlar);
        const sor = async () => {
          const secilen = await FT.cakismaPenceresi(sonuc, korunan, guncel, form);
          if (!secilen || !satirSecimi || !form.isConnected) return;
          satirSecimi = null;
          if (secilen === 'guncel') yerlestir(guncel.satirlar);
        };
        if (sonuc.satirKaynagi === 'sor') satirSecimi = sor;
        sor();
      } else if (korunan) {
        for (const [a, v] of Object.entries(korunan.baslik)) if (form.elements[a]) form.elements[a].value = v;
        kaynakFatura?.esitle();
        tabloyuYaz(korunan.satirlar);
        gecmis.kaydet(anlik());
      }
      gecmisDugmeleri();
      window.addEventListener('beforeunload', ayrilmaUyarisi);
    }
    const kaydetDugmesi = form.querySelector('button[type=submit]:not([data-onay])');
    const onayDugmesi = form.querySelector('#fa-onayla');
    const ayniFormMu = () =>
      view.kok === container &&
      view.acik === f.id &&
      container.isConnected &&
      container.contains(form);
    const formAktifMi = () => ayniFormMu() && container.getRootNode() === document;
    let kaydediliyor = false;
    // Yeni elle fatura: kayıt açılıp satırlar yazılır. Yazılamazsa boş kayıt bırakılmaz, form olduğu gibi kalır.
    const ilkKaydet = async (veri) => {
      const acilan = await Api.post('/api/faturalar/elle', {});
      try {
        const r = await Api.put(`/api/faturalar/${acilan.id}`, { ...veri, onayla: false, otomatik_stok: false, revizyon: acilan.revizyon });
        const ayni = ayniFormMu();
        f.id = acilan.id;
        f.revizyon = r.revizyon;
        if (ayni) view.acik = view.cizilenAyrinti = f.id;
        return r;
      } catch (err) {
        await Api.del(`/api/faturalar/${acilan.id}`).catch(() => {});
        throw err;
      }
    };
    // Elle girişte kutu kendiliğinden boştur; orada yapılan seçim öbür faturaların tercihini değiştirmez
    container.querySelector('#fa-stok-sec')?.addEventListener('change', (e) => {
      if (!['foto', 'xml'].includes(f.kaynak)) return;
      view.onayStokSec = e.target.checked;
      secimYaz(ONAY_STOK_ANAHTAR, view.onayStokSec);
    });
    // İlk kayıttan sonra onay olmadıysa: satırlar kayıtlı, engel kontrol listesinde görünür
    const onayEngeliniGoster = async (mesaj, stokSecili) => {
      await ayrintiCiz(container, view).catch((e) => UI.toast(e.message, 'error'));
      if (container.getRootNode() !== document) return;
      const stokKutusu = container.querySelector('#fa-stok-sec');
      if (stokKutusu) stokKutusu.checked = stokSecili;
      UI.toast(mesaj, 'error');
      container.querySelector('#fa-kontrol')?.scrollIntoView({ block: 'start' });
    };
    // Kayıt mükerrer diye reddedildiyse hangi faturayla çakıştığı bağlantısıyla yazılır (sunucu yalnız kendi şubesinden döner).
    // Hiçbir şeyi kaydedilmemiş boş taslak listede kalmasın diye silinmesi önerilir; silme yalnız düğmeyle yapılır.
    const cakismaGoster = (adaylar) => {
      const bosTaslak = kayitli() && f.kaynak === 'elle' && f.durum === 'bekliyor' && !f.kalemler.length && !f.sayfa_sayisi
        && !(f.ozgun_belgeler || []).length && !f.fatura_no && !f.tedarikci_ad && !f.toplam;
      const kutu = document.createElement('div');
      kutu.id = 'fa-cakisma';
      kutu.className = 'card';
      kutu.setAttribute('role', 'alert');
      kutu.style.cssText = 'margin-bottom:12px;border-left:4px solid var(--warning);display:flex;gap:10px;align-items:center;flex-wrap:wrap';
      kutu.innerHTML = `<span>Bu fatura daha önce girilmiş:</span>${adaylar.slice(0, 3).map((a) =>
        `<a href="#faturalar?fatura=${Number(a.id)}" data-cakisan="${Number(a.id)}">${UI.esc([a.fatura_no || `#${Number(a.id)}`, a.tarih && UI.tarih(a.tarih)].filter(Boolean).join(' · '))}</a>`).join('')}
        ${bosTaslak ? '<button type="button" class="secondary" data-taslak-sil>Taslağı sil</button>' : ''}`;
      kutu.addEventListener('click', UI.kilitli(async (e) => {
        const bag = e.target.closest('[data-cakisan]');
        if (bag) {
          e.preventDefault();
          if (kaydedilmemisVar() && !(await UI.onay('Bu faturada kaydedilmemiş değişiklik var. Diğer faturayı açarsanız yazdıklarınız kaybolur.', { baslik: 'Kaydedilmemiş değişiklik', onayMetni: 'Kaydetmeden aç', vazgecMetni: 'Faturada kal', tehlikeli: true }))) return;
          view.acik = Number(bag.dataset.cakisan);
        } else if (e.target.closest('[data-taslak-sil]')) {
          try {
            await Api.del(`/api/faturalar/${f.id}`, { revizyon: f.revizyon });
          } catch (err) {
            UI.toast(err.message, 'error');
            return;
          }
          view.acik = null;
          UI.toast('Taslak silindi', 'success');
        } else return;
        view.render(view.kok || container).catch((err) => UI.toast(err.message, 'error'));
      }));
      form.prepend(kutu);
      kutu.scrollIntoView({ block: 'nearest' });
    };
    form.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      if (kaydediliyor || kilitli || !formAktifMi()) return;
      form.querySelector('#fa-cakisma')?.remove();
      if (satirSecimi) return void satirSecimi();
      // Adı yazılmamış dolu satır kaydederken atılmasın; önce adı istenir
      const adsiz = satirlarEl().find((tr) => bos(deger(tr, 'urun_adi')) && ['barkod', 'miktar', 'birim_fiyat', 'tutar'].some((a) => !bos(deger(tr, a))));
      if (adsiz) {
        adsiz.hidden = false;
        deger(adsiz, 'urun_adi').focus();
        return UI.toast(WebDil.t('{n}. satırın ürün adı boş. Adını yazın ya da satırı silin.', { n: satirlarEl().indexOf(adsiz) + 1 }), 'error');
      }
      if (['iade', 'fiyat_farki'].includes(form.elements.belge_turu?.value) && !(await kaynakFatura?.hazir())) return;
      if (!formAktifMi()) return;
      // Miktarı olmayan satır bütün faturanın stoğa girişini durdurur: onaydan sonra değil, önce söylenir
      let stokIstendi = Boolean(form.querySelector('#fa-stok-sec')?.checked);
      if (stokIstendi && e.submitter?.dataset.onay && (form.elements.belge_turu?.value || 'alis') === 'alis') {
        const miktarsiz = satirlarEl().find((tr) => !bos(deger(tr, 'urun_adi')) && !(Number.isSafeInteger(Number(deger(tr, 'miktar').value)) && Number(deger(tr, 'miktar').value) > 0));
        if (miktarsiz) {
          const kutu = deger(miktarsiz, 'miktar');
          const stoksuz = await UI.onay(WebDil.t(bos(kutu)
            ? '{n}. satırın ({ad}) miktarı boş. Miktar yazılmadan bu faturadaki ürünler stoğa girmez.'
            : '{n}. satırın ({ad}) miktarı geçerli değil. Miktar düzeltilmeden bu faturadaki ürünler stoğa girmez.', { n: satirlarEl().indexOf(miktarsiz) + 1, ad: deger(miktarsiz, 'urun_adi').value.trim() }),
          { baslik: 'Miktar eksik', onayMetni: 'Stoğa almadan onayla', vazgecMetni: 'Miktarı yaz', tehlikeli: true });
          if (!formAktifMi()) return;
          if (!stoksuz) {
            miktarsiz.hidden = false;
            kutu.scrollIntoView({ block: 'center' });
            return void kutu.focus();
          }
          stokIstendi = false;
        }
      }
      const v = Object.fromEntries(new FormData(form));
      // KDV dilimleri satır satır alanlardan listeye çevrilir (boş satır atılır)
      v.kdv_dilimleri = [0, 1, 2, 3].map((n) => {
        const al = (a) => { const x = v[`kdv_dilim_${n}_${a}`]; delete v[`kdv_dilim_${n}_${a}`]; return x === undefined || x === '' ? null : Number(x); };
        return { oran: al('oran'), matrah: al('matrah'), kdv: al('kdv') };
      }).filter((d) => d.oran !== null && (d.matrah !== null || d.kdv !== null));
      const seciliTur = v.belge_turu || 'alis';
      v.belge_turu = seciliTur;
      v.kaynak_fatura_id = (seciliTur === 'iade' || seciliTur === 'fiyat_farki') && v.kaynak_fatura_id ? Number(v.kaynak_fatura_id) : null;
      v.iade_nedeni = seciliTur === 'iade' && v.iade_nedeni ? v.iade_nedeni : null;
      v.fiyat_farki_yonu = seciliTur === 'fiyat_farki' ? (v.fiyat_farki_yonu || 'borc_artiran') : null;
      const kalemler = [...govde.querySelectorAll('tr')]
        .map((tr) => ({ ...Object.fromEntries([...tr.querySelectorAll('[data-a]')].map((i) => [i.dataset.a, kutuDegeri(i)])), id: Number(tr.dataset.kalemId) || undefined, ilac_id: Number(tr.dataset.ilac) || null }))
        .filter((k) => k.urun_adi.trim());
      if (v.odeme_sekli === (f.odeme_sekli || 'belirsiz')) delete v.odeme_sekli;
      const onayla = Boolean(e.submitter && e.submitter.dataset.onay);
      const kontrol_onay = [...container.querySelectorAll('#fa-kontrol [data-kontrol]:checked')].map((c) => c.dataset.kontrol);
      kaydediliyor = true;
      form.setAttribute('aria-busy', 'true');
      const kaydetMetni = kaydetDugmesi ? kaydetDugmesi.textContent : 'Kaydet';
      const onayMetni = onayDugmesi ? onayDugmesi.textContent : 'Kaydet ve onayla';
      const kilitlenenler = [];
      form.querySelectorAll('input, select, textarea, button').forEach((el) => {
        if (!el.disabled) {
          el.disabled = true;
          kilitlenenler.push(el);
        }
      });
      if (onayla) {
        if (onayDugmesi) onayDugmesi.textContent = 'Onaylanıyor…';
      } else if (kaydetDugmesi) {
        kaydetDugmesi.textContent = 'Kaydediliyor…';
      }
      const kilidiAc = () => {
        form.removeAttribute('aria-busy');
        if (kaydetDugmesi) kaydetDugmesi.textContent = kaydetMetni;
        if (onayDugmesi) onayDugmesi.textContent = onayMetni;
        for (const el of kilitlenenler) {
          if (el.isConnected) el.disabled = false;
        }
      };
      let sonuc;
      let ilkKayit = false;
      const stokSecili = stokIstendi;
      try {
        const otomatik_stok = onayla && stokSecili;
        const govdeVerisi = { ...v, kalemler, onayla, otomatik_stok, kontrol_onay, revizyon: f.revizyon };
        if (!kayitli()) {
          sonuc = await ilkKaydet(govdeVerisi);
          govdeVerisi.revizyon = f.revizyon;
          ilkKayit = true;
        }
        // Tedarikçi bilinmiyorsa sunucu hiçbir şey yazmadan sorar; seçimle onay, stok ve borç birlikte yazılır
        if (!ilkKayit || onayla) sonuc = otomatik_stok
          ? await window.TedarikciSecimi.sorarak((ek) => Api.put(`/api/faturalar/${f.id}`, { ...govdeVerisi, ...ek, birim_sor: true, tedarikci_sor: true, skt_bos_sor: true, pesin_sor: true, mukerrer_sor: true }))
          : await Api.put(`/api/faturalar/${f.id}`, govdeVerisi);
        if (!sonuc) {
          kaydediliyor = false;
          if (ilkKayit && ayniFormMu()) return void await onayEngeliniGoster('Fatura kaydedildi, onaylanmadı.', stokSecili);
          if (ayniFormMu()) {
            kilidiAc();
            onayDurumu();
          }
          return;
        }
      } catch (err) {
        kaydediliyor = false;
        if (ilkKayit && ayniFormMu()) return void await onayEngeliniGoster(`Fatura kaydedildi, onaylanmadı. ${err.message}`, stokSecili);
        if (ayniFormMu()) {
          kilidiAc();
          if (err.data?.kod === 'revizyon_cakismasi') {
            // Yazılanlar atılmaz: güncel fatura çizilir, değiştirilen alanlar üzerine geri konur (faturaTablo.js cakismaCoz)
            ayrintiCiz(container, view, { ...anlik(), temel: JSON.parse(kayitliHal) }).catch((e) => UI.toast(e.message, 'error'));
            return;
          }
          if (formAktifMi()) UI.toast(err.message, 'error');
          // Duzeltmelerden sonra yeni bir sorun cikti: liste sunucunun gordugu haliyle yenilenir (formdaki yazilanlar kalir)
          if (err.data && Array.isArray(err.data.maddeler)) kontrolCiz(err.data.maddeler);
          else onayDurumu();
          if (err.data?.kod === 'kesin_mukerrer' && err.data.adaylar?.length) cakismaGoster(err.data.adaylar);
        }
        return;
      }
      if (!ayniFormMu()) {
        kaydediliyor = false;
        return;
      }
      if (formAktifMi() && !stokBildir(sonuc)) UI.toast(onayla ? 'Fatura onaylandı' : 'Fatura kaydedildi', 'success');
      try {
        await ayrintiCiz(container, view);
      } catch (err) {
        kaydediliyor = false;
        if (ayniFormMu()) {
          kilidiAc();
          onayDurumu();
          if (formAktifMi()) UI.toast(err.message, 'error');
        }
      }
    }));
    const tabloKisayoluMu = () => {
      const a = document.activeElement;
      if (!a || a === document.body) return true;
      return form.contains(a) && a.id !== 'fa-toplu-deger';
    };
    // Klavye kisayollari (ayrinti acikken). Sayfa yeniden cizilince eski dinleyici kendini kaldirir.
    const kisayol = (e) => {
      if (!form.isConnected) {
        document.removeEventListener('keydown', kisayol);
        return;
      }
      if (form.getRootNode() !== document) return;
      // Goruntuleyici ya da pencere aciksa kisayollar onlarindir
      if (document.querySelector('.fa-gorucu, .modal-backdrop')) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const tikla = (secici) => {
        const b = form.querySelector(secici);
        if (!b) return;
        if (!b.disabled) {
          e.preventDefault();
          b.click();
        } else if (kaydediliyor) {
          e.preventDefault();
        }
      };
      if (ctrl && (e.key === 's' || e.key === 'S')) tikla('button[type=submit]:not([data-onay])');
      else if (ctrl && e.key === 'Enter') tikla('#fa-onayla');
      else if (e.altKey && (e.key === 'n' || e.key === 'N')) tikla('#fa-ekle');
      // Tablo geçmişi ve hata gezintisi (Paket 21): odak formdayken; toplu değer kutusunda tarayıcının geri alması kalır
      else if (araclar && ctrl && !e.altKey && ['z', 'Z', 'y', 'Y'].includes(e.key) && tabloKisayoluMu()) {
        e.preventDefault();
        if (e.key === 'y' || e.key === 'Y' || e.shiftKey) ileriAl();
        else geriAl();
      } else if (araclar && e.key === 'F8' && !ctrl && !e.altKey) {
        e.preventDefault();
        hataGit(e.shiftKey);
      }
      // Esc bir alana yazarken basilirsa kaydedilmemis duzeltmeler kaybolmasin: yalnizca odak alanda degilken
      else if (e.key === 'Escape' && !e.defaultPrevented && !ctrl && !e.altKey && !(document.activeElement && document.activeElement.matches('input, textarea, select'))) {
        e.preventDefault();
        container.querySelector('#fa-geri').click();
      }
    };
    document.addEventListener('keydown', kisayol);

    container.querySelector('#fa-geri').addEventListener('click', async () => {
      if (kaydedilmemisVar() && !(await UI.onay('Bu faturada kaydedilmemiş değişiklik var. Listeye dönerseniz yazdıklarınız kaybolur.', { baslik: 'Kaydedilmemiş değişiklik', onayMetni: 'Kaydetmeden dön', vazgecMetni: 'Faturada kal', tehlikeli: true }))) return;
      if (!container.isConnected || view.acik !== f.id) return;
      view.acik = null;
      view.render(view.kok || container);
    });
    container.querySelector('#fa-yerel-oku')?.addEventListener('click', () =>
      SayfaIsleri.izle(view.kok || container, () => yerelOcrOku(container, view, f, oturum)));
    container.querySelector('#fa-ozgun-ekle')?.addEventListener('change', async (e) => {
      const dosya = e.target.files[0];
      e.target.value = '';
      if (!dosya) return;
      try {
        const res = await fetch(`/api/faturalar/${f.id}/ozgun?ad=${encodeURIComponent(dosya.name)}`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: dosya
        });
        const d = await res.json().catch(() => null);
        if (!res.ok) throw new Error(d?.error || 'Özgün belge kaydedilemedi');
        UI.toast(d.okuma_yolu === 'ocr' && d.uzanti === 'pdf' ? 'Özgün PDF saklandı; metin katmanı yok, OCR ile okunmalı' : 'Özgün belge saklandı', 'success');
        if (ayrintiOturumu === oturum) await yazilaniKoruyarakCiz();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });
    container.querySelector('#fa-supheli-suz')?.addEventListener('click', (e) => {
      yalnizSupheli = !yalnizSupheli;
      e.currentTarget.classList.toggle('active', yalnizSupheli);
      filtreleriUygula();
    });
    container.querySelector('#fa-supheli-uste')?.addEventListener('click', () => {
      const sira = { dusuk: 0, orta: 1, yuksek: 2 };
      const satirlar = [...govde.querySelectorAll('tr')];
      satirlar.sort((a, b) => (sira[a.dataset.guven] ?? 2) - (sira[b.dataset.guven] ?? 2));
      for (const tr of satirlar) govde.appendChild(tr);
      hatalariIsaretle();
      filtreleriUygula();
      gecmiseYaz();
    });
    const oku = container.querySelector('#fa-oku');
    if (oku)
      oku.addEventListener('click', UI.kilitli(async () => {
        if (f.kalemler.length && !(await UI.onay('Yeniden okununca elle yaptığınız düzeltmeler kaybolur. Devam edilsin mi?', { onayMetni: 'Yeniden oku', tehlikeli: true }))) return;
        // Belge bazında dış aktarım onayı (Paket 18): sayfalar yalnız bu onayla ya da şubenin kalıcı izniyle gider
        const kalici = await Api.get('/api/faturalar/yz-izni').then((d) => d.kalici_izin.acik, () => false);
        if (!kalici && !(await UI.onay('Bu faturanın sayfa görüntüleri okunmak üzere yapay zekâ hizmetine gönderilecek. Bu belge için onaylıyor musunuz?', { baslik: 'Dış hizmete gönderim', onayMetni: 'Gönder ve oku' }))) return;
        const kok = view.kok || container;
        try {
          await SayfaIsleri.izle(kok, async () => {
            await Api.post(`/api/faturalar/${f.id}/yeniden-oku`, { revizyon: f.revizyon, otomatik_stok: view.stokSec === true, dis_aktarim_onayi: true });
            return ocrSonucunuBekle(kok, view, f.id);
          });
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
    window.TedarikciSecimi?.fiyatNotuBagla(container, f.id, () => ayrintiCiz(container, view));
    const stokNedeni = container.querySelector('#fa-stok-nedeni');
    if (stokNedeni) window.TedarikciSecimi?.stokNotuBagla(stokNedeni, () => f.revizyon, () => ayrintiCiz(container, view), () => {
      if (!kaydedilmemisVar()) return true;
      UI.toast(WebDil.t('Önce yaptığınız değişiklikleri kaydedin.'), 'warning');
      return false;
    });
    const stok = container.querySelector('#fa-stok');
    stok?.addEventListener('click', () => malKabuleGit(f.id));
    // Fiyat farki faturasi: tedarikci cari hesabina islenir. Vergi numarasiyla eslesen tedarikci yoksa secilir.
    container.querySelector('#fa-borc-yaz')?.addEventListener('click', UI.kilitli(async () => {
      try {
        if (!(await window.TedarikciSecimi.borcuYaz({ id: f.id, revizyon: f.revizyon, tutar: f.borc_yazilmadi }))) return;
        await ayrintiCiz(container, view);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    container.querySelector('#fa-ff-isle')?.addEventListener('click', UI.kilitli(async (e) => {
      const dugme = e.currentTarget;
      const isle = async (tedarikciId) => {
        dugme.disabled = true;
        try {
          const r = await window.TedarikciSecimi.sorarak((ek) => Api.post(`/api/faturalar/${f.id}/tedarikci-hesabina-isle`,
            { ...ek, pesin_sor: true, ...(tedarikciId ? { tedarikci_id: tedarikciId } : {}), revizyon: f.revizyon }));
          if (!r) {
            dugme.disabled = false;
            return true;
          }
          UI.toast(`${r.tedarikci.firma_adi} hesabına ${UI.tl(r.tutar)} işlendi`, 'success');
          ayrintiCiz(container, view);
          return true;
        } catch (err) {
          dugme.disabled = false;
          if (err.data?.kod !== 'tedarikci_secin') UI.toast(err.message, 'error');
          return err.data?.kod === 'tedarikci_secin' ? null : true;
        }
      };
      if ((await isle(null)) !== null) return;
      let liste;
      try {
        liste = await Api.get('/api/tedarikciler');
      } catch (err) {
        return UI.toast(err.message, 'error');
      }
      const m = UI.openModal(`<h3>Tedarikçiyi seçin</h3>
        <p class="form-ipucu">Faturadaki vergi numarasıyla eşleşen tedarikçi yok. ${belgeParasi(f.toplam || 0, f.para_birimi)} hangi tedarikçinin hesabına fatura olarak işlensin?</p>
        <form id="fa-ff-form"><label for="fa-ff-ted">Tedarikçi</label>
          <select id="fa-ff-ted" required>${liste.map((t) => `<option value="${t.id}" ${f.tedarikci_ad && t.firma_adi === f.tedarikci_ad ? 'selected' : ''}>${UI.esc(t.firma_adi)}</option>`).join('')}</select>
          <div class="modal-actions"><button type="button" class="secondary" data-kapat>Vazgeç</button><button type="submit" ${liste.length ? '' : 'disabled'}>Hesaba işle</button></div></form>
        ${liste.length ? '' : '<p class="form-ipucu">Önce Tedarikçiler ekranından tedarikçiyi ekleyin.</p>'}`);
      m.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(m));
      m.querySelector('#fa-ff-form').addEventListener('submit', UI.kilitli(async (ev) => {
        ev.preventDefault();
        UI.closeModal(m);
        await isle(Number(m.querySelector('#fa-ff-ted').value));
      }));
    }));
    container.querySelector('#fa-sil')?.addEventListener('click', UI.kilitli(async () => {
      if (!(await UI.confirmSil('Fatura ve fotoğrafları silinsin mi?'))) return;
      try {
        await Api.del(`/api/faturalar/${f.id}`);
      } catch (err) {
        UI.toast(err.message, 'error');
        return;
      }
      view.acik = null;
      view.render(view.kok || container);
    }));
    const kontrolKutu = container.querySelector('#fa-kontrol');
    // Sorunlu maddelerin hepsi isaretlenmeden onay dugmesi kapali kalir
    const onayDurumu = () => {
      if (!kontrolKutu || kilitli) return;
      const eksik = [...kontrolKutu.querySelectorAll('[data-kontrol]:not(:checked)')].length;
      onayDugmesi.disabled = kaydediliyor || eksik > 0;
      bekleyeniYaz();
      onayDugmesi.title = eksik ? 'Önce kontrol listesindeki sorunlu maddeleri işaretleyin' : '';
    };
    // Birleşik kontrol kuralları (Paket 19): seviye, grup, kural kodu ve gerekçe; satıra bağlı kuralda satıra gidilir.
    // Kaydetme hatasında yalnız maddeler gelir; son kural listesi korunur.
    let sonKurallar = null;
    const satiraGit = (sira) => {
      const tr = govde.querySelector(`tr[data-sira="${Number(sira)}"]`);
      if (!tr) return UI.toast(`${sira}. satır tabloda yok (silinmiş ya da kaydedilmemiş olabilir)`);
      tr.hidden = false;
      const alan = deger(tr, 'urun_adi');
      if (alan.disabled) {
        tr.scrollIntoView({ block: 'center' });
        govde.querySelectorAll('tr.fa-secili').forEach((x) => x.classList.remove('fa-secili'));
        tr.classList.add('fa-secili');
      } else alan.focus();
    };
    const bilgiDetayi = form.querySelector('#fa-ay-bilgi');
    // Kapalı bölümde kalan hatalı alan gönderimi sessizce durdurmasın
    form.addEventListener('invalid', (e) => {
      const d = e.target.closest('details');
      if (d) d.open = true;
    }, true);
    const alanaGit = (ad) => {
      const el = form.elements[ad];
      if (!el) return;
      if (bilgiDetayi.contains(el)) bilgiDetayi.open = true;
      el.focus();
    };
    // Sıra numarası: geç gelen eski yanıt daha yeni sonucun üzerine yazmaz
    let kontrolSirasi = 0;
    function kontrolCiz(maddeler, kurallar) {
      if (!kontrolKutu) return;
      kontrolSirasi++;
      if (Array.isArray(kurallar)) sonKurallar = kurallar;
      kontrolKutu.innerHTML = kontrolKartiHtml(maddeler, kilitli, { kurallar: sonKurallar || [], uyarilar: f.uyarilar, kalemler: f.kalemler, onayli: f.durum === 'onaylandi' && Boolean(f.onay_kontrol), onaylandi: f.durum === 'onaylandi' });
      if (f.durum === 'onaylandi' && f.onay_kontrol) kontrolKutu.querySelectorAll('[data-kontrol]').forEach((c) => (c.checked = true));
      onayDurumu();
      kontrolEskisi();
    }
    // Eşleşmeyen satır: katalogdan ürün seçilir ya da yeni ürün açılıp bağlanır
    const urunBagla = async (tr, urun) => {
      const sira = Number(tr.dataset.sira);
      // Kaydedilmemiş düzeltme varsa ekran yenilenmez; bağlantı "Kaydet" ile yazılır
      if (!sira || gecmis?.geriVar()) {
        tr.dataset.ilac = String(urun.id);
        tr.dataset.bagli = '1';
        secilenUrunler.set(Number(urun.id), { ad: urun.ad, barkod: urun.barkod || null });
        // Yeni eklenen satırda ad ve barkod seçilen üründen dolar
        const adKutusu = deger(tr, 'urun_adi');
        if (bos(adKutusu)) {
          adKutusu.value = urun.ad;
          if (urun.barkod && bos(deger(tr, 'barkod'))) deger(tr, 'barkod').value = urun.barkod;
          ozet();
        }
        baglantiYenile(tr);
        sabitGuncelle();
        gecmiseYaz();
        return UI.toast('Ürün seçildi; kaydedince satıra bağlanır', 'success');
      }
      await Api.put(`/api/faturalar/${f.id}/kalem/${sira}/ilac`, { ilac_id: Number(urun.id), revizyon: f.revizyon });
      UI.toast('Satır katalogdaki ürüne bağlandı', 'success');
      await ayrintiCiz(container, view);
    };
    const urunSec = (tr) => {
      gecmiseYaz();
      const ad = deger(tr, 'urun_adi').value.trim();
      const barkod = deger(tr, 'barkod').value.trim();
      const yetkili = ['admin', 'eczaci'].includes(view.kullanici?.rol);
      const m = UI.openModal(`<h3>Ürün seç</h3>
        <p class="form-ipucu">Faturadaki satır: ${UI.esc(ad || 'adı boş')}${barkod ? ` · ${UI.esc(barkod)}` : ''}</p>
        <label for="fa-us-ara">Katalogda ara</label>
        <input id="fa-us-ara" type="search" autocomplete="off" placeholder="Ürün adı ya da barkod" value="${UI.esc(ad.split(/\s+/)[0] || barkod)}" />
        <div id="fa-us-liste" class="fa-us-liste" aria-live="polite"></div>
        ${yetkili ? `<details id="fa-us-yeni"><summary>Yeni ürün</summary><div id="fa-us-bulunan" aria-live="polite"></div><form id="fa-us-form" class="form-grid">
          <div><label for="fa-us-ad">Ürün adı</label><input id="fa-us-ad" name="ad" required maxlength="200" value="${UI.esc(ad)}" /></div>
          <div><label for="fa-us-barkod">Barkod</label><input id="fa-us-barkod" name="barkod" inputmode="numeric" maxlength="60" value="${UI.esc(barkod)}" /></div>
          <div><label for="fa-us-satis">Satış fiyatı (KDV dahil)</label><input id="fa-us-satis" name="satis_fiyati" type="text" inputmode="decimal" data-sayi-alan="2" data-nokta data-para required min="0" value="${UI.esc(deger(tr, 'psf').value)}" /></div>
          <div class="modal-actions"><button type="submit">Ürünü aç ve bağla</button></div></form></details>` : ''}
        <div class="modal-actions"><button type="button" class="secondary" data-kapat>Vazgeç</button></div>`);
      m.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(m));
      const liste = m.querySelector('#fa-us-liste');
      const ara = m.querySelector('#fa-us-ara');
      let bulunan = [];
      let listeden = [];
      let resmiSec = null;
      let istek = 0;
      const getir = async () => {
        const no = ++istek;
        const q = ara.value.trim();
        const [sonuc, resmi] = q.length < 2 ? [[], []] : await Promise.all([
          Api.get(`/api/faturalar/yardim/urun-ara?q=${encodeURIComponent(q)}`).catch(() => []),
          yetkili ? Api.get(`/api/titck/ara?aktif=1&q=${encodeURIComponent(q)}`).catch(() => []) : []
        ]);
        if (no !== istek || !m.isConnected) return;
        bulunan = sonuc;
        listeden = resmi.filter((t) => !t.katalogda).slice(0, 15);
        liste.innerHTML = sonuc.length
          ? sonuc.map((u) => `<button type="button" class="secondary" data-urun="${Number(u.id)}"><span>${UI.esc(u.ad)}</span><small class="form-ipucu">${UI.esc(u.barkod || '')}</small></button>`).join('')
          : `<p class="form-ipucu">${q.length < 2 ? 'En az iki harf yazın.' : `Katalogda bulunamadı.${yetkili ? ' Aşağıdan yeni ürün açabilirsiniz.' : ''}`}</p>`;
        if (listeden.length) liste.insertAdjacentHTML('beforeend', `<p class="form-ipucu">${WebDil.t('Bütün ilaç listesinden:')}</p>${listeden.map((t, i) => `<button type="button" class="secondary" data-listeden="${i}"><span>${UI.esc(t.ad)}</span><small class="form-ipucu">${UI.esc(t.barkod)}</small></button>`).join('')}`);
      };
      let gecikme;
      ara.addEventListener('input', () => { clearTimeout(gecikme); gecikme = setTimeout(getir, 250); });
      const bitir = async (urun) => {
        try {
          await urunBagla(tr, urun);
          UI.closeModal(m);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      };
      liste.addEventListener('click', UI.kilitli(async (e) => {
        const t = listeden[Number(e.target.closest('[data-listeden]')?.dataset.listeden ?? -1)];
        if (t) {
          resmiSec(t);
          m.querySelector('#fa-us-yeni').open = true;
          return m.querySelector('#fa-us-satis').focus();
        }
        const u = bulunan.find((x) => x.id === Number(e.target.closest('[data-urun]')?.dataset.urun));
        if (!u) return;
        // Adı satıra benzemeyen ürün yanlış tıklama olabilir: stoğu ve sonraki faturaları etkilediğinden bir kez sorulur
        try {
          const uyum = await Api.get(`/api/faturalar/yardim/urun-uyum?${new URLSearchParams({ ilac_id: u.id, ad, barkod })}`);
          if (!uyum.benziyor && !(await UI.onay(WebDil.t('Faturada "{satir}" yazıyor, seçtiğiniz ürün "{urun}". Yine de bağlansın mı?', { satir: ad, urun: u.ad }),
            { baslik: 'Ürün adları benzemiyor', onayMetni: 'Evet, bağla' }))) return;
        } catch (err) {
          return UI.toast(err.message, 'error');
        }
        await bitir(u);
      }));
      if (yetkili) resmiSec = yeniUrunBul(m, { ad, barkod });
      m.querySelector('#fa-us-form')?.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const v = Object.fromEntries(new FormData(e.target));
        try {
          // Adı değiştirilmeden resmî listeden seçilen ürün firma, ATC ve reçete türüyle açılır
          const resmi = e.target.dataset.resmi && e.target.dataset.resmi === `${v.barkod.trim()}|${v.ad.trim()}`;
          const u = await Api.post(resmi ? '/api/titck/urune-ekle' : '/api/ilaclar', { ad: v.ad.trim(), barkod: v.barkod.trim(), satis_fiyati: Number(v.satis_fiyati) });
          await bitir({ id: u.id, ad: v.ad.trim(), barkod: v.barkod.trim() });
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      getir();
    };
    govde.addEventListener('click', (e) => {
      const b = e.target.closest('[data-urun-sec], [data-urun-degistir]');
      if (b && !kaydediliyor) urunSec(b.closest('tr'));
    });
    if (kontrolKutu) {
      kontrolKutu.addEventListener('change', onayDurumu);
      form.querySelector('#fa-onay-bekleyen').addEventListener('click', (e) => (e.currentTarget.dataset.eski ? form.querySelector('button[type=submit]:not([data-onay])') : kontrolKutu.querySelector('[data-kontrol]:not(:checked)'))?.focus());
      kontrolKutu.addEventListener('click', UI.kilitli(async (e) => {
        const git = e.target.closest('.fa-satira-git');
        if (git) return git.dataset.satir ? satiraGit(git.dataset.satir) : alanaGit(git.dataset.alan);
        const sec = e.target.closest('[data-urun-sec]');
        if (sec && !kaydediliyor) {
          const tr = govde.querySelector(`tr[data-sira="${Number(sec.dataset.urunSec)}"]`);
          if (tr) urunSec(tr);
          return;
        }
        const b = e.target.closest('[data-bagla]');
        if (!b || kaydediliyor) return;
        b.disabled = true;
        try {
          await Api.put(`/api/faturalar/${f.id}/kalem/${b.dataset.bagla}/ilac`, { ilac_id: Number(b.dataset.ilacId), revizyon: f.revizyon });
          UI.toast('Satır katalogdaki ürüne bağlandı', 'success');
          if (kaydedilmemisVar()) {
            const tr = govde.querySelector(`tr[data-sira="${Number(b.dataset.bagla)}"]`);
            if (tr) tr.dataset.ilac = String(Number(b.dataset.ilacId));
          }
          await yazilaniKoruyarakCiz();
        } catch (err) {
          b.disabled = false;
          UI.toast(err.message, 'error');
        }
      }));
      const ilkSira = kontrolSirasi;
      Api.get(`/api/faturalar/${f.id}/kontrol`)
        .then((k) => {
          if (kontrolSirasi !== ilkSira) return;
          // Yanıt başka bir kayda aitse (arada başka yerde değişmiş) bu forma yazılmaz; güncel fatura açılır
          if (k.revizyon !== undefined && k.revizyon !== f.revizyon) {
            if (formAktifMi() && !kaydedilmemisVar()) return ayrintiCiz(container, view);
            kontrolKutu.innerHTML = '<span class="form-ipucu">Fatura başka yerde değişti. Kaydedince yeniden denetlenecek.</span>';
            return;
          }
          kontrolCiz(k.maddeler, k.kurallar);
        })
        .catch(() => kontrolSirasi === ilkSira && (kontrolKutu.innerHTML = '<span class="form-ipucu">Kontrol listesi yüklenemedi.</span>'));
    }
    const turSecici = form.querySelector('#fa-belge-tipi');
    if (turSecici) {
      const turAlanlariniGuncelle = () => {
        const t = turSecici.value;
        const k = form.querySelector('[data-tur-alan="kaynak"]');
        const i = form.querySelector('[data-tur-alan="iade_nedeni"]');
        const y = form.querySelector('[data-tur-alan="fiyat_farki_yonu"]');
        if (k) k.hidden = !(t === 'iade' || t === 'fiyat_farki');
        if (i) i.hidden = t !== 'iade';
        if (y) y.hidden = t !== 'fiyat_farki';
      };
      turSecici.addEventListener('change', turAlanlariniGuncelle);
    }
    container.querySelector('#fa-stok-geri-al')?.addEventListener('click', UI.kilitli(() => {
      const m = UI.openModal(`<h3>Stok girişini geri al</h3>
        <p class="form-ipucu">Bu faturayla stoğa giren ürünler stoktan düşülür, tedarikçi borcu ters kayıtla kapatılır. Kayıtlar silinmez; işlem geçmişte görünür. Ürünlerden satılan varsa işlem yapılmaz. Fatura daha önce girilmiş mala bağlandıysa yalnız bağlantı kaldırılır; stok değişmez, eski borç geri gelir.</p>
        <form id="fa-geri-al-form">
          <label for="fa-geri-al-neden">Geri alma nedeni</label>
          <input id="fa-geri-al-neden" name="neden" required minlength="3" maxlength="300" placeholder="Örn: Yanlış faturayla stoğa alındı" />
          <div class="modal-actions"><button type="button" class="secondary" data-kapat>Vazgeç</button><button type="submit" class="danger">Stok girişini geri al</button></div>
        </form>`);
      m.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(m));
      m.querySelector('#fa-geri-al-form').addEventListener('submit', UI.kilitli(async (ev) => {
        ev.preventDefault();
        const gerekce = m.querySelector('#fa-geri-al-neden').value.trim();
        if (gerekce.length < 3) return UI.toast('Geri alma nedenini yazın (en az 3 harf)', 'error');
        const btn = m.querySelector('button[type="submit"]');
        btn.disabled = true;
        try {
          const r = await Api.post(`/api/faturalar/${f.id}/stok-girisini-geri-al`, { gerekce, revizyon: f.revizyon });
          UI.closeModal(m);
          if (r.baglanti_kaldirildi) UI.toast(WebDil.t('Faturanın daha önce girilen malla bağlantısı kaldırıldı; o giriş stokta kaldı.'), 'success');
          if (!r.baglanti_kaldirildi || r.geri_alinan_adet) UI.toast(`Stok girişi geri alındı: ${Number(r.geri_alinan_adet || 0).toLocaleString('tr-TR')} kutu stoktan düşüldü. Faturayı düzenleyip yeniden stoğa alabilirsiniz.`, 'success');
          for (const u of r.uyarilar || []) UI.toast(u, 'info');
          if (ayrintiOturumu === oturum) await ayrintiCiz(container, view);
        } catch (err) {
          btn.disabled = false;
          UI.toast(err.message, 'error');
        }
      }));
    }));
    container.querySelector('#fa-ters-islem')?.addEventListener('click', UI.kilitli(() => {
      const m = UI.openModal(`<h3>Cari ters kayıt</h3>
        <p class="form-ipucu">Bu faturanın tedarikçi cari hareketi silinmez; ters yönde düzeltme kaydı oluşturulur.</p>
        <form id="fa-ters-form">
          <label for="fa-ters-gerekce">Düzeltme gerekçesi</label>
          <input id="fa-ters-gerekce" name="gerekce" required maxlength="300" placeholder="Örn: Yanlış tutar veya mükerrer cari kayıt" />
          <div class="modal-actions"><button type="button" class="secondary" data-kapat>Vazgeç</button><button type="submit">Ters kayıt oluştur</button></div>
        </form>`);
      m.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(m));
      m.querySelector('#fa-ters-form').addEventListener('submit', UI.kilitli(async (ev) => {
        ev.preventDefault();
        const gerekce = m.querySelector('#fa-ters-gerekce').value.trim();
        if (!gerekce) return;
        const btn = m.querySelector('button[type="submit"]');
        btn.disabled = true;
        try {
          await Api.post(`/api/faturalar/${f.id}/ters-islem`, { gerekce, revizyon: f.revizyon });
          UI.closeModal(m);
          UI.toast('Cari ters kayıt oluşturuldu', 'success');
          if (ayrintiOturumu === oturum) await ayrintiCiz(container, view);
        } catch (err) {
          btn.disabled = false;
          UI.toast(err.message, 'error');
        }
      }));
    }));
    const giderKart = container.querySelector('#fa-gider-baglanti');
    if (giderKart) {
      const giderBaglantiCiz = async () => {
        try {
          const [oneriVeri, katVeri] = await Promise.all([
            Api.get(`/api/giderler/fatura-onerisi/${f.id}`),
            Api.get('/api/giderler/kategoriler')
          ]);
          if (ayrintiOturumu !== oturum || !giderKart.isConnected) return;
          const katListe = katVeri.ayrintili || [];
          const katAd = (kod) => katListe.find((k) => k.kod === kod)?.ad || kod || 'Diğer';
          const tipAd = (t) => (t === 'sabit' ? 'Sabit gider' : t === 'degisken' ? 'Değişken gider' : 'Belirlenmemiş');
          if (oneriVeri.bagli_gider) {
            const g = oneriVeri.bagli_gider;
            giderKart.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <span class="badge ok">✓ İşletme giderine bağlı (#${Number(g.id)})</span>
              <span><b>${UI.esc(katAd(g.alt_kategori || g.kategori))}</b> · ${tipAd(g.gider_tipi)} · ${UI.tl(g.tutar)} · ${UI.esc(UI.tarih(g.tarih))}</span>
              <a class="dugme secondary" href="#giderler">Giderleri aç</a>
            </div>
            <p class="form-ipucu" style="margin:6px 0 0">Bu belge tekil kaynak olarak işletme giderine bağlıdır; ikinci kez bağlanamaz. Tutar ve tarih faturadan gelir.</p>`;
            return;
          }
          const oneri = oneriVeri.oneri || {};
          const onayli = f.durum === 'onaylandi';
          giderKart.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
              <b>İşletme giderine tekil bağlantı</b>
              <span class="form-ipucu">${UI.esc(oneri.neden || '')}</span>
            </div>
            <form id="fa-gider-bagla-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
              <div><label for="fa-gb-kat">Gider kategorisi</label><select id="fa-gb-kat" name="alt_kategori">${katListe.map((k) => `<option value="${UI.esc(k.kod)}" ${oneri.alt_kategori === k.kod ? 'selected' : ''}>${UI.esc(k.ad)}</option>`).join('')}</select></div>
              <div><label for="fa-gb-tip">Gider tipi</label><select id="fa-gb-tip" name="gider_tipi">
                <option value="" ${!oneri.gider_tipi ? 'selected' : ''}>Belirlenmemiş</option>
                <option value="sabit" ${oneri.gider_tipi === 'sabit' ? 'selected' : ''}>Sabit</option>
                <option value="degisken" ${oneri.gider_tipi === 'degisken' ? 'selected' : ''}>Değişken</option>
              </select></div>
              <div style="flex:1;min-width:180px"><label for="fa-gb-acik">Açıklama</label><input id="fa-gb-acik" name="aciklama" maxlength="500" value="${UI.esc([f.tedarikci_ad, f.fatura_no].filter(Boolean).join(' · '))}" /></div>
              <button type="submit" id="fa-gb-btn" ${onayli ? '' : 'disabled'} title="${onayli ? 'Bu faturayı tekil gider kaydı olarak bağlar' : 'Önce faturayı onaylayın'}">İşletme giderine bağla</button>
            </form>
            ${onayli ? '' : '<p class="form-ipucu" style="margin:6px 0 0">Önce faturayı onaylayın; onaysız belge işletme gider toplamına girmez.</p>'}`;
          const katSel = giderKart.querySelector('#fa-gb-kat');
          const tipSel = giderKart.querySelector('#fa-gb-tip');
          katSel?.addEventListener('change', () => {
            const sec = katListe.find((k) => k.kod === katSel.value);
            if (sec && sec.onerilen_tip && tipSel) tipSel.value = sec.onerilen_tip;
          });
          giderKart.querySelector('#fa-gider-bagla-form')?.addEventListener('submit', UI.kilitli(async (ev) => {
            ev.preventDefault();
            const btn = giderKart.querySelector('#fa-gb-btn');
            btn.disabled = true;
            const fd = new FormData(ev.currentTarget);
            try {
              const r = await Api.post('/api/giderler/faturadan', {
                fatura_id: f.id,
                alt_kategori: fd.get('alt_kategori') || undefined,
                gider_tipi: fd.get('gider_tipi') || undefined,
                aciklama: fd.get('aciklama') || undefined
              });
              UI.toast(r.tekrar ? 'Bu fatura zaten işletme giderine bağlı' : 'Fatura işletme giderine bağlandı', r.tekrar ? 'warn' : 'success');
              await giderBaglantiCiz();
            } catch (err) {
              btn.disabled = false;
              UI.toast(err.message, 'error');
            }
          }));
        } catch {
          if (giderKart.isConnected) giderKart.innerHTML = '<span class="form-ipucu">Gider bağlantısı bilgisi yüklenemedi.</span>';
        }
      };
      giderBaglantiCiz();
    }
    const kampanyaKart = container.querySelector('#fa-kampanya-kart');
    if (kampanyaKart) {
      Api.get(`/api/tedarikciler/kampanyalar/fatura/${f.id}`).then((k) => {
        if (ayrintiOturumu !== oturum || !kampanyaKart.isConnected) return;
        const farklar = [...(k.kesin_kayip || []), ...(k.olasi_fark || []), ...(k.cakismalar || [])];
        if (!farklar.length) return;
        kampanyaKart.className = 'card';
        kampanyaKart.style.marginBottom = '12px';
        kampanyaKart.style.borderLeft = `4px solid var(--${k.kesin_kayip?.length ? 'warning' : 'btn-bg'})`;
        kampanyaKart.innerHTML = `<b>Kampanya kontrolü</b>
          <ul style="margin:6px 0 0;padding-left:18px">${farklar.map((x) => {
            const dogrulanmis = x.dogrulama === 'sozlesme';
            const tutar = x.yaklasik_tutar != null ? ` · yaklaşık ${UI.tl(x.yaklasik_tutar)}` : '';
            const etiket = dogrulanmis ? '<span class="badge warn">Sözleşmeli</span>' : '<span class="badge muted">Doğrulanmamış</span>';
            return `<li>${etiket} ${UI.esc(x.mesaj || x.neden || 'Kampanya farkı')}${tutar}</li>`;
          }).join('')}</ul>`;
      }).catch(() => {});
    }
    if (kilitli) form.querySelectorAll('input, select, button').forEach((el) => (el.disabled = true));
    container.querySelector('#fa-odeme-kaydet')?.addEventListener('click', UI.kilitli(async (e) => {
      const dugme = e.currentTarget;
      const secim = container.querySelector('#fa-odeme-sekli-sec');
      if (!secim || secim.value === (f.odeme_sekli || 'belirsiz')) return UI.toast('Ödeme şekli değişmedi', 'info');
      dugme.disabled = true;
      try {
        await Api.put(`/api/faturalar/${f.id}/odeme-sekli`, { odeme_sekli: secim.value, revizyon: f.revizyon });
        UI.toast('Ödeme şekli kaydedildi', 'success');
        await ayrintiCiz(container, view);
      } catch (err) {
        if (dugme.isConnected) dugme.disabled = false;
        UI.toast(err.message, 'error');
        if (err.data?.kod === 'revizyon_cakismasi') ayrintiCiz(container, view).catch(() => {});
      }
    }));
    if (f.durum === 'okunuyor' && !izlenenFaturalar.has(f.id)) yoklamayiKur(container, () => ayrintiCiz(container, view).catch(() => {}));
  }

  // ---- Depo karsilastirmasi ----
  // Depo cari ekstresi (CSV/TXT/Excel/PDF) secilen tedarikcinin faturalariyla karsilastirilir ve uyusmazliklar takip edilir
  async function ekstreCiz(container, view) {
    let tedarikciler = [];
    let sorumlular = [];
    try {
      const [ozet, ekip] = await Promise.all([
        Api.get('/api/faturalar/ozet'),
        Api.get('/api/gorevler/ekip').catch(() => [])
      ]);
      tedarikciler = ozet.tedarikciler || [];
      sorumlular = (Array.isArray(ekip) ? ekip : []).filter((u) => u.rol === 'admin' || u.rol === 'eczaci');
    } catch (err) {
      UI.toast(err.message, 'error');
    }
    if (!sorumlular.length && view.kullanici?.id) {
      sorumlular = [{ id: view.kullanici.id, ad_soyad: view.kullanici.ad_soyad || view.kullanici.kullanici_adi || 'Mevcut kullanıcı', rol: view.kullanici.rol }];
    }
    if (!container.isConnected) return;
    container.innerHTML = `
      <div class="card" style="margin-bottom:12px">
        <p class="form-ipucu">Deponun gönderdiği cari ekstreyi (Excel, CSV, TXT ya da metinli PDF; "Tarih", "Belge/Fatura No", "Borç", "Alacak" sütunları) seçin. Ekstrede olup burada olmayan faturalar, tutarı farklı olanlar ve ekstrede görünmeyen faturalar listelenir. Belge numarası olmayan alacak satırları ödeme sayılır. <b>Önizleme salt okunurdur; ekstre farkları tedarikçi borcuna otomatik eklenmez.</b></p>
        <form id="ek-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
          <div><label for="ek-ted">Tedarikçi</label><select id="ek-ted" required>${tedarikciler.map((t) => `<option value="${UI.esc(t.ad)}" ${view.ekstreTed === t.ad ? 'selected' : ''}>${UI.esc(t.ad)} (${t.adet})</option>`).join('')}</select></div>
          <div><label for="ek-dosya">Ekstre dosyası</label><input id="ek-dosya" type="file" accept=".csv,.txt,.xlsx,.xls,.pdf,text/csv,text/plain,application/pdf" required /></div>
          <button type="submit" ${tedarikciler.length ? '' : 'disabled'}>Karşılaştır</button>
        </form>
        <div id="ek-sonuc"></div>
      </div>
      <div class="card" id="ek-takip-kart">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
          <h4 style="margin:0;flex:1">Kayıtlı uyuşmazlık takibi</h4>
          <div style="display:flex;gap:6px;flex-wrap:wrap" id="ek-takip-suzgec">
            <button type="button" class="secondary active" data-ek-suz="tumu">Tümü</button>
            <button type="button" class="secondary" data-ek-suz="acik">Açık</button>
            ${Object.entries(UYUSMAZLIK_DURUMLARI).map(([k, [ad]]) => `<button type="button" class="secondary" data-ek-suz="${k}">${ad}</button>`).join('')}
          </div>
        </div>
        <div id="ek-takip-liste"><p class="form-ipucu">Uyuşmazlık kayıtları yükleniyor…</p></div>
      </div>`;
    const sonuc = container.querySelector('#ek-sonuc');
    const takipListe = container.querySelector('#ek-takip-liste');
    let kayitliMap = new Map();
    let kayitliListe = [];
    let takipSuzgec = 'tumu';
    let sonGovde = null;
    let sonSonuc = null;
    let sonUyusmazlikMap = new Map();
    const sorumluAdi = (id) => {
      if (!id) return 'Atanmadı';
      return sorumlular.find((u) => u.id === id)?.ad_soyad || `Kullanıcı #${id}`;
    };
    const durumRozetHtml = (d) => {
      const [ad, sinif] = UYUSMAZLIK_DURUMLARI[d] || [d || 'İncelenecek', 'muted'];
      return `<span class="badge ${sinif}">${UI.esc(ad)}</span>`;
    };
    const faturaAcDugmesi = (id, etiket) => (id ? `<button type="button" class="secondary" data-ek-fatura="${Number(id)}" title="Fatura ayrıntısını aç">${UI.esc(etiket || '#' + id)}</button>` : '');
    const kopyala = async (metin) => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(metin);
          return true;
        }
      } catch {
        /* fallback */
      }
      const ta = document.createElement('textarea');
      ta.value = metin;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    };
    function mesajModalAc(bilgi) {
      const taslak = ekstreMesajTaslagoHazirla(bilgi);
      const m = UI.openModal(`<h3>Depoya gönderimsiz mesaj taslağı</h3>
        <p class="form-ipucu">Bu taslak hiçbir yere otomatik gönderilmez. Metni kontrol edip kopyalayarak kendi iletişim kanalınızdan iletebilirsiniz.</p>
        <label for="ek-mesaj-metin">Mesaj metni</label>
        <textarea id="ek-mesaj-metin" rows="10" style="width:100%;box-sizing:border-box">${UI.esc(taslak)}</textarea>
        <div class="modal-actions">
          <button type="button" class="secondary" data-kapat>Kapat</button>
          <button type="button" id="ek-mesaj-kopyala">Metni kopyala</button>
        </div>`);
      m.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(m));
      m.querySelector('#ek-mesaj-kopyala').addEventListener('click', async () => {
        const ok = await kopyala(m.querySelector('#ek-mesaj-metin').value);
        UI.toast(ok ? 'Mesaj taslağı panoya kopyalandı' : 'Kopyalanamadı; metni elle seçip kopyalayın', ok ? 'success' : 'warn');
      });
    }
    function takipModalAc({ anahtar, mevcut, kategori, kanit, tedarikci }) {
      const k = kanit || mevcut?.kanit || {};
      const kaynakMetni = ekstreKaynakMetni(k.ekstre?.kaynak || k.satirlar?.[0]?.kaynak || (kategori === 'sadece_ekstrede' ? k.kaynak : null));
      const varsayilanRef = mevcut?.belge_referansi ?? k.ekstre?.belge_no ?? k.fatura?.fatura_no ?? k.belge_no ?? k.fatura_no ?? '';
      const varsayilanFaturaId = mevcut?.belge_fatura_id ?? k.fatura?.id ?? (kategori === 'sadece_bizde' ? k.id : null) ?? '';
      const varsayilanDurum = mevcut?.durum || 'incelenecek';
      const varsayilanSorumlu = mevcut?.sorumlu_id ?? view.kullanici?.id ?? '';
      const m = UI.openModal(`<h3>${mevcut ? 'Uyuşmazlık takibini düzenle' : 'Uyuşmazlığı takibe al'}</h3>
        <p class="form-ipucu"><b>${UI.esc(tedarikci || mevcut?.tedarikci || '')}</b> · ${UI.esc(UYUSMAZLIK_KATEGORI_AD[kategori || mevcut?.kategori] || '')}${k.aciklama ? ` · ${UI.esc(k.aciklama)}` : ''}</p>
        ${kaynakMetni ? `<p class="form-ipucu" style="word-break:break-word"><b>Kaynak satırı:</b> ${UI.esc(kaynakMetni)}</p>` : ''}
        <form id="ek-takip-form">
          <div class="form-grid">
            <div><label for="ek-t-durum">İş durumu</label><select id="ek-t-durum" name="durum">${Object.entries(UYUSMAZLIK_DURUMLARI).map(([kod, [ad]]) => `<option value="${kod}" ${varsayilanDurum === kod ? 'selected' : ''}>${ad}</option>`).join('')}</select></div>
            <div><label for="ek-t-sorumlu">Sorumlu</label><select id="ek-t-sorumlu" name="sorumlu_id"><option value="">Atanmadı</option>${sorumlular.map((u) => `<option value="${u.id}" ${Number(varsayilanSorumlu) === u.id ? 'selected' : ''}>${UI.esc(u.ad_soyad)}</option>`).join('')}</select></div>
            <div><label for="ek-t-ref">Belge referansı</label><input id="ek-t-ref" name="belge_referansi" maxlength="300" value="${UI.esc(varsayilanRef)}" /></div>
            <div><label for="ek-t-fid">İlgili fatura ID</label><input id="ek-t-fid" name="belge_fatura_id" type="number" min="1" step="1" value="${UI.esc(sayi(varsayilanFaturaId))}" placeholder="Opsiyonel" /></div>
          </div>
          <div><label for="ek-t-not">Not</label><textarea id="ek-t-not" name="not" rows="3" maxlength="4000" placeholder="Depo görüşmesi, beklenen düzeltme veya inceleme notu">${UI.esc(mevcut?.not || '')}</textarea></div>
          <div class="modal-actions">
            <button type="button" class="secondary" data-kapat>Vazgeç</button>
            <button type="submit">Kaydet</button>
          </div>
        </form>`);
      m.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(m));
      m.querySelector('#ek-takip-form').addEventListener('submit', UI.kilitli(async (ev) => {
        ev.preventDefault();
        const btn = m.querySelector('button[type="submit"]');
        btn.disabled = true;
        const fd = new FormData(ev.currentTarget);
        const alanlar = {
          durum: fd.get('durum'),
          sorumlu_id: fd.get('sorumlu_id') ? Number(fd.get('sorumlu_id')) : null,
          not: String(fd.get('not') || '').trim(),
          belge_referansi: String(fd.get('belge_referansi') || '').trim(),
          belge_fatura_id: fd.get('belge_fatura_id') ? Number(fd.get('belge_fatura_id')) : null
        };
        try {
          if (mevcut) {
            await Api.put(`/api/faturalar/ekstre-uyusmazliklari/${mevcut.id}`, { ...alanlar, revizyon: mevcut.revizyon });
            UI.toast('Uyuşmazlık takibi güncellendi', 'success');
          } else {
            await Api.post('/api/faturalar/ekstre-uyusmazliklari', { ...sonGovde, anahtar, ...alanlar });
            UI.toast('Uyuşmazlık takibe alındı', 'success');
          }
          UI.closeModal(m);
          await takipYukle();
          if (sonSonuc) onizlemeCiz(sonSonuc);
        } catch (err) {
          btn.disabled = false;
          UI.toast(err.message, 'error');
          if (err.data?.kod === 'revizyon_cakismasi') {
            UI.closeModal(m);
            await takipYukle();
          }
        }
      }));
    }
    // Telefonda satirlar alt alta kart olur (style.css .ek-tablo); data-et sutun adini etiket olarak verir
    const tablo = (baslik, satirlar, sutunlar) => satirlar.length ? `<h4>${baslik} (${satirlar.length})</h4><div class="table-wrap"><table class="ek-tablo"><thead><tr>${sutunlar.map(([e, , n]) => `<th class="${n || ''}">${e}</th>`).join('')}</tr></thead><tbody>${satirlar.map((x) => `<tr>${sutunlar.map(([e, f, n]) => `<td class="${n || ''}" data-et="${UI.esc(e)}">${f(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '';
    const ozetFark = (u) => {
      const k = u.kanit || {};
      if (k.aciklama) return `${UI.tl(k.sistem_tutari)} / ${UI.tl(k.ekstre_tutari)} · ${UI.esc(k.aciklama)}`;
      if (k.ekstre) return UI.tl((k.ekstre.borc || 0) - (k.ekstre.alacak || 0));
      if (k.fatura || k.hareket) return UI.tl((k.fatura || k.hareket).toplam || 0);
      if (k.borc !== undefined || k.alacak !== undefined) return UI.tl((k.borc || 0) - (k.alacak || 0));
      if (k.toplam !== undefined) return UI.tl(k.toplam || 0);
      return '—';
    };
    const takipCiz = () => {
      if (!takipListe.isConnected) return;
      const suzulen = kayitliListe.filter((u) => (takipSuzgec === 'tumu' ? true : takipSuzgec === 'acik' ? u.durum !== 'cozuldu' : u.durum === takipSuzgec));
      if (!suzulen.length) {
        takipListe.innerHTML = '<p class="form-ipucu">Bu süzgeçte kayıtlı uyuşmazlık yok. Karşılaştırma sonucunda "Takibe al" ile kayıt ekleyebilirsiniz.</p>';
        return;
      }
      takipListe.innerHTML = `<div class="table-wrap"><table class="ek-tablo"><thead><tr>
        <th>Tedarikçi / Kategori</th><th>Belge ve tutar</th><th>Kaynak satırı</th><th>Durum / Sorumlu</th><th>Not</th><th></th>
      </tr></thead><tbody>${suzulen.map((u) => {
        const k = u.kanit || {};
        const kaynak = ekstreKaynakMetni(k.ekstre?.kaynak || k.satirlar?.[0]?.kaynak || (u.kategori === 'sadece_ekstrede' ? k.kaynak : null));
        const belgeNo = u.belge_referansi || k.ekstre?.belge_no || k.fatura?.fatura_no || k.belge_no || k.fatura_no || '—';
        return `<tr data-takip-id="${UI.esc(u.id)}">
          <td data-et="Tedarikçi"><b>${UI.esc(u.tedarikci || '—')}</b><br><small class="form-ipucu">${UI.esc(UYUSMAZLIK_KATEGORI_AD[u.kategori] || u.kategori)}</small></td>
          <td data-et="Belge / Tutar">${UI.esc(belgeNo)} ${faturaAcDugmesi(u.belge_fatura_id)}<br><small class="form-ipucu">${ozetFark(u)}</small></td>
          <td data-et="Kaynak satırı"><small style="word-break:break-word">${UI.esc(kaynak || '—')}</small></td>
          <td data-et="Durum / Sorumlu">${durumRozetHtml(u.durum)}<br><small class="form-ipucu">${UI.esc(sorumluAdi(u.sorumlu_id))} · ${UI.esc(UI.tarih((u.guncelleme || u.olusturma || '').slice(0, 10)))}</small></td>
          <td data-et="Not"><small style="word-break:break-word">${UI.esc(u.not || '—')}</small></td>
          <td data-et=""><div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
            <button type="button" class="secondary" data-ek-duzenle="${UI.esc(u.id)}">Takibi düzenle</button>
            <button type="button" class="secondary" data-ek-taslak-kayit="${UI.esc(u.id)}">Mesaj taslağı</button>
          </div></td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
    };
    const takipYukle = async () => {
      try {
        const r = await Api.get('/api/faturalar/ekstre-uyusmazliklari');
        kayitliListe = Array.isArray(r) ? r : (r.kayitlar || []);
        kayitliMap = new Map(kayitliListe.map((u) => [u.id, u]));
        takipCiz();
      } catch {
        if (takipListe.isConnected) takipListe.innerHTML = '<p class="form-ipucu">Uyuşmazlık kayıtları yüklenemedi.</p>';
      }
    };
    container.querySelector('#ek-takip-suzgec').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-ek-suz]');
      if (!b) return;
      takipSuzgec = b.dataset.ekSuz;
      container.querySelectorAll('#ek-takip-suzgec [data-ek-suz]').forEach((x) => x.classList.toggle('active', x === b));
      takipCiz();
    });
    const onizlemeCiz = (v) => {
      sonUyusmazlikMap = new Map();
      const katSayac = {};
      for (const u of v.uyusmazliklar || []) {
        const idx = katSayac[u.kategori] || 0;
        katSayac[u.kategori] = idx + 1;
        sonUyusmazlikMap.set(`${u.kategori}:${idx}`, u);
      }
      const anahtarBul = (kat, idx) => sonUyusmazlikMap.get(`${kat}:${idx}`)?.anahtar || '';
      const takipDugmeleri = (kat, idx) => {
        const anahtar = anahtarBul(kat, idx);
        if (!anahtar) return '';
        const mevcut = kayitliMap.get(anahtar);
        const durum = mevcut ? `${durumRozetHtml(mevcut.durum)} ` : '';
        return `<div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">${durum}<button type="button" class="secondary" data-ek-takip="${UI.esc(anahtar)}" data-ek-kat="${kat}" data-ek-idx="${idx}">${mevcut ? 'Düzenle' : 'Takibe al'}</button><button type="button" class="secondary" data-ek-mesaj="${UI.esc(anahtar)}" data-ek-kat="${kat}" data-ek-idx="${idx}">Mesaj taslağı</button></div>`;
      };
      const no = (x) => UI.esc(x.belge_no || x.fatura_no || '—');
      const tarih = (x) => UI.esc(UI.tarih(x.tarih));
      const ekstreTutari = (x) => (x.borc || 0) - (x.alacak || 0);
      const ekstreSutunlari = [['Tarih', tarih], ['Belge no', no], ['Tutar', (x) => UI.tl(ekstreTutari(x)), 'num']];
      const eksikHareketler = (baslik, kat, kayitlar) => tablo(baslik, (kayitlar || []).map((x, i) => ({
        kayit: x.ekstre || x.hareket || x.fatura, eksikTaraf: x.eksik_taraf, _i: i
      })), [
        ['Tarih', (x) => tarih(x.kayit)], ['Belge no', (x) => no(x.kayit)],
        ['Tutar', (x) => UI.tl(x.kayit.toplam ?? ekstreTutari(x.kayit)), 'num'],
        ['Durum', (x) => x.eksikTaraf === 'sistem' ? 'Sistemde yok' : 'Ekstrede yok'],
        ['', (x) => takipDugmeleri(kat, x._i)]
      ]);
      const ekTablolar = [
        tablo('Ekstrede mükerrer kayıt', (v.mukerrer || []).flatMap((g, i) => g.satirlar.map((s) => ({ ...s, grup: i + 1, _i: i }))), [
          ['Grup', (x) => x.grup], ...ekstreSutunlari,
          ['Kaynak satırı', (x) => `<small style="word-break:break-word">${UI.esc(ekstreKaynakMetni(x.kaynak) || String(x.kaynak?.satir_no ?? x.kaynak?.tablo_satir_no ?? '—'))}</small>`],
          ['', (x) => takipDugmeleri('mukerrer', x._i)]
        ]),
        tablo('Sistemde mükerrer fatura', (v.mukerrer_bizde || []).flatMap((g, i) => g.faturalar.map((f) => ({ ...f, grup: i + 1, _i: i }))), [
          ['Grup', (x) => x.grup], ['Tarih', tarih], ['Fatura no', no], ['Kayıt', (x) => faturaAcDugmesi(x.id)],
          ['Toplam', (x) => UI.tl(x.toplam), 'num'],
          ['', (x) => takipDugmeleri('mukerrer_bizde', x._i)]
        ]),
        tablo('Belirsiz eşleşme', (v.belirsiz || []).map((x, i) => ({ ...x, _i: i })), [
          ...ekstreSutunlari.map(([etiket, deger, sinif]) => [etiket, (x) => deger(x.ekstre), sinif]),
          ['Kaynak satırı', (x) => `<small style="word-break:break-word">${UI.esc(ekstreKaynakMetni(x.ekstre?.kaynak) || '—')}</small>`],
          ['Adaylar', (x) => x.adaylar.map((a) => `${no(a)} (${a.belge_turu === 'odeme' ? 'Ödeme' : faturaAcDugmesi(a.id)}, ${tarih(a)}, ${UI.tl(a.toplam)})`).join('<br>') || 'Aday bulunamadı'],
          ['Durum', (x) => x.neden === 'onay_bekliyor' ? 'Onay bekliyor' : 'Eşleşme doğrulanamadı'],
          ['', (x) => takipDugmeleri('belirsiz', x._i)]
        ]),
        tablo('Cari hareket tutarı farklı', (v.hareket_farki || []).map((x, i) => ({ ...x, _i: i })), [
          ['Tarih', (x) => tarih(x.ekstre)], ['Belge no', (x) => no(x.ekstre.belge_no ? x.ekstre : x.hareket)],
          ['Ekstrede', (x) => UI.tl(x.ekstre_tutari), 'num'], ['Sistemde', (x) => UI.tl(x.sistem_tutari), 'num'],
          ['Fark', (x) => `${UI.tl(x.fark)}${x.aciklama ? `<br><small class="form-ipucu">${UI.esc(x.aciklama)}</small>` : ''}`, 'num'],
          ['', (x) => takipDugmeleri('hareket_farki', x._i)]
        ]),
        eksikHareketler('Eşleşmeyen ödeme', 'eksik_odeme', v.eksik_odeme),
        eksikHareketler('Eşleşmeyen iade', 'eksik_iade', v.eksik_iade)
      ].join('');
      const temiz = !v.farkli.length && !v.sadece_ekstrede.length && !v.sadece_bizde.length && !ekTablolar;
      sonuc.innerHTML = `
        ${v.pdf ? `<p class="form-ipucu" id="ek-pdf-bilgi">PDF ekstre: ${v.pdf.sayfa_sayisi} sayfa, metin katmanından okundu.${v.pdf.bakiye_dogrulama === 'tutarli' ? ` Bakiye sütunu ${v.pdf.bakiye_kontrol} satırda doğrulandı.` : ' Bakiye sütunu olmadığından satırlar yalnız sütun hizasıyla doğrulandı; tutarları ekstreyle karşılaştırın.'}${v.pdf.dogrulanamayan ? ` Sütunu belirsiz ${v.pdf.dogrulanamayan} satır önizlemeye alınmadı.` : ''}</p>` : ''}
        <p>${UI.esc(UI.tarih(v.donem.bas))} – ${UI.esc(UI.tarih(v.donem.bit))} · ${v.satir} satır okundu${v.atlanan ? `, ${v.atlanan} satır atlandı` : ''} ·
          <span class="badge ok">${v.eslesen.length} fatura eşleşti</span>
          ${v.farkli.length ? `<span class="badge warn">${v.farkli.length} tutar farkı</span>` : ''}
          ${v.sadece_ekstrede.length ? `<span class="badge danger">${v.sadece_ekstrede.length} fatura sistemde yok</span>` : ''}
          ${v.sadece_bizde.length ? `<span class="badge warn">${v.sadece_bizde.length} fatura ekstrede yok</span>` : ''}
          ${v.odeme.adet ? `<span class="badge muted">${v.odeme.adet} ödeme · ${UI.tl(v.odeme.toplam)}</span>` : ''}</p>
        ${temiz ? '<p class="badge ok ek-temiz">Ekstre ile faturalar birbirini tutuyor.</p>' : ''}
        ${tablo('Ekstrede var, sistemde yok (fatura yüklenmemiş olabilir)', v.sadece_ekstrede.map((x, i) => ({ ...x, _i: i })), [
          ['Tarih', (x) => UI.esc(UI.tarih(x.tarih))], ['Belge no', no], ['Açıklama', (x) => UI.esc(x.aciklama || '')],
          ['Borç', (x) => (x.borc ? UI.tl(x.borc) : ''), 'num'], ['Alacak', (x) => (x.alacak ? UI.tl(x.alacak) : ''), 'num'],
          ['Kaynak satırı', (x) => `<small style="word-break:break-word">${UI.esc(ekstreKaynakMetni(x.kaynak) || '—')}</small>`],
          ['', (x) => `<div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end"><button type="button" class="secondary" data-ek-elle="${x._i}" title="Tedarikçi, numara, tarih ve tutar dolu bir elle fatura açar">Elle gir</button>${takipDugmeleri('sadece_ekstrede', x._i)}</div>`]
        ])}
        ${tablo('Tutarı farklı', v.farkli.map((x, i) => ({ ...x, _i: i })), [
          ['Tarih', (x) => tarih(x.ekstre)], ['Belge no', (x) => `${no(x.ekstre)} ${faturaAcDugmesi(x.fatura?.id)}`],
          ['Ekstrede', (x) => UI.tl(x.ekstre_tutari), 'num'], ['Faturada', (x) => UI.tl(x.sistem_tutari), 'num'],
          ['Fark', (x) => `<b>${UI.tl(x.fark)}</b>${x.aciklama ? `<br><small class="form-ipucu">${UI.esc(x.aciklama)}</small>` : ''}`, 'num'],
          ['Kaynak satırı', (x) => `<small style="word-break:break-word">${UI.esc(ekstreKaynakMetni(x.ekstre?.kaynak) || '—')}</small>`],
          ['', (x) => takipDugmeleri('farkli', x._i)]
        ])}
        ${tablo('Sistemde var, ekstrede yok', v.sadece_bizde.map((x, i) => ({ ...x, _i: i })), [
          ['Tarih', tarih], ['Fatura no', (x) => `${no(x)} ${faturaAcDugmesi(x.id)}`],
          ['Tip', (x) => BELGE_TURU_ETIKET[x.belge_turu || x.belge_tipi] || 'Alış'],
          ['Toplam', (x) => UI.tl(x.toplam || 0), 'num'],
          ['', (x) => takipDugmeleri('sadece_bizde', x._i)]
        ])}
        ${ekTablolar}`;
      // Sistemde olmayan faturayi tek tikla elle girise ac: ust bilgiler ekstreden dolar, kalemler elle girilir
      sonuc.querySelectorAll('[data-ek-elle]').forEach((d) =>
        d.addEventListener('click', UI.kilitli(async () => {
          const x = v.sadece_ekstrede[Number(d.dataset.ekElle)];
          d.disabled = true;
          try {
            const r = await Api.post('/api/faturalar/elle', {
              tedarikci_ad: v.tedarikci === '—' ? null : v.tedarikci,
              fatura_no: x.belge_no || null,
              tarih: x.tarih,
              toplam: x.borc || x.alacak,
              belge_tipi: x.alacak && !x.borc ? 'iade' : 'alis'
            });
            view.sekme = 'liste';
            view.acik = r.id;
            view.elleBasla = true;
            view.render(view.kok || container);
          } catch (err) {
            d.disabled = false;
            UI.toast(err.message, 'error');
          }
        }))
      );
    };
    container.addEventListener('click', (ev) => {
      const fBtn = ev.target.closest('[data-ek-fatura]');
      if (fBtn) {
        view.sekme = 'liste';
        view.acik = Number(fBtn.dataset.ekFatura);
        view.render(view.kok || container);
        return;
      }
      const dBtn = ev.target.closest('[data-ek-duzenle]');
      if (dBtn) {
        const kayit = kayitliMap.get(dBtn.dataset.ekDuzenle);
        if (kayit) takipModalAc({ anahtar: kayit.id, mevcut: kayit, kategori: kayit.kategori, kanit: kayit.kanit, tedarikci: kayit.tedarikci });
        return;
      }
      const tkBtn = ev.target.closest('[data-ek-taslak-kayit]');
      if (tkBtn) {
        const kayit = kayitliMap.get(tkBtn.dataset.ekTaslakKayit);
        if (kayit) mesajModalAc(kayit);
        return;
      }
      const tBtn = ev.target.closest('[data-ek-takip]');
      if (tBtn) {
        const anahtar = tBtn.dataset.ekTakip;
        const u = sonUyusmazlikMap.get(`${tBtn.dataset.ekKat}:${tBtn.dataset.ekIdx}`);
        const mevcut = kayitliMap.get(anahtar) || null;
        takipModalAc({ anahtar, mevcut, kategori: u?.kategori, kanit: u?.kanit, tedarikci: sonSonuc?.tedarikci });
        return;
      }
      const mBtn = ev.target.closest('[data-ek-mesaj]');
      if (mBtn) {
        const anahtar = mBtn.dataset.ekMesaj;
        const u = sonUyusmazlikMap.get(`${mBtn.dataset.ekKat}:${mBtn.dataset.ekIdx}`);
        const mevcut = kayitliMap.get(anahtar) || null;
        mesajModalAc({
          tedarikci: sonSonuc?.tedarikci || mevcut?.tedarikci,
          kategori: u?.kategori || mevcut?.kategori,
          kanit: u?.kanit || mevcut?.kanit,
          durum: mevcut?.durum,
          not: mevcut?.not,
          belge_referansi: mevcut?.belge_referansi
        });
      }
    });
    container.querySelector('#ek-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const dosya = container.querySelector('#ek-dosya').files[0];
      const tedarikci = container.querySelector('#ek-ted').value;
      if (!dosya) return;
      if (dosya.size > 5000000) return UI.toast('Ekstre dosyası çok büyük (en fazla 5 MB)', 'error');
      view.ekstreTed = tedarikci;
      const ham = new Uint8Array(await dosya.arrayBuffer());
      // Excel (.xlsx zip, .xls OLE) dosyasi sunucuya oldugu gibi gider; CSV/TXT metin olarak okunur
      // PDF ekstre de ikili gider; sunucu yalnız metin katmanı doğrulanabilen tabloyu önizler
      const pdfMi = ham[0] === 0x25 && ham[1] === 0x50 && ham[2] === 0x44 && ham[3] === 0x46;
      const excelMi = pdfMi || (ham[0] === 0x50 && ham[1] === 0x4b) || (ham[0] === 0xd0 && ham[1] === 0xcf) || /\.(xlsx|xlsm|xls|html?)$/i.test(dosya.name);
      let govde;
      if (excelMi) {
        let ikili = '';
        for (let i = 0; i < ham.length; i += 0x8000) ikili += String.fromCharCode.apply(null, ham.subarray(i, i + 0x8000));
        govde = { tedarikci, dosya_base64: btoa(ikili), dosya_adi: dosya.name };
      } else {
        // Turkce Windows ciktilari cogunlukla windows-1254; UTF-8 degilse onunla okunur
        let icerik;
        try {
          icerik = new TextDecoder('utf-8', { fatal: true }).decode(ham);
        } catch {
          icerik = new TextDecoder('windows-1254').decode(ham);
        }
        govde = { tedarikci, icerik, dosya_adi: dosya.name };
      }
      let v;
      try {
        v = await Api.post('/api/faturalar/ekstre-karsilastir', govde);
      } catch (err) {
        sonuc.innerHTML = `<p class="badge danger">${UI.esc(err.message)}</p>`;
        return;
      }
      sonGovde = govde;
      sonSonuc = v;
      onizlemeCiz(v);
    }));
    await takipYukle();
  }

  let depoOturumu = 0;
  let depoAraZamanlayici = null;
  async function depoCiz(container, view) {
    if (!container.isConnected) return;
    clearTimeout(depoAraZamanlayici);
    const f = view.filtre || (view.filtre = { bas: ayBasi(), bit: bugun(), q: '' });
    const df = view.depoFiltre || (view.depoFiltre = { q: '', tedarikci: '', sadece_coklu: false, sayfa: 1, limit: 50 });
    const oturum = ++depoOturumu;
    const parametreler = {
      bas: view.depoBas || '',
      bit: f.bit || '',
      sayfa: String(df.sayfa || 1),
      limit: String(df.limit || 50)
    };
    if (df.q) parametreler.q = df.q;
    if (df.tedarikci) parametreler.tedarikci = df.tedarikci;
    if (df.sadece_coklu) parametreler.sadece_coklu = '1';
    const qs = new URLSearchParams(parametreler).toString();
    const excelParametreler = { bas: view.depoBas || '', bit: f.bit || '' };
    if (df.q) excelParametreler.q = df.q;
    if (df.tedarikci) excelParametreler.tedarikci = df.tedarikci;
    if (df.sadece_coklu) excelParametreler.sadece_coklu = '1';
    const excelQs = new URLSearchParams(excelParametreler).toString();
    let v;
    try {
      v = await Api.get(`/api/faturalar/depo-karsilastirma?${qs}`);
    } catch (err) {
      if (oturum !== depoOturumu || !container.isConnected) return;
      throw err;
    }
    if (oturum !== depoOturumu || !container.isConnected) return;
    const oncekiArama = container.querySelector('#dk-ara');
    const odakli = oncekiArama && document.activeElement === oncekiArama;
    const secimBas = oncekiArama?.selectionStart;
    const secimBit = oncekiArama?.selectionEnd;
    const toplamUrun = v.toplam_urun ?? v.urunler.length;
    const cokluSayisi = v.coklu_depo_urun ?? v.urunler.filter((u) => u.depo_sayisi > 1).length;
    const filtreliUrun = v.filtreli_urun ?? v.urunler.length;
    const sayfa = v.sayfa || 1;
    const toplamSayfa = v.toplam_sayfa || 1;
    df.sayfa = sayfa;
    const depoAdlari = v.depolar.map((d) => d.tedarikci);
    if (df.tedarikci && !depoAdlari.includes(df.tedarikci)) depoAdlari.push(df.tedarikci);
    const depoSecenekleri = depoAdlari
      .map((ad) => `<option value="${UI.esc(ad)}"${df.tedarikci === ad ? ' selected' : ''}>${UI.esc(ad)}</option>`)
      .join('');
    container.innerHTML = `
      <div class="card">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-bottom:12px">
          <div><label>Başlangıç</label><input id="dk-bas" type="date" value="${UI.esc(view.depoBas || '')}" /></div>
          <div><label>Bitiş</label><input id="dk-bit" type="date" value="${UI.esc(f.bit || '')}" /></div>
          <div><label for="dk-ara">Ürün ara</label><input id="dk-ara" type="search" placeholder="Ürün adı..." value="${UI.esc(df.q || '')}" /></div>
          <div><label for="dk-tedarikci">Depo</label><select id="dk-tedarikci"><option value="">Tüm depolar</option>${depoSecenekleri}</select></div>
          <label style="display:flex;align-items:center;gap:6px;margin-bottom:6px;cursor:pointer">
            <input id="dk-coklu" type="checkbox"${df.sadece_coklu ? ' checked' : ''} /> Yalnızca çoklu depo
          </label>
          <span style="flex:1"></span>
          <a id="dk-excel" class="dugme" href="/api/faturalar/depo-karsilastirma/excel?${excelQs}" download>Excel'e aktar</a>
        </div>
        <p class="form-ipucu" style="margin-top:0">Stoğa alınan mal kabuller ve okunan faturalardan, aynı ürünü hangi depodan kaça aldığınız (mal fazlası dahil birim maliyet) karşılaştırılır.</p>
        <div class="kpi-satir" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:12px">
          <div class="card" style="margin:0"><small class="form-ipucu">Karşılaştırılan ürün</small><h2 style="margin:4px 0 0">${toplamUrun}</h2></div>
          <div class="card" style="margin:0"><small class="form-ipucu">Birden fazla depodan alınan</small><h2 style="margin:4px 0 0">${cokluSayisi}</h2></div>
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
            ? `<h4 style="margin:16px 0 6px">Ürünler <small class="form-ipucu">(en çok tasarruf fırsatı olandan başlayarak · ${filtreliUrun} ürün)</small></h4><div class="tablo-kaydir"><table><thead><tr><th>Ürün</th><th>Depo</th><th class="num">Alım</th><th class="num">Adet + MF</th><th class="num">Ort. birim maliyet</th><th class="num">Son maliyet</th><th>Son alım</th></tr></thead><tbody>
              ${v.urunler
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
            </tbody></table></div>
            ${
              toplamSayfa > 1
                ? `<div style="display:flex;gap:8px;align-items:center;justify-content:flex-end;margin-top:10px">
                    <button id="dk-onceki" class="secondary"${sayfa <= 1 ? ' disabled' : ''}>← Önceki</button>
                    <span class="form-ipucu">Sayfa ${sayfa} / ${toplamSayfa}</span>
                    <button id="dk-sonraki" class="secondary"${sayfa >= toplamSayfa ? ' disabled' : ''}>Sonraki →</button>
                  </div>`
                : ''
            }`
            : (toplamUrun > 0 ? '<p class="form-ipucu" style="margin-top:12px">Seçili filtrelere uyan ürün bulunamadı.</p>' : '')
        }
      </div>`;
    const yenile = () => depoCiz(container, view).catch((err) => UI.toast(err.message, 'error'));
    container.querySelector('#dk-bas').addEventListener('change', (e) => {
      view.depoBas = e.target.value;
      df.sayfa = 1;
      yenile();
    });
    container.querySelector('#dk-bit').addEventListener('change', (e) => {
      f.bit = e.target.value;
      df.sayfa = 1;
      yenile();
    });
    const araGirdi = container.querySelector('#dk-ara');
    araGirdi.addEventListener('input', (e) => {
      df.q = e.target.value;
      df.sayfa = 1;
      depoOturumu += 1;
      clearTimeout(depoAraZamanlayici);
      depoAraZamanlayici = setTimeout(yenile, 250);
    });
    araGirdi.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        df.q = e.target.value;
        df.sayfa = 1;
        yenile();
      }
    });
    container.querySelector('#dk-tedarikci').addEventListener('change', (e) => {
      df.tedarikci = e.target.value;
      df.sayfa = 1;
      yenile();
    });
    container.querySelector('#dk-coklu').addEventListener('change', (e) => {
      df.sadece_coklu = e.target.checked;
      df.sayfa = 1;
      yenile();
    });
    const onceki = container.querySelector('#dk-onceki');
    if (onceki) {
      onceki.addEventListener('click', () => {
        if (df.sayfa > 1) {
          df.sayfa -= 1;
          yenile();
        }
      });
    }
    const sonraki = container.querySelector('#dk-sonraki');
    if (sonraki) {
      sonraki.addEventListener('click', () => {
        if (df.sayfa < toplamSayfa) {
          df.sayfa += 1;
          yenile();
        }
      });
    }
    if (odakli) {
      araGirdi.focus();
      araGirdi.setSelectionRange(secimBas, secimBit);
    }
  }

  // 14 görünüm beş ana sekmede toplanır; "#faturalar?sekme=..." adresleri aynı anahtarlarla çalışır
  const SEKME_GRUPLARI = [
    ['faturalar', 'Faturalar', [['liste', 'Fatura listesi'], ['onay', 'Onay bekleyen (tüm tarihler)'], ['kuyruk', 'Yükleme kuyruğu'], ['arsiv', 'Arşiv']]],
    ['odemeler', 'Ödemeler', [['odemeler', 'Ödemeler ve vadeler'], ['tedarikciler', 'Tedarikçiler'], ['ekstre', 'Ekstre karşılaştır']]],
    ['urunler', 'Ürünler ve fiyatlar', [['kalemler', 'Ürün kalemleri'], ['fiyat', 'Fiyat geçmişi'], ['depo', 'Depo karşılaştırma']]],
    ['iade', 'İade ve eksikler', [['iadeler', 'İadeler'], ['eksik', 'Eksik teslimatlar']]],
    ['raporlar', 'Raporlar', [['raporlar', 'Ay sonu raporu'], ['analizler', 'Analizler']]]
  ];

  const view = {
    acik: null,
    sekme: 'liste',
    stokSec: secimOku(OTOMATIK_STOK_ANAHTAR, true),
    onayStokSec: secimOku(ONAY_STOK_ANAHTAR, true),
    async render(container, ctx) {
      // Menuden yeniden gelindiginde (yeni icerik alani) liste acilir
      if (container !== view.kok) view.acik = null;
      if (ctx?.user) {
        const yeniSahip = oturumDamgasi(ctx.user);
        if (view.sahip && view.sahip !== yeniSahip) {
          view.acik = null;
          view.sekme = 'liste';
          view.filtre = null;
          view.listeSayfasi = null;
          view.kalemleriAcikId = null;
          view.arsivFiltre = null;
          view.aylikAcik = false;
          view.ekstreTed = null;
          view.raporSecim = null;
          view.raporBolum = null;
          view.vadeAralik = null;
          view.donusFaturaId = null;
          view.seciliFaturaId = null;
          view.panelAcik = false;
          view.secimAcik = false;
          view.panelDigerAcik = false;
          ayrintiOturumu += 1;
          document.querySelectorAll('.fa-gorucu').forEach((el) => el.remove());
        }
        view.sahip = yeniSahip;
        view.kullanici = ctx.user;
      }
      // "#faturalar?durum=hata", "#faturalar?sekme=raporlar", "#faturalar?tedarikci=...", "#faturalar?fatura=12" gibi adresler
      const sorgu = ctx?.sorgu;
      // Başka sayfadan gelince arama boş başlar
      if (ctx && view.kok !== container && view.filtre) {
        view.filtre.q = '';
        // Unutulmuş süzgeç "faturalar kayboldu" gibi görünür: sayfaya yeniden girince tür ve durum süzgeci kalkar
        if (!['onay', 'iadeler'].includes(view.sekme)) Object.assign(view.filtre, { durum: '', tip: '' });
      }
      const gecerliSekmeler = ['liste', 'onay', 'kalemler', 'tedarikciler', 'fiyat', 'odemeler', 'iadeler', 'eksik', 'analizler', 'raporlar', 'arsiv', 'kuyruk', 'depo', 'ekstre'];
      let sorguUygulandi = false;
      const durumSorgu = sorgu?.get?.('durum');
      if (durumSorgu && DURUM_SECENEK.some(([k]) => k === durumSorgu)) {
        view.filtre = { bas: '', bit: '', q: '', durum: durumSorgu };
        view.oncekiDonem = [ayBasi(), bugun()];
        view.sekme = 'liste';
        view.acik = null;
        sorguUygulandi = true;
      }
      const sekmeSorgu = sorgu?.get?.('sekme');
      if (sekmeSorgu && gecerliSekmeler.includes(sekmeSorgu)) {
        view.sekme = sekmeSorgu;
        view.acik = null;
        if (sekmeSorgu === 'onay') view.filtre = { ...(view.filtre || {}), bas: '', bit: '', durum: 'onay_bekleyen', tip: '' };
        else if (sekmeSorgu === 'iadeler') view.filtre = { ...(view.filtre || {}), bas: '', bit: '', durum: '', tip: 'iade' };
        sorguUygulandi = true;
      }
      const tedarikciSorgu = sorgu?.get?.('tedarikci');
      if (tedarikciSorgu) {
        view.filtre = { bas: '', bit: '', q: '', durum: '', tip: '', tedarikci: tedarikciSorgu };
        view.sekme = 'liste';
        view.acik = null;
        sorguUygulandi = true;
      }
      const tipSorgu = sorgu?.get?.('tip');
      if (tipSorgu && TIP_SECENEK.some(([k]) => k === tipSorgu)) {
        view.filtre = { ...(view.filtre || { bas: '', bit: '', q: '' }), tip: tipSorgu };
        view.sekme = 'liste';
        view.acik = null;
        sorguUygulandi = true;
      }
      const qSorgu = sorgu?.get?.('q');
      if (qSorgu) {
        view.filtre = { bas: '', bit: '', q: qSorgu, durum: '', tip: '', tedarikci: '' };
        view.sekme = 'liste';
        view.acik = null;
        sorguUygulandi = true;
      }
      const faturaSorgu = Number(sorgu?.get?.('fatura'));
      if (Number.isInteger(faturaSorgu) && faturaSorgu > 0) {
        view.acik = faturaSorgu;
        sorguUygulandi = true;
      }
      const ilacSorgu = Number(sorgu?.get?.('ilac_id'));
      if (Number.isInteger(ilacSorgu) && ilacSorgu > 0) {
        view.arsivFiltre = { ...(view.arsivFiltre || {}), ilac_id: String(ilacSorgu), gorunum: 'liste', sayfa: 1 };
        view.sekme = 'arsiv';
        view.acik = null;
        sorguUygulandi = true;
      }
      if (sorgu?.get?.('suzgec') || sorgu?.get?.('ay') || sorgu?.get?.('bas')) {
        view.raporSecim = {
          suzgec: sorgu.get('suzgec') || (sorgu.get('ay') ? 'ay' : 'bu_ay'),
          ay: sorgu.get('ay') || '',
          bas: sorgu.get('bas') || '',
          bit: sorgu.get('bit') || '',
          canli: sorgu.get('canli') === '1'
        };
        sorguUygulandi = true;
      }
      if (sorguUygulandi) {
        // Suzgec bir kez uygulanir; sayfa yeniden cizilince eczacinin sectigi suzgec ezilmesin
        history.replaceState(null, '', '#faturalar');
      }
      view.kok = container;
      view.ustEylem = SayfaIsleri.ustEylem?.(container);
      if (view.kalemleriAcikId !== view.acik) view.kalemleriAcikId = null;
      if (view.acik) return ayrintiCiz(container, view);
      ayrintiOturumu += 1;
      const ana = SEKME_GRUPLARI.find(([, , alt]) => alt.some(([k]) => k === view.sekme)) || SEKME_GRUPLARI[0];
      const gorunumAdi = ana[2].find(([k]) => k === view.sekme)?.[1] || ana[2][0][1];
      container.innerHTML = `<div class="fa-sekme-satiri"><div class="fa-sekmeler" role="tablist" aria-label="Fatura bölümleri">${SEKME_GRUPLARI.map(([k, ad]) =>
        `<button type="button" role="tab" aria-selected="${k === ana[0]}" class="fa-sekme" data-fa-ana="${k}">${ad}</button>`).join('')}</div>
        </div><div id="fa-gorunum-satiri"><details class="satir-menu islem-menu" id="fa-gorunum" data-kaydirirken-konumla><summary><span>Görünüm:</span> <b>${gorunumAdi}</b></summary><div class="satir-menu-liste">${ana[2].map(([k, ad]) =>
          `<button type="button" class="secondary" data-fa-sekme="${k}" ${k === view.sekme ? 'aria-current="true"' : ''}>${ad}</button>`).join('')}</div></details></div>
        <div id="fa-govde"></div>`;
      const sekmeyeGit = (hedef, odak) => {
        // Sekmenin kendi süzgeci sekmeyle birlikte kalkar; araya başka sekme girse de listede takılı kalmaz
        if (view.sekme === 'onay' && view.filtre?.durum === 'onay_bekleyen') view.filtre = { ...view.filtre, durum: '' };
        if (view.sekme === 'iadeler' && view.filtre?.tip === 'iade') view.filtre = { ...view.filtre, tip: '' };
        view.sekme = hedef;
        if (hedef === 'onay') {
          view.filtre = { ...(view.filtre || {}), bas: '', bit: '', durum: 'onay_bekleyen', tip: '' };
        } else if (hedef === 'iadeler') {
          view.filtre = { ...(view.filtre || {}), bas: '', bit: '', durum: '', tip: 'iade' };
        }
        const cizim = view.render(view.kok || container);
        (view.kok || container).querySelector(odak)?.focus();
        return cizim;
      };
      container.querySelectorAll('.fa-sekmeler').forEach((serit) => {
        serit.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        serit.addEventListener('click', (e) => {
          const b = e.target.closest('.fa-sekme');
          if (!b) return;
          sekmeyeGit(SEKME_GRUPLARI.find(([k]) => k === b.dataset.faAna)[2][0][0], `[data-fa-ana="${b.dataset.faAna}"]`);
        });
        serit.addEventListener('keydown', (e) => {
          const yon = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!yon) return;
          e.preventDefault();
          const liste = [...serit.children];
          liste[(liste.indexOf(e.target) + yon + liste.length) % liste.length].focus();
        });
      });
      container.querySelector('#fa-gorunum').addEventListener('click', (e) => {
        const b = e.target.closest('[data-fa-sekme]');
        if (b) sekmeyeGit(b.dataset.faSekme, '#fa-gorunum > summary');
      });
      view.gorunumMenusu = container.querySelector('#fa-gorunum');
      const govde = container.querySelector('#fa-govde');
      const faturaAc = (id) => {
        view.donusFaturaId = Number(id);
        view.acik = Number(id);
        view.render(view.kok || container);
      };
      if (view.sekme === 'kuyruk') {
        // Çoklu belge kuyruğu (Paket 17 sunucusu, Paket 21 ekranı); taslak açılınca fatura ayrıntısına geçilir
        const FT = await tabloModulu();
        if (!govde.isConnected) return;
        return FT.kuyrukCiz(govde, {
          taslakAc: (id) => {
            view.sekme = 'liste';
            view.acik = Number(id);
            view.render(view.kok || container);
          }
        });
      }
      if (view.sekme === 'depo') return depoCiz(govde, view);
      if (view.sekme === 'ekstre') return ekstreCiz(govde, view);
      if (['kalemler', 'tedarikciler', 'fiyat', 'odemeler', 'eksik', 'analizler', 'raporlar', 'arsiv'].includes(view.sekme)) {
        const FP = await panelModulu();
        if (!govde.isConnected) return;
        const admin = view.kullanici?.rol === 'admin';
        const f = view.filtre || { bas: ayBasi(), bit: bugun() };
        if (view.sekme === 'kalemler') return FP.kalemlerCiz(govde, { bas: f.bas, bit: f.bit, faturaAc });
        if (view.sekme === 'tedarikciler') {
          return FP.tedarikcilerSekmesiCiz(govde, {
            tedarikciFiltrele: (ad) => {
              view.filtre = { bas: '', bit: '', q: '', durum: '', tip: '', tedarikci: ad };
              view.sekme = 'liste';
              view.render(view.kok || container);
            }
          });
        }
        if (view.sekme === 'fiyat') return FP.fiyatGecmisiCiz(govde, { bas: f.bas, bit: f.bit, faturaAc });
        if (view.sekme === 'odemeler') return FP.odemelerCiz(govde, { vadeAralik: view.vadeAralik || '30' });
        if (view.sekme === 'eksik') return FP.eksikTeslimatCiz(govde, { admin, faturaAc });
        if (view.sekme === 'analizler') {
          return FP.analizlerCiz(govde, {
            admin,
            depoAc: () => {
              view.sekme = 'depo';
              view.render(view.kok || container);
            }
          });
        }
        if (view.sekme === 'raporlar') {
          const secim = view.raporSecim || {};
          const bolum = view.raporBolum || null;
          view.raporBolum = null;
          return FP.alisRaporuCiz(govde, {
            admin,
            baglam: 'faturalar',
            ...secim,
            bolum,
            faturaAc,
            tedarikciAc: (ad) => {
              view.filtre = { bas: '', bit: '', q: '', durum: '', tip: '', tedarikci: ad };
              view.sekme = 'liste';
              view.render(view.kok || container);
            }
          });
        }
        if (view.sekme === 'arsiv') {
          return arsivAramaCiz(govde, view, FP, admin, faturaAc, container);
        }
      }
      return listeCiz(govde, view);
    }
  };

  // Dijital fatura arşivi, gelişmiş arama ve ürün belge bağlantıları (Paket 24)
  const ARSIV_ODEME_ETIKET = {
    odendi: ['ok', 'Ödendi'],
    kismen_odendi: ['warn', 'Kısmen ödendi'],
    odenmedi: ['muted', 'Ödenmedi'],
    vadesi_yaklasiyor: ['warn', 'Vadesi yaklaşıyor'],
    vadesi_gecti: ['danger', 'Vadesi geçti'],
    iade: ['warn', 'İade'],
    iptal: ['danger', 'İptal'],
    kontrol_bekliyor: ['muted', 'Kontrol bekliyor']
  };
  const ARSIV_GORUNUMLER = [
    ['liste', 'Liste'],
    ['yillik', 'Yıllık'],
    ['aylik', 'Aylık'],
    ['tedarikci', 'Tedarikçi'],
    ['kategori', 'Kategori'],
    ['belge_turu', 'Belge türü']
  ];
  const ARSIV_BELGE_TURU = {
    alis: 'Alış',
    iade: 'İade',
    fiyat_farki: 'Fiyat farkı',
    irsaliye: 'İrsaliye',
    genel_gider: 'Genel gider',
    hizmet: 'Hizmet'
  };

  function arsivAramaCiz(govde, view, FP, admin, faturaAc, container) {
    const varsayilan = {
      q: '', parti_no: '', urun_kodu: '', ocr: '', not: '', etiket: '',
      tutar_min: '', tutar_max: '', odeme_durumu: '', belge_turu: '',
      bas: '', bit: '', vade_bas: '', vade_bit: '', favori: '',
      yil: '', ay: '', tedarikci: '', kategori: '', ilac_id: '',
      gorunum: 'liste', sayfa: 1
    };
    view.arsivFiltre = { ...varsayilan, ...(view.arsivFiltre || {}) };
    const f = view.arsivFiltre;

    govde.innerHTML = `
      <div class="card" id="fa-arsiv-arama" style="margin-bottom:12px">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
          <h3 style="margin:0;flex:1">Dijital Fatura Arşivi ve Gelişmiş Arama</h3>
          <div role="group" aria-label="Arşiv görünümü" style="display:flex;gap:4px;flex-wrap:wrap">
            ${ARSIV_GORUNUMLER.map(([kod, ad]) => `<button type="button" class="${f.gorunum === kod ? '' : 'secondary'}" data-arsiv-gorunum="${kod}">${ad}</button>`).join('')}
          </div>
        </div>
        <form id="fa-arsiv-form">
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
            <input name="q" type="search" value="${UI.esc(f.q)}" placeholder="Fatura no, firma, VKN, ürün, barkod, kod, parti/lot, OCR, not, etiket…" style="flex:1;min-width:220px" />
            <label style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap">
              <input name="favori" type="checkbox" value="1" ${f.favori === '1' ? 'checked' : ''} /> ★ Yalnız favoriler
            </label>
            <button type="submit">Ara</button>
            <button type="button" class="secondary" id="fa-arsiv-temizle">Temizle</button>
          </div>
          <details id="fa-arsiv-filtreler" ${f.parti_no || f.urun_kodu || f.ocr || f.not || f.etiket || f.tutar_min || f.tutar_max || f.odeme_durumu || f.belge_turu || f.bas || f.bit || f.vade_bas || f.vade_bit ? 'open' : ''}>
            <summary class="form-ipucu" style="cursor:pointer;margin-bottom:8px">Ayrıntılı arama süzgeçleri (parti/lot, ürün kodu, OCR, tutar, ödeme durumu, not, etiket, vade)</summary>
            <div class="form-grid">
              <div><label>Parti / Lot no</label><input name="parti_no" value="${UI.esc(f.parti_no)}" maxlength="80" /></div>
              <div><label>Ürün / Tedarikçi kodu</label><input name="urun_kodu" value="${UI.esc(f.urun_kodu)}" maxlength="80" /></div>
              <div><label>OCR / Belge içeriği</label><input name="ocr" value="${UI.esc(f.ocr)}" maxlength="150" /></div>
              <div><label>Kullanıcı notu</label><input name="not" value="${UI.esc(f.not)}" maxlength="150" /></div>
              <div><label>Etiket</label><input name="etiket" value="${UI.esc(f.etiket)}" maxlength="40" /></div>
              <div><label>Ödeme durumu</label><select name="odeme_durumu">
                <option value="">Tümü</option>
                <option value="acik" ${f.odeme_durumu === 'acik' ? 'selected' : ''}>Açık (ödenmemiş / kısmi / gecikmiş)</option>
                <option value="odenmedi" ${f.odeme_durumu === 'odenmedi' ? 'selected' : ''}>Ödenmedi</option>
                <option value="kismen_odendi" ${f.odeme_durumu === 'kismen_odendi' ? 'selected' : ''}>Kısmen ödendi</option>
                <option value="odendi" ${f.odeme_durumu === 'odendi' ? 'selected' : ''}>Ödendi</option>
                <option value="vadesi_yaklasiyor" ${f.odeme_durumu === 'vadesi_yaklasiyor' ? 'selected' : ''}>Vadesi yaklaşıyor</option>
                <option value="vadesi_gecti" ${f.odeme_durumu === 'vadesi_gecti' ? 'selected' : ''}>Vadesi geçti</option>
                <option value="iade" ${f.odeme_durumu === 'iade' ? 'selected' : ''}>İade</option>
                <option value="kontrol_bekliyor" ${f.odeme_durumu === 'kontrol_bekliyor' ? 'selected' : ''}>Kontrol bekliyor</option>
              </select></div>
              <div><label>Belge türü</label><select name="belge_turu">
                <option value="">Tümü</option>
                ${Object.entries(ARSIV_BELGE_TURU).map(([k, ad]) => `<option value="${k}" ${f.belge_turu === k ? 'selected' : ''}>${ad}</option>`).join('')}
              </select></div>
              <div><label>En düşük tutar</label><input name="tutar_min" type="text" inputmode="decimal" data-sayi-alan="2" step="any" value="${UI.esc(f.tutar_min)}" /></div>
              <div><label>En yüksek tutar</label><input name="tutar_max" type="text" inputmode="decimal" data-sayi-alan="2" step="any" value="${UI.esc(f.tutar_max)}" /></div>
              <div><label>Başlangıç tarihi</label><input name="bas" type="date" value="${UI.esc(f.bas)}" /></div>
              <div><label>Bitiş tarihi</label><input name="bit" type="date" value="${UI.esc(f.bit)}" /></div>
              <div><label>Vade başlangıç</label><input name="vade_bas" type="date" value="${UI.esc(f.vade_bas)}" /></div>
              <div><label>Vade bitiş</label><input name="vade_bit" type="date" value="${UI.esc(f.vade_bit)}" /></div>
            </div>
          </details>
        </form>
        <div id="fa-arsiv-etiket-ozet" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px"></div>
        <div id="fa-arsiv-urun-banner" style="margin-top:8px"></div>
        <div id="fa-arsiv-sonuc" style="margin-top:10px"><div class="empty-state">Arşiv aranıyor…</div></div>
      </div>
      <div id="fa-arsiv-donemler"></div>`;

    const form = govde.querySelector('#fa-arsiv-form');
    const sonucAlani = govde.querySelector('#fa-arsiv-sonuc');
    const etiketOzetAlani = govde.querySelector('#fa-arsiv-etiket-ozet');
    const urunBannerAlani = govde.querySelector('#fa-arsiv-urun-banner');
    const donemAlani = govde.querySelector('#fa-arsiv-donemler');

    FP.arsivCiz(donemAlani, {
      admin,
      raporAc: (ay) => {
        view.raporSecim = { suzgec: 'ay', ay };
        view.sekme = 'raporlar';
        view.render(view.kok || container);
      },
      donemFiltrele: (bas, bit) => {
        view.filtre = { bas, bit, q: '', durum: '', tip: '', tedarikci: '' };
        view.sekme = 'liste';
        view.render(view.kok || container);
      }
    });

    const sorguKur = () => {
      const sp = new URLSearchParams();
      for (const [k, v] of Object.entries(view.arsivFiltre)) {
        if (v !== '' && v !== null && v !== undefined) sp.set(k, String(v));
      }
      return sp.toString();
    };

    const formdanOku = () => {
      const fd = new FormData(form);
      for (const k of ['q', 'parti_no', 'urun_kodu', 'ocr', 'not', 'etiket', 'tutar_min', 'tutar_max', 'odeme_durumu', 'belge_turu', 'bas', 'bit', 'vade_bas', 'vade_bit']) {
        view.arsivFiltre[k] = String(fd.get(k) || '').trim();
      }
      view.arsivFiltre.favori = form.elements.favori.checked ? '1' : '';
      view.arsivFiltre.sayfa = 1;
    };

    async function yukle() {
      sonucAlani.innerHTML = '<div class="empty-state">Arşiv aranıyor…</div>';
      try {
        const [veri, urunBilgi] = await Promise.all([
          Api.get(`/api/faturalar/arsiv?${sorguKur()}`),
          view.arsivFiltre.ilac_id ? Api.get(`/api/faturalar/arsiv/urun/${view.arsivFiltre.ilac_id}`).catch(() => null) : Promise.resolve(null)
        ]);
        if (!govde.isConnected) return;

        etiketOzetAlani.innerHTML = (veri.etiketler_ozet || []).length
          ? `<span class="form-ipucu">Etiketler:</span>${veri.etiketler_ozet.map((e) => `<button type="button" class="secondary" style="padding:2px 8px;font-size:12px" data-arsiv-etiket="${UI.esc(e.etiket)}">#${UI.esc(e.etiket)} (${e.adet})</button>`).join('')}`
          : '';
        etiketOzetAlani.querySelectorAll('[data-arsiv-etiket]').forEach((b) => {
          b.addEventListener('click', () => {
            view.arsivFiltre.etiket = b.dataset.arsivEtiket;
            view.arsivFiltre.sayfa = 1;
            if (form.elements.etiket) form.elements.etiket.value = view.arsivFiltre.etiket;
            yukle();
          });
        });

        if (urunBilgi && urunBilgi.urun) {
          urunBannerAlani.innerHTML = `<div class="card" style="padding:8px 12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <span>Ürün belgesi süzgeci: <b>${UI.esc(urunBilgi.urun.ad)}</b>${urunBilgi.urun.barkod ? ` (${UI.esc(urunBilgi.urun.barkod)})` : ''} · ${urunBilgi.toplam} fatura satırı</span>
            <button type="button" class="secondary" id="fa-arsiv-urun-kaldir">Ürün süzgecini kaldır</button>
          </div>`;
          urunBannerAlani.querySelector('#fa-arsiv-urun-kaldir').addEventListener('click', () => {
            view.arsivFiltre.ilac_id = '';
            view.arsivFiltre.sayfa = 1;
            yukle();
          });
        } else {
          urunBannerAlani.innerHTML = '';
        }

        const grupHtml = (veri.gruplar || []).length
          ? `<div class="tablo-kaydir" style="margin-bottom:12px"><table><thead><tr><th>Grup</th><th class="num">Fatura</th><th class="num">Toplam</th><th>İşlem</th></tr></thead><tbody>
              ${veri.gruplar.map((g) => `<tr><td><b>${UI.esc(ARSIV_BELGE_TURU[g.etiket] || g.etiket)}</b></td><td class="num">${g.adet}</td><td class="num">${(g.toplamlar || []).map((t) => belgeParasi(t.toplam, t.para_birimi)).join(' · ') || UI.tl(g.toplam)}</td>
                <td><button type="button" class="secondary" data-arsiv-grup="${UI.esc(g.anahtar)}" data-arsiv-grup-ad="${UI.esc(g.etiket)}">Kayıtları süz</button></td></tr>`).join('')}
            </tbody></table></div>`
          : '';

        const satirlarHtml = (veri.kayitlar || []).length
          ? `<p class="form-ipucu" style="margin:0 0 8px">Toplam <b>${veri.toplam}</b> belge bulundu · Sayfa ${veri.sayfa} / ${veri.toplam_sayfa}</p>
            <div class="tablo-kaydir"><table><thead><tr>
              <th></th><th>Tarih</th><th>Fatura no</th><th>Tedarikçi</th><th>Ödeme</th><th class="num">Toplam</th><th>Etiket / Not</th><th>Belgeler ve Ürünler</th>
            </tr></thead><tbody>
            ${veri.kayitlar.map((k) => {
              const [odSinif, odAd] = ARSIV_ODEME_ETIKET[k.odeme_durumu] || ['muted', k.odeme_durumu];
              const ozgunler = (k.ozgun_belgeler || []).map((b) => b.izinli && b.indir_url
                ? `<a class="badge ok" href="${UI.esc(b.indir_url)}" download title="Özgün belgeyi indir">${UI.esc(b.ad)}</a>`
                : `<span class="badge muted" title="İndirme izni yok">${UI.esc(b.ad)}</span>`).join(' ');
              const urunler = (k.urun_baglantilari || []).filter((u) => u.ilac_id).slice(0, 3)
                .map((u) => `<button type="button" class="secondary" style="padding:1px 6px;font-size:11px" data-arsiv-ilac="${u.ilac_id}" title="Bu ürünün geçmiş faturalarını aç">${UI.esc(u.ilac_adi || u.urun_adi)}${u.parti_no ? ` · ${UI.esc(u.parti_no)}` : ''}</button>`).join(' ');
              return `<tr data-arsiv-id="${k.id}">
                <td><button type="button" class="secondary" data-arsiv-fav="${k.id}" data-fav="${k.favori ? '1' : '0'}" aria-label="Favori">${k.favori ? '★' : '☆'}</button></td>
                <td>${UI.esc(listeTarihi(k))}</td>
                <td><button type="button" class="secondary" data-arsiv-ac="${k.id}">${UI.esc(k.fatura_no || `#${k.id}`)}</button></td>
                <td>${UI.esc(k.tedarikci_ad || '—')}${k.belge_turu && k.belge_turu !== 'alis' ? ` <span class="badge muted">${UI.esc(ARSIV_BELGE_TURU[k.belge_turu] || k.belge_turu)}</span>` : ''}</td>
                <td><span class="badge ${odSinif}">${odAd}</span></td>
                <td class="num">${k.toplam != null ? belgeParasi(k.toplam, k.para_birimi) : '—'}</td>
                <td>${(k.etiketler || []).map((e) => `<span class="badge muted">#${UI.esc(e)}</span>`).join(' ')}${k.notlar ? `<div class="form-ipucu">${UI.esc(k.notlar.slice(0, 80))}</div>` : ''}</td>
                <td><div style="display:flex;gap:4px;flex-wrap:wrap">${ozgunler}${urunler}</div></td>
              </tr>`;
            }).join('')}
            </tbody></table></div>
            <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px">
              <button type="button" class="secondary" id="fa-arsiv-onceki" ${veri.sayfa <= 1 ? 'disabled' : ''}>← Önceki</button>
              <button type="button" class="secondary" id="fa-arsiv-sonraki" ${veri.sayfa >= veri.toplam_sayfa ? 'disabled' : ''}>Sonraki →</button>
            </div>`
          : '<div class="empty-state">Arama ölçütlerine uyan arşiv belgesi bulunamadı.</div>';

        sonucAlani.innerHTML = grupHtml + satirlarHtml;

        sonucAlani.querySelectorAll('[data-arsiv-ac]').forEach((b) => {
          b.addEventListener('click', () => faturaAc(Number(b.dataset.arsivAc)));
        });
        sonucAlani.querySelectorAll('[data-arsiv-ilac]').forEach((b) => {
          b.addEventListener('click', () => {
            view.arsivFiltre.ilac_id = b.dataset.arsivIlac;
            view.arsivFiltre.gorunum = 'liste';
            view.arsivFiltre.sayfa = 1;
            yukle();
          });
        });
        sonucAlani.querySelectorAll('[data-arsiv-fav]').forEach((b) => {
          b.addEventListener('click', UI.kilitli(async () => {
            const id = Number(b.dataset.arsivFav);
            const yeni = b.dataset.fav !== '1';
            b.disabled = true;
            try {
              const r = await Api.put(`/api/faturalar/${id}/arsiv`, { favori: yeni });
              b.dataset.fav = r.favori ? '1' : '0';
              b.textContent = r.favori ? '★' : '☆';
            } catch (err) {
              UI.toast(err.message, 'error');
            } finally {
              b.disabled = false;
            }
          }));
        });
        sonucAlani.querySelectorAll('[data-arsiv-grup]').forEach((b) => {
          b.addEventListener('click', () => {
            const g = view.arsivFiltre.gorunum;
            const deger = b.dataset.arsivGrup;
            const ad = b.dataset.arsivGrupAd;
            view.arsivFiltre.gorunum = 'liste';
            view.arsivFiltre.sayfa = 1;
            if (g === 'yillik' && /^\d{4}$/.test(deger)) view.arsivFiltre.yil = deger;
            else if (g === 'aylik' && /^\d{4}-\d{2}$/.test(deger)) view.arsivFiltre.ay = deger;
            else if (g === 'tedarikci' && ad !== 'Tedarikçisiz') view.arsivFiltre.tedarikci = ad;
            else if (g === 'kategori' && ad !== 'Kategorisiz') view.arsivFiltre.kategori = ad;
            else if (g === 'belge_turu') view.arsivFiltre.belge_turu = deger;
            arsivAramaCiz(govde, view, FP, admin, faturaAc, container);
          });
        });
        const oncekiBtn = sonucAlani.querySelector('#fa-arsiv-onceki');
        if (oncekiBtn) oncekiBtn.addEventListener('click', () => { view.arsivFiltre.sayfa = Math.max(1, view.arsivFiltre.sayfa - 1); yukle(); });
        const sonrakiBtn = sonucAlani.querySelector('#fa-arsiv-sonraki');
        if (sonrakiBtn) sonrakiBtn.addEventListener('click', () => { view.arsivFiltre.sayfa += 1; yukle(); });
      } catch (err) {
        if (govde.isConnected) sonucAlani.innerHTML = `<div class="card" role="alert">${UI.esc(err.message)}</div>`;
      }
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      formdanOku();
      yukle();
    });
    govde.querySelector('#fa-arsiv-temizle').addEventListener('click', () => {
      view.arsivFiltre = { ...varsayilan };
      arsivAramaCiz(govde, view, FP, admin, faturaAc, container);
    });
    govde.querySelectorAll('[data-arsiv-gorunum]').forEach((b) => {
      b.addEventListener('click', () => {
        formdanOku();
        view.arsivFiltre.gorunum = b.dataset.arsivGorunum;
        view.arsivFiltre.sayfa = 1;
        arsivAramaCiz(govde, view, FP, admin, faturaAc, container);
      });
    });

    yukle();
  }

  if (typeof Views !== 'undefined') Views.faturalar = view;
  if (typeof module === 'object' && module.exports) {
    module.exports = {
      BELGE_TURU_ETIKET,
      IADE_NEDENLERI,
      UYUSMAZLIK_DURUMLARI,
      UYUSMAZLIK_KATEGORI_AD,
      ekstreKaynakMetni,
      ekstreMesajTaslagoHazirla,
      yuklemeHatasi,
      belgeRozeti,
      faturaOnizlemeHtml,
      onaylayanMetni
    };
  }
})();
