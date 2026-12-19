// Yerel fatura OCR işçisi: PP-OCRv5 mobile (metin bulma) + latin PP-OCRv5 mobile (metin okuma), onnxruntime-web (WASM).
// Ana sayfayı bekletmez; modeller ve çalışma zamanı yalnız ilk okumada, bu işçinin içinde yüklenir. Belge cihazdan çıkmaz.
// İleti sözleşmesi:
//   { tur: 'yukle', taban } -> { tur: 'hazir' } | { tur: 'hata', mesaj }
//   { tur: 'oku', id, genislik, yukseklik, veri (RGBA ArrayBuffer) }
//     -> { tur: 'ilerleme', id, oran } ... { tur: 'sonuc', id, satirlar, olcum } | { tur: 'hata', id, mesaj }
// Satır: { metin, x, y, genislik, yukseklik, guven } (verilen görüntünün pikselinde; güven = tanıyıcının ölçtüğü olasılık, 0-100)
(function (kapsam) {
  const DET_EN_UZUN = 2048; // metin bulma girişi (uzun kenar, 32'nin katı)
  const DET_ESIK = 0.3; // olasılık haritası eşiği (DBPostProcess thresh)
  const KUTU_ESIK = 0.6; // kutu ortalama olasılığı (box_thresh)
  const GENISLET = 1.5; // unclip_ratio
  const REC_YUKSEKLIK = 48;
  const REC_EN_GENIS = 3200;
  const DET_ORT = [0.485, 0.456, 0.406];
  const DET_STD = [0.229, 0.224, 0.225];

  // rec.yml (PaddleOCR çıkarım ayarı) içindeki character_dict listesi. Baştaki boş öğe CTC boşluğu, sondaki ' ' boşluk karakteridir.
  function sozlukCoz(yml) {
    const s = String(yml || '').split(/\r?\n/);
    const bas = s.findIndex((l) => /^\s*character_dict:\s*$/.test(l));
    if (bas < 0) throw new Error('Karakter sözlüğü bulunamadı');
    const cikti = [];
    for (const l of s.slice(bas + 1)) {
      const m = l.match(/^\s*- (.*)$/);
      if (!m) break;
      let v = m[1];
      if (v.length > 1 && v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1).replace(/''/g, "'");
      else if (v.length > 1 && v.startsWith('"') && v.endsWith('"')) v = JSON.parse(v);
      cikti.push(v);
    }
    if (cikti.length < 50) throw new Error('Karakter sözlüğü eksik');
    return ['', ...cikti, ' '];
  }

  // Görüntüden (RGBA) döndürülmüş dikdörtgeni w x h boyuta çift doğrusal örnekler; çıktı CHW, BGR kanal sırası, normalize edilmiş.
  function tensorVerisi(img, x0, y0, bw, bh, w, h, norm, aci = 0) {
    const co = Math.cos(aci);
    const si = Math.sin(aci);
    const mx = x0 + bw / 2;
    const my = y0 + bh / 2;
    const t = new Float32Array(3 * w * h);
    const { data, width, height } = img;
    const alan = w * h;
    for (let y = 0; y < h; y++) {
      const dv = ((y + 0.5) * bh) / h - bh / 2;
      for (let x = 0; x < w; x++) {
        const du = ((x + 0.5) * bw) / w - bw / 2;
        const sy = Math.min(height - 1, Math.max(0, my + du * si + dv * co - 0.5));
        const ya = Math.floor(sy);
        const yb = Math.min(height - 1, ya + 1);
        const fy = sy - ya;
        const sx = Math.min(width - 1, Math.max(0, mx + du * co - dv * si - 0.5));
        const xa = Math.floor(sx);
        const xb = Math.min(width - 1, xa + 1);
        const fx = sx - xa;
        const a = (ya * width + xa) * 4;
        const b = (ya * width + xb) * 4;
        const c = (yb * width + xa) * 4;
        const d = (yb * width + xb) * 4;
        for (let k = 0; k < 3; k++) {
          const kaynak = 2 - k; // BGR
          const v = (data[a + kaynak] * (1 - fx) + data[b + kaynak] * fx) * (1 - fy) + (data[c + kaynak] * (1 - fx) + data[d + kaynak] * fx) * fy;
          t[k * alan + y * w + x] = norm(v / 255, k);
        }
      }
    }
    return t;
  }

  function detBoyutu(genislik, yukseklik, enUzun = DET_EN_UZUN) {
    const oran = Math.min(1, enUzun / Math.max(genislik, yukseklik, 1));
    return {
      w: Math.max(32, Math.round((genislik * oran) / 32) * 32),
      h: Math.max(32, Math.round((yukseklik * oran) / 32) * 32)
    };
  }

  // Olasılık haritasından (w x h) metin kutuları: bağlı parçalar, ana eksen açısı ile döndürülmüş kutu ve genişletme (unclip).
  // ox/oy: harita pikselinden görüntü pikseline ölçek. Kutu: { x, y, w, h, aci } (x,y döndürülmemiş kutunun sol üstü).
  function kutulariBul(p, w, h, ox, oy) {
    const gorulen = new Uint8Array(w * h);
    const kutular = [];
    const yigin = [];
    for (let i = 0; i < w * h; i++) {
      if (gorulen[i] || p[i] <= DET_ESIK) continue;
      const nok = [];
      let toplam = 0;
      let n = 0;
      yigin.push(i);
      gorulen[i] = 1;
      while (yigin.length) {
        const j = yigin.pop();
        const x = j % w;
        nok.push(x, (j / w) | 0);
        toplam += p[j];
        n++;
        if (x > 0 && !gorulen[j - 1] && p[j - 1] > DET_ESIK) { gorulen[j - 1] = 1; yigin.push(j - 1); }
        if (x < w - 1 && !gorulen[j + 1] && p[j + 1] > DET_ESIK) { gorulen[j + 1] = 1; yigin.push(j + 1); }
        if (j >= w && !gorulen[j - w] && p[j - w] > DET_ESIK) { gorulen[j - w] = 1; yigin.push(j - w); }
        if (j + w < w * h && !gorulen[j + w] && p[j + w] > DET_ESIK) { gorulen[j + w] = 1; yigin.push(j + w); }
      }
      if (n < 3 || toplam / n < KUTU_ESIK) continue;
      let mx = 0;
      let my = 0;
      for (let q = 0; q < nok.length; q += 2) { mx += nok[q] * ox; my += nok[q + 1] * oy; }
      mx /= n;
      my /= n;
      let xx = 0;
      let yy = 0;
      let xy = 0;
      for (let q = 0; q < nok.length; q += 2) {
        const dx = nok[q] * ox - mx;
        const dy = nok[q + 1] * oy - my;
        xx += dx * dx;
        yy += dy * dy;
        xy += dx * dy;
      }
      // Ana eksen: yazı satırının eğimi. 45°'den dik yazı (ör. kenar damgası) yatay sayılır.
      let aci = 0.5 * Math.atan2(2 * xy, xx - yy);
      if (Math.abs(aci) > Math.PI / 4) aci = 0;
      const c = Math.cos(aci);
      const sn = Math.sin(aci);
      let u0 = Infinity;
      let u1 = -Infinity;
      let v0 = Infinity;
      let v1 = -Infinity;
      for (let q = 0; q < nok.length; q += 2) {
        const dx = nok[q] * ox - mx;
        const dy = nok[q + 1] * oy - my;
        const u = dx * c + dy * sn;
        const v = -dx * sn + dy * c;
        if (u < u0) u0 = u;
        if (u > u1) u1 = u;
        if (v < v0) v0 = v;
        if (v > v1) v1 = v;
      }
      const bw = u1 - u0 + ox;
      const bh = v1 - v0 + oy;
      if (bh < 4 * oy || bw < 4 * ox) continue;
      const pay = (bw * bh * GENISLET) / (2 * (bw + bh));
      const um = (u0 + u1) / 2;
      const vm = (v0 + v1) / 2;
      const W = bw + 2 * pay;
      const H = bh + 2 * pay;
      const cx = mx + um * c - vm * sn;
      const cy = my + um * sn + vm * c;
      kutular.push({ x: cx - W / 2, y: cy - H / 2, w: W, h: H, aci });
    }
    return kutular;
  }

  // CTC çözümü: her adımda en olası sınıf; boşluk (0) ve tekrar atılır. Güven: yazılan karakterlerin olasılık ortalaması.
  function ctcCoz(veri, T, C, sozluk) {
    let metin = '';
    let onceki = 0;
    let top = 0;
    let adet = 0;
    for (let i = 0; i < T; i++) {
      const bas = i * C;
      let en = 0;
      for (let c = 1; c < C; c++) if (veri[bas + c] > veri[bas + en]) en = c;
      if (en && en !== onceki) {
        metin += sozluk[en] ?? '';
        top += veri[bas + en];
        adet++;
      }
      onceki = en;
    }
    return { metin: metin.trim(), guven: adet ? top / adet : 0 };
  }

  // Kutuyu çevreleyen eksen hizalı dikdörtgen (döndürülmüş kutunun dört köşesi)
  function kutuSinir(k) {
    const c = Math.cos(k.aci || 0);
    const s = Math.sin(k.aci || 0);
    const mx = k.x + k.w / 2;
    const my = k.y + k.h / 2;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [du, dv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const u = (du * k.w) / 2;
      const v = (dv * k.h) / 2;
      const x = mx + u * c - v * s;
      const y = my + u * s + v * c;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return { x0, y0, x1, y1 };
  }

  // Okunan kutuları satırlara dizer: sayfa eğimi (kutu açılarının ortancası) düzeltilmiş dikey merkezi yakın olanlar aynı satır.
  // Satır içinde soldan sağa, aralarına iki boşluk (sütun ayrımı) konur.
  function satirlaraDiz(kutular) {
    const dolu = kutular.filter((k) => k.metin);
    if (!dolu.length) return [];
    const acilar = dolu.map((k) => k.aci || 0).sort((a, b) => a - b);
    const egim = Math.tan(acilar[acilar.length >> 1] || 0);
    const orta = (k) => k.y + k.h / 2 - (k.x + k.w / 2) * egim;
    const gruplar = [];
    for (const k of dolu.sort((a, b) => orta(a) - orta(b))) {
      const m = orta(k);
      const s = gruplar.at(-1);
      if (s && Math.abs(m - s.m) < Math.min(k.h, s.h) * 0.45) {
        s.k.push(k);
        s.m = (s.m * (s.k.length - 1) + m) / s.k.length;
      } else gruplar.push({ m, h: k.h, k: [k] });
    }
    return gruplar.map((g) => {
      const sirali = g.k.sort((a, b) => (a.x + a.w / 2) - (b.x + b.w / 2));
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      let guven = 0;
      for (const k of sirali) {
        const s = kutuSinir(k);
        x0 = Math.min(x0, s.x0);
        y0 = Math.min(y0, s.y0);
        x1 = Math.max(x1, s.x1);
        y1 = Math.max(y1, s.y1);
        guven += k.guven || 0;
      }
      return {
        metin: sirali.map((k) => k.metin).join('  '),
        x: x0, y: y0, genislik: x1 - x0, yukseklik: y1 - y0,
        guven: Math.round((guven / sirali.length) * 1000) / 10
      };
    });
  }

  // ---------- Çalışma zamanı (yalnız işçide) ----------
  let ort = null;
  let det = null;
  let rec = null;
  let sozluk = null;

  async function yukle(taban) {
    if (det && rec && sozluk) return;
    const kok = String(taban || '/ocr/paddle/');
    const adres = (ad) => new URL(kok + ad, kapsam.location.href).href;
    ort = await import(adres('ort.wasm.bundle.min.mjs'));
    ort.env.wasm.proxy = false;
    ort.env.wasm.numThreads = kapsam.crossOriginIsolated ? Math.max(1, Math.min(4, (kapsam.navigator?.hardwareConcurrency || 2) - 1)) : 1;
    ort.env.logLevel = 'error';
    const indir = async (ad, metinMi) => {
      const y = await fetch(adres(ad), { credentials: 'same-origin' });
      if (!y.ok) throw new Error(`${ad} indirilemedi (${y.status})`);
      return metinMi ? y.text() : new Uint8Array(await y.arrayBuffer());
    };
    const [d, r, yml] = await Promise.all([indir('det.onnx'), indir('rec.onnx'), indir('rec.yml', true)]);
    const secenek = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 };
    sozluk = sozlukCoz(yml);
    det = await ort.InferenceSession.create(d, secenek);
    rec = await ort.InferenceSession.create(r, secenek);
  }

  async function oku(img, ilerleme) {
    const t0 = Date.now();
    const { w, h } = detBoyutu(img.width, img.height);
    const giris = tensorVerisi(img, 0, 0, img.width, img.height, w, h, (v, c) => (v - DET_ORT[c]) / DET_STD[c]);
    const detCikti = (await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', giris, [1, 3, h, w]) }))[det.outputNames[0]];
    const kutular = kutulariBul(detCikti.data, w, h, img.width / w, img.height / h);
    const t1 = Date.now();
    for (let i = 0; i < kutular.length; i++) {
      const k = kutular[i];
      const rw = Math.max(16, Math.min(REC_EN_GENIS, Math.round((REC_YUKSEKLIK * k.w) / k.h)));
      const veri = tensorVerisi(img, k.x, k.y, k.w, k.h, rw, REC_YUKSEKLIK, (v) => (v - 0.5) / 0.5, k.aci);
      const o = (await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', veri, [1, 3, REC_YUKSEKLIK, rw]) }))[rec.outputNames[0]];
      const [, T, C] = o.dims;
      Object.assign(k, ctcCoz(o.data, T, C, sozluk));
      if (i % 8 === 7) ilerleme((i + 1) / kutular.length);
    }
    const satirlar = satirlaraDiz(kutular);
    return { satirlar, olcum: { kutu: kutular.length, detMs: t1 - t0, recMs: Date.now() - t1 } };
  }

  const hataMetni = (e) => (e && e.message ? e.message : String(e || 'bilinmeyen hata')).slice(0, 300);
  if (typeof kapsam.addEventListener === 'function' && typeof kapsam.postMessage === 'function') {
    kapsam.addEventListener('message', async (olay) => {
      const m = olay.data || {};
      if (m.tur === 'yukle') {
        try {
          await yukle(m.taban);
          kapsam.postMessage({ tur: 'hazir' });
        } catch (e) {
          kapsam.postMessage({ tur: 'hata', mesaj: hataMetni(e) });
        }
      } else if (m.tur === 'oku') {
        try {
          const img = { data: new Uint8ClampedArray(m.veri), width: m.genislik, height: m.yukseklik };
          const sonuc = await oku(img, (oran) => kapsam.postMessage({ tur: 'ilerleme', id: m.id, oran }));
          kapsam.postMessage({ tur: 'sonuc', id: m.id, ...sonuc });
        } catch (e) {
          kapsam.postMessage({ tur: 'hata', id: m.id, mesaj: hataMetni(e) });
        }
      }
    });
  }

  // _ic: saf işlevler (birim testleri için)
  kapsam.FaturaOcrIsci = { _ic: { sozlukCoz, tensorVerisi, detBoyutu, kutulariBul, ctcCoz, kutuSinir, satirlaraDiz } };
})(self);
