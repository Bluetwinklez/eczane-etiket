// Tarayicida cevrimdisi yerel fatura OCR yardimcisi (Tesseract.js).
// Ortak API: window.FaturaOCR.oku(sayfalar, ilerleme) -> metin; okuAyrintili(...) -> { metin, konumlar, motor }
(function () {
  const MOTOR = 'tesseract.js-tur';
  // Tarayicida Tesseract.js kutuphanesini bir kez yukler; hata halinde yeniden denemeye izin verir.
  let ocrYukleniyor = null;
  const ocrYukle = () => {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!ocrYukleniyor) {
      ocrYukleniyor = new Promise((tamam, hata) => {
        const s = document.createElement('script');
        s.src = '/ocr/tesseract.min.js';
        s.onload = () => {
          if (window.Tesseract) return tamam(window.Tesseract);
          ocrYukleniyor = null;
          s.remove();
          hata(new Error('Yerel OCR modülü yüklenemedi.'));
        };
        s.onerror = () => {
          ocrYukleniyor = null;
          s.remove();
          hata(new Error('Yerel OCR modülü yüklenemedi.'));
        };
        document.head.appendChild(s);
      });
    }
    return ocrYukleniyor;
  };

  // Golgeli / dusuk kontrastli fatura fotograflari icin gri tonlama + %2-%98 kontrast germe
  async function ocrGoruntuHazirla(url) {
    const img = await new Promise((tamam, hata) => {
      const i = new Image();
      i.onload = () => tamam(i);
      i.onerror = () => hata(new Error('Fatura sayfası yüklenemedi'));
      i.src = url;
    });
    const oran = Math.min(1, 2200 / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height, 1));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round((img.naturalWidth || img.width) * oran));
    c.height = Math.max(1, Math.round((img.naturalHeight || img.height) * oran));
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, c.width, c.height);
    const imgData = g.getImageData(0, 0, c.width, c.height);
    const d = imgData.data;
    const hist = new Uint32Array(256);
    const gri = new Uint8Array(c.width * c.height);
    for (let p = 0, q = 0; p < d.length; p += 4, q++) {
      const l = Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]);
      gri[q] = l;
      hist[l]++;
    }
    const toplam = gri.length;
    const yuzdelik = (oran, asagidan) => {
      let sayac = 0;
      for (let k = 0; k < 256; k++) {
        const i = asagidan ? k : 255 - k;
        sayac += hist[i];
        if (sayac >= toplam * oran) return i;
      }
      return asagidan ? 0 : 255;
    };
    let alt = yuzdelik(0.02, true);
    const ust = yuzdelik(0.02, false);
    // Az yazılı (seyrek) sayfada %2'lik alt uç da zemine düşer; germe zemini siyaha çevirip sayfayı boş okutur.
    // Bu durumda koyu uç yazının kendisinden (%0,2) alınır; o da zemindeyse germe yapılmaz.
    if (ust - alt < 48) alt = yuzdelik(0.002, true);
    if (ust - alt < 48) alt = Math.max(0, ust - 255);
    const aralik = Math.max(1, ust - alt);
    for (let p = 0, q = 0; p < d.length; p += 4, q++) {
      const v = Math.max(0, Math.min(255, Math.round(((gri[q] - alt) * 255) / aralik)));
      d[p] = v;
      d[p + 1] = v;
      d[p + 2] = v;
    }
    g.putImageData(imgData, 0, 0);
    return c;
  }

  // Tesseract blok çıktısından satır konumları (hazırlanan sayfa pikselinde) ve motorun ölçtüğü satır güveni.
  // Konum yalnız alan kaynağını göstermek içindir; motor ölçmediyse güven boş kalır, uydurulmaz.
  function satirKonumlari(veri) {
    const satirlar = [];
    for (const blok of veri?.blocks || []) {
      for (const paragraf of blok?.paragraphs || []) {
        for (const satir of paragraf?.lines || []) {
          const metin = String(satir?.text || '').replace(/\s+/g, ' ').trim();
          const k = satir?.bbox;
          if (!metin || !k || ![k.x0, k.y0, k.x1, k.y1].every(Number.isFinite)) continue;
          const guven = Number.isFinite(satir.confidence) ? Math.max(0, Math.min(100, Math.round(satir.confidence * 10) / 10)) : null;
          satirlar.push({ metin: metin.slice(0, 500), x: k.x0, y: k.y0, genislik: k.x1 - k.x0, yukseklik: k.y1 - k.y0, guven });
          if (satirlar.length >= 2000) return satirlar;
        }
      }
    }
    return satirlar;
  }

  // Ayrıntılı okuma: { metin, konumlar: [{ sayfa, genislik, yukseklik, satirlar }], motor }. Belge cihazdan çıkmaz.
  async function okuAyrintili(sayfalar, ilerleme) {
    const liste = Array.isArray(sayfalar) ? sayfalar.filter(Boolean) : [];
    if (!liste.length) return { metin: '', konumlar: [], motor: MOTOR };
    const bildir = typeof ilerleme === 'function' ? ilerleme : () => {};
    bildir('Yerel OCR modülü hazırlanıyor…');
    let worker = null;
    try {
      const T = await ocrYukle();
      worker = await T.createWorker('tur', 1, {
        workerPath: '/ocr/worker.min.js',
        // Worker yanıtı kendi CSP'siyle yüklenir ve WASM izni yalnız orada geçerlidir.
        workerBlobURL: false,
        corePath: '/ocr/cekirdek',
        langPath: '/ocr/dil',
        logger: (m) => {
          if (m && m.status === 'recognizing text') {
            bildir(`Yerel OCR metni okuyor… %${Math.round((m.progress || 0) * 100)}`);
          }
        }
      });
      const parcalar = [];
      const konumlar = [];
      for (let i = 0; i < liste.length; i++) {
        bildir(`Sayfa ${i + 1} / ${liste.length} hazırlanıyor ve okunuyor…`);
        const tuval = await ocrGoruntuHazirla(liste[i]);
        const sonuc = await worker.recognize(tuval, {}, { text: true, blocks: true });
        const metin = sonuc?.data?.text?.trim();
        if (metin) parcalar.push(`--- SAYFA ${i + 1} ---\n${metin}`);
        const satirlar = satirKonumlari(sonuc?.data);
        if (satirlar.length) konumlar.push({ sayfa: i + 1, genislik: tuval.width, yukseklik: tuval.height, satirlar });
      }
      return { metin: parcalar.join('\n'), konumlar, motor: MOTOR };
    } catch (hata) {
      if (hata instanceof Error) throw hata;
      throw new Error(typeof hata === 'string' && hata ? hata : 'Yerel OCR tamamlanamadı.', { cause: hata });
    } finally {
      if (worker && typeof worker.terminate === 'function') await worker.terminate().catch(() => {});
    }
  }

  async function oku(sayfalar, ilerleme) {
    return (await okuAyrintili(sayfalar, ilerleme)).metin;
  }

  window.FaturaOCR = { oku, okuAyrintili };
})();
