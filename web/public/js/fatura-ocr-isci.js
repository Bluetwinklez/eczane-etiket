// Yerel fatura OCR işçisi: PP-OCRv5 mobile (metin bulma) + latin PP-OCRv5 mobile (metin okuma), onnxruntime-web (WASM).
// Ana sayfayı bekletmez; modeller ve çalışma zamanı yalnız ilk okumada, bu işçinin içinde yüklenir. Belge cihazdan çıkmaz.
// İleti sözleşmesi:
//   { tur: 'yukle', taban } -> { tur: 'hazir' } | { tur: 'hata', mesaj }
//   { tur: 'oku', id, genislik, yukseklik, veri (RGBA ArrayBuffer) }
//     -> { tur: 'ilerleme', id, oran } ... { tur: 'sonuc', id, satirlar, metin, olcum } | { tur: 'hata', id, mesaj }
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

  // Sayfanın düz metni: satırlaraDiz çıktısından, satır başına boşluklar tekleştirilir (en çok 500 karakter, 2000 satır).
  // Tarayıcıdaki okuma (fatura-ocr.js, ocr_metin) ve sunucudaki okuma (faturaSayfaOcr, öğrenen okumanın yerel ayrıştırması)
  // bu tek işlevi kullanır: aynı sayfadan aynı metin çıkar.
  function sayfaMetni(satirlar) {
    const cikti = [];
    for (const s of satirlar || []) {
      const metin = String(s?.metin || '').replace(/\s+/g, ' ').trim();
      if (!metin || ![s.x, s.y, s.genislik, s.yukseklik].every(Number.isFinite)) continue;
      cikti.push(metin.slice(0, 500));
      if (cikti.length >= 2000) break;
    }
    return cikti.join('\n').trim();
  }

  // ---------- Sayfa yönü (yan ya da ters çekilmiş sayfa) ----------
  // Görüntüyü saat yönünde 90/180/270 derece döndürür. img: { data, width, height }; kanal: piksel başına öğe (RGBA 4, gri 1).
  // Çıktı dizisi girişle aynı türdedir (işçide de sunucuda da aynı bellek alanında kalır).
  function goruntuDondur(img, derece, kanal = 4) {
    const d = ((Math.round(derece / 90) % 4) + 4) % 4;
    const { data, width: W, height: H } = img;
    if (!d) return img;
    const w = d === 2 ? W : H;
    const h = d === 2 ? H : W;
    const cikti = new data.constructor(w * h * kanal);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Yeni (x, y) pikselinin eski görüntüdeki yeri
        const ex = d === 1 ? y : d === 2 ? W - 1 - x : W - 1 - y;
        const ey = d === 1 ? H - 1 - x : d === 2 ? H - 1 - y : x;
        const a = (ey * W + ex) * kanal;
        const b = (y * w + x) * kanal;
        for (let k = 0; k < kanal; k++) cikti[b + k] = data[a + k];
      }
    }
    return { data: cikti, width: w, height: h };
  }

  // Döndürülmüş görüntüdeki eksen hizalı kutuyu ({ x, y, genislik, yukseklik }) özgün görüntünün (W x H) pikseline çevirir
  function kutuGeriCevir(k, derece, W, H) {
    const d = ((Math.round(derece / 90) % 4) + 4) % 4;
    const x0 = k.x;
    const y0 = k.y;
    const x1 = k.x + k.genislik;
    const y1 = k.y + k.yukseklik;
    if (d === 1) return { x: y0, y: H - x1, genislik: y1 - y0, yukseklik: x1 - x0 };
    if (d === 2) return { x: W - x1, y: H - y1, genislik: x1 - x0, yukseklik: y1 - y0 };
    if (d === 3) return { x: W - y1, y: x0, genislik: y1 - y0, yukseklik: x1 - x0 };
    return { x: x0, y: y0, genislik: k.genislik, yukseklik: k.yukseklik };
  }

  // Uzun kenarı en çok enUzun piksel olacak biçimde küçültür (yön yoklaması için ucuz örnek; çift doğrusal örnekleme)
  function ornekCikar(img, enUzun, kanal = 4) {
    const { data, width: W, height: H } = img;
    const oran = Math.min(1, enUzun / Math.max(W, H, 1));
    if (oran >= 1) return img;
    const w = Math.max(1, Math.round(W * oran));
    const h = Math.max(1, Math.round(H * oran));
    const cikti = new data.constructor(w * h * kanal);
    for (let y = 0; y < h; y++) {
      const sy = Math.min(H - 1, Math.max(0, (y + 0.5) / oran - 0.5));
      const ya = Math.floor(sy);
      const yb = Math.min(H - 1, ya + 1);
      const fy = sy - ya;
      for (let x = 0; x < w; x++) {
        const sx = Math.min(W - 1, Math.max(0, (x + 0.5) / oran - 0.5));
        const xa = Math.floor(sx);
        const xb = Math.min(W - 1, xa + 1);
        const fx = sx - xa;
        for (let k = 0; k < kanal; k++) {
          const v = (data[(ya * W + xa) * kanal + k] * (1 - fx) + data[(ya * W + xb) * kanal + k] * fx) * (1 - fy) +
            (data[(yb * W + xa) * kanal + k] * (1 - fx) + data[(yb * W + xb) * kanal + k] * fx) * fy;
          cikti[(y * w + x) * kanal + k] = Math.round(v);
        }
      }
    }
    return { data: cikti, width: w, height: h };
  }

  // Motor: { ort, det, rec, sozluk } (tarayıcıda işçinin, sunucuda faturaSayfaOcr'ın yüklediği oturumlar)
  async function detCalistir(motor, img, enUzun = DET_EN_UZUN) {
    const { ort, det } = motor;
    const { w, h } = detBoyutu(img.width, img.height, enUzun);
    const giris = tensorVerisi(img, 0, 0, img.width, img.height, w, h, (v, c) => (v - DET_ORT[c]) / DET_STD[c]);
    const cikti = (await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', giris, [1, 3, h, w]) }))[det.outputNames[0]];
    return kutulariBul(cikti.data, w, h, img.width / w, img.height / h);
  }

  // Bir kutuyu okur; döner: okuma modelinin ham çıktısı (dims [1, T, C], data)
  async function recCalistir(motor, img, k) {
    const { ort, rec } = motor;
    const rw = Math.max(16, Math.min(REC_EN_GENIS, Math.round((REC_YUKSEKLIK * k.w) / k.h)));
    const veri = tensorVerisi(img, k.x, k.y, k.w, k.h, rw, REC_YUKSEKLIK, (v) => (v - 0.5) / 0.5, k.aci);
    return (await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', veri, [1, 3, REC_YUKSEKLIK, rw]) }))[rec.outputNames[0]];
  }

  // Yön yoklaması: küçük örnekte metin kutuları bulunur, en geniş yatay kutular okunur. Puan: okunan harf/rakam sayısı x güven.
  // Yan çekilmiş sayfada kutular dikeydir (okunamaz); ters sayfada kutular yataydır ama okuma güveni düşer.
  const YON_ORNEK = 1600; // yoklama örneğinin uzun kenarı
  const YON_DET = 768; // yoklamada metin bulma girişi
  const YON_KUTU = 8; // yoklamada okunan kutu sayısı
  const YON_GUVEN = 0.85; // düz sayfada beklenen en düşük ortalama okuma güveni
  async function yonOlc(motor, img, derece, kanal = 4) {
    const r = derece ? goruntuDondur(img, derece, kanal) : img;
    const kutular = await detCalistir(motor, r, YON_DET);
    const yatay = kutular.filter((k) => k.w >= 1.5 * k.h);
    const dikey = kutular.filter((k) => k.h >= 1.5 * k.w).length;
    let puan = 0;
    let guven = 0;
    let harf = 0;
    for (const k of yatay.sort((a, b) => b.w - a.w).slice(0, YON_KUTU)) {
      // Uzun satırın yalnız başı okunur (okuma süresi kutu genişliğiyle artar)
      const o = await recCalistir(motor, r, { ...k, w: Math.min(k.w, 12 * k.h) });
      const c = ctcCoz(o.data, o.dims[1], o.dims[2], motor.sozluk);
      const n = (c.metin.match(/[\p{L}\p{N}]/gu) || []).length;
      puan += n * c.guven * c.guven;
      guven += n * c.guven;
      harf += n;
    }
    return { derece, puan, guven: harf ? guven / harf : 0, yatay: yatay.length, dikey };
  }

  // Sayfanın düz okunması için saat yönünde kaç derece döndürülmesi gerektiğini bulur: 0, 90, 180 ya da 270.
  // Düz sayfada tek yoklama yapılır; kutular dikeyse 90/270, çok azsa üçü de, okuma güveni düşükse 180 denenir.
  // Yeni yön ancak belirgin biçimde daha iyi okunuyorsa seçilir. Döner: { yon, olcumler }
  async function yonBul(motor, img, kanal = 4) {
    const ornek = ornekCikar(img, YON_ORNEK, kanal);
    const sifir = await yonOlc(motor, ornek, 0, kanal);
    const olcumler = [sifir];
    const dik = sifir.dikey > sifir.yatay;
    const az = sifir.yatay < 4;
    if (!dik && !az && sifir.guven >= YON_GUVEN) return { yon: 0, olcumler };
    const adaylar = dik ? [90, 270] : az ? [90, 180, 270] : [180];
    let en = sifir;
    for (const d of adaylar) {
      const o = await yonOlc(motor, ornek, d, kanal);
      olcumler.push(o);
      if (o.puan > en.puan * 1.3 + 2) en = o;
    }
    return { yon: en.derece, olcumler };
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

  // Sayfayı okur: önce yön bulunur, gerekirse görüntü döndürülerek okunur; satır kutuları özgün görüntü pikseline çevrilir.
  async function okuMotor(motor, img, ilerleme = () => {}) {
    const t0 = Date.now();
    const { yon } = await yonBul(motor, img);
    const calisma = yon ? goruntuDondur(img, yon) : img;
    const t1 = Date.now();
    const kutular = await detCalistir(motor, calisma, DET_EN_UZUN);
    const t2 = Date.now();
    for (let i = 0; i < kutular.length; i++) {
      const k = kutular[i];
      const o = await recCalistir(motor, calisma, k);
      Object.assign(k, ctcCoz(o.data, o.dims[1], o.dims[2], motor.sozluk));
      if (i % 8 === 7) ilerleme((i + 1) / kutular.length);
    }
    let satirlar = satirlaraDiz(kutular);
    if (yon) satirlar = satirlar.map((s) => ({ ...s, ...kutuGeriCevir(s, yon, img.width, img.height) }));
    return { satirlar, metin: sayfaMetni(satirlar), olcum: { kutu: kutular.length, yon, yonMs: t1 - t0, detMs: t2 - t1, recMs: Date.now() - t2 } };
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
          const sonuc = await okuMotor({ ort, det, rec, sozluk }, img, (oran) => kapsam.postMessage({ tur: 'ilerleme', id: m.id, oran }));
          kapsam.postMessage({ tur: 'sonuc', id: m.id, ...sonuc });
        } catch (e) {
          kapsam.postMessage({ tur: 'hata', id: m.id, mesaj: hataMetni(e) });
        }
      }
    });
  }

  // _ic: saf işlevler (birim testleri için)
  kapsam.FaturaOcrIsci = {
    _ic: {
      sozlukCoz, tensorVerisi, detBoyutu, kutulariBul, ctcCoz, kutuSinir, satirlaraDiz, sayfaMetni,
      goruntuDondur, kutuGeriCevir, ornekCikar, detCalistir, recCalistir, yonOlc, yonBul, okuMotor
    }
  };
})(self);
