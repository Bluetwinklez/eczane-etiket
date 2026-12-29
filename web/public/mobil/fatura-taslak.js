/* global module */
(function (kok) {
  'use strict';

  function sahip(kullanici) {
    if (!Number.isSafeInteger(kullanici?.id) || !Number.isSafeInteger(kullanici?.sube_id)) return null;
    return [kullanici.id, kullanici.sube_id];
  }

  function ayniSahip(a, b) {
    return Boolean(a && b && a[0] === b[0] && a[1] === b[1]);
  }

  let acilis;
  // Tarayıcı bağlantıyı arka planda kendiliğinden kapatabilir (iOS): kapanan bağlantı bırakılır, sonraki istek yenisini açar
  function baglan() {
    if (acilis) return acilis;
    const bu = new Promise((coz, reddet) => {
      const istek = kok.indexedDB.open('eczam-mobil-fatura', 1);
      istek.onupgradeneeded = () => istek.result.createObjectStore('taslaklar');
      istek.onsuccess = () => {
        const vt = istek.result;
        vt.onversionchange = () => { vt.close(); birak(bu); };
        vt.onclose = () => birak(bu);
        coz(vt);
      };
      istek.onerror = () => reddet(istek.error);
    });
    acilis = bu;
    bu.catch(() => birak(bu));
    return bu;
  }
  function birak(baglanti) { if (acilis === baglanti) acilis = null; }
  async function islemAc(kip) {
    for (let deneme = 1; ; deneme++) {
      const baglanti = baglan();
      const vt = await baglanti;
      try {
        return vt.transaction('taslaklar', kip);
      } catch (hata) {
        if (hata?.name !== 'InvalidStateError' || deneme > 1) throw hata;
        birak(baglanti);
      }
    }
  }
  async function idb(islem, kimlik, deger) {
    const tx = await islemAc(['oku', 'liste', 'tumAnahtarlar'].includes(islem) ? 'readonly' : 'readwrite');
    return new Promise((coz, reddet) => {
      const nesneler = tx.objectStore('taslaklar');
      const aralik = islem === 'liste' && kok.IDBKeyRange.bound([...kimlik, 1], [...kimlik, Number.MAX_SAFE_INTEGER]);
      const istek = islem === 'tumAnahtarlar' ? nesneler.getAllKeys() : islem === 'liste' ? nesneler.getAllKeys(aralik)
        : islem === 'sil' ? nesneler.delete(kimlik)
          : islem === 'yaz' ? nesneler.put(deger, kimlik) : nesneler.get(kimlik);
      let cakisti = false;
      if (islem === 'bosalt') istek.onsuccess = () => {
        if (!istek.result?.sonGonderim) nesneler.delete(kimlik);
      };
      if (islem === 'taramaTamamla') istek.onsuccess = () => {
        if (istek.result?.sonGonderim?.anahtar === deger) nesneler.delete(kimlik);
      };
      if (islem === 'kalemYaz' || islem === 'kalemSil') istek.onsuccess = () => {
        cakisti = (istek.result?.anahtar ?? null) !== deger.beklenen;
        if (!cakisti && islem === 'kalemYaz') nesneler.put(deger.kayit, kimlik);
        if (!cakisti && islem === 'kalemSil') nesneler.delete(kimlik);
      };
      tx.oncomplete = () => {
        if (cakisti) reddet(new Error('Bu kalemin cihazdaki taslağı başka bir sekmede değişti. Pencereyi yeniden açın.'));
        else coz(istek.result);
      };
      tx.onabort = () => reddet(tx.error || istek.error);
    });
  }

  async function dosyayiKodla(dosya) {
    const baytlar = new Uint8Array(await dosya.arrayBuffer());
    let ikili = '';
    for (let i = 0; i < baytlar.length; i += 0x8000) ikili += String.fromCharCode(...baytlar.subarray(i, i + 0x8000));
    return { veri: kok.btoa(ikili), tur: dosya.type, ad: dosya.name, zaman: dosya.lastModified };
  }
  // IndexedDB'nin saklayabildiği görüntü kaynaklarını ve koleksiyonları cihaz deposuna taşı.
  async function taramaPaketle(kayit) {
    const kaynaklar = [];
    for (const [sayfa, kaynak] of kayit.kaynaklar || []) {
      const ozgun = kaynak.ozgun ? await dosyayiKodla(kaynak.ozgun) : null;
      kaynaklar.push([sayfa, { ...kaynak, ozgun }]);
    }
    return {
      ...kayit, kaynaklar, uyarilar: [...(kayit.uyarilar || [])],
      qrKaynak: kayit.qrKaynak ? [...kayit.qrKaynak] : null,
      ozgunler: (kayit.ozgunler || []).map((o) => ({ ...o, sayfalar: [...o.sayfalar] }))
    };
  }
  function taramaAc(kayit) {
    return {
      ...kayit, uyarilar: new Map(kayit.uyarilar), qrKaynak: kayit.qrKaynak ? new Set(kayit.qrKaynak) : null,
      ozgunler: (kayit.ozgunler || []).map((o) => ({ ...o, sayfalar: new Set(o.sayfalar) })),
      kaynaklar: new Map((kayit.kaynaklar || []).map(([sayfa, kaynak]) => {
        const dosya = kaynak.ozgun;
        if (!dosya) return [sayfa, kaynak];
        const baytlar = Uint8Array.from(kok.atob(dosya.veri), (h) => h.charCodeAt(0));
        const type = dosya.tur;
        const ozgun = dosya.ad === undefined ? new kok.Blob([baytlar], { type })
          : new kok.File([baytlar], dosya.ad, { type, lastModified: dosya.zaman });
        return [sayfa, { ...kaynak, ozgun }];
      }))
    };
  }

  const cakismaHatasi = () => new Error('Bu kalemin cihazdaki taslağı başka bir sekmede değişti. Pencereyi yeniden açın.');
  function cihazDeposu(cihaz, eski = idb) {
    const alan = 'fatura';
    const ad = (kimlik) => kimlik.join('-');
    let gecis;
    let sira = Promise.resolve();
    const yaz = async (kimlik, kayit) => cihaz.depo.yaz(alan, ad(kimlik),
      kimlik[2] === 'tarama' ? await taramaPaketle(kayit) : kayit);
    async function calistir(islem, kimlik, deger) {
      if (!await cihaz.kimlik()) return eski(islem, kimlik, deger);
      gecis ??= (async () => {
        for (const k of await eski('tumAnahtarlar')) {
          // Taşınamayan kayıt yerinde kalır ve sonraki açılışta yeniden denenir; öbür taslakları engellemez
          try {
            const kayit = await eski('oku', k);
            const yeni = await cihaz.depo.oku(alan, ad(k));
            if (!yeni && kayit) await yaz(k, kayit);
            // Sonucu bilinmeyen gönderimin kimliği yalnız eski kayıttaysa silinmez
            const gonderim = yeni && kayit?.sonGonderim;
            if (!gonderim || yeni.sonGonderim?.anahtar === gonderim.anahtar) await eski('sil', k);
          } catch (hata) {
            console.warn('Fatura taslağı cihaz deposuna taşınamadı', hata?.name || '');
          }
        }
      })().catch((hata) => { gecis = null; throw hata; });
      await gecis;
      if (islem === 'liste') {
        const onek = ad(kimlik) + '-';
        return (await cihaz.depo.anahtarlar(alan)).filter((k) => k.startsWith(onek))
          .map((k) => Number(k.slice(onek.length))).filter((k) => Number.isSafeInteger(k) && k > 0)
          .sort((a, b) => a - b).map((k) => [...kimlik, k]);
      }
      if (islem === 'yaz') return yaz(kimlik, deger);
      const dosya = ad(kimlik);
      if (islem === 'sil') return cihaz.depo.sil(alan, dosya);
      const kayit = await cihaz.depo.oku(alan, dosya);
      if (islem === 'oku') return kayit && kimlik[2] === 'tarama' ? taramaAc(kayit) : kayit;
      if (islem === 'kalemYaz' || islem === 'kalemSil') {
        if ((kayit?.anahtar ?? null) !== deger.beklenen) throw cakismaHatasi();
        if (islem === 'kalemYaz') return yaz(kimlik, deger.kayit);
      }
      if (islem === 'kalemSil' || (islem === 'bosalt' && !kayit?.sonGonderim) ||
          (islem === 'taramaTamamla' && kayit?.sonGonderim?.anahtar === deger)) {
        return cihaz.depo.sil(alan, dosya);
      }
    }
    return (...arg) => {
      const is = sira.then(() => calistir(...arg));
      sira = is.catch(() => {});
      return is;
    };
  }

  const varsayilanDepo = kok.EczamCihaz ? cihazDeposu(kok.EczamCihaz) : idb;
  function oturumAc(kullaniciOku, depo = varsayilanDepo) {
    const kim = sahip(kullaniciOku());
    let acik = true;
    const etkin = () => acik && ayniSahip(kim, sahip(kullaniciOku()));
    async function calistir(islem, belge, deger) {
      if (!etkin()) return;
      const sonuc = await depo(islem, belge === null ? kim : [...kim, belge], deger);
      if (etkin()) return sonuc;
    }
    return {
      etkin,
      kapat() { acik = false; },
      gonderilmemisTaramayiSil: () => acik && kim ? depo('bosalt', [...kim, 'tarama']) : Promise.resolve(),
      taramayiTamamla: (anahtar) => calistir('taramaTamamla', 'tarama', anahtar),
      async belgeler() { return (await calistir('liste', null))?.map((adres) => adres[2]) ?? []; },
      kalemYaz: (belge, kayit, beklenen) => calistir('kalemYaz', belge, { kayit, beklenen }),
      kalemSil: (belge, beklenen) => calistir('kalemSil', belge, { beklenen }),
      oku: (belge) => calistir('oku', belge),
      yaz: (belge, deger) => calistir('yaz', belge, deger),
      sil: (belge) => calistir('sil', belge)
    };
  }

  async function duzenlemeyiEsitle(kayit, yaz, gunceliOku) {
    try {
      const sonuc = await yaz(kayit.govde, kayit.anahtar);
      return { revizyon: sonuc.revizyon };
    } catch (hata) {
      if (hata?.data?.kod !== 'revizyon_cakismasi') throw hata;
      return { cakisma: { cihaz: kayit.govde, sunucu: await gunceliOku() } };
    }
  }

  // Paket 20: bulanıklık, ışık, köşe ve eğim ölçümleri (FaturaGorselKalitesi). Köşe kodu hangi köşelerin
  // görünmediğini taşır: 'eksik-kose:sag-alt,sol-alt'.
  const FATURA_KALITE_UYARISI = {
    'dusuk-cozunurluk': 'Çözünürlük düşük', 'dusuk-kontrast': 'Kontrast düşük', karanlik: 'Görüntü karanlık', bulanik: 'Görüntü bulanık',
    'biraz-bulanik': 'Görüntü biraz bulanık; isterseniz bu haliyle gönderebilirsiniz',
    parlama: 'Işık yansıması algılandı', golge: 'Belgede gölge var', uzak: 'Belge uzak; yaklaştırarak çekin', egik: 'Belge eğik',
    perspektif: 'Belge açılı çekilmiş; köşeleri ayarlayın', 'eksik-kose': 'Belgenin köşesi görünmüyor'
  };
  const FATURA_KOSE_YAZI = { 'sol-ust': 'sol üst', 'sag-ust': 'sağ üst', 'sag-alt': 'sağ alt', 'sol-alt': 'sol alt' };
  function faturaKaliteYazisi(kod) {
    const [ad, koseler] = String(kod).split(':');
    if (ad === 'eksik-kose' && koseler) {
      const adlar = koseler.split(',').map((k) => FATURA_KOSE_YAZI[k]).filter(Boolean);
      if (adlar.length) return `Belgenin ${adlar.join(', ')} ${adlar.length > 1 ? 'köşeleri' : 'köşesi'} görünmüyor`;
    }
    return FATURA_KALITE_UYARISI[ad] || ad;
  }
  function faturaKaliteUyarilari(bmp, hazir) {
    const K = window.FaturaGorselKalitesi;
    if (!K?.degerlendir) return [];
    const oran = Math.min(1, 256 / Math.max(bmp.width, bmp.height));
    const ornek = document.createElement('canvas');
    ornek.width = Math.max(1, Math.round(bmp.width * oran));
    ornek.height = Math.max(1, Math.round(bmp.height * oran));
    let rgba;
    let detay;
    try {
      const g = ornek.getContext('2d', { willReadFrequently: true });
      g.drawImage(bmp, 0, 0, ornek.width, ornek.height);
      rgba = g.getImageData(0, 0, ornek.width, ornek.height).data;
      // Bulanıklık gönderilecek çözünürlükte (hazır tuval) ortadaki parçada ölçülür
      if (hazir) {
        const pw = Math.min(512, hazir.width);
        const ph = Math.min(512, hazir.height);
        detay = { genislik: pw, yukseklik: ph, veri: hazir.getContext('2d', { willReadFrequently: true }).getImageData((hazir.width - pw) >> 1, (hazir.height - ph) >> 1, pw, ph).data };
      }
    } catch { /* Kalite ölçümü fotoğraf eklemeyi engellemez. */ }
    if (!rgba || typeof K.analiz !== 'function') return K.degerlendir(bmp.width, bmp.height, rgba);
    const s = K.analiz({ genislik: ornek.width, yukseklik: ornek.height, veri: rgba }, { kaynakGenislik: bmp.width, kaynakYukseklik: bmp.height, detay });
    return s.uyarilar.map((kod) => (kod === 'eksik-kose' && s.belge?.eksikKoseler?.length ? `eksik-kose:${s.belge.eksikKoseler.join(',')}` : kod));
  }
  const faturaHeicMi = (d) => /^image\/hei[cf]/i.test(d?.type || '') || /\.hei[cf]$/i.test(d?.name || '');
  async function faturaSayfasiHazirla(dosya) {
    let bmp;
    try {
      bmp = await createImageBitmap(dosya);
    } catch (e) {
      // HEIC/HEIF yalnız cihaz açabiliyorsa kullanılır; dönüştürme kütüphanesi yoktur (yeni bağımlılık gerekir)
      if (faturaHeicMi(dosya)) throw Object.assign(new Error('Bu cihaz HEIC/HEIF fotoğrafı açamıyor. Fotoğrafı JPEG olarak seçin ya da kamera ayarında “En Uyumlu” biçimi kullanın.'), { name: 'HeicDesteklenmiyor', cause: e });
      throw e;
    }
    try {
      const o = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * o));
      c.height = Math.max(1, Math.round(bmp.height * o));
      c.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, c.width, c.height);
      return { gorsel: c.toDataURL('image/jpeg', 0.85), uyarilar: faturaKaliteUyarilari(bmp, c) };
    } finally {
      bmp.close?.();
    }
  }

  // PDF fatura: sayfalar telefonda pdf.js ile resme cevrilir (web paneliyle ayni kutuphane, sunucudan /pdf/)
  let pdfKutuphanesi = null;
  async function pdfSayfalari(dosya, enFazla) {
    if (!pdfKutuphanesi) {
      pdfKutuphanesi = await import(new URL('/pdf/pdf.min.mjs', location.href).href);
      pdfKutuphanesi.GlobalWorkerOptions.workerSrc = new URL('/pdf/pdf.worker.min.mjs', location.href).href;
    }
    const yukleme = pdfKutuphanesi.getDocument({ data: new Uint8Array(await dosya.arrayBuffer()), isEvalSupported: false });
    const sayfalar = [];
    try {
      const belge = await yukleme.promise;
      for (let n = 1; n <= Math.min(belge.numPages, enFazla); n++) {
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
        sayfalar.push(c.toDataURL('image/jpeg', 0.85));
      }
      return { sayfalar, toplam: belge.numPages };
    } finally {
      await yukleme.destroy().catch(() => {});
    }
  }

  const api = { sahip, ayniSahip, oturumAc, cihazDeposu, duzenlemeyiEsitle, faturaHeicMi, faturaSayfasiHazirla, faturaKaliteYazisi, pdfSayfalari };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    kok.FaturaTaslak = api;
    // İlk kurulumda betik servis çalışanı sayfayı devralmadan önce yüklenmiş olabilir.
    const calisan = kok.navigator.serviceWorker;
    if (calisan && !calisan.controller) calisan.addEventListener('controllerchange', () => {
      kok.fetch('/mobil/fatura-taslak.js').catch(() => {});
    }, { once: true });
  }
})(globalThis);
