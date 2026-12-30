// Eczam belge kamerası ve sayfa düzenleyici (Paket 20). Web paneli ve telefon kabuğu ortak kullanır.
// Yalnız tarayıcı API'leri: getUserMedia, MediaStreamTrack yetenekleri (torch, zoom, focusMode), Canvas.
// Yeni paket yok. Ölçüm ve geometri saf modülde: /mobil/fatura-gorsel-kalitesi.js (FaturaGorselKalitesi).
//
// Özgün belge kuralı: kameranın çektiği kare ya da seçilen fotoğraf (özgün) hiçbir işlemde değiştirilmez.
// Kırpma, köşe ayarı ve döndürme her zaman YENİ bir görüntü üretir; çağıran taraf özgünü ayrı tutar ve
// düzenlenmiş sayfayla birlikte "özgün belge" olarak gönderebilir.
/* global module */
(function (kok, fabrika) {
  const api = fabrika(kok);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else kok.FaturaTarama = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (kok) {
  'use strict';
  const EN_BUYUK = 1800; // gönderilen sayfanın en uzun kenarı (mevcut yükleme yoluyla aynı)
  const ISLEME_KAYNAGI = 2400; // perspektif düzeltmede okunan kaynak çözünürlüğü
  const ORNEK = 256; // kalite ölçümü için küçük örnek
  const DETAY = 512; // canlı görüntüde bulanıklık ölçümü için ortadan alınan parça (gönderilecek çözünürlükte)
  const KOSE_ETIKET = ['Sol üst köşe', 'Sağ üst köşe', 'Sağ alt köşe', 'Sol alt köşe'];

  // ---------- Ortak yardımcılar ----------
  let kaliteSozu = null;
  function kaliteModulu() {
    if (kok.FaturaGorselKalitesi?.analiz) return Promise.resolve(kok.FaturaGorselKalitesi);
    if (!kaliteSozu) {
      kaliteSozu = new Promise((tamam, hata) => {
        const s = kok.document.createElement('script');
        s.src = '/mobil/fatura-gorsel-kalitesi.js';
        s.onload = () => (kok.FaturaGorselKalitesi?.analiz ? tamam(kok.FaturaGorselKalitesi) : hata(new Error('Görüntü kalite modülü yüklenemedi.')));
        s.onerror = () => { kaliteSozu = null; hata(new Error('Görüntü kalite modülü yüklenemedi.')); };
        kok.document.head.appendChild(s);
      });
    }
    return kaliteSozu;
  }

  function heicMi(dosya) {
    return /^image\/hei[cf]/i.test(dosya?.type || '') || /\.hei[cf]$/i.test(dosya?.name || '');
  }

  // Sunucu özgün belge olarak yalnız JPEG, PNG ve WebP fotoğraf kabul eder (Paket 16)
  function ozgunSaklanabilirMi(dosya) {
    return Boolean(dosya) && /^image\/(jpeg|png|webp)$/i.test(dosya.type || '');
  }

  // Görsel aç: Blob/File ya da data URL. HEIC/HEIF yalnız cihaz açabiliyorsa açılır (Safari); açamazsa
  // anlaşılır hata verilir. Dönüştürme kütüphanesi yok (yeni bağımlılık gerektirir).
  async function gorselAc(kaynak) {
    if (typeof kaynak === 'string') {
      const img = new kok.Image();
      img.decoding = 'async';
      await new Promise((tamam, hata) => {
        img.onload = tamam;
        img.onerror = () => hata(new Error('Görsel yüklenemedi'));
        img.src = kaynak;
      });
      return { cizilebilir: img, genislik: img.naturalWidth || img.width, yukseklik: img.naturalHeight || img.height, kapat() {} };
    }
    try {
      const bmp = await kok.createImageBitmap(kaynak);
      return { cizilebilir: bmp, genislik: bmp.width, yukseklik: bmp.height, kapat: () => bmp.close?.() };
    } catch (e) {
      if (heicMi(kaynak)) {
        const h = new Error('Bu cihaz HEIC/HEIF fotoğrafı açamıyor. Fotoğrafı JPEG olarak seçin ya da kamera ayarında “En Uyumlu” biçimi kullanın.', { cause: e });
        h.name = 'HeicDesteklenmiyor';
        throw h;
      }
      throw e;
    }
  }

  function tuval(w, h) {
    const c = kok.document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  // Kaynaktan küçük örnek ve (verilirse) ortadan detay parçası okur
  function ornekAl(cizilebilir, w, h, enBuyuk = ORNEK) {
    const o = Math.min(1, enBuyuk / Math.max(w, h));
    const c = tuval(w * o, h * o);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(cizilebilir, 0, 0, c.width, c.height);
    return { genislik: c.width, yukseklik: c.height, veri: g.getImageData(0, 0, c.width, c.height).data };
  }

  function detayAl(cizilebilir, w, h, olcek = 1) {
    // olcek: kaynağın gönderilecek çözünürlüğe oranı; parça o çözünürlükte DETAY×DETAY alınır
    const pw = Math.min(DETAY, Math.round(w * olcek));
    const ph = Math.min(DETAY, Math.round(h * olcek));
    const sx = (w - pw / olcek) / 2;
    const sy = (h - ph / olcek) / 2;
    const c = tuval(pw, ph);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(cizilebilir, sx, sy, pw / olcek, ph / olcek, 0, 0, pw, ph);
    return { genislik: pw, yukseklik: ph, veri: g.getImageData(0, 0, pw, ph).data };
  }

  // Kalite analizi: kaynak boyutu (çözünürlük), küçük örnek (ışık, köşe, eğim) ve detay (bulanıklık)
  async function analizEt(kaynak) {
    const K = await kaliteModulu();
    const acik = kaynak && kaynak.cizilebilir ? kaynak : await gorselAc(kaynak);
    try {
      const { cizilebilir, genislik: w, yukseklik: h } = acik;
      const ornek = ornekAl(cizilebilir, w, h);
      // Çekilmiş sayfanın tamamı verilir; netlik yazılı parçalarda ölçülür (dar fişin ortası boştur)
      const detay = ornekAl(cizilebilir, w, h, EN_BUYUK);
      const sonuc = K.analiz(ornek, { kaynakGenislik: w, kaynakYukseklik: h, detay });
      return { ...sonuc, mesajlar: K.mesajlar(sonuc) };
    } finally {
      if (acik !== kaynak) acik.kapat();
    }
  }

  // Bilgisayardan seçilen fotoğraf gönderilmeden önce ölçülür. Yalnız bulanık, biraz bulanık ya da küçük olan sorulur;
  // PDF ölçülmez, ölçülemeyen dosya bekletilmez (yükleme yolu kendi hatasını verir). Hiçbir yere bir şey gönderilmez.
  const YUKLEME_UYARISI = { bulanik: 'Görüntü bulanık', 'biraz-bulanik': 'Görüntü biraz bulanık', 'dusuk-cozunurluk': 'Fotoğraf küçük (çözünürlük düşük)' };
  const cevir = (yazi) => (typeof WebDil === 'undefined' ? yazi : WebDil.t(yazi));
  async function netlikKontrolu(dosyalar, olc = analizEt) {
    const sorunlu = [];
    for (const d of dosyalar) {
      if (!/^image\//.test(d.type || '')) continue;
      try {
        const nedenler = (await olc(d)).uyarilar.filter((kod) => YUKLEME_UYARISI[kod]).map((kod) => cevir(YUKLEME_UYARISI[kod]));
        if (nedenler.length) sorunlu.push({ ad: d.name, nedenler });
      } catch { /* Ölçüm yüklemeyi engellemez. */ }
    }
    return sorunlu;
  }

  // true: yüklemeye devam; false: kullanıcı yeniden seçecek. Bütün dosyalar tek pencerede sorulur.
  async function yuklemeOnayi(dosyalar, onay, olc) {
    const sorunlu = await netlikKontrolu(dosyalar, olc);
    if (!sorunlu.length) return true;
    const mesaj = [
      cevir('Bu fotoğraflardan okunan bilgiler yanlış ya da eksik çıkabilir:'),
      ...sorunlu.map((s) => `• ${s.ad}: ${s.nedenler.join(', ')}`),
      cevir('“Yeniden seç” derseniz hiçbir dosya gönderilmez.')
    ].join('\n');
    // tehlikeli: Enter, odaktaki "Yeniden seç" düğmesinde onay sayılmaz
    return onay(mesaj, { baslik: 'Fotoğraf net görünmüyor', onayMetni: 'Yine de oku', vazgecMetni: 'Yeniden seç', tehlikeli: true });
  }

  function aciDuzelt(aci) {
    return ((Math.round(Number(aci) / 90) * 90) % 360 + 360) % 360;
  }

  // Sayfayı işle: (varsa) köşelerle perspektif düzelt/kırp, sonra 90°'nin katlarıyla döndür.
  // Kaynak değiştirilmez; JPEG data URL döner.
  async function isle(kaynak, { koseler = null, aci = 0, enBuyuk = EN_BUYUK, kalite = 0.85 } = {}) {
    const K = await kaliteModulu();
    const acik = await gorselAc(kaynak);
    try {
      const { cizilebilir, genislik: w, yukseklik: h } = acik;
      let sayfa;
      if (koseler && !K.tumKareMi(koseler)) {
        const k = K.koseleriDuzelt(koseler);
        if (!k) throw new Error('Köşeler geçerli bir dörtgen oluşturmuyor.');
        const o = Math.min(1, ISLEME_KAYNAGI / Math.max(w, h));
        const okunan = tuval(w * o, h * o);
        const og = okunan.getContext('2d', { willReadFrequently: true });
        og.drawImage(cizilebilir, 0, 0, okunan.width, okunan.height);
        const kaynakVeri = { genislik: okunan.width, yukseklik: okunan.height, veri: og.getImageData(0, 0, okunan.width, okunan.height).data };
        const duz = K.perspektifDuzelt(kaynakVeri, k, K.hedefBoyut(k, okunan.width, okunan.height, enBuyuk));
        sayfa = tuval(duz.genislik, duz.yukseklik);
        sayfa.getContext('2d').putImageData(new kok.ImageData(duz.veri, duz.genislik, duz.yukseklik), 0, 0);
      } else {
        const o = Math.min(1, enBuyuk / Math.max(w, h));
        sayfa = tuval(w * o, h * o);
        sayfa.getContext('2d').drawImage(cizilebilir, 0, 0, sayfa.width, sayfa.height);
      }
      const a = aciDuzelt(aci);
      let cikti = sayfa;
      if (a) {
        const yan = a === 90 || a === 270;
        cikti = tuval(yan ? sayfa.height : sayfa.width, yan ? sayfa.width : sayfa.height);
        const g = cikti.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, cikti.width, cikti.height);
        g.translate(cikti.width / 2, cikti.height / 2);
        g.rotate((a * Math.PI) / 180);
        g.drawImage(sayfa, -sayfa.width / 2, -sayfa.height / 2);
      }
      const url = cikti.toDataURL('image/jpeg', kalite);
      if (!url.startsWith('data:image/')) throw new Error('Görsel işlenemedi');
      return url;
    } finally {
      acik.kapat();
    }
  }

  // ---------- Tam ekran katman (web ve telefon ortak; satır içi stil, CSP'ye uygun) ----------
  const STIL_DUGME = 'min-height:44px;min-width:44px;padding:8px 14px;border-radius:12px;border:1px solid rgba(255,255,255,.45);background:rgba(255,255,255,.12);color:#fff;font:inherit;font-weight:600;cursor:pointer';
  const STIL_ANA = 'min-height:48px;padding:10px 18px;border-radius:12px;border:0;background:#1f7a4d;color:#fff;font:inherit;font-weight:700;cursor:pointer';
  function katmanAc(baslik, aciklama) {
    const onceOdak = kok.document.activeElement;
    const perde = kok.document.createElement('div');
    perde.className = 'ftr-perde';
    perde.setAttribute('role', 'dialog');
    perde.setAttribute('aria-modal', 'true');
    perde.setAttribute('aria-label', baslik);
    perde.style.cssText = 'position:fixed;inset:0;z-index:2600;background:#0b0f14;color:#fff;display:flex;flex-direction:column;font-family:inherit;padding:max(8px, env(safe-area-inset-top)) 8px max(8px, env(safe-area-inset-bottom));box-sizing:border-box';
    perde.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="flex:1;font-size:1.05rem">${baslik}</b><span class="ftr-sayac" style="font-size:.9rem"></span></div>
      ${aciklama ? `<p style="margin:4px 0 6px;font-size:.85rem;color:#d7dee6">${aciklama}</p>` : ''}
      <div class="ftr-govde" style="flex:1;min-height:0;display:flex;flex-direction:column;gap:8px"></div>`;
    kok.document.body.appendChild(perde);
    const tuzak = (e) => {
      if (e.key !== 'Tab') return;
      const odaklar = [...perde.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex="0"]')].filter((el) => el.offsetParent !== null || el === kok.document.activeElement);
      if (!odaklar.length) return;
      const ilk = odaklar[0];
      const son = odaklar[odaklar.length - 1];
      if (e.shiftKey && kok.document.activeElement === ilk) { e.preventDefault(); son.focus(); }
      else if (!e.shiftKey && kok.document.activeElement === son) { e.preventDefault(); ilk.focus(); }
    };
    perde.addEventListener('keydown', tuzak);
    return {
      perde,
      govde: perde.querySelector('.ftr-govde'),
      sayac: perde.querySelector('.ftr-sayac'),
      kapat() {
        perde.remove();
        if (onceOdak && onceOdak.isConnected && typeof onceOdak.focus === 'function') onceOdak.focus();
      }
    };
  }

  // ---------- Köşe düzenleyici: elle kırpma, köşe ayarı ve 90° döndürme ----------
  // Döner: { koseler (0-1, sol-üst'ten saat yönünde) | null, aci } ya da vazgeçilirse null.
  async function duzenle(kaynak, { koseler = null, aci = 0, oneri = null, baslik = 'Sayfayı kırp ve döndür' } = {}) {
    const K = await kaliteModulu();
    const acik = await gorselAc(kaynak);
    const { cizilebilir, genislik: w, yukseklik: h } = acik;
    let k = (koseler && K.koseleriDuzelt(koseler)) || K.TUM_KARE.map((p) => [...p]);
    let donme = aciDuzelt(aci);
    const katman = katmanAc(baslik, 'Köşe tutamaçlarını sürükleyin ya da odaklayıp ok tuşlarıyla taşıyın (Shift ile büyük adım). Özgün fotoğraf değişmez; düzenlenmiş kopya gönderilir.');
    const { govde } = katman;
    govde.innerHTML = `
      <div class="ftr-sahne" style="position:relative;flex:1;min-height:0;overflow:hidden;display:flex;align-items:center;justify-content:center;touch-action:none;user-select:none;padding:22px">
        <div class="ftr-cerceve" style="position:relative">
          <canvas class="ftr-resim" style="display:block"></canvas>
          <canvas class="ftr-cizgi" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none"></canvas>
          ${KOSE_ETIKET.map((e, i) => `<button type="button" class="ftr-kose" data-kose="${i}" aria-label="${e}" style="position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #fff;background:rgba(31,122,77,.55);touch-action:none;cursor:grab;padding:0"></button>`).join('')}
        </div>
      </div>
      <p class="ftr-durum" role="status" aria-live="polite" style="margin:0;min-height:1.3em;font-size:.9rem"></p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
        ${oneri ? `<button type="button" data-d="oneri" style="${STIL_DUGME}">Belgeyi bul</button>` : ''}
        <button type="button" data-d="tum" style="${STIL_DUGME}">Tüm görüntü</button>
        <button type="button" data-d="sol" aria-label="90° sola döndür" style="${STIL_DUGME}">⟲</button>
        <button type="button" data-d="sag" aria-label="90° sağa döndür" style="${STIL_DUGME}">⟳</button>
        <button type="button" data-d="vazgec" style="${STIL_DUGME}">Vazgeç</button>
        <button type="button" data-d="uygula" style="${STIL_ANA}">Uygula</button>
      </div>`;
    const sahne = govde.querySelector('.ftr-sahne');
    const resim = govde.querySelector('.ftr-resim');
    const cizgi = govde.querySelector('.ftr-cizgi');
    const durum = govde.querySelector('.ftr-durum');
    const uygula = govde.querySelector('[data-d="uygula"]');
    const tutamaclar = [...govde.querySelectorAll('.ftr-kose')];
    // Ekranda gösterim için küçültülmüş kopya
    const o = Math.min(1, 1400 / Math.max(w, h));
    resim.width = Math.max(1, Math.round(w * o));
    resim.height = Math.max(1, Math.round(h * o));
    resim.getContext('2d').drawImage(cizilebilir, 0, 0, resim.width, resim.height);
    acik.kapat();
    cizgi.width = resim.width;
    cizgi.height = resim.height;
    // Görüntü sahneye sığdırılır (tutamaçlar için kenarda 22 px pay); pencere boyutu değişince yeniden
    const sigdir = () => {
      const r = sahne.getBoundingClientRect();
      const o2 = Math.max(0.01, Math.min((r.width - 44) / resim.width, (r.height - 44) / resim.height));
      resim.style.width = `${Math.max(1, Math.floor(resim.width * o2))}px`;
      resim.style.height = `${Math.max(1, Math.floor(resim.height * o2))}px`;
    };
    sigdir();
    kok.addEventListener('resize', sigdir);

    const ciz = () => {
      const gecerli = K.koseleriDuzelt(k);
      const g = cizgi.getContext('2d');
      g.clearRect(0, 0, cizgi.width, cizgi.height);
      g.fillStyle = 'rgba(0,0,0,.45)';
      g.beginPath();
      g.rect(0, 0, cizgi.width, cizgi.height);
      g.moveTo(k[0][0] * cizgi.width, k[0][1] * cizgi.height);
      for (let i = 3; i >= 1; i--) g.lineTo(k[i][0] * cizgi.width, k[i][1] * cizgi.height);
      g.closePath();
      g.fill('evenodd');
      g.lineWidth = Math.max(2, cizgi.width / 300);
      g.strokeStyle = gecerli ? '#3ddc84' : '#ff6b6b';
      g.beginPath();
      k.forEach(([x, y], i) => (i ? g.lineTo(x * cizgi.width, y * cizgi.height) : g.moveTo(x * cizgi.width, y * cizgi.height)));
      g.closePath();
      g.stroke();
      tutamaclar.forEach((t, i) => {
        t.style.left = `${k[i][0] * 100}%`;
        t.style.top = `${k[i][1] * 100}%`;
        t.setAttribute('aria-valuetext', `yatay %${Math.round(k[i][0] * 100)}, dikey %${Math.round(k[i][1] * 100)}`);
      });
      uygula.disabled = !gecerli;
      uygula.style.opacity = gecerli ? '1' : '.5';
      const kirpma = K.tumKareMi(k) ? 'tüm görüntü' : 'kırpılmış';
      durum.textContent = gecerli ? `Seçim: ${kirpma} · Döndürme: ${donme}°` : 'Köşeler geçerli bir dörtgen oluşturmuyor; tutamaçları düzeltin.';
    };
    ciz();

    let surukle = null;
    const konum = (e) => {
      const r = resim.getBoundingClientRect();
      return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
    };
    tutamaclar.forEach((t, i) => {
      t.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        surukle = i;
        t.setPointerCapture?.(e.pointerId);
        t.focus();
      });
      t.addEventListener('pointermove', (e) => {
        if (surukle !== i) return;
        k[i] = konum(e);
        ciz();
      });
      const birak = () => { surukle = null; };
      t.addEventListener('pointerup', birak);
      t.addEventListener('pointercancel', birak);
      t.addEventListener('keydown', (e) => {
        const adim = e.shiftKey ? 0.05 : 0.005;
        const yon = { ArrowLeft: [-adim, 0], ArrowRight: [adim, 0], ArrowUp: [0, -adim], ArrowDown: [0, adim] }[e.key];
        if (!yon) return;
        e.preventDefault();
        k[i] = [Math.min(1, Math.max(0, k[i][0] + yon[0])), Math.min(1, Math.max(0, k[i][1] + yon[1]))];
        ciz();
      });
    });
    sahne.addEventListener('pointerdown', (e) => { if (e.target === sahne) e.preventDefault(); });

    return new Promise((coz) => {
      const bitir = (sonuc) => {
        kok.document.removeEventListener('keydown', kacis, true);
        kok.removeEventListener('resize', sigdir);
        katman.kapat();
        coz(sonuc);
      };
      const kacis = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); bitir(null); }
      };
      kok.document.addEventListener('keydown', kacis, true);
      govde.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => {
        const d = b.dataset.d;
        if (d === 'oneri' && oneri) k = (K.koseleriDuzelt(oneri) || k).map((p) => [...p]);
        else if (d === 'tum') k = K.TUM_KARE.map((p) => [...p]);
        else if (d === 'sol') donme = aciDuzelt(donme - 90);
        else if (d === 'sag') donme = aciDuzelt(donme + 90);
        else if (d === 'vazgec') return bitir(null);
        else if (d === 'uygula') {
          const gecerli = K.koseleriDuzelt(k);
          if (!gecerli) return;
          return bitir({ koseler: K.tumKareMi(gecerli) ? null : gecerli, aci: donme });
        }
        ciz();
      }));
      (tutamaclar[0] || uygula).focus();
    });
  }

  // ---------- Kamera ----------
  function hataSinifla(e) {
    // Raf sayımı kamerasıyla aynı sınıflama (telefonda o modül yüklüyse onu kullanır)
    if (kok.EczamRafTarayici?.hataSinifla) return kok.EczamRafTarayici.hataSinifla(e);
    const ad = (e && e.name) || '';
    if (ad === 'NotAllowedError' || ad === 'SecurityError' || ad === 'PermissionDeniedError') return 'izin';
    if (ad === 'NotFoundError' || ad === 'OverconstrainedError' || ad === 'DevicesNotFoundError') return 'yok';
    if (ad === 'NotReadableError' || ad === 'TrackStartError' || ad === 'AbortError') return 'mesgul';
    if (ad === 'GuvensizBaglanti') return 'guvensiz';
    return 'diger';
  }
  const KAMERA_HATASI = {
    izin: 'Kamera izni verilmedi. Cihaz ayarlarından bu uygulamaya kamera izni verin ya da fotoğrafı telefonun kendi kamerasıyla çekip yükleyin.',
    yok: 'Bu cihazda kullanılabilir kamera bulunamadı. Fotoğraf ya da PDF yükleyerek devam edin.',
    mesgul: 'Kamera başka bir uygulama tarafından kullanılıyor. Onu kapatıp yeniden deneyin.',
    guvensiz: 'Kamera yalnız güvenli (https) bağlantıda açılır. Fotoğraf yükleyerek devam edin.',
    diger: 'Kamera açılamadı. Fotoğraf yükleyerek devam edin.'
  };
  function kameraHataMesaji(e) {
    return KAMERA_HATASI[hataSinifla(e)] || KAMERA_HATASI.diger;
  }

  function yetenekler() {
    const md = kok.navigator?.mediaDevices;
    return {
      canliKamera: Boolean(md && typeof md.getUserMedia === 'function'),
      guvenli: kok.isSecureContext !== false
    };
  }

  async function akisAc() {
    const md = kok.navigator?.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function') {
      const e = new Error(kok.isSecureContext === false ? KAMERA_HATASI.guvensiz : KAMERA_HATASI.yok);
      e.name = kok.isSecureContext === false ? 'GuvensizBaglanti' : 'NotFoundError';
      throw e;
    }
    return md.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } }, audio: false });
  }

  // Cihazın bildirdiği yetenekler: fener (torch) ve yakınlaştırma (zoom) yalnız destekleniyorsa gösterilir
  function izYetenekleri(iz) {
    let y;
    try { y = iz && typeof iz.getCapabilities === 'function' ? iz.getCapabilities() || {} : {}; } catch { y = {}; }
    const zoom = y.zoom && Number.isFinite(y.zoom.min) && Number.isFinite(y.zoom.max) && y.zoom.max > y.zoom.min
      ? { min: y.zoom.min, max: y.zoom.max, adim: y.zoom.step || 0.1 }
      : null;
    const odak = Array.isArray(y.focusMode) ? y.focusMode : [];
    return { fener: y.torch === true, zoom, odak };
  }

  // Çok sayfalı belge çekimi: canlı yönlendirme, çekim sonrası önizleme, kırpma/döndürme, yeniden çekme.
  // Döner: [{ ozgun: Blob (kameranın karesi, değiştirilmez), ad, temel: data URL (düzenlenmemiş sayfa),
  //           gorsel: data URL (gönderilecek sayfa), duzenleme: { koseler, aci } | null, uyarilar, mesajlar }]
  async function kameraOturumu({ enFazla = 6, baslik = 'Belge kamerası' } = {}) {
    const K = await kaliteModulu();
    const akis = await akisAc();
    const iz = akis.getVideoTracks()[0];
    const yet = izYetenekleri(iz);
    if (yet.odak.includes('continuous')) iz.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    const sayfalar = [];
    const katman = katmanAc(baslik, 'Belgeyi düz ve aydınlık bir zemine koyun, dört köşesi görünecek şekilde çekin.');
    const { govde, sayac } = katman;
    govde.innerHTML = `
      <div class="ftr-canli" style="position:relative;flex:1;min-height:0;overflow:hidden;background:#000;border-radius:12px;overflow:hidden;display:flex;align-items:center;justify-content:center">
        <video class="ftr-video" playsinline muted autoplay style="max-width:100%;max-height:100%;display:block"></video>
        <canvas class="ftr-katman" aria-hidden="true" style="position:absolute;pointer-events:none"></canvas>
      </div>
      <p class="ftr-yonlendirme" role="status" aria-live="polite" style="margin:0;min-height:1.4em;font-weight:600;text-align:center">Kamera hazırlanıyor…</p>
      <div class="ftr-araclar" style="display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap">
        ${yet.fener ? `<button type="button" data-k="fener" aria-pressed="false" style="${STIL_DUGME}">Flaş</button>` : ''}
        ${yet.zoom ? `<label style="display:flex;align-items:center;gap:6px;font-size:.9rem">Yakınlaştırma <input type="range" data-k="zoom" min="${yet.zoom.min}" max="${yet.zoom.max}" step="${yet.zoom.adim}" value="${yet.zoom.min}" style="width:120px" /></label>` : ''}
        ${yet.odak.includes('single-shot') || yet.odak.includes('continuous') ? `<button type="button" data-k="odak" style="${STIL_DUGME}">Odakla</button>` : ''}
        <button type="button" data-k="cek" style="${STIL_ANA};min-width:120px">Çek</button>
        <button type="button" data-k="bitti" style="${STIL_DUGME}">Bitti</button>
      </div>
      <div class="ftr-onizleme" hidden style="flex:1;min-height:0;display:flex;flex-direction:column;gap:8px">
        <div style="flex:1;min-height:0;overflow:hidden;display:flex;align-items:center;justify-content:center"><img class="ftr-onizleme-resim" alt="Çekilen sayfanın önizlemesi" style="max-width:100%;max-height:100%;object-fit:contain;background:#fff" /></div>
        <ul class="ftr-uyarilar" style="margin:0;padding-inline-start:20px;font-size:.92rem"></ul>
        <p class="ftr-saklama" style="margin:0;font-size:.82rem;color:#d7dee6"></p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
          <button type="button" data-o="yeniden" style="${STIL_DUGME}">↺ Yeniden çek</button>
          <button type="button" data-o="duzenle" style="${STIL_DUGME}">Kırp / köşeler</button>
          <button type="button" data-o="dondur" aria-label="90° sağa döndür" style="${STIL_DUGME}">⟳ Döndür</button>
          <button type="button" data-o="ekle" style="${STIL_ANA}">Sayfayı ekle</button>
        </div>
      </div>`;
    const video = govde.querySelector('.ftr-video');
    const cizimKatmani = govde.querySelector('.ftr-katman');
    const canli = govde.querySelector('.ftr-canli');
    const araclar = govde.querySelector('.ftr-araclar');
    const yonlendirme = govde.querySelector('.ftr-yonlendirme');
    const onizleme = govde.querySelector('.ftr-onizleme');
    const onizlemeResim = govde.querySelector('.ftr-onizleme-resim');
    const uyariListesi = govde.querySelector('.ftr-uyarilar');
    const saklama = govde.querySelector('.ftr-saklama');
    const cekBtn = govde.querySelector('[data-k="cek"]');
    const bittiBtn = govde.querySelector('[data-k="bitti"]');
    video.srcObject = akis;
    video.play().catch(() => {});

    let calisiyor = true;
    let zaman = null;
    let olcuyor = false;
    let sonYazi = '';
    let aday = null; // önizlemedeki çekim
    const sayacYaz = () => {
      sayac.textContent = `${sayfalar.length} / ${enFazla} sayfa`;
      bittiBtn.textContent = sayfalar.length ? `Bitti (${sayfalar.length} sayfa)` : 'Kapat';
      cekBtn.disabled = sayfalar.length >= enFazla;
    };
    sayacYaz();
    const yonlendir = (metin) => {
      if (metin !== sonYazi) { sonYazi = metin; yonlendirme.textContent = metin; }
    };

    // Canlı ölçüm: ~2 kare/sn küçük örnek; çizim katmanı videonun üstüne oturur
    const yerlestir = () => {
      const r = video.getBoundingClientRect();
      const ust = canli.getBoundingClientRect();
      Object.assign(cizimKatmani.style, { left: `${r.left - ust.left}px`, top: `${r.top - ust.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      cizimKatmani.width = Math.max(1, Math.round(r.width));
      cizimKatmani.height = Math.max(1, Math.round(r.height));
    };
    const olc = () => {
      zaman = null;
      if (!calisiyor) return;
      if (!katman.perde.isConnected) return kapat();
      if (!aday && !olcuyor && video.readyState >= 2 && video.videoWidth) {
        olcuyor = true;
        try {
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          const ornek = ornekAl(video, vw, vh, 200);
          const detay = detayAl(video, vw, vh, Math.min(1, EN_BUYUK / Math.max(vw, vh)));
          const s = K.analiz(ornek, { kaynakGenislik: vw, kaynakYukseklik: vh, detay });
          yonlendir(K.mesajlar(s)[0]);
          yerlestir();
          const g = cizimKatmani.getContext('2d');
          g.clearRect(0, 0, cizimKatmani.width, cizimKatmani.height);
          if (s.belge && !s.belge.tamKare) {
            g.lineWidth = 4;
            g.strokeStyle = s.hazir ? '#3ddc84' : '#f3b33d';
            g.beginPath();
            s.belge.koseler.forEach(([x, y], i) => (i ? g.lineTo(x * cizimKatmani.width, y * cizimKatmani.height) : g.moveTo(x * cizimKatmani.width, y * cizimKatmani.height)));
            g.closePath();
            g.stroke();
          }
        } catch { /* Tek karelik ölçüm hatası çekimi engellemez. */ }
        olcuyor = false;
      }
      zaman = kok.setTimeout(olc, 450);
    };
    zaman = kok.setTimeout(olc, 200);

    let bitirici = null;
    function kapat() {
      if (!calisiyor) return;
      calisiyor = false;
      kok.clearTimeout(zaman);
      akis.getTracks().forEach((t) => t.stop());
      kok.document.removeEventListener('keydown', kacis, true);
      katman.kapat();
      bitirici?.(sayfalar);
    }
    function kacis(e) {
      if (e.key === 'Escape' && !kok.document.querySelector('.ftr-perde .ftr-sahne')) { e.preventDefault(); e.stopPropagation(); kapat(); }
    }
    kok.document.addEventListener('keydown', kacis, true);

    const onizlemeGoster = async () => {
      aday.gorsel = await isle(aday.ozgun, aday.duzenleme || {});
      const s = await analizEt(aday.gorsel);
      aday.uyarilar = s.uyarilar;
      aday.mesajlar = s.mesajlar;
      onizlemeResim.src = aday.gorsel;
      uyariListesi.innerHTML = '';
      for (const m of s.mesajlar) {
        const li = kok.document.createElement('li');
        li.textContent = m;
        uyariListesi.appendChild(li);
      }
      saklama.textContent = aday.duzenleme
        ? 'Düzenlendi: gönderilen sayfa kırpılmış/döndürülmüş kopyadır; kameranın özgün karesi ayrıca saklanır (sınır içinde).'
        : 'Düzenlenmedi: gönderilen sayfa çekilen karenin küçültülmüş kopyasıdır.';
      canli.hidden = true;
      araclar.hidden = true;
      onizleme.hidden = false;
      onizleme.style.display = 'flex';
      canli.style.display = 'none';
      araclar.style.display = 'none';
      yonlendirme.textContent = s.hazir ? 'Önizleme: belge okumaya hazır.' : 'Önizleme: aşağıdaki uyarıları kontrol edin; gerekirse yeniden çekin.';
      govde.querySelector('[data-o="ekle"]').focus();
    };
    const canliyaDon = () => {
      aday = null;
      onizleme.hidden = true;
      onizleme.style.display = 'none';
      canli.hidden = false;
      araclar.hidden = false;
      canli.style.display = 'flex';
      araclar.style.display = 'flex';
      sonYazi = '';
      sayacYaz();
      (cekBtn.disabled ? bittiBtn : cekBtn).focus();
    };
    onizleme.style.display = 'none';

    govde.querySelectorAll('[data-k]').forEach((el) => {
      const k = el.dataset.k;
      if (k === 'zoom') {
        el.addEventListener('input', () => iz.applyConstraints({ advanced: [{ zoom: Number(el.value) }] }).catch(() => {}));
        return;
      }
      el.addEventListener('click', async () => {
        if (k === 'bitti') return kapat();
        if (k === 'fener') {
          const acik = el.getAttribute('aria-pressed') !== 'true';
          try {
            await iz.applyConstraints({ advanced: [{ torch: acik }] });
            el.setAttribute('aria-pressed', String(acik));
          } catch { yonlendir('Flaş bu cihazda açılamadı.'); }
          return;
        }
        if (k === 'odak') {
          const mod = yet.odak.includes('single-shot') ? 'single-shot' : 'continuous';
          iz.applyConstraints({ advanced: [{ focusMode: mod }] }).catch(() => {});
          return;
        }
        if (k === 'cek') {
          if (!video.videoWidth || sayfalar.length >= enFazla) return;
          cekBtn.disabled = true;
          try {
            const c = tuval(video.videoWidth, video.videoHeight);
            c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
            const ozgun = await new Promise((tamam, hata) => c.toBlob((b) => (b ? tamam(b) : hata(new Error('Kare alınamadı'))), 'image/jpeg', 0.92));
            const ilk = await analizEt(ozgun);
            aday = { ozgun, ad: `kamera-sayfa-${Date.now()}.jpg`, duzenleme: null, oneri: ilk.belge && !ilk.belge.tamKare && !ilk.belge.eksikKoseler.length ? ilk.belge.koseler : null };
            aday.temel = await isle(ozgun);
            await onizlemeGoster();
          } catch {
            aday = null;
            yonlendir('Fotoğraf çekilemedi; yeniden deneyin.');
            cekBtn.disabled = false;
          }
        }
      });
    });
    govde.querySelectorAll('[data-o]').forEach((el) => el.addEventListener('click', async () => {
      if (!aday) return;
      const o = el.dataset.o;
      if (o === 'yeniden') return canliyaDon();
      if (o === 'dondur') {
        const d = aday.duzenleme || { koseler: null, aci: 0 };
        const yeni = { koseler: d.koseler, aci: aciDuzelt(d.aci + 90) };
        aday.duzenleme = yeni.koseler || yeni.aci ? yeni : null;
        return onizlemeGoster();
      }
      if (o === 'duzenle') {
        const sonuc = await duzenle(aday.ozgun, { koseler: aday.duzenleme?.koseler, aci: aday.duzenleme?.aci || 0, oneri: aday.oneri });
        if (sonuc && calisiyor) {
          aday.duzenleme = sonuc.koseler || sonuc.aci ? sonuc : null;
          await onizlemeGoster();
        } else govde.querySelector('[data-o="duzenle"]')?.focus();
        return;
      }
      if (o === 'ekle') {
        sayfalar.push({ ozgun: aday.ozgun, ad: aday.ad, temel: aday.temel, gorsel: aday.gorsel, duzenleme: aday.duzenleme, uyarilar: aday.uyarilar, mesajlar: aday.mesajlar, oneri: aday.oneri });
        if (sayfalar.length >= enFazla) return kapat();
        canliyaDon();
      }
    }));
    cekBtn.focus();
    return new Promise((coz) => { bitirici = coz; });
  }

  return {
    kaliteModulu, heicMi, ozgunSaklanabilirMi, gorselAc, analizEt, isle, duzenle,
    yetenekler, kameraOturumu, kameraHataMesaji, hataSinifla, izYetenekleri, aciDuzelt,
    netlikKontrolu, yuklemeOnayi
  };
});
