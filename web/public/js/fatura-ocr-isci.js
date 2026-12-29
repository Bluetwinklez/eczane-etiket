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

  // Tablo hücresinde alt alta yazılan (sarılan) ürün adı: parçaları okuma sırasıyla kendi satırına toplar. Sayılar hücrede
  // dikey ortalandığı için adın satırları sayı satırının üstüne, altına ya da aynı hizaya düşebilir. Parça, kendi sütununda
  // en yakın yazının satırına aittir (hücre içi aralık hücreler arasından dardır); yakınlık belirgin değilse dokunulmaz.
  const TUTAR_KUTUSU = /^\S{1,12}[.,]\S{2}$/;
  const AD_DISI = /[:=]|\d{2}[./-]\d{2}[./-]\d{2,4}|(?:^|\s)(?:TOPLAM|YALN[Iİ]Z|KDV|MATRAH|[Iİ]SKONTO|[Iİ]BAN|VADE|NOT|LOT|PART[Iİ]|SKT|SER[Iİ]|BARKOD|GT[Iİ]N|SAYFA|TESL[Iİ]M)(?=[\s.]|$)/;
  const harfSay = (m) => (m.match(/\p{L}/gu) || []).length;
  function sarilanAdlariTopla(gruplar, orta) {
    const ortak = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const ayniSutun = (a, b) => ortak(a, b) > Math.min(a.w, b.w) * 0.5;
    for (const g of gruplar) {
      const tutar = g.k.filter((k) => TUTAR_KUTUSU.test(k.metin) && /\d/.test(k.metin));
      if (tutar.length < 2) continue;
      const solu = Math.min(...tutar.map((k) => k.x));
      const adlar = g.k.filter((k) => !tutar.includes(k) && k.x < solu && harfSay(k.metin) >= 2);
      // Adın sütunu: satırdaki en geniş yazı kutusu
      if (adlar.length) g.ad = adlar.reduce((a, b) => (b.w > a.w ? b : a));
      g.kalem = true;
    }
    const parcaMi = (g) => !g.kalem && g.k.length === 1 && /[\p{L}\d]/u.test(g.k[0].metin) && !TUTAR_KUTUSU.test(g.k[0].metin) && !AD_DISI.test(g.k[0].metin.toLocaleUpperCase('tr-TR'));
    const komsu = (i, yon) => {
      const f = gruplar[i].k[0];
      for (let j = i + yon; j >= 0 && j < gruplar.length; j += yon) {
        const s = gruplar[j].k.filter((k) => ayniSutun(k, f));
        if (s.length) return { j, uzak: Math.min(...s.map((k) => Math.abs(orta(k) - orta(f)))) };
      }
      return null;
    };
    const bag = gruplar.map((g, i) => {
      if (!parcaMi(g)) return -1;
      const [u, a] = [komsu(i, -1), komsu(i, 1)];
      const [y, o] = !a || (u && u.uzak <= a.uzak) ? [u, a] : [a, u];
      if (!y || y.uzak > g.h * 1.5 || (o && o.uzak < y.uzak * 1.12)) return -1;
      return y.j;
    });
    const sahip = (i) => {
      for (let j = i, n = 0; j >= 0 && n < 6; j = bag[j], n++) if (gruplar[j].kalem) return j;
      return -1;
    };
    const kalan = [];
    const eklenen = new Map();
    gruplar.forEach((g, i) => {
      const s = bag[i] < 0 ? -1 : sahip(i);
      const f = g.k[0];
      const h = s < 0 ? null : gruplar[s];
      // Parça ürün adının altında/üstünde durmalı; sayı sütununun altına taşan yazı ad değildir
      if (h && h.ad && ayniSutun(h.ad, f) && !h.k.some((k) => harfSay(k.metin) < 2 && ortak(k, f) > Math.min(k.w, f.w) * 0.3)) eklenen.set(s, [...(eklenen.get(s) || []), f]);
      else kalan.push(g);
    });
    for (const [s, parcalar] of eklenen) gruplar[s].k.push(...parcalar);
    return kalan;
  }

  // Soldan sağa; aynı sütunda alt alta duran kutular yukarıdan aşağıya
  function satirIciSirala(kutular, orta) {
    const sirali = [...kutular].sort((a, b) => (a.x + a.w / 2) - (b.x + b.w / 2));
    const sutunlar = [];
    for (const k of sirali) {
      const s = sutunlar.find((x) => x.some((b) => Math.min(b.x + b.w, k.x + k.w) - Math.max(b.x, k.x) > Math.min(b.w, k.w) * 0.5
        && Math.abs(orta(b) - orta(k)) > Math.min(b.h, k.h) * 0.35));
      if (s) s.push(k);
      else sutunlar.push([k]);
    }
    return sutunlar.flatMap((s) => (s.length > 1 ? s.sort((a, b) => orta(a) - orta(b)) : s));
  }

  // MF sütununda okunmamış mürekkep: tek haneli "1" ya da "2" metin bulmada tümüyle kaçabilir; metinde iz kalmadığından satır
  // "mal fazlası yok" sanılırdı. Miktarı okunmuş her satırda, miktar hücresi ile sağındaki ilk hücre arasına bakılır. Orada satırdaki
  // rakam boyunda bir leke varsa o yere '?' konur (metin çözücü "MF okunamadı" der); sayı tahmin edilmez. Tablo çizgisi, kaşe ve
  // kalem çizgisi (pencereden taşan ya da altı üstü süren mürekkep), kısa tire ve gölge sayılmaz. Yalnız bu küçük aralıklar taranır.
  // Boş hücreye elle konmuş tik bazen "2" ya da "4" okunur: okuma güveni çok düşük ya da düşük ve altı üstü satırdaki miktar
  // rakamlarıyla hizasız olan MF rakamının metnine "?" eklenir; o da okunamadı sayılır. Döner: satirlaraDiz'e eklenecek kutular.
  const EL_ISARETI_GUVEN = [0.45, 0.75]; // altında: kesin değil; arasında: rakamın hizasına bakılır
  function okunmamisMfBul(kutular, img) {
    const egikler = kutular.filter((k) => k.w > 4 * k.h && Math.abs(k.aci || 0) < 0.35).map((k) => k.aci || 0).sort((a, b) => a - b);
    const egim = egikler[egikler.length >> 1] || 0;
    const [c, s] = [Math.cos(egim), Math.sin(egim)];
    // Eğimi düzeltilmiş eksende kutular: u soldan sağa, v yukarıdan aşağı
    const duz = kutular.map((k) => {
      const [cx, cy] = [k.x + k.w / 2, k.y + k.h / 2];
      const [u, v] = [cx * c + cy * s, cy * c - cx * s];
      return { k, u, v, w: k.w, h: k.h, sol: u - k.w / 2, sag: u + k.w / 2, metin: String(k.metin || '').trim().toLocaleUpperCase('tr-TR') };
    });
    const bulunan = [];
    // Başlık "ME" ya da "'MF" okunabilir; miktarın hemen sağında olması ayrıca aranır
    for (const mf of duz.filter((k) => /^['′’]?(?:M\.?\s?[FE]\.?|MAL FAZLASI)$/.test(k.metin))) {
      const baslik = duz.filter((k) => k !== mf && Math.abs(k.v - mf.v) < 0.8 * mf.h).sort((a, b) => a.u - b.u);
      const miktar = baslik.filter((k) => k.u < mf.u).pop();
      const sonraki = baslik.find((k) => k.u > mf.u);
      if (!miktar || !sonraki || !/M[İI]KTAR|ADET/.test(miktar.metin)) continue;
      const onceki = baslik.filter((k) => k.u < miktar.u).pop();
      const solSinir = Math.max(miktar.sol - mf.h, onceki ? (onceki.sag + miktar.sol) / 2 - mf.h : -Infinity);
      for (const adet of duz) {
        if (adet.v <= mf.v + 0.6 * mf.h || adet.u >= mf.u || adet.u <= solSinir || adet.sol >= miktar.sag + 0.6 * mf.h
          || adet.sag <= miktar.sol - 0.2 * mf.h || !/^\d{1,5}(?:[.,]\d{1,3})?[^\p{L}\d]?$/u.test(adet.metin)) continue;
        const satir = duz.filter((k) => k !== adet && k.h < 2 * adet.h && Math.abs(k.v - adet.v) < 0.55 * Math.max(adet.h, k.h));
        const komsu = satir.filter((k) => k.sol > adet.u && k.u > adet.sag).sort((a, b) => a.sol - b.sol)[0];
        if (satir.length < 3 || !komsu || komsu.u > sonraki.sag + 3 * mf.h) continue;
        const mfKutusu = komsu.u < sonraki.sol - 0.2 * mf.h && komsu.sag < sonraki.u;
        if (mfKutusu && /^\d{1,3}$/.test(komsu.metin) && komsu.k.guven < EL_ISARETI_GUVEN[1]
          && (komsu.k.guven < EL_ISARETI_GUVEN[0] || !rakamHizali(img, c, s, adet, komsu))) komsu.k.metin = `${komsu.metin}?`;
        if (mfKutusu ? komsu.metin : !rakamBoyundaLeke(img, c, s, adet, komsu, (miktar.sag + mf.sol) / 2 - 0.6 * mf.h)) continue;
        const [u, v] = [mfKutusu ? komsu.u : (adet.sag + komsu.sol) / 2, (adet.v + komsu.v) / 2];
        bulunan.push({ x: u * c - v * s - 3, y: u * s + v * c - adet.h / 2, w: 6, h: adet.h, aci: egim, metin: '?', guven: 0 });
      }
    }
    return bulunan;
  }

  // Eğimi düzeltilmiş eksende (u, v) noktasının parlaklığı
  function egikOku({ data, width, height }, c, s) {
    const isik = (x, y) => { const o = (y * width + x) * 4; return (data[o] + data[o + 1] + data[o + 2]) / 3; };
    return (u, v) => {
      const [x, y] = [u * c - v * s, u * s + v * c];
      const [xi, yi] = [Math.floor(x), Math.floor(y)];
      if (xi < 0 || yi < 0 || xi >= width - 1 || yi >= height - 1) return 255;
      const [fx, fy] = [x - xi, y - yi];
      return (isik(xi, yi) * (1 - fx) + isik(xi + 1, yi) * fx) * (1 - fy) + (isik(xi, yi + 1) * (1 - fx) + isik(xi + 1, yi + 1) * fx) * fy;
    };
  }
  const dilim = (dizi, oran) => Float32Array.from(dizi).sort()[Math.floor((dizi.length - 1) * oran)];

  // Basılı rakamlar aynı taban çizgisinde ve aynı boydadır; elle konan tik değildir. Ölçülemezse hizalı sayılır.
  function rakamHizali(img, c, s, adet, mf) {
    const oku = egikOku(img, c, s);
    const kenar = (k) => {
      const orta = [];
      for (let v = k.v - 0.3 * k.h; v < k.v + 0.3 * k.h; v++) for (let u = k.sol + 2; u < k.sag - 2; u++) orta.push(oku(u, v));
      if (!orta.length) return null;
      const kagit = dilim(orta, 0.85);
      const esik = (kagit + dilim(orta, 0.03)) / 2;
      if (kagit - esik < 12) return null;
      // Boydan boya koyu sütun ve kutunun dışına da süren koyu satır tablo çizgisidir
      const sutunlar = [];
      for (let u = k.sol + 2; u < k.sag - 2; u++) {
        let bos = 0;
        for (let v = k.v - 0.7 * k.h; v < k.v + 0.7 * k.h; v++) if (oku(u, v) >= esik) bos++;
        if (bos > 0.3 * k.h) sutunlar.push(u);
      }
      const dolu = (v) => (oku(k.sol - 3, v) >= esik || oku(k.sag + 3, v) >= esik) && sutunlar.some((u) => oku(u, v) < esik);
      const git = (yon) => {
        let son = 0;
        for (let d = 0, bosluk = 0; d < 0.9 * k.h && bosluk < 3; d++) {
          if (dolu(k.v + yon * d)) { son = d; bosluk = 0; } else if (d > 0.2 * k.h) bosluk++;
        }
        return k.v + yon * son;
      };
      return [git(-1), git(1)];
    };
    const [a, m] = [kenar(adet), kenar(mf)];
    if (!a || !m) return true;
    return Math.max(Math.abs(a[0] - m[0]), Math.abs(a[1] - m[1])) <= 0.25 * (a[1] - a[0]);
  }

  // adet ile komsu kutuları arasındaki pencerede, adet'in rakamlarıyla aynı boyda tek başına duran mürekkep var mı?
  function rakamBoyundaLeke(img, c, s, adet, komsu, solSinir) {
    const oku = egikOku(img, c, s);
    const boy = Math.min(adet.h, komsu.h * 1.15);
    const u0 = Math.max(adet.sag - 0.12 * adet.h, solSinir);
    const v0 = (adet.v + komsu.v) / 2 - 0.95 * boy;
    const en = Math.floor(komsu.sol + 0.12 * komsu.h - u0);
    const yuk = Math.floor(1.9 * boy);
    if (en < 0.35 * boy || en > 40 * boy) return false;

    // Ölçü satırın kendi miktarıdır: mürekkep ile kâğıdın farkı ve rakamın kutu payı olmadan yüksekliği
    const ornek = [];
    for (let v = adet.v - 0.38 * adet.h; v < adet.v + 0.38 * adet.h; v++) for (let u = adet.sol + 2; u < adet.sag - 2; u++) ornek.push(oku(u, v));
    if (!ornek.length) return false;
    const adetKagit = dilim(ornek, 0.85);
    const fark = adetKagit - dilim(ornek, 0.03);
    if (fark < 25) return false;
    let rakam = 0;
    for (let v = adet.v - 0.5 * adet.h, dizi = 0; v < adet.v + 0.5 * adet.h; v++) {
      let dolu = false;
      for (let u = adet.sol + 2; u < adet.sag - 2 && !dolu; u++) dolu = oku(u, v) < adetKagit - 0.5 * fark;
      dizi = dolu ? dizi + 1 : 0;
      rakam = Math.max(rakam, dizi);
    }
    if (rakam > 0.57 * adet.h || rakam < 0.28 * adet.h) rakam = 0.42 * adet.h;

    const deger = new Float32Array(en * yuk);
    for (let j = 0; j < yuk; j++) for (let i = 0; i < en; i++) deger[j * en + i] = oku(u0 + i, v0 + j);
    const kagit = dilim(deger, 0.7);
    // Rakamın altı ve üstü boştur. Parça yukarı ya da aşağı yanlarından koyu sürüyorsa bir çizginin devamıdır; kaç piksel sürdüğü
    // döner. Satır çizgisinin geçtiği yerde yanlar da koyudur: orası atlanır, ötesine bakılır
    const surme = (x0, x1, y, yon) => {
      let koyu = 0;
      for (let d = 2, bosluk = 0; d < 2 + 1.5 * rakam && bosluk < 2; d++) {
        const v = v0 + y + yon * d;
        const yan = Math.min(oku(u0 + x0 - 4, v), oku(u0 + x1 + 4, v));
        if (yan < kagit - 0.15 * fark) continue;
        let enKoyu = 255;
        for (let i = x0 - 1; i <= x1 + 1; i++) enKoyu = Math.min(enKoyu, oku(u0 + i, v));
        if (enKoyu < yan - 0.15 * fark) koyu++;
        else bosluk++;
      }
      return koyu;
    };

    // İnce yazı tipinde rakam yarı koyulukta parçalanır: bir şey bulunmazsa daha açık eşikle bir kez daha bakılır
    for (const esik of [0.5, 0.35]) {
      // 1: mürekkep, 2: pencereyi boydan boya geçen çizgi
      const ham = Uint8Array.from(deger, (d) => (d < kagit - esik * fark ? 1 : 0));
      const iz = ham.slice();
      const dolu = (i, j) => i >= 0 && j >= 0 && i < en && j < yuk && ham[j * en + i];
      const cizgiSil = (kac, boyu, nokta) => {
        for (let a = 0; a < kac; a++) {
          let say = 0;
          for (let b = 0; b < boyu; b++) if ([-1, 0, 1].some((d) => dolu(...nokta(a + d, b)))) say++;
          if (say <= 0.85 * boyu) continue;
          for (let b = 0; b < boyu; b++) for (const d of [-1, 0, 1]) {
            const [i, j] = nokta(a + d, b);
            if (dolu(i, j)) iz[j * en + i] = 2;
          }
        }
      };
      cizgiSil(en, yuk, (a, b) => [a, b]);
      cizgiSil(yuk, en, (a, b) => [b, a]);
      const goruldu = new Uint8Array(en * yuk);
      const ara = rakam < 10 ? 2 : 1; // küçük çözünürlükte rakam dikeyde bir piksel kopabilir
      for (let o = 0; o < iz.length; o++) {
        if (iz[o] !== 1 || goruldu[o]) continue;
        const yigin = [o];
        goruldu[o] = 1;
        let [x0, x1, y0, y1, cizgide] = [en, 0, yuk, 0, false];
        while (yigin.length) {
          const q = yigin.pop();
          const i = q % en;
          const j = (q - i) / en;
          [x0, x1, y0, y1] = [Math.min(x0, i), Math.max(x1, i), Math.min(y0, j), Math.max(y1, j)];
          for (let jj = Math.max(0, j - ara); jj <= Math.min(yuk - 1, j + ara); jj++) for (let ii = Math.max(0, i - 1); ii <= Math.min(en - 1, i + 1); ii++) {
            const r = jj * en + ii;
            if (iz[r] === 2) cizgide = true;
            else if (iz[r] === 1 && !goruldu[r]) { goruldu[r] = 1; yigin.push(r); }
          }
        }
        const oran = (y1 - y0 + 1) / rakam;
        const g = x1 - x0 + 1;
        if (!cizgide && oran >= 0.7 && oran <= 1.35 && g >= Math.max(2, 0.08 * boy) && g <= 1.1 * boy
          && x0 > 0 && y0 > 0 && x1 < en - 1 && y1 < yuk - 1 && Math.abs((y0 + y1 + 1 - yuk) / 2) < 0.28 * boy
          && surme(x0, x1, y0, -1) + surme(x0, x1, y1, 1) < 0.6 * rakam) return true;
      }
    }
    return false;
  }

  // Okunan kutuları satırlara dizer: sayfa eğimi (kutu açılarının ortancası) düzeltilmiş dikey merkezi yakın olanlar aynı satır.
  // Satır içinde soldan sağa, aralarına iki boşluk (sütun ayrımı) konur;
  // hücresinde alt alta yazılan ad kendi satırına toplanır.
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
    return sarilanAdlariTopla(gruplar, orta).map((g) => {
      const sirali = satirIciSirala(g.k, orta);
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
    kutular.push(...okunmamisMfBul(kutular, calisma));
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
      sozlukCoz, tensorVerisi, detBoyutu, kutulariBul, ctcCoz, kutuSinir, satirlaraDiz, okunmamisMfBul, sayfaMetni,
      goruntuDondur, kutuGeriCevir, ornekCikar, detCalistir, recCalistir, yonOlc, yonBul, okuMotor
    }
  };
})(self);
