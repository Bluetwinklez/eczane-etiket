// Eczam Fatura Tara icin saf fotograf kalite olcer ve belge geometrisi (Paket 20).
// DOM, ag ya da depolama kullanmaz; telefon kabugu, web paneli ve node testleri ayni kodu calistirir.
// Ortak API: window.FaturaGorselKalitesi
//   degerlendir(width, height, rgba[, ornek])  -> uyari kodlari (ornek = { genislik, yukseklik } verilirse tam analiz)
//   analiz({ genislik, yukseklik, veri }, { kaynakGenislik, kaynakYukseklik, detay }) -> kodlar, olcumler, belge
//   keskinlik / belgeBul / metinEgimi / perspektifDuzelt / hedefBoyut / koseleriDuzelt / mesajlar
// Bu bir Canvas prototipidir: acik renkli kagidi koyu zeminden ayiran esik, en buyuk parca ve uc noktalarla
// kose bulur. Karisik zeminde ya da beyaz masada belge kenari bulunamayabilir; o zaman kose uyarisi verilmez ve
// kullanici koseleri elle ayarlar. Profesyonel kenar/perspektif motoru yeni bagimlilik gerektirir.
(typeof window !== 'undefined' ? window : globalThis).FaturaGorselKalitesi = (() => {
  'use strict';

  const MIN_KISA_KENAR = 720;
  const MIN_KONTRAST_ARALIGI = 64;
  const ALT_YUZDELIK = 0.02;
  const UST_YUZDELIK = 0.02;
  const MIN_OPAKLIK = 128;
  // Olculebilir esikler (testler bu degerlerle sentetik goruntuleri sinar)
  const ESIK = Object.freeze({
    karanlik: 70, // ortalama parlaklik (0-255)
    keskinlik: 0.48, // kenar sertligi altinda: "Goruntu bulanik" (sentetik sette sigma >= 2 piksel)
    titreme: 0.58, // yazili parcalarda tek yonun ortancasi altinda: el titremis, yazi okunmaz
    hafifBulaniklik: 0.7, // bu degerin altinda: "biraz bulanik" (sentetik sette sigma ~1,2-1,7; keskin >= 0,9)
    parlamaOran: 0.008, // kagit alaninin en az bu kadari patlamis olmali
    parlamaHucre: 0.6, // patlamis piksel orani bu degeri gecen en az bir hucre
    golge: 0.62, // en karanlik / en aydinlik kagit hucresi
    kapsama: 0.35, // belge karenin bu oranindan kucukse "yaklastirin"
    tamKare: 0.94, // kagit bu orandan buyukse kenarlar kirpilmis/taranmis kabul edilir
    egim: 3, // derece
    perspektif: 0.86 // karsi kenarlarin boy orani
  });
  const KOSE_ADLARI = ['sol-ust', 'sag-ust', 'sag-alt', 'sol-alt'];
  const KOSE_YAZI = { 'sol-ust': 'sol üst', 'sag-ust': 'sağ üst', 'sag-alt': 'sağ alt', 'sol-alt': 'sol alt' };
  const MESAJ = Object.freeze({
    'dusuk-cozunurluk': 'Çözünürlük düşük',
    'dusuk-kontrast': 'Kontrast düşük',
    karanlik: 'Görüntü karanlık; daha aydınlık bir yerde çekin.',
    bulanik: 'Görüntü bulanık.',
    'biraz-bulanik': 'Görüntü biraz bulanık. Yeniden çekmeniz iyi olur; isterseniz bu haliyle gönderebilirsiniz.',
    parlama: 'Işık yansıması algılandı.',
    golge: 'Belgenin üzerinde gölge var.',
    uzak: 'Faturayı biraz daha yaklaştırın.',
    egik: 'Belge eğik; telefonu belgeyle aynı hizada tutun.',
    perspektif: 'Belge açılı çekilmiş; telefonu belgeye paralel tutun ya da köşeleri ayarlayın.',
    'eksik-kose': 'Belgenin bir köşesi görünmüyor.',
    hazir: 'Belge okumaya hazır.'
  });

  // RGBA -> parlaklik; saydam piksel 256 isaretlenir (hesaba katilmaz)
  function gri(rgba, n) {
    const cikti = new Uint16Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      cikti[i] = rgba[j + 3] < MIN_OPAKLIK ? 256 : Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]);
    }
    return cikti;
  }

  function histogram(g) {
    const hist = new Uint32Array(256);
    let toplam = 0;
    for (let i = 0; i < g.length; i++) {
      if (g[i] > 255) continue;
      hist[g[i]]++;
      toplam++;
    }
    return { hist, toplam };
  }

  function yuzdelikler({ hist, toplam }) {
    const altEsik = toplam * ALT_YUZDELIK;
    const ustEsik = toplam * UST_YUZDELIK;
    let alt = 0;
    let ust = 255;
    let sayac = 0;
    for (let i = 0; i < 256; i++) {
      sayac += hist[i];
      if (sayac >= altEsik) { alt = i; break; }
    }
    sayac = 0;
    for (let i = 255; i >= 0; i--) {
      sayac += hist[i];
      if (sayac >= ustEsik) { ust = i; break; }
    }
    return { alt, ust };
  }

  function kontrastDusukMu(rgba) {
    if (!rgba || typeof rgba.length !== 'number' || rgba.length < 4) return false;
    const h = histogram(gri(rgba, Math.floor(rgba.length / 4)));
    if (h.toplam === 0) return false;
    const { alt, ust } = yuzdelikler(h);
    return ust - alt < MIN_KONTRAST_ARALIGI;
  }

  // Otsu esigi: kagit (acik) ile zemin/yazi (koyu) arasindaki en iyi ayrim
  function otsu({ hist, toplam }) {
    let tumToplam = 0;
    for (let i = 0; i < 256; i++) tumToplam += i * hist[i];
    let arkaToplam = 0;
    let arkaAdet = 0;
    let enIyi = 0;
    let esik = 127;
    let son = 127;
    for (let t = 0; t < 256; t++) {
      arkaAdet += hist[t];
      if (!arkaAdet) continue;
      const onAdet = toplam - arkaAdet;
      if (!onAdet) break;
      arkaToplam += t * hist[t];
      const ma = arkaToplam / arkaAdet;
      const mo = (tumToplam - arkaToplam) / onAdet;
      const ara = arkaAdet * onAdet * (ma - mo) * (ma - mo);
      if (ara > enIyi * (1 + 1e-9)) { enIyi = ara; esik = t; son = t; } else if (ara >= enIyi * (1 - 1e-9)) son = t;
    }
    // Iki kume arasinda bos bir aralik varsa esik o araligin ortasina konur
    return Math.round((esik + son) / 2);
  }

  // Kenar sertligi: guclu kenarda merkez farkinin, o kenarin 9 piksellik yerel araligina orani (yatay ve dikey).
  // Keskin kenarda ~1, sigma piksel bulanik kenarda yaklasik sigma buyudukce duser (1,5 px: ~0,6; 3 px: ~0,4).
  // Kontrasttan ve yazi boyundan bagimsizdir. Sensor gurultusu icin kenar boyunca 1-2-1 yumusatma yapilir ve
  // yerel araligin alt siniri gurultuyle yukselir. Kenar bulunamazsa: icerik var ama hepsi yumusaksa 0 (cok
  // bulanik), bos sayfaysa null (karar verilmez).
  const YARICAP = 4;
  function keskinlik(g, w, h, yonler = [true, false]) {
    if (w < 16 || h < 16) return null;
    // Gurultu duzeyi: yatay komsu farklarinin ortancasi (yazi pikselleri azinliktadir)
    const fark = new Uint32Array(256);
    let cift = 0;
    for (let y = 0; y < h; y += 4) {
      for (let i = y * w + 1, son = y * w + w; i < son; i++) {
        if (g[i] > 255 || g[i - 1] > 255) continue;
        fark[Math.abs(g[i] - g[i - 1])]++;
        cift++;
      }
    }
    let ortanca = 0;
    for (let sayac = 0; ortanca < 255; ortanca++) {
      const once = sayac;
      sayac += fark[ortanca];
      if (sayac >= cift / 2 && fark[ortanca]) { ortanca += (cift / 2 - once) / fark[ortanca] - 0.5; break; }
    }
    const esik = Math.max(24, ortanca * 5) * 4; // hat degerleri 4 katlidir (1-2-1 toplami)
    const oranlar = new Uint32Array(101);
    let adet = 0;
    // Hiz icin her ikinci satir (yatay egim) ve her ikinci sutun (dikey egim) taranir
    const hat = new Int32Array(Math.max(w, h));
    for (const yatay of yonler) {
      const s = yatay ? 1 : w; // egim yonu
      const u = yatay ? w : 1; // kenar boyunca (yumusatma yonu)
      const boy = yatay ? w : h;
      for (let satir = 1, sonSatir = (yatay ? h : w) - 1; satir < sonSatir; satir += 2) {
        for (let k = 0, i = satir * u; k < boy; k++, i += s) {
          const a = g[i - u];
          const p = g[i];
          const b = g[i + u];
          hat[k] = a > 255 || p > 255 || b > 255 ? -1 : a + 2 * p + b; // saydam piksel
        }
        for (let k = YARICAP; k < boy - YARICAP; k++) {
          const egim = Math.abs(hat[k + 1] - hat[k - 1]);
          if (egim * 8 < esik) continue;
          let az = hat[k];
          let cok = az;
          for (let j = k - YARICAP; j <= k + YARICAP; j++) {
            const v = hat[j];
            if (v < az) az = v;
            if (v > cok) cok = v;
          }
          const aralik = cok - az;
          if (az < 0 || aralik < esik) continue;
          oranlar[Math.min(100, Math.round((100 * egim) / aralik))]++;
          adet++;
        }
      }
    }
    if (adet < 100) return yumusakIcerikVar(g, w, h) ? 0 : null;
    // En sert %10luk dilimin siniri
    let sayac = 0;
    for (let v = 100; v > 0; v--) {
      sayac += oranlar[v];
      if (sayac > adet * 0.1) return v / 100;
    }
    return 0;
  }

  // Butun sayfanin netligi: dar fisin ortasi bostur, bu yuzden yazisi en cok olan parcalarda olculur. El titremesi yalniz
  // bir yonu bozar; yatay ve dikey ayri olculur, kotu olan yonun ortancasi alinir.
  const PARCA = 256;
  const PARCA_SAYISI = 8;
  function sayfaNetligi(g, w, h) {
    const parcalar = [];
    for (let y = 0; y + PARCA <= h; y += PARCA) {
      for (let x = 0; x + PARCA <= w; x += PARCA) {
        let yazi = 0;
        for (let r = 4; r < PARCA - 4; r += 4) {
          for (let k = 4, i = (y + r) * w + x + 4; k < PARCA - 4; k += 4, i += 4) {
            const fark = Math.max(Math.abs(g[i] - g[i + 4]), Math.abs(g[i] - g[i + 4 * w]));
            if (fark > 16) yazi += fark;
          }
        }
        parcalar.push({ x, y, yazi });
      }
    }
    const secilen = parcalar.sort((a, b) => b.yazi - a.yazi).slice(0, PARCA_SAYISI).map(({ x, y }) => {
      const parca = new Uint16Array(PARCA * PARCA);
      for (let r = 0; r < PARCA; r++) parca.set(g.subarray((y + r) * w + x, (y + r) * w + x + PARCA), r * PARCA);
      return parca;
    });
    const yonler = [true, false].map((yatay) => {
      const d = secilen.map((p) => keskinlik(p, PARCA, PARCA, [yatay])).filter((v) => v !== null).sort((a, b) => a - b);
      return d.length ? d[d.length >> 1] : null;
    }).filter((v) => v !== null);
    return yonler.length ? Math.min(...yonler) : null;
  }

  // 8x8 blok ortalamalarindan 64 piksellik pencerelerde duz egim (isik gecisi) cikarilinca belirgin koyuluk farki
  // kaliyorsa ve boyle pencereler en az dortte birse: cok bulanik yazi, bos (ya da golgeli) sayfa degil.
  function yumusakIcerikVar(g, w, h) {
    const bw = w >> 3;
    const bh = h >> 3;
    if (bw < 8 || bh < 8) return false;
    const blok = new Float32Array(bw * bh);
    for (let y = 0; y < bh * 8; y++) {
      for (let x = 0; x < bw * 8; x++) blok[(y >> 3) * bw + (x >> 3)] += Math.min(255, g[y * w + x]) / 64;
    }
    let dolu = 0;
    let toplam = 0;
    for (let y = 0; y + 8 <= bh; y += 4) {
      for (let x = 0; x + 8 <= bw; x += 4) {
        let ort = 0;
        let ex = 0;
        let ey = 0;
        for (let j = 0; j < 64; j++) {
          const v = blok[(y + (j >> 3)) * bw + x + (j & 7)];
          ort += v / 64;
          ex += (v * ((j & 7) - 3.5)) / 336; // 336 = 64 noktada (konum - 3.5) kareleri toplami
          ey += (v * ((j >> 3) - 3.5)) / 336;
        }
        let az = Infinity;
        let cok = -Infinity;
        for (let j = 0; j < 64; j++) {
          const v = blok[(y + (j >> 3)) * bw + x + (j & 7)] - ort - ex * ((j & 7) - 3.5) - ey * ((j >> 3) - 3.5);
          if (v < az) az = v;
          if (v > cok) cok = v;
        }
        toplam++;
        if (cok - az >= 12) dolu++;
      }
    }
    return dolu >= toplam * 0.25;
  }

  // ikili icinde (deger === isaret) en buyuk 4-komsu parca ve dort ucu [tl, tr, br, bl]
  function enBuyukParca(ikili, w, h, isaret) {
    const n = w * h;
    const etiketler = new Int32Array(n);
    const yigin = new Int32Array(n);
    let enIyi = null;
    let enIyiEtiket = 0;
    let etiket = 0;
    for (let bas = 0; bas < n; bas++) {
      if (ikili[bas] !== isaret || etiketler[bas]) continue;
      etiket++;
      let ust = 0;
      yigin[ust++] = bas;
      etiketler[bas] = etiket;
      let adet = 0;
      let tlD = Infinity;
      let trD = -Infinity;
      let brD = -Infinity;
      let blD = Infinity;
      let tl = 0;
      let tr = 0;
      let br = 0;
      let bl = 0;
      while (ust) {
        const j = yigin[--ust];
        const x = j % w;
        const y = (j - x) / w;
        adet++;
        const top = x + y;
        const fark = x - y;
        if (top < tlD) { tlD = top; tl = j; }
        if (top > brD) { brD = top; br = j; }
        if (fark > trD) { trD = fark; tr = j; }
        if (fark < blD) { blD = fark; bl = j; }
        if (x > 0 && ikili[j - 1] === isaret && !etiketler[j - 1]) { etiketler[j - 1] = etiket; yigin[ust++] = j - 1; }
        if (x < w - 1 && ikili[j + 1] === isaret && !etiketler[j + 1]) { etiketler[j + 1] = etiket; yigin[ust++] = j + 1; }
        if (y > 0 && ikili[j - w] === isaret && !etiketler[j - w]) { etiketler[j - w] = etiket; yigin[ust++] = j - w; }
        if (y < h - 1 && ikili[j + w] === isaret && !etiketler[j + w]) { etiketler[j + w] = etiket; yigin[ust++] = j + w; }
      }
      if (!enIyi || adet > enIyi.adet) {
        enIyi = { adet, noktalar: [tl, tr, br, bl] };
        enIyiEtiket = etiket;
      }
    }
    if (!enIyi) return null;
    const parca = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (etiketler[i] === enIyiEtiket) parca[i] = 1;
    return { adet: enIyi.adet, noktalar: enIyi.noktalar, parca };
  }

  // Parcanin ici delikleri (yazi vb.) doldurur: kare kenarindan tamamlayici bolge taranir, ulasilamayan bosluk delik
  function delikDoldur(parca, w, h) {
    const n = w * h;
    const erisildi = new Uint8Array(n);
    const yigin = new Int32Array(n);
    let ust = 0;
    const ekle = (j) => { if (!parca[j] && !erisildi[j]) { erisildi[j] = 1; yigin[ust++] = j; } };
    for (let x = 0; x < w; x++) { ekle(x); ekle((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { ekle(y * w); ekle(y * w + w - 1); }
    while (ust) {
      const j = yigin[--ust];
      const x = j % w;
      if (x > 0) ekle(j - 1);
      if (x < w - 1) ekle(j + 1);
      if (j >= w) ekle(j - w);
      if (j < n - w) ekle(j + w);
    }
    const cikti = new Uint8Array(n);
    for (let i = 0; i < n; i++) cikti[i] = parca[i] || !erisildi[i] ? 1 : 0;
    return cikti;
  }

  // Morfolojik acma (ayrilabilir kare cekirdek: once min, sonra max); kapama=true ise tersi (kapatma).
  // Kare kenar pikselleriyle her yone 2r genisletilir (kenar tekrari); boylece kareye dayanan bolgeler dayanmaya
  // devam eder, kareye yalniz ucu degen ince uclar ise yine silinir.
  function acma(ikili, w, h, r, kapama = false) {
    const p = 2 * r;
    const W = w + 2 * p;
    const H = h + 2 * p;
    let a = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      const sy = Math.min(h - 1, Math.max(0, y - p)) * w;
      for (let x = 0; x < W; x++) a[y * W + x] = ikili[sy + Math.min(w - 1, Math.max(0, x - p))];
    }
    let b = new Uint8Array(W * H);
    // min: erozyon (herhangi biri 0 ise 0), max: genlesme (herhangi biri 1 ise 1); kare disi pikseller yok sayilir
    const gec = (kaynak, hedef, min, yatay) => {
      const boy = yatay ? W : H;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const ks = yatay ? x : y;
          const bit = Math.min(boy - 1, ks + r);
          let v = min ? 1 : 0;
          for (let k = Math.max(0, ks - r); k <= bit; k++) {
            const q = kaynak[yatay ? y * W + k : k * W + x];
            if (min ? !q : q) { v = min ? 0 : 1; break; }
          }
          hedef[y * W + x] = v;
        }
      }
    };
    const ilkMin = !kapama;
    gec(a, b, ilkMin, true);
    gec(b, a, ilkMin, false);
    gec(a, b, !ilkMin, true);
    gec(b, a, !ilkMin, false);
    const cikti = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cikti[y * w + x] = a[(y + p) * W + x + p];
    return cikti;
  }

  // En buyuk acik renkli parca ve onun dort ucu (sol-ust, sag-ust, sag-alt, sol-alt; 0-1 arasi oran).
  function belgeBul(g, w, h, otsuEsik) {
    const n = w * h;
    // Zemin, karenin kenar piksellerinin ortancasindan tahmin edilir. Kagit zeminden acik oldugu surece golgeli
    // kagit da belgeye katilsin diye esik zeminden Otsu esigine giden yolun %35inde tutulur.
    const kenar = [];
    for (let x = 0; x < w; x++) kenar.push(g[x], g[(h - 1) * w + x]);
    for (let y = 1; y < h - 1; y++) kenar.push(g[y * w], g[y * w + w - 1]);
    const gecerliKenar = kenar.filter((v) => v <= 255).sort((a, b) => a - b);
    const zemin = gecerliKenar.length ? gecerliKenar[gecerliKenar.length >> 1] : 255;
    const esik = zemin < otsuEsik ? Math.round(zemin + (otsuEsik - zemin) * 0.35) : otsuEsik;
    const maske = new Int32Array(n);
    let acik = 0;
    let gecerli = 0;
    for (let i = 0; i < n; i++) {
      if (g[i] > 255) continue;
      gecerli++;
      if (g[i] > esik) { maske[i] = 1; acik++; }
    }
    if (!gecerli) return null;
    if (acik / gecerli >= ESIK.tamKare) {
      return { tamKare: true, kapsama: 1, koseler: TUM_KARE.map((k) => [...k]), eksikKoseler: [], maske: null };
    }
    if (acik / gecerli < 0.03) return null;
    // En buyuk 4-komsu parca; delikler doldurulur, acma ile ince sizintilar koparilir, sonra yine en buyuk parca
    const ilk = enBuyukParca(maske, w, h, 1);
    if (!ilk || ilk.adet < gecerli * 0.03) return null;
    const yaricap = Math.max(1, Math.round((3 * Math.max(w, h)) / 256));
    // Once kapatma: kareye dayanan yazi satirlari kagidi serit serit kesmesin; sonra ic delikler doldurulur
    const dolu = delikDoldur(acma(ilk.parca, w, h, yaricap, true), w, h);
    const son = enBuyukParca(acma(dolu, w, h, yaricap), w, h, 1);
    if (!son || son.adet < gecerli * 0.03) return null;
    // Maske: asil parca pikselleri ile acilmis bolgenin kesisimi (yazi pikselleri kagit sayilmaz)
    const parca = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (son.parca[i] && ilk.parca[i]) parca[i] = 1;
    const koseler = son.noktalar.map((j) => {
      const x = j % w;
      return [x, (j - x) / w];
    });
    // Kenardaki temas: acilmis parcanin o kenar satir/sutunundaki piksel sayisi
    const temas = (kenar) => {
      let c = 0;
      if (kenar === 'ust') for (let x = 0; x < w; x++) c += son.parca[x];
      else if (kenar === 'alt') for (let x = 0; x < w; x++) c += son.parca[(h - 1) * w + x];
      else if (kenar === 'sol') for (let y = 0; y < h; y++) c += son.parca[y * w];
      else for (let y = 0; y < h; y++) c += son.parca[y * w + w - 1];
      return c;
    };
    const tx = Math.max(3, Math.ceil(w * 0.04));
    const ty = Math.max(3, Math.ceil(h * 0.04));
    // Ucu karenin kenarina dayanan kose, yalniz o kenarla yeterli temas varsa karenin disinda sayilir
    const eksikKoseler = KOSE_ADLARI.filter((_, k) => {
      const [x, y] = koseler[k];
      return (x <= 1 && temas('sol') >= ty) || (y <= 1 && temas('ust') >= tx) ||
        (x >= w - 2 && temas('sag') >= ty) || (y >= h - 2 && temas('alt') >= tx);
    });
    // Kagit cercevenin dort kosesine de dayaniyorsa (kenarlari kirpilmis tarama) kose uyarisi verilmez
    const tamKare = eksikKoseler.length === 4;
    return {
      tamKare,
      kapsama: son.adet / gecerli,
      koseler: koseler.map(([x, y]) => [x / Math.max(1, w - 1), y / Math.max(1, h - 1)]),
      eksikKoseler: tamKare ? [] : eksikKoseler,
      maske: parca
    };
  }

  const derece = (r) => (r * 180) / Math.PI;
  const aci = (a, b) => derece(Math.atan2(b[1] - a[1], b[0] - a[0]));
  const uzunluk = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

  // Dortgenin egimi (ust ve alt kenarin ortalamasi) ve perspektif bozulmasi (karsi kenar orani)
  function geometri(koseler, w, h) {
    const p = koseler.map(([x, y]) => [x * w, y * h]);
    const egim = (aci(p[0], p[1]) + aci(p[3], p[2])) / 2;
    const oran = (a, b) => Math.min(a, b) / Math.max(1e-6, a, b);
    const yatay = oran(uzunluk(p[0], p[1]), uzunluk(p[3], p[2]));
    const dikey = oran(uzunluk(p[0], p[3]), uzunluk(p[1], p[2]));
    return { egim, perspektif: Math.min(yatay, dikey) };
  }

  // Yazi satirlarinin egimi (izdusum profili): koyu piksellerin satir histogrami en sivri oldugu aci.
  // Kenarlari gorunmeyen (taranmis, kirpilmis) sayfalarda egim uyarisi bunu kullanir.
  function metinEgimi(g, w, h, esik, { enFazla = 12, adim = 0.5 } = {}) {
    const noktalar = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = g[y * w + x];
        if (v <= 255 && v < esik) noktalar.push(x - w / 2, y - h / 2);
      }
    }
    const adet = noktalar.length / 2;
    if (adet < 40 || adet > w * h * 0.5) return null;
    const boy = Math.ceil(Math.hypot(w, h)) + 4;
    const kutu = new Float64Array(boy);
    let enIyi = -1;
    let enIyiAci = 0;
    for (let a = -enFazla; a <= enFazla + 1e-9; a += adim) {
      const r = (a * Math.PI) / 180;
      const s = Math.sin(r);
      const c = Math.cos(r);
      kutu.fill(0);
      for (let i = 0; i < noktalar.length; i += 2) {
        kutu[Math.round(noktalar[i + 1] * c - noktalar[i] * s + boy / 2)]++;
      }
      let kare = 0;
      for (let i = 0; i < boy; i++) kare += kutu[i] * kutu[i];
      if (kare > enIyi) { enIyi = kare; enIyiAci = a; }
    }
    return enIyiAci;
  }

  // Parlama: kagidin icinde renksiz, patlamis (>= 250) ve bir yerde toplanmis piksel kumesi.
  // Butunuyle beyaz cikan kagit (her yer patlamis) parlama sayilmaz.
  // Golge: kagit hucrelerinin aydinlik orani (yazi pikselleri ve parlak leke dislanir).
  function isikOlc(rgba, g, w, h, maske, esik) {
    const HUCRE = 8;
    const hw = Math.ceil(w / HUCRE);
    const hh = Math.ceil(h / HUCRE);
    const kagit = new Uint32Array(hw * hh);
    const patlak = new Uint32Array(hw * hh);
    const toplam = new Float64Array(hw * hh);
    let kagitAdet = 0;
    let patlakAdet = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (g[i] > 255) continue;
        if (maske ? !maske[i] : g[i] <= esik) continue;
        const k = Math.floor(y / HUCRE) * hw + Math.floor(x / HUCRE);
        kagit[k]++;
        kagitAdet++;
        const j = i * 4;
        const renk = Math.max(rgba[j], rgba[j + 1], rgba[j + 2]) - Math.min(rgba[j], rgba[j + 1], rgba[j + 2]);
        if (g[i] >= 250 && renk < 24) { patlak[k]++; patlakAdet++; } else toplam[k] += g[i];
      }
    }
    if (!kagitAdet) return { parlama: 0, parlamaVar: false, golge: 1 };
    const parlama = patlakAdet / kagitAdet;
    let yogun = 0;
    let enAz = Infinity;
    let enCok = 0;
    const hucreMin = HUCRE * HUCRE * 0.5;
    for (let k = 0; k < kagit.length; k++) {
      if (kagit[k] < hucreMin) continue;
      if (patlak[k] / kagit[k] >= ESIK.parlamaHucre) yogun++;
      const temiz = kagit[k] - patlak[k];
      if (temiz < hucreMin) continue;
      const ort = toplam[k] / temiz;
      if (ort < enAz) enAz = ort;
      if (ort > enCok) enCok = ort;
    }
    return {
      parlama,
      parlamaVar: parlama >= ESIK.parlamaOran && parlama < 0.6 && yogun >= 1,
      golge: enCok > 0 && Number.isFinite(enAz) ? enAz / enCok : 1
    };
  }

  // Tam analiz. goruntu: kucuk ornek (or. en uzun kenar 256 px). detay: islenecek cozunurlukte
  // (en uzun kenar 1800 px) ortadan alinmis bir parca; bulaniklik bunun uzerinde olculur.
  function analiz(goruntu, { kaynakGenislik, kaynakYukseklik, detay } = {}) {
    const w = goruntu?.genislik | 0;
    const h = goruntu?.yukseklik | 0;
    const rgba = goruntu?.veri;
    const uyarilar = [];
    const olcumler = {};
    const kw = Number(kaynakGenislik) || w;
    const kh = Number(kaynakYukseklik) || h;
    if (kw > 0 && kh > 0 && Math.min(kw, kh) < MIN_KISA_KENAR) uyarilar.push('dusuk-cozunurluk');
    if (!rgba || w < 4 || h < 4 || rgba.length < w * h * 4) return { uyarilar, olcumler, belge: null, hazir: false };
    const g = gri(rgba, w * h);
    const hist = histogram(g);
    if (!hist.toplam) return { uyarilar, olcumler, belge: null, hazir: false };
    const { alt, ust } = yuzdelikler(hist);
    let ort = 0;
    for (let i = 0; i < 256; i++) ort += i * hist.hist[i];
    olcumler.parlaklik = Math.round(ort / hist.toplam);
    olcumler.kontrast = ust - alt;
    const kontrastDusuk = ust - alt < MIN_KONTRAST_ARALIGI;
    if (kontrastDusuk) uyarilar.push('dusuk-kontrast');
    if (olcumler.parlaklik < ESIK.karanlik) uyarilar.push('karanlik');
    // Cok bulanik yazi kontrasti da dusurur: netlik, kontrast dusuk olsa da olculur
    const netlik = () => {
      const ayrinti = detay && detay.veri ? detay : goruntu;
      const { genislik: dw, yukseklik: dh } = ayrinti;
      const dg = gri(ayrinti.veri, dw * dh);
      const tumSayfa = ayrinti === detay && Math.max(dw, dh) > 2 * PARCA && Math.min(dw, dh) >= PARCA;
      const k = tumSayfa ? sayfaNetligi(dg, dw, dh) : keskinlik(dg, dw, dh);
      if (k === null) return;
      olcumler.keskinlik = k;
      if (k < (tumSayfa ? ESIK.titreme : ESIK.keskinlik)) uyarilar.push('bulanik');
      else if (k < ESIK.hafifBulaniklik) uyarilar.push('biraz-bulanik');
    };
    if (kontrastDusuk) {
      netlik();
      return { uyarilar, olcumler, belge: null, hazir: false };
    }

    const esik = otsu(hist);
    const belge = belgeBul(g, w, h, esik);
    if (belge) {
      olcumler.kapsama = Math.round(belge.kapsama * 1000) / 1000;
      if (!belge.tamKare) {
        if (belge.kapsama < ESIK.kapsama) uyarilar.push('uzak');
        if (belge.eksikKoseler.length) uyarilar.push('eksik-kose');
        else {
          const geo = geometri(belge.koseler, w, h);
          olcumler.egim = Math.round(geo.egim * 10) / 10;
          olcumler.perspektif = Math.round(geo.perspektif * 100) / 100;
          if (Math.abs(geo.egim) > ESIK.egim) uyarilar.push('egik');
          else if (geo.perspektif < ESIK.perspektif) uyarilar.push('perspektif');
        }
      } else {
        const egim = metinEgimi(g, w, h, esik);
        if (egim !== null) {
          olcumler.egim = egim;
          if (Math.abs(egim) > ESIK.egim) uyarilar.push('egik');
        }
      }
      const isik = isikOlc(rgba, g, w, h, belge.tamKare ? null : belge.maske, esik);
      olcumler.parlama = Math.round(isik.parlama * 1000) / 1000;
      olcumler.golge = Math.round(isik.golge * 100) / 100;
      if (isik.parlamaVar) uyarilar.push('parlama');
      if (isik.golge < ESIK.golge) uyarilar.push('golge');
    }
    netlik();
    const belgeCikti = belge ? { tamKare: belge.tamKare, kapsama: belge.kapsama, koseler: belge.koseler, eksikKoseler: belge.eksikKoseler } : null;
    return { uyarilar, olcumler, belge: belgeCikti, hazir: !uyarilar.length };
  }

  function degerlendir(width, height, rgba, ornek) {
    if (ornek && rgba) {
      return analiz({ genislik: ornek.genislik, yukseklik: ornek.yukseklik, veri: rgba }, { kaynakGenislik: width, kaynakYukseklik: height, detay: ornek.detay }).uyarilar;
    }
    const uyarilar = [];
    const w = Number(width);
    const h = Number(height);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && Math.min(w, h) < MIN_KISA_KENAR) {
      uyarilar.push('dusuk-cozunurluk');
    }
    if (kontrastDusukMu(rgba)) uyarilar.push('dusuk-kontrast');
    return uyarilar;
  }

  // Kullaniciya gosterilecek yonlendirmeler (canli ekran ve onizleme)
  function mesajlar(sonuc) {
    const liste = [];
    for (const kod of sonuc?.uyarilar || []) {
      if (kod === 'eksik-kose' && sonuc.belge?.eksikKoseler?.length) {
        const adlar = sonuc.belge.eksikKoseler.map((k) => KOSE_YAZI[k]);
        liste.push(adlar.length === 1 ? `Belgenin ${adlar[0]} köşesi görünmüyor.` : `Belgenin ${adlar.slice(0, -1).join(', ')} ve ${adlar[adlar.length - 1]} köşeleri görünmüyor.`);
      } else if (MESAJ[kod]) liste.push(MESAJ[kod]);
    }
    if (!liste.length && sonuc) liste.push(MESAJ.hazir);
    return liste;
  }

  // ---------- Geometri: koseler ve perspektif duzeltme (yalniz yeni piksel uretir, girdiyi degistirmez) ----------
  const TUM_KARE = Object.freeze([Object.freeze([0, 0]), Object.freeze([1, 0]), Object.freeze([1, 1]), Object.freeze([0, 1])]);

  // Koseleri 0-1 araligina sikistirir, sirayi (sol-ust, sag-ust, sag-alt, sol-alt) korur; kendini kesen ya da
  // cok kucuk dortgeni reddeder (null).
  function koseleriDuzelt(koseler) {
    if (!Array.isArray(koseler) || koseler.length !== 4) return null;
    const p = koseler.map((k) => [Math.min(1, Math.max(0, Number(k?.[0]))), Math.min(1, Math.max(0, Number(k?.[1])))]);
    if (p.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) return null;
    let isaret = 0;
    for (let i = 0; i < 4; i++) {
      const a = p[i];
      const b = p[(i + 1) % 4];
      const c = p[(i + 2) % 4];
      const cc = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(cc) < 1e-9) return null;
      const s = Math.sign(cc);
      if (isaret && s !== isaret) return null;
      isaret = s;
    }
    if (isaret < 0) return null; // saat yonunun tersi: koseler karismis
    let alan = 0;
    for (let i = 0; i < 4; i++) alan += p[i][0] * p[(i + 1) % 4][1] - p[(i + 1) % 4][0] * p[i][1];
    if (Math.abs(alan) / 2 < 0.01) return null;
    return p;
  }

  function tumKareMi(koseler) {
    return !koseler || koseler.every(([x, y], i) => Math.abs(x - TUM_KARE[i][0]) < 1e-4 && Math.abs(y - TUM_KARE[i][1]) < 1e-4);
  }

  // Ciktinin boyutu: karsi kenarlarin uzun olani (piksel), en uzun kenar sinirla
  function hedefBoyut(koseler, w, h, enBuyuk = 1800) {
    const p = koseler.map(([x, y]) => [x * w, y * h]);
    const gw = Math.max(uzunluk(p[0], p[1]), uzunluk(p[3], p[2]));
    const gh = Math.max(uzunluk(p[0], p[3]), uzunluk(p[1], p[2]));
    const o = Math.min(1, enBuyuk / Math.max(gw, gh));
    return { genislik: Math.max(1, Math.round(gw * o)), yukseklik: Math.max(1, Math.round(gh * o)) };
  }

  // Hedef dikdortgen -> kaynak dortgen homografisi (8 bilinmeyenli dogrusal sistem, Gauss-Jordan)
  function homografi(hedef, kaynak) {
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = hedef[i];
      const [u, v] = kaynak[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      b.push(v);
    }
    for (let c = 0; c < 8; c++) {
      let enIyi = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[enIyi][c])) enIyi = r;
      [A[c], A[enIyi]] = [A[enIyi], A[c]];
      [b[c], b[enIyi]] = [b[enIyi], b[c]];
      if (Math.abs(A[c][c]) < 1e-12) return null;
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        if (!f) continue;
        for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    return b.map((v, i) => v / A[i][i]);
  }

  // Perspektif duzeltme / elle kirpma: koselerin icini dikdortgene yayan YENI bir RGBA uretir.
  // Ikili dogrusal ornekleme; kaynak dizisine yazilmaz, yazi ve rakamlar yeniden boyanmaz (yalniz geometri).
  function perspektifDuzelt(kaynak, koseler, hedef) {
    const { genislik: w, yukseklik: h, veri } = kaynak;
    const k = koseleriDuzelt(koseler);
    if (!k) throw new Error('Köşeler geçerli bir dörtgen oluşturmuyor.');
    const { genislik: gw, yukseklik: gh } = hedef || hedefBoyut(k, w, h);
    const H = homografi([[0, 0], [gw, 0], [gw, gh], [0, gh]], k.map(([x, y]) => [x * w, y * h]));
    if (!H) throw new Error('Köşeler geçerli bir dörtgen oluşturmuyor.');
    const cikti = new Uint8ClampedArray(gw * gh * 4);
    for (let y = 0; y < gh; y++) {
      const yy = y + 0.5;
      for (let x = 0; x < gw; x++) {
        const xx = x + 0.5;
        const d = H[6] * xx + H[7] * yy + 1;
        const u = Math.min(w - 1, Math.max(0, (H[0] * xx + H[1] * yy + H[2]) / d - 0.5));
        const v = Math.min(h - 1, Math.max(0, (H[3] * xx + H[4] * yy + H[5]) / d - 0.5));
        const x0 = Math.floor(u);
        const y0 = Math.floor(v);
        const x1 = Math.min(w - 1, x0 + 1);
        const y1 = Math.min(h - 1, y0 + 1);
        const fx = u - x0;
        const fy = v - y0;
        const o = (y * gw + x) * 4;
        const i00 = (y0 * w + x0) * 4;
        const i10 = (y0 * w + x1) * 4;
        const i01 = (y1 * w + x0) * 4;
        const i11 = (y1 * w + x1) * 4;
        for (let c = 0; c < 4; c++) {
          const ustD = veri[i00 + c] + (veri[i10 + c] - veri[i00 + c]) * fx;
          const altD = veri[i01 + c] + (veri[i11 + c] - veri[i01 + c]) * fx;
          cikti[o + c] = ustD + (altD - ustD) * fy;
        }
      }
    }
    return { genislik: gw, yukseklik: gh, veri: cikti };
  }

  const griGoruntu = (goruntu) => gri(goruntu.veri, goruntu.genislik * goruntu.yukseklik);
  return Object.freeze({
    ESIK, MESAJ, KOSE_ADLARI, TUM_KARE,
    degerlendir, analiz, mesajlar,
    keskinlik: (goruntu) => keskinlik(griGoruntu(goruntu), goruntu.genislik, goruntu.yukseklik),
    belgeBul: (goruntu) => {
      const g = griGoruntu(goruntu);
      const b = belgeBul(g, goruntu.genislik, goruntu.yukseklik, otsu(histogram(g)));
      return b ? { tamKare: b.tamKare, kapsama: b.kapsama, koseler: b.koseler, eksikKoseler: b.eksikKoseler } : null;
    },
    metinEgimi: (goruntu) => {
      const g = griGoruntu(goruntu);
      return metinEgimi(g, goruntu.genislik, goruntu.yukseklik, otsu(histogram(g)));
    },
    koseleriDuzelt, tumKareMi, hedefBoyut, perspektifDuzelt
  });
})();
