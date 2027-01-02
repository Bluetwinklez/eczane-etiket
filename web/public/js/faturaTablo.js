// Fatura tablosu ve çoklu belge ekranı (Paket 21).
// Saf durum işlevleri (satır bölme/birleştirme, geri/ileri alma, yapıştırma, toplu düzenleme, sabit toplam,
// hata gezintisi, belge üstünde alan kutusu, kuyruk grup düzeni) testlerde require ile, tarayıcıda
// window.FaturaTablo ile kullanılır. Çoklu belge yükleme ekranı (kuyrukCiz) yalnız tarayıcıda çalışır.
/* global module, SayfaIsleri */
(function (kok) {
  // ---- Tablo durumu ----
  // Satır: { urun_adi, barkod, miktar, mf, birim, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar, psf } (giriş
  // kutularındaki metinler), _elle: { tutar, kdv_tutari } (true: elle yazılmış, otomatik hesap ezmez;
  // 'belge': belgeden okunmuş ya da kayıtlı, miktar/fiyat/iskonto değişince yeniden hesaplanır), _ds: satır bağlamı
  // (kalem kimliği, katalog bağı, parti/SKT, okuma güveni), _anahtar: ekrandaki rozet bilgisinin anahtarı.
  const ALANLAR = ['urun_adi', 'barkod', 'miktar', 'mf', 'birim', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'kdv_tutari', 'tutar', 'psf'];
  const SAYISAL = new Set(['miktar', 'mf', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'kdv_tutari', 'tutar', 'psf']);
  const OTOMATIK = ['tutar', 'kdv_tutari'];
  const GECERLI_KDV = [0, 1, 10, 20];
  const ALAN_ADI = {
    urun_adi: 'Ürün', barkod: 'Barkod', miktar: 'Miktar', mf: 'MF', birim: 'Birim', birim_fiyat: 'Birim fiyat',
    iskonto_orani: 'İskonto %', kdv_orani: 'KDV %', kdv_tutari: 'KDV', tutar: 'Tutar', psf: 'PSF'
  };

  // İkili kayan noktadaki kıl payı eksik (1,005 x 100 = 100,49999…) kuruşu aşağı yuvarlatmasın
  const y2 = (n) => Math.round(Number((n * 100).toPrecision(12))) / 100;
  const bosMu = (v) => v === null || v === undefined || String(v).trim() === '';
  const sayiAl = (v) => {
    if (bosMu(v)) return null;
    const n = Number(String(v).trim());
    return Number.isFinite(n) ? n : NaN;
  };
  const kurus = (v) => Math.round(Number(v) * 100);
  const metin = (n) => String(y2(n));
  const metinNorm = (v) => String(v || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
  const barkodNorm = (v) => String(v || '').trim().replace(/\s+/g, '');

  function bosSatir() {
    const s = { _elle: {}, _ds: {} };
    for (const a of ALANLAR) s[a] = '';
    return s;
  }
  const satirKopya = (s) => ({ ...s, _elle: { ...(s._elle || {}) }, _ds: { ...(s._ds || {}) } });
  const satirBosMu = (s) => ALANLAR.every((a) => bosMu(s[a]));

  // Yapıştırılan ya da yazılan sayı: "1.234,56", "14,10", "%10", "141,00 TL", "1,234.56" -> sayı; çözülemezse null
  function sayiCoz(ham) {
    let s = String(ham ?? '').replace(/\u00a0/g, ' ').trim().replace(/^%|%$/g, '').replace(/\s*(TL|TRY|₺)$/i, '').replace(/\s+/g, '');
    if (!s) return null;
    const virgul = s.lastIndexOf(',');
    const nokta = s.lastIndexOf('.');
    if (virgul >= 0 && nokta >= 0) {
      s = virgul > nokta ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (virgul >= 0) {
      // "1,234,567" binlik ayraçtır; tek virgül Türkçe ondalıktır ("14,10", "1,234")
      s = /^-?\d{1,3}(,\d{3}){2,}$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    } else if (nokta >= 0 && /^-?\d{1,3}(\.\d{3})+$/.test(s)) {
      s = s.replace(/\./g, '');
    }
    if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  // Tutar = miktar x birim fiyat x (1 - iskonto); KDV = tutar x oran. Elle yazılan tutar/KDV ezilmez.
  // Fiyatın içindeki iskonto (_ds.net) ikinci kez düşülmez
  function satirHesapla(satir) {
    const s = satirKopya(satir);
    const miktar = sayiAl(s.miktar);
    const fiyat = sayiAl(s.birim_fiyat);
    if (!s._elle.tutar && miktar !== null && fiyat !== null && Number.isFinite(miktar * fiyat)) {
      const isk = s._ds.net ? 0 : sayiAl(s.iskonto_orani) || 0;
      s.tutar = metin(miktar * fiyat * (1 - isk / 100));
    }
    const oran = sayiAl(s.kdv_orani);
    const tutar = sayiAl(s.tutar);
    if (!s._elle.kdv_tutari && oran !== null && tutar !== null && Number.isFinite(tutar * oran)) s.kdv_tutari = metin((tutar * oran) / 100);
    return s;
  }

  // Miktar, fiyat ya da iskonto elle değişince belgeden okunan tutar ve KDV geçersizdir; kullanıcının yazdığı tutar kalır.
  function alanDegisti(satir, alan) {
    const s = satirKopya(satir);
    if (['miktar', 'birim_fiyat', 'iskonto_orani'].includes(alan) && s._elle.tutar === 'belge') delete s._elle.tutar;
    if (['birim_fiyat', 'iskonto_orani'].includes(alan)) delete s._ds.net;
    if (['miktar', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'tutar'].includes(alan) && s._elle.kdv_tutari === 'belge') delete s._elle.kdv_tutari;
    return s;
  }

  // Başlıktaki belge iskontosu satır toplamından düşülür, KDV orantılı azalır (sunucudaki faturaKontrol ile aynı kural).
  function belgeIskontosuDus(netTl, kdvTl, iskontoTl) {
    const [net, kdv, isk] = [netTl, kdvTl, iskontoTl].map((v) => kurus(Number(v) || 0));
    if (!(isk > 0) || !(net > 0) || isk >= net) return { net: net / 100, kdv: kdv / 100, dusuldu: false };
    return { net: (net - isk) / 100, kdv: Math.round((kdv * (net - isk)) / net) / 100, dusuldu: true };
  }

  // Satırlardan fatura toplamları. Satırlarda zaten indirilmiş iskonto başlıkta da toplam olarak yazıyorsa ikinci kez düşülmez.
  function satirToplamlari(satirlar, iskonto) {
    let net = 0;
    let kdv = 0;
    let satirIskontosu = 0;
    for (const s of satirlar) {
      const tutar = kurus(Number(s.tutar) || 0);
      net += tutar;
      kdv += kurus(Number(s.kdv_tutari) || 0);
      const brut = Number(s.miktar) * Number(s.birim_fiyat);
      const isk = Number(s.iskonto_orani);
      if (s._ds?.net && isk > 0 && isk < 100) satirIskontosu += Math.round((tutar * isk) / (100 - isk));
      else if (isk > 0 && Number.isFinite(brut)) satirIskontosu += Math.max(0, kurus(brut) - tutar);
    }
    const basliktaki = kurus(Number(sayiAl(iskonto)) || 0);
    const satirdaVar = satirIskontosu > 0 && Math.abs(basliktaki - satirIskontosu) <= 100;
    return belgeIskontosuDus(net / 100, kdv / 100, satirdaVar ? 0 : basliktaki / 100);
  }

  // Satırı ikiye böler: miktar ve MF tam sayı olarak paylaşılır, tutar ve KDV miktar oranında kuruşa bölünür;
  // iki satırın toplamı ilk satırın toplamına kuruşu kuruşuna eşittir.
  function bol(satirlar, i) {
    const s = satirlar[i];
    if (!s) return { satirlar, odak: i };
    const paylas = (val, tam) => {
      if (bosMu(val)) return ['', ''];
      const n = Number(val);
      if (!Number.isFinite(n) || n <= 0) return [String(val), ''];
      if (tam && Number.isInteger(n) && n >= 1) {
        const a = Math.ceil(n / 2);
        return [String(a), String(n - a)];
      }
      const a = Math.round(kurus(n) / 2);
      return [String(a / 100), String((kurus(n) - a) / 100)];
    };
    const [m1, m2] = paylas(s.miktar, true);
    const [mf1, mf2] = paylas(s.mf, true);
    const oran = Number(s.miktar) > 0 && Number(m1) > 0 ? Number(m1) / Number(s.miktar) : 0.5;
    const orantila = (val) => {
      if (bosMu(val)) return ['', ''];
      const n = Number(val);
      if (!Number.isFinite(n)) return [String(val), ''];
      const a = Math.round(kurus(n) * oran);
      return [String(a / 100), String((kurus(n) - a) / 100)];
    };
    const [t1, t2] = orantila(s.tutar);
    const [k1, k2] = orantila(s.kdv_tutari);
    const ust = satirKopya(s);
    Object.assign(ust, { miktar: m1, mf: mf1, tutar: t1, kdv_tutari: k1 });
    ust._elle = { ...ust._elle, tutar: t1 !== '' || Boolean(s._elle?.tutar), kdv_tutari: k1 !== '' || Boolean(s._elle?.kdv_tutari) };
    const alt = satirKopya(s);
    Object.assign(alt, { miktar: m2, mf: mf2, tutar: t2, kdv_tutari: k2 });
    alt._elle = { tutar: t2 !== '', kdv_tutari: k2 !== '' };
    // Yeni satır kayıtlı kalemin kimliğini taşımaz; katalog bağı, parti/SKT ve güven aynen geçer
    delete alt._ds.kalemId;
    delete alt._anahtar;
    const yeni = [...satirlar];
    yeni.splice(i, 1, ust, alt);
    return { satirlar: yeni, odak: i + 1 };
  }

  const sayilarUyumlu = (a, b, bosSifir = false) => {
    const x = a === null && bosSifir ? 0 : a;
    const y = b === null && bosSifir ? 0 : b;
    if (x === null && y === null) return true;
    if (x === null || y === null) return false;
    return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= 1e-6;
  };
  // Farklı ürünler, fiyatlar, iskontolar, KDV oranları ya da partiler birleştirilmez
  function birlestirmeEngeli(ust, alt) {
    const ustId = Number(ust._ds?.ilac) || null;
    const altId = Number(alt._ds?.ilac) || null;
    const ustBarkod = barkodNorm(ust.barkod);
    const altBarkod = barkodNorm(alt.barkod);
    const ustAd = metinNorm(ust.urun_adi);
    const altAd = metinNorm(alt.urun_adi);
    if (ustId && altId && ustId !== altId) return 'Farklı ürünler birleştirilemez (katalog ürünü farklı).';
    if (ustBarkod && altBarkod && ustBarkod !== altBarkod) return 'Farklı ürünler birleştirilemez (barkod farklı).';
    const ayniId = Boolean(ustId && altId && ustId === altId);
    const ayniBarkod = Boolean(ustBarkod && altBarkod && ustBarkod === altBarkod);
    const ayniAd = Boolean(ustAd && altAd && ustAd === altAd);
    if (ustAd && altAd && ustAd !== altAd && !ayniId) return 'Farklı ürünler birleştirilemez (ürün adı farklı).';
    if (!ayniId && !ayniBarkod && !ayniAd) return 'Farklı veya eksik ürün bilgisi olan satırlar birleştirilemez.';
    const farklar = [];
    if (metinNorm(ust.birim) !== metinNorm(alt.birim)) farklar.push('birim');
    if (!sayilarUyumlu(sayiAl(ust.birim_fiyat), sayiAl(alt.birim_fiyat))) farklar.push('birim fiyat');
    if (!sayilarUyumlu(sayiAl(ust.iskonto_orani), sayiAl(alt.iskonto_orani), true)) farklar.push('iskonto');
    if (!sayilarUyumlu(sayiAl(ust.kdv_orani), sayiAl(alt.kdv_orani))) farklar.push('KDV oranı');
    if (metinNorm(ust._ds?.parti) !== metinNorm(alt._ds?.parti) || String(ust._ds?.skt || '').trim() !== String(alt._ds?.skt || '').trim()) farklar.push('parti/SKT');
    return farklar.length ? `Satırlar birleştirilemez: ${farklar.join(', ')} farklı.` : null;
  }

  // i. satırı üstündeki satıra (ya da verilen ust indeksine) katar: miktar, MF, tutar ve KDV toplanır
  function birlestir(satirlar, i, ust = i - 1) {
    if (ust < 0 || !satirlar[ust] || !satirlar[i]) return { hata: 'Birleştirilecek üst satır yok' };
    const engel = birlestirmeEngeli(satirlar[ust], satirlar[i]);
    if (engel) return { hata: engel };
    const u = satirKopya(satirlar[ust]);
    const a = satirlar[i];
    if (!u._ds.ilac && a._ds?.ilac) u._ds.ilac = a._ds.ilac;
    if (!u._ds.bagli && a._ds?.bagli) u._ds.bagli = a._ds.bagli;
    if (bosMu(u.barkod) && !bosMu(a.barkod)) u.barkod = a.barkod;
    if (bosMu(u.urun_adi) && !bosMu(a.urun_adi)) u.urun_adi = a.urun_adi;
    for (const alan of ['miktar', 'mf', 'tutar', 'kdv_tutari']) {
      if (bosMu(u[alan]) && bosMu(a[alan])) continue;
      u[alan] = String((kurus(Number(u[alan]) || 0) + kurus(Number(a[alan]) || 0)) / 100);
      if (OTOMATIK.includes(alan)) u._elle[alan] = true;
    }
    const yeni = [...satirlar];
    yeni[ust] = u;
    yeni.splice(i, 1);
    return { satirlar: yeni, odak: ust };
  }

  function satirSil(satirlar, i) {
    const yeni = [...satirlar];
    yeni.splice(i, 1);
    return { satirlar: yeni, odak: Math.min(i, yeni.length - 1) };
  }

  // ---- Geri / ileri alma ----
  // Her kayıt tablonun ve başlık alanlarının bir görüntüsüdür; sınır aşılınca en eskisi düşer (bellek sınırlı kalır).
  function gecmisOlustur(ilk, sinir = 60) {
    const kopya = (d) => JSON.parse(JSON.stringify(d));
    let yigin = [kopya(ilk)];
    let konum = 0;
    return {
      kaydet(durum) {
        if (JSON.stringify(durum) === JSON.stringify(yigin[konum])) return false;
        yigin = yigin.slice(0, konum + 1);
        yigin.push(kopya(durum));
        if (yigin.length > sinir) yigin.shift();
        konum = yigin.length - 1;
        return true;
      },
      geriAl() {
        if (konum === 0) return null;
        konum -= 1;
        return kopya(yigin[konum]);
      },
      ileriAl() {
        if (konum >= yigin.length - 1) return null;
        konum += 1;
        return kopya(yigin[konum]);
      },
      simdiki: () => kopya(yigin[konum]),
      geriVar: () => konum > 0,
      ileriVar: () => konum < yigin.length - 1,
      boyut: () => yigin.length
    };
  }

  // ---- Kopyala / yapıştır ve toplu düzenleme ----
  // Tablolama programından kopyalanan bölge: satırlar yeni satırla, hücreler sekmeyle ayrılır
  function yapistirmaCoz(ham) {
    const satirlar = String(ham ?? '').replace(/\r\n?/g, '\n').split('\n');
    while (satirlar.length && satirlar[satirlar.length - 1] === '') satirlar.pop();
    return satirlar.map((s) => s.split('\t'));
  }
  const cokHucreliMi = (ham) => /[\t\n]/.test(String(ham ?? '').replace(/\r?\n$/, ''));

  function hucreDegeri(alan, ham) {
    const v = String(ham ?? '').trim();
    if (!SAYISAL.has(alan)) return { deger: alan === 'barkod' ? barkodNorm(v) : v.replace(/\s+/g, ' ') };
    if (v === '') return { deger: '' };
    const n = sayiCoz(v);
    return n === null ? { hata: true } : { deger: String(n) };
  }

  // Seçili hücreden başlayarak bölgeyi yazar; tablo bitince yeni satır açılır, son sütundan taşan ve sayıya
  // çevrilemeyen hücreler atlanır (sayısı döner, sessizce sıfır yazılmaz).
  function yapistir(satirlar, { satir, alan }, tablo) {
    const bas = ALANLAR.indexOf(alan);
    const yeni = satirlar.map(satirKopya);
    let degisen = 0;
    let atlanan = 0;
    let eklenen = 0;
    if (bas < 0 || satir < 0) return { satirlar: yeni, degisen, atlanan: tablo.flat().length, eklenen };
    const dokunulan = new Set();
    tablo.forEach((hucreler, r) => {
      const hedef = satir + r;
      while (hedef >= yeni.length) {
        yeni.push(bosSatir());
        eklenen += 1;
      }
      hucreler.forEach((ham, c) => {
        const a = ALANLAR[bas + c];
        if (!a) {
          if (String(ham).trim()) atlanan += 1;
          return;
        }
        const h = hucreDegeri(a, ham);
        if (h.hata) {
          atlanan += 1;
          return;
        }
        if (yeni[hedef][a] !== h.deger) yeni[hedef] = alanDegisti(yeni[hedef], a);
        yeni[hedef][a] = h.deger;
        if (OTOMATIK.includes(a)) yeni[hedef]._elle[a] = h.deger !== '';
        if (a === 'urun_adi' || a === 'barkod') delete yeni[hedef]._ds.ilac;
        degisen += 1;
        dokunulan.add(hedef);
      });
    });
    for (const i of dokunulan) yeni[i] = satirHesapla(yeni[i]);
    return { satirlar: yeni, degisen, atlanan, eklenen };
  }

  // Seçili satırlar sekmeyle ayrılmış metin olur; ondalık virgülle yazılır (yapıştırınca aynı değer döner)
  function kopyalaMetni(satirlar, indeksler) {
    return indeksler.filter((i) => satirlar[i]).map((i) => ALANLAR.map((a) => {
      const v = String(satirlar[i][a] ?? '').replace(/[\t\r\n]+/g, ' ');
      return SAYISAL.has(a) ? v.replace('.', ',') : v;
    }).join('\t')).join('\n');
  }

  // Seçili satırların bir sütununa aynı değer yazılır (ör. KDV oranı, birim, iskonto)
  function topluDuzenle(satirlar, indeksler, alan, ham) {
    if (!ALANLAR.includes(alan)) return { hata: 'Sütun seçin' };
    const h = hucreDegeri(alan, ham);
    if (h.hata) return { hata: `${ALAN_ADI[alan]} için geçerli bir sayı yazın` };
    const secili = new Set(indeksler.filter((i) => satirlar[i]));
    if (!secili.size) return { hata: 'Önce satır seçin' };
    const yeni = satirlar.map((s, i) => {
      if (!secili.has(i)) return s;
      const k = s[alan] === h.deger ? satirKopya(s) : alanDegisti(s, alan);
      k[alan] = h.deger;
      if (OTOMATIK.includes(alan)) k._elle[alan] = h.deger !== '';
      if (alan === 'urun_adi' || alan === 'barkod') delete k._ds.ilac;
      return satirHesapla(k);
    });
    return { satirlar: yeni, degisen: secili.size };
  }

  // ---- Sabit toplam alanı ----
  // Faturada yazan toplam boşsa fark hesaplanmaz (eksik değer sıfır sayılmaz).
  function ozet(satirlar, faturaToplami, ekKontrol = 0, iskonto = null) {
    let net = 0;
    let kdv = 0;
    let adet = 0;
    let mf = 0;
    let urun = 0;
    let eslesmeyen = 0;
    let haric = 0;
    for (const s of satirlar) {
      // Miktarı da birim fiyatı da olmayan satır (ör. OCR'ın kalem sandığı özet satırı) hesaplanan toplama katılmaz
      if (hesabaKatilmaz(s)) haric += 1;
      else {
        net += kurus(Number(s.tutar) || 0);
        kdv += kurus(Number(s.kdv_tutari) || 0);
      }
      adet += kurus(Number(s.miktar) || 0);
      mf += kurus(Number(s.mf) || 0);
      if (!bosMu(s.urun_adi)) {
        urun += 1;
        if (!s._ds?.ilac && !s._ds?.bagli) eslesmeyen += 1;
      }
    }
    const faturada = sayiAl(faturaToplami);
    const yazan = faturada === null || Number.isNaN(faturada) ? null : faturada;
    const hata = hatalar(satirlar);
    // Belge iskontosu satırlarda düşülmüş de olabilir, yalnız başlıkta da: yazan toplama yakın olan kullanılır
    const indirimli = belgeIskontosuDus(net / 100, kdv / 100, sayiAl(iskonto));
    if (yazan !== null && indirimli.dusuldu) {
      const uzaklik = (n, k) => Math.abs(kurus(yazan) - (n + k));
      const [n, k] = [kurus(indirimli.net), kurus(indirimli.kdv)];
      if (uzaklik(n, k) < uzaklik(net, kdv)) [net, kdv] = [n, k];
    }
    return {
      net: net / 100, kdv: kdv / 100, hesaplanan: (net + kdv) / 100, faturada: yazan,
      fark: yazan === null ? null : (kurus(yazan) - (net + kdv)) / 100,
      adet: adet / 100, mf: mf / 100, urun, eslesmeyen, haric,
      kontrol: hata.length + (Number(ekKontrol) || 0), kritik: hata.filter((h) => h.seviye === 'kritik').length
    };
  }

  // Tutarı olan ama miktarı ve birim fiyatı boş satır: toplamı doğrulanamaz
  function hesabaKatilmaz(s) {
    if (satirBosMu(s)) return false;
    const tutar = sayiAl(s.tutar);
    return tutar !== null && !Number.isNaN(tutar) && sayiAl(s.miktar) === null && sayiAl(s.birim_fiyat) === null;
  }

  // ---- Hatalı alanlar ve hata gezintisi ----
  function gtinGecerli(b) {
    if (!/^\d+$/.test(b) || ![8, 12, 13, 14].includes(b.length)) return null;
    const govde = b.slice(0, -1);
    let t = 0;
    for (let i = 0; i < govde.length; i++) t += Number(govde[govde.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
    return (10 - (t % 10)) % 10 === Number(b[b.length - 1]);
  }
  // Satır bazında denetim; sıralama satır, sonra sütun sırasıdır. seviye: kritik | uyari
  function hatalar(satirlar) {
    const liste = [];
    satirlar.forEach((s, satir) => {
      if (satirBosMu(s)) return;
      const ekle = (alan, seviye, mesaj) => liste.push({ satir, alan, seviye, mesaj });
      if (bosMu(s.urun_adi)) ekle('urun_adi', 'kritik', 'Ürün adı eksik; adı olmayan satır kaydedilmez');
      else if (s._ds?.guven === 'dusuk') ekle('urun_adi', 'uyari', 'Okuma güveni düşük; satırı belgeyle karşılaştırın');
      const b = barkodNorm(s.barkod);
      if (b && gtinGecerli(b) === false) ekle('barkod', 'uyari', 'Barkodun kontrol hanesi tutmuyor');
      const miktar = sayiAl(s.miktar);
      if (miktar === null) ekle('miktar', 'uyari', 'Miktar eksik');
      else if (Number.isNaN(miktar)) ekle('miktar', 'kritik', 'Miktar sayı değil');
      else if (miktar < 0) ekle('miktar', 'kritik', 'Negatif miktar');
      const mf = sayiAl(s.mf);
      if (mf !== null && (Number.isNaN(mf) || mf < 0)) ekle('mf', 'kritik', 'MF geçersiz');
      const fiyat = sayiAl(s.birim_fiyat);
      if (fiyat === null) ekle('birim_fiyat', 'uyari', 'Birim fiyat eksik');
      else if (Number.isNaN(fiyat) || fiyat < 0) ekle('birim_fiyat', 'kritik', 'Birim fiyat geçersiz');
      const isk = sayiAl(s.iskonto_orani);
      if (isk !== null && (Number.isNaN(isk) || isk < 0 || isk > 100)) ekle('iskonto_orani', 'kritik', 'İskonto oranı 0 ile 100 arasında olmalı');
      const oran = sayiAl(s.kdv_orani);
      if (oran !== null && !GECERLI_KDV.includes(oran)) ekle('kdv_orani', 'uyari', 'Olağan dışı KDV oranı');
      const tutar = sayiAl(s.tutar);
      if (hesabaKatilmaz(s)) ekle('tutar', 'kritik', 'Miktar ve birim fiyat yok; bu satır hesaplanan toplama katılmadı');
      else if (tutar === null) ekle('tutar', 'uyari', 'Tutar eksik');
      else if (Number.isNaN(tutar)) ekle('tutar', 'kritik', 'Tutar sayı değil');
      else if (miktar !== null && fiyat !== null && !Number.isNaN(miktar) && !Number.isNaN(fiyat) && (isk === null || !Number.isNaN(isk))) {
        const beklenen = kurus(miktar * fiyat * (1 - (isk || 0) / 100));
        if (Math.abs(beklenen - kurus(tutar)) > 1) ekle('tutar', 'kritik', `Satır tutarı miktar × fiyattan ${((kurus(tutar) - beklenen) / 100).toFixed(2)} farklı`);
      }
      const kdv = sayiAl(s.kdv_tutari);
      if (kdv !== null && Number.isNaN(kdv)) ekle('kdv_tutari', 'kritik', 'KDV tutarı sayı değil');
      else if (kdv !== null && oran !== null && tutar !== null && !Number.isNaN(tutar) && Math.abs(kurus((tutar * oran) / 100) - kurus(kdv)) > 5) {
        ekle('kdv_tutari', 'uyari', 'KDV tutarı orana göre tutmuyor');
      }
    });
    return liste.sort((x, y) => x.satir - y.satir || ALANLAR.indexOf(x.alan) - ALANLAR.indexOf(y.alan));
  }
  // Bulunulan hücreden sonraki hata; sonda başa döner
  function sonrakiHata(liste, konum, geri = false) {
    if (!liste.length) return null;
    const anahtar = (h) => h.satir * 100 + ALANLAR.indexOf(h.alan);
    if (!konum) return geri ? liste[liste.length - 1] : liste[0];
    const simdi = anahtar(konum);
    if (geri) return [...liste].reverse().find((h) => anahtar(h) < simdi) || liste[liste.length - 1];
    return liste.find((h) => anahtar(h) > simdi) || liste[0];
  }

  // ---- Belge üstünde alan kutusu ----
  // Kaynak konumu satır düzeyindedir. Yerel OCR: hazırlanan sayfa pikseli (en çok 2200 piksele küçültülmüş görsel);
  // PDF metin katmanı: PDF sayfa birimi (üstten). Dönüş: görsel boyutuna göre yüzde kutu; hesaplanamazsa null.
  function konumKutusu({ konum, yol, gorsel, pdfSayfa = null }) {
    if (!konum || !gorsel || !(gorsel.genislik > 0) || !(gorsel.yukseklik > 0)) return null;
    const { x, y, genislik, yukseklik } = konum;
    if (![x, y, genislik, yukseklik].every(Number.isFinite)) return null;
    let w;
    let h;
    if (yol === 'pdf_metin') {
      if (!pdfSayfa || !(pdfSayfa.genislik > 0) || !(pdfSayfa.yukseklik > 0)) return null;
      w = pdfSayfa.genislik;
      h = pdfSayfa.yukseklik;
    } else if (yol === 'ocr') {
      const oran = Math.min(1, 2200 / Math.max(gorsel.genislik, gorsel.yukseklik, 1));
      w = Math.max(1, Math.round(gorsel.genislik * oran));
      h = Math.max(1, Math.round(gorsel.yukseklik * oran));
    } else return null;
    const sinirla = (v) => Math.max(0, Math.min(100, v));
    const sol = sinirla((x / w) * 100);
    const ust = sinirla((y / h) * 100);
    const en = sinirla(((x + genislik) / w) * 100) - sol;
    const boy = sinirla(((y + yukseklik) / h) * 100) - ust;
    if (en <= 0 || boy <= 0) return null;
    const yuvarla = (v) => Math.round(v * 100) / 100;
    return { sol: yuvarla(sol), ust: yuvarla(ust), en: yuvarla(en), boy: yuvarla(boy) };
  }
  // Hücrenin kaynağı: kalem alanında aynı satırın konumlu herhangi bir kaynağı da kullanılır (konum satır düzeyinde)
  function kaynakBul(guncel, { kalemSira = null, alan }) {
    if (!guncel) return null;
    if (kalemSira === null || kalemSira === undefined) return guncel.baslik?.[alan] || null;
    const satir = guncel.kalemler?.[kalemSira];
    if (!satir) return null;
    if (satir[alan]) {
      const k = satir[alan];
      if (k.konum) return k;
      const komsu = Object.values(satir).find((x) => x && x.konum && x.sayfa);
      return komsu ? { ...k, konum: komsu.konum, sayfa: komsu.sayfa, yol: k.yol || komsu.yol, ozgun_belge_id: k.ozgun_belge_id ?? komsu.ozgun_belge_id, komsu: true } : k;
    }
    const komsu = Object.values(satir).find((x) => x && x.konum && x.sayfa);
    return komsu ? { ...komsu, alan, komsu: true } : null;
  }
  const YOL_ADI = { xml: 'e-Fatura XML', pdf_metin: 'PDF metin katmanı', qr: 'Karekod', ocr: 'Yerel OCR', yapay_zeka: 'Yapay zekâ', elle: 'Elle giriş' };

  // ---- Çoklu belge kuyruğu: ilerleme ve grup düzeni ----
  const BELGE_DURUMU = {
    bekliyor: ['Sırada', 'muted'], isleniyor: ['İşleniyor', 'muted'], okundu: ['Okundu', 'ok'], hata: ['Hata', 'danger'],
    yeniden_tara: ['Yeniden taranmalı', 'warn'], tekrar: ['Daha önce yüklenmiş', 'warn'], taslak: ['Taslak açıldı', 'ok'], cikarildi: ['Çıkarıldı', 'muted']
  };
  const SONUCLANAN = new Set(['okundu', 'hata', 'yeniden_tara', 'tekrar', 'taslak', 'cikarildi']);
  // Gerçek durumdan ilerleme (tahmini yüzde yok): sonuçlanan belge / seçilen belge
  function ilerleme(durum) {
    const o = durum?.ozet || {};
    const secilen = o.secilen || 0;
    const biten = (durum?.belgeler || []).filter((b) => SONUCLANAN.has(b.durum)).length;
    const satirlar = [
      ['secilen', `${secilen} belge seçildi`, secilen, true],
      ['okundu', `${o.okundu || 0} belge okundu`, o.okundu || 0, true],
      ['kontrol_bekliyor', `${o.kontrol_bekliyor || 0} belge kontrol bekliyor`, o.kontrol_bekliyor || 0],
      ['isleniyor', `${o.isleniyor || 0} belge işleniyor`, o.isleniyor || 0],
      ['eksik', `${(durum?.eksik_siralar || []).length} belge henüz alınmadı`, (durum?.eksik_siralar || []).length],
      ['yeniden_taranmali', `${o.yeniden_taranmali || 0} belge yeniden taranmalı`, o.yeniden_taranmali || 0],
      ['hata', `${o.hata || 0} belgede hata`, o.hata || 0],
      ['tekrar', `${o.tekrar || 0} belge daha önce yüklenmiş`, o.tekrar || 0],
      ['cikarildi', `${o.cikarildi || 0} belge dışarıda bırakıldı`, o.cikarildi || 0],
      ['taslak', `${o.taslak || 0} taslak fatura açıldı`, o.taslak || 0, true]
    ].filter((s) => s[3] || s[2] > 0).map(([kod, yazi, sayi]) => ({ kod, yazi, sayi }));
    return { secilen, biten, satirlar, bitti: secilen > 0 && biten >= secilen };
  }

  const benzerFaturalar = (gerekceler) => [...new Set((gerekceler || []).filter((g) => /^Benzer fatura:/.test(g))
    .flatMap((g) => [...g.matchAll(/#(\d+)/g)].map((m) => Number(m[1]))))];

  // Önizlemede düzenlenebilen belgeler: okunmuş, henüz onaylanmış bir gruba girmemiş belgeler
  function duzenKur(durum) {
    if (!durum || durum.is?.durum !== 'acik') return null;
    const acik = (durum.gruplar || []).filter((g) => g.durum === 'oneri' || g.durum === 'kontrol');
    const acikId = new Set(acik.map((g) => g.id));
    const okunmus = (durum.belgeler || []).filter((b) => b.durum === 'okundu' && (!b.grup_id || acikId.has(b.grup_id)));
    if (!okunmus.length) return null;
    const uygun = new Set(okunmus.map((b) => b.id));
    const gruplar = acik.map((g) => ({
      kaynak: g.id, belgeler: g.belgeler.filter((id) => uygun.has(id)), kontrol: Boolean(g.kontrol_gerekli), gerekceler: g.gerekceler || [],
      hata: g.hata || null, benzerler: benzerFaturalar(g.gerekceler), ayri_belge: false, iliskili_fatura_id: null
    })).filter((g) => g.belgeler.length);
    const gruplu = new Set(gruplar.flatMap((g) => g.belgeler));
    for (const b of okunmus.filter((x) => !gruplu.has(x.id)).sort((x, y) => x.sira - y.sira)) {
      gruplar.push({ kaynak: null, belgeler: [b.id], kontrol: true, gerekceler: [`Belge ${b.sira} henüz bir faturaya konmadı`], hata: null, benzerler: [], ayri_belge: false, iliskili_fatura_id: null });
    }
    return { gruplar, disarida: [] };
  }
  const yeniGrup = (belgeler) => ({ kaynak: null, belgeler, kontrol: false, gerekceler: [], hata: null, benzerler: [], ayri_belge: false, iliskili_fatura_id: null });
  const duzenKopya = (d) => ({ gruplar: d.gruplar.map((g) => ({ ...g, belgeler: [...g.belgeler] })), disarida: [...d.disarida] });

  // Sayfayı başka faturaya, yeni faturaya ya da dışarıya taşır. hedef: grup indeksi | 'yeni' | 'disarida'.
  // konum: hedef gruptaki sıra (yoksa sona). Boşalan grup düşer.
  function sayfaTasi(duzen, belgeId, hedef, konum = null) {
    const d = duzenKopya(duzen);
    const hedefGrup = typeof hedef === 'number' ? d.gruplar[hedef] : null;
    if (typeof hedef === 'number' && !hedefGrup) return duzen;
    const kaynakGrup = d.gruplar.find((g) => g.belgeler.includes(belgeId));
    let eskiKonum = -1;
    if (kaynakGrup) {
      eskiKonum = kaynakGrup.belgeler.indexOf(belgeId);
      kaynakGrup.belgeler.splice(eskiKonum, 1);
    } else if (d.disarida.includes(belgeId)) d.disarida = d.disarida.filter((x) => x !== belgeId);
    else return duzen;
    if (hedef === 'disarida') d.disarida.push(belgeId);
    else if (hedef === 'yeni') d.gruplar.push(yeniGrup([belgeId]));
    else {
      let k = konum === null || konum === undefined ? hedefGrup.belgeler.length : konum;
      if (kaynakGrup === hedefGrup && eskiKonum >= 0 && eskiKonum < k) k -= 1;
      hedefGrup.belgeler.splice(Math.max(0, Math.min(k, hedefGrup.belgeler.length)), 0, belgeId);
    }
    d.gruplar = d.gruplar.filter((g) => g.belgeler.length);
    return d;
  }
  function sayfaKaydir(duzen, belgeId, yon) {
    const gi = duzen.gruplar.findIndex((g) => g.belgeler.includes(belgeId));
    if (gi < 0) return duzen;
    const i = duzen.gruplar[gi].belgeler.indexOf(belgeId);
    const j = i + yon;
    if (j < 0 || j >= duzen.gruplar[gi].belgeler.length) return duzen;
    const d = duzenKopya(duzen);
    const b = d.gruplar[gi].belgeler;
    [b[i], b[j]] = [b[j], b[i]];
    return d;
  }
  // Belge ve ardından gelen sayfalar yeni bir faturaya ayrılır
  function grupAyir(duzen, belgeId) {
    const gi = duzen.gruplar.findIndex((g) => g.belgeler.includes(belgeId));
    if (gi < 0) return duzen;
    const i = duzen.gruplar[gi].belgeler.indexOf(belgeId);
    if (i <= 0) return duzen;
    const d = duzenKopya(duzen);
    const ayrilan = d.gruplar[gi].belgeler.splice(i);
    d.gruplar.splice(gi + 1, 0, yeniGrup(ayrilan));
    return d;
  }
  // i. faturaya sonraki faturanın sayfaları eklenir
  function grupBirlestir(duzen, i) {
    if (!duzen.gruplar[i] || !duzen.gruplar[i + 1]) return duzen;
    const d = duzenKopya(duzen);
    const [sonraki] = d.gruplar.splice(i + 1, 1);
    d.gruplar[i].belgeler.push(...sonraki.belgeler);
    d.gruplar[i].benzerler = [...new Set([...d.gruplar[i].benzerler, ...sonraki.benzerler])];
    return d;
  }
  // POST /kuyruk/:id/grupla gövdesi: her belge ya bir gruptadır ya da açıkça dışarıda
  function gruplaGovdesi(duzen) {
    return {
      gruplar: duzen.gruplar.map((g) => ({
        belgeler: [...g.belgeler],
        ...(g.ayri_belge ? { ayri_belge: true } : {}),
        ...(g.iliskili_fatura_id ? { iliskili_fatura_id: g.iliskili_fatura_id } : {})
      })),
      disarida: [...duzen.disarida]
    };
  }
  // Öneri olduğu gibi onaylanabilir mi: kontrol gerektiren ya da gruba girmemiş belge yoksa
  function oneriOnaylanabilir(durum) {
    const d = duzenKur(durum);
    return Boolean(d && d.gruplar.length && d.gruplar.every((g) => g.kaynak && !g.kontrol));
  }

  const FaturaTablo = {
    ALANLAR, ALAN_ADI, OTOMATIK, YOL_ADI, BELGE_DURUMU,
    sayiCoz, bosSatir, satirHesapla, alanDegisti, bol, birlestir, birlestirmeEngeli, satirSil, gecmisOlustur,
    yapistirmaCoz, cokHucreliMi, yapistir, kopyalaMetni, topluDuzenle, satirToplamlari, ozet, hatalar, sonrakiHata, gtinGecerli,
    konumKutusu, kaynakBul, ilerleme, duzenKur, sayfaTasi, sayfaKaydir, grupAyir, grupBirlestir, gruplaGovdesi, oneriOnaylanabilir
  };

  // ======================================================================================
  // ---- Çoklu belge yükleme ekranı (yalnız tarayıcı) ----
  // Kip yükleme başında seçilir; belgeler sırayla tek tek gönderilir (bağlantı kesilirse yalnız gönderilemeyen
  // sıra yeniden gönderilir). İlerleme sunucudaki gerçek durumdan gelir. Okunan belgelerin faturalara dağılımı
  // önizlemede sürükleyerek ya da düğmelerle düzenlenir ve kullanıcı onayıyla taslak açılır.
  const UZANTI_DESENI = /\.(pdf|jpe?g|png|webp)$/i;
  const TUR_DESENI = /^(application\/pdf|image\/(jpeg|png|webp))$/;
  const EN_FAZLA_BELGE = 60;
  const BELGE_SINIRI = 10 * 1024 * 1024;
  const KIP_ADI = { ayri: 'Her dosya ayrı fatura', sayfalar: 'Dosyalar aynı faturanın sayfaları', otomatik: 'Otomatik grupla (belirsizlerde önizleme)' };
  // Aktif iş tarayıcı belleğinde: seçilen dosyalar (önizleme ve yeniden gönderim için) ve gönderim durumu
  let aktif = null;

  function el(etiket, nitelik = {}, ...cocuklar) {
    const e = document.createElement(etiket);
    for (const [k, v] of Object.entries(nitelik)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'metin') e.textContent = v;
      else if (k === 'sinif') e.className = v;
      else if (k === 'veri') Object.assign(e.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of cocuklar.flat()) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : String(c));
    return e;
  }
  const rozet = (durum) => {
    const [ad, sinif] = BELGE_DURUMU[durum] || [durum, 'muted'];
    return el('span', { sinif: `badge ${sinif}`, metin: ad });
  };
  const boyutYazisi = (n) => (n >= 1048576 ? `${(n / 1048576).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  async function hamIstek(url, secenek) {
    let res;
    try {
      res = await fetch(url, { credentials: 'same-origin', ...secenek });
    } catch {
      throw Object.assign(new Error('Sunucuya ulaşılamıyor; bağlantıyı kontrol edin'), { ag: true });
    }
    const veri = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(veri?.error || 'İşlem tamamlanamadı'), { status: res.status, data: veri });
    return veri;
  }

  function isiTemizle() {
    if (aktif) for (const u of aktif.adresler.values()) URL.revokeObjectURL(u);
    aktif = null;
  }
  function yeniIs(isId, dosyalar) {
    isiTemizle();
    aktif = { isId, dosyalar: new Map(dosyalar.map((d, i) => [i + 1, d])), gonderim: new Map(), adresler: new Map(), durum: null, duzen: null, duzenImza: '', gonderiliyor: false, ciz: null };
    return aktif;
  }
  function onizlemeAdresi(sira) {
    if (!aktif) return null;
    const d = aktif.dosyalar.get(sira);
    if (!d || !/^image\//.test(d.type)) return null;
    if (!aktif.adresler.has(sira)) aktif.adresler.set(sira, URL.createObjectURL(d));
    return aktif.adresler.get(sira);
  }

  async function belgeGonder(is, sira) {
    const d = is.dosyalar.get(sira);
    if (!d) return;
    is.gonderim.set(sira, { durum: 'gonderiliyor' });
    is.ciz?.();
    try {
      await hamIstek(`/api/faturalar/kuyruk/${is.isId}/belge?sira=${sira}&ad=${encodeURIComponent(d.name.slice(0, 120))}`, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: d
      });
      is.gonderim.set(sira, { durum: 'gonderildi' });
    } catch (err) {
      is.gonderim.set(sira, { durum: 'hata', hata: err.message });
    }
  }
  async function gonderimiSurdur(is, siralar) {
    if (is.gonderiliyor) return;
    is.gonderiliyor = true;
    try {
      for (const sira of siralar) {
        if (aktif !== is) return;
        await belgeGonder(is, sira);
      }
    } finally {
      is.gonderiliyor = false;
      if (aktif === is) {
        await durumuYenile(is).catch(() => {});
        is.ciz?.();
      }
    }
  }
  async function durumuYenile(is) {
    const d = await Api.get(`/api/faturalar/kuyruk/${is.isId}`);
    if (aktif !== is) return null;
    is.durum = d;
    // Önizleme yalnız düzenlenebilir belge kümesi değişince yeniden kurulur; kullanıcının düzeni korunur
    const yeni = duzenKur(d);
    const imza = yeni ? JSON.stringify(yeni.gruplar.map((g) => [g.kaynak, g.belgeler, g.gerekceler])) : '';
    if (imza !== is.duzenImza) {
      is.duzen = yeni;
      is.duzenImza = imza;
    }
    return d;
  }

  // Faturalar sayfasındaki "kendiliğinden onayla" seçimi çoklu yüklemede de geçerlidir
  const otomatikStok = () => {
    try { return localStorage.getItem('eczam:fatura-kendi-onay') !== '0'; } catch { return true; }
  };

  async function isBaslat(dosyalar, kip, bildir) {
    const uygun = [];
    const reddedilen = [];
    for (const d of dosyalar) {
      if (!(TUR_DESENI.test(d.type) || UZANTI_DESENI.test(d.name))) reddedilen.push(`${d.name}: desteklenmeyen dosya türü`);
      else if (d.size > BELGE_SINIRI) reddedilen.push(`${d.name}: 10 MB sınırını aşıyor`);
      else if (!d.size) reddedilen.push(`${d.name}: dosya boş`);
      else uygun.push(d);
    }
    if (reddedilen.length) bildir(`Yüklenmeyen dosyalar: ${reddedilen.join('; ')}`, 'error');
    if (!uygun.length) return null;
    if (uygun.length > EN_FAZLA_BELGE) {
      bildir(`Bir yüklemede en çok ${EN_FAZLA_BELGE} belge olabilir; ${uygun.length} belge seçildi. Belgeleri bölerek yükleyin.`, 'error');
      return null;
    }
    const anahtar = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const d = await hamIstek('/api/faturalar/kuyruk', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': anahtar }, body: JSON.stringify({ kip, belge_sayisi: uygun.length, otomatik_stok: otomatikStok() })
    });
    const is = yeniIs(d.is.id, uygun);
    is.durum = d;
    gonderimiSurdur(is, uygun.map((_, i) => i + 1));
    return is;
  }

  // Ekran: kok içine çizilir. ayar: { taslakAc(id), kullanici }
  function kuyrukCiz(kokEl, ayar = {}) {
    const bildir = (m, tur) => UI.toast(m, tur);
    let isler = [];
    let yoklamaNo = 0;
    const odakKoru = (fn) => {
      const odak = document.activeElement?.dataset?.odak || null;
      fn();
      if (odak) kokEl.querySelector(`[data-odak="${CSS.escape(odak)}"]`)?.focus();
    };

    async function yoklamaBaslat() {
      const no = ++yoklamaNo;
      const is = aktif;
      while (is && aktif === is && kokEl.isConnected && no === yoklamaNo) {
        const o = is.durum?.ozet || {};
        const bekleyenGrup = (is.durum?.gruplar || []).some((g) => g.durum === 'onaylandi' && !g.fatura_id);
        const suruyor = is.gonderiliyor || o.isleniyor > 0 || bekleyenGrup;
        if (!suruyor || is.durum?.is?.durum !== 'acik') break;
        await SayfaIsleri.yoklamaBekle(1500);
        if (aktif !== is || !kokEl.isConnected || no !== yoklamaNo) return;
        try {
          await durumuYenile(is);
        } catch (err) {
          bildir(err.message, 'error');
          return;
        }
        odakKoru(ciz);
      }
    }

    function yuklemeFormu() {
      const kipler = Object.entries(KIP_ADI).map(([k, ad], i) => el('label', { sinif: 'fa-kuyruk-kip' },
        el('input', { type: 'radio', name: 'fa-kuyruk-kip', value: k, checked: i === 0 && !ayar.kip ? true : ayar.kip === k }), ` ${ad}`));
      const girdi = el('input', { type: 'file', id: 'fa-kuyruk-dosya', multiple: true, accept: '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp', sinif: 'gizli-metin' });
      const baslat = async (dosyalar) => {
        const kip = kokEl.querySelector('input[name="fa-kuyruk-kip"]:checked')?.value || 'ayri';
        ayar.kip = kip;
        if (aktif?.gonderiliyor) return bildir('Önceki yükleme sürüyor; bitmesini bekleyin.', 'error');
        try {
          const is = await isBaslat(dosyalar, kip, bildir);
          if (!is) return;
          is.ciz = () => kokEl.isConnected && aktif === is && odakKoru(ciz);
          ciz();
          yoklamaBaslat();
        } catch (err) {
          bildir(err.message, 'error');
        }
      };
      girdi.addEventListener('change', () => {
        const dosyalar = [...(girdi.files || [])];
        girdi.value = '';
        if (dosyalar.length) baslat(dosyalar);
      });
      const alan = el('div', { sinif: 'fa-kuyruk-birak', id: 'fa-kuyruk-birak' },
        el('p', { metin: 'Fotoğraf ve PDF dosyalarını buraya sürükleyip bırakın ya da seçin (en çok 60 belge, belge başına 10 MB).' }),
        el('label', { sinif: 'dugme', for: 'fa-kuyruk-dosya', tabindex: '0', role: 'button', id: 'fa-kuyruk-sec',
          onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); girdi.click(); } } }, 'Belgeleri seç'),
        girdi);
      alan.addEventListener('dragover', (e) => {
        if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
        e.preventDefault();
        alan.classList.add('fa-birak');
      });
      alan.addEventListener('dragleave', (e) => { if (!alan.contains(e.relatedTarget)) alan.classList.remove('fa-birak'); });
      alan.addEventListener('drop', (e) => {
        if (!e.dataTransfer?.files?.length) return;
        e.preventDefault();
        alan.classList.remove('fa-birak');
        baslat([...e.dataTransfer.files]);
      });
      return el('div', { sinif: 'fa-kuyruk-form' },
        el('fieldset', { sinif: 'fa-kuyruk-kipler' }, el('legend', { metin: 'Belgeler nasıl faturaya dönüşsün?' }), ...kipler),
        alan,
        el('p', { sinif: 'form-ipucu', metin: 'Belgeler cihazdan yalnız bu sunucuya gider; yapay zekâya gönderilmez. Taslak açıldıktan sonra her faturada "Yeniden oku" ile ayrıca onay verebilirsiniz.' }));
    }

    function islerListesi() {
      const digerleri = isler.filter((x) => x.is.id !== aktif?.isId);
      if (!digerleri.length) return null;
      return el('div', { id: 'fa-kuyruk-isler' },
        el('h4', { metin: 'Süren yüklemeler' }),
        el('ul', { sinif: 'fa-kuyruk-liste' }, digerleri.map((x) => el('li', {},
          el('span', { metin: `#${x.is.id} · ${KIP_ADI[x.is.kip] || x.is.kip} · ${x.ozet.alinan}/${x.ozet.secilen} belge alındı · ${x.ozet.taslak} taslak` }), ' ',
          el('button', { type: 'button', sinif: 'secondary', veri: { isAc: String(x.is.id) }, onclick: async () => {
            const is = yeniIs(x.is.id, []);
            is.ciz = () => kokEl.isConnected && aktif === is && odakKoru(ciz);
            try {
              await durumuYenile(is);
            } catch (err) {
              return bildir(err.message, 'error');
            }
            ciz();
            yoklamaBaslat();
          } }, 'Aç')))));
    }

    function ilerlemeKutusu(is) {
      const d = is.durum;
      const i = ilerleme(d);
      const gonderilen = [...is.gonderim.values()].filter((g) => g.durum === 'gonderildi').length;
      const gonderilecek = is.dosyalar.size;
      return el('div', { id: 'fa-kuyruk-ilerleme', role: 'status', 'aria-live': 'polite' },
        el('progress', { max: String(Math.max(1, i.secilen)), value: String(i.biten), 'aria-label': 'Sonuçlanan belge' }),
        el('ul', { sinif: 'fa-kuyruk-sayilar' }, i.satirlar.map((s) => el('li', { veri: { sayac: s.kod } }, s.yazi))),
        is.gonderiliyor ? el('p', { sinif: 'form-ipucu', metin: `Gönderiliyor: ${gonderilen} / ${gonderilecek} belge` }) : null);
    }

    function belgeTablosu(is) {
      const d = is.durum;
      const satirlar = [...(d.belgeler || [])].sort((a, b) => a.sira - b.sira);
      const gonderilemeyen = [...is.gonderim.entries()].filter(([, g]) => g.durum === 'hata');
      const grupNo = new Map((d.gruplar || []).map((g, i) => [g.id, i + 1]));
      return el('div', { sinif: 'tablo-kaydir' },
        el('table', { id: 'fa-kuyruk-belgeler', sinif: 'mobil-dar' },
          el('caption', { sinif: 'gizli-metin', metin: 'Yüklenen belgeler' }),
          el('thead', {}, el('tr', {}, ['Sıra', 'Belge', 'Durum', 'Açıklama'].map((b) => el('th', { scope: 'col', metin: b })))),
          el('tbody', {},
            satirlar.map((b) => el('tr', { veri: { belge: String(b.id), durum: b.durum } },
              el('td', { metin: String(b.sira) }),
              el('td', {}, el('span', { metin: b.ad || `Belge ${b.sira}` }), el('br'),
                el('small', { sinif: 'form-ipucu', metin: [b.uzanti?.toLocaleUpperCase('tr-TR'), b.boyut ? boyutYazisi(b.boyut) : '', b.sayfa_sayisi > 1 ? `${b.sayfa_sayisi} sayfa` : '', b.okuma_yolu === 'pdf_metin' ? 'metinli PDF' : ''].filter(Boolean).join(' · ') })),
              el('td', {}, rozet(b.durum), b.grup_id && grupNo.has(b.grup_id) ? el('small', { sinif: 'form-ipucu', metin: ` · Bu yüklemedeki ${grupNo.get(b.grup_id)}. fatura` }) : null),
              el('td', {}, b.hata ? el('span', { metin: b.hata }) : null,
                b.tekrar_fatura_id ? el('button', { type: 'button', sinif: 'secondary', onclick: () => ayar.taslakAc?.(b.tekrar_fatura_id) }, `Fatura #${b.tekrar_fatura_id}`) : null))),
            gonderilemeyen.map(([sira, g]) => el('tr', { veri: { gonderilemeyen: String(sira) } },
              el('td', { metin: String(sira) }),
              el('td', { metin: is.dosyalar.get(sira)?.name || `Belge ${sira}` }),
              el('td', {}, el('span', { sinif: 'badge danger', metin: 'Gönderilemedi' })),
              el('td', {}, el('span', { metin: g.hata || '' }), ' ',
                el('button', { type: 'button', sinif: 'secondary', veri: { odak: `yeniden-gonder-${sira}` }, onclick: () => { gonderimiSurdur(is, [sira]).then(() => yoklamaBaslat()); } }, 'Yeniden gönder')))))));
    }

    function belgeKarti(is, belgeId, gi, bi, grup) {
      const b = is.durum.belgeler.find((x) => x.id === belgeId);
      if (!b) return null;
      const s = b.sinyaller || {};
      const adres = onizlemeAdresi(b.sira);
      const bilgi = [s.fatura_no && `No ${s.fatura_no}`, s.sayfa && `Sayfa ${s.sayfa.ilk}${s.sayfa.toplam ? '/' + s.sayfa.toplam : ''}`, s.tedarikci_ad, s.tarih].filter(Boolean).join(' · ');
      const hedefler = [
        el('option', { value: '', metin: 'Taşı…' }),
        ...is.duzen.gruplar.map((_, j) => (j === gi ? null : el('option', { value: String(j), metin: `Fatura ${j + 1}'e` }))),
        el('option', { value: 'yeni', metin: 'Yeni faturaya' }),
        el('option', { value: 'disarida', metin: 'Dışarıda bırak' })
      ];
      const tasi = el('select', { 'aria-label': `Belge ${b.sira} için hedef fatura`, veri: { odak: `tasi-${belgeId}` } }, ...hedefler);
      tasi.addEventListener('change', () => {
        if (!tasi.value) return;
        const hedef = /^\d+$/.test(tasi.value) ? Number(tasi.value) : tasi.value;
        duzenle(sayfaTasi(is.duzen, belgeId, hedef));
      });
      const li = el('li', { sinif: 'fa-kuyruk-sayfa', draggable: 'true', veri: { belge: String(belgeId) }, 'aria-label': `Belge ${b.sira}: ${b.ad || ''}` },
        el('span', { sinif: 'fa-kuyruk-kucuk', 'aria-hidden': 'true' }, adres ? el('img', { src: adres, alt: '' }) : (b.uzanti || '').toLocaleUpperCase('tr-TR')),
        el('span', { sinif: 'fa-kuyruk-ad' }, el('b', { metin: `${bi + 1}. ${b.ad || 'Belge ' + b.sira}` }), bilgi ? el('small', { sinif: 'form-ipucu', metin: bilgi }) : null),
        el('span', { sinif: 'fa-kuyruk-araclar' },
          el('button', { type: 'button', sinif: 'secondary', 'aria-label': `Belge ${b.sira} yukarı`, title: 'Yukarı', disabled: bi === 0, veri: { odak: `yukari-${belgeId}` }, onclick: () => duzenle(sayfaKaydir(is.duzen, belgeId, -1)) }, '↑'),
          el('button', { type: 'button', sinif: 'secondary', 'aria-label': `Belge ${b.sira} aşağı`, title: 'Aşağı', disabled: bi === grup.belgeler.length - 1, veri: { odak: `asagi-${belgeId}` }, onclick: () => duzenle(sayfaKaydir(is.duzen, belgeId, 1)) }, '↓'),
          bi > 0 ? el('button', { type: 'button', sinif: 'secondary', title: 'Bu sayfadan itibaren ayrı fatura', veri: { odak: `ayir-${belgeId}` }, onclick: () => duzenle(grupAyir(is.duzen, belgeId)) }, 'Ayır') : null,
          tasi));
      li.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', String(belgeId));
        e.dataTransfer.effectAllowed = 'move';
        li.classList.add('fa-surukleniyor');
      });
      li.addEventListener('dragend', () => li.classList.remove('fa-surukleniyor'));
      return li;
    }

    function surukleHedefi(liste, is, hedef) {
      liste.addEventListener('dragover', (e) => {
        if (![...(e.dataTransfer?.types || [])].includes('text/plain')) return;
        e.preventDefault();
        liste.classList.add('fa-birak');
      });
      liste.addEventListener('dragleave', (e) => { if (!liste.contains(e.relatedTarget)) liste.classList.remove('fa-birak'); });
      liste.addEventListener('drop', (e) => {
        const id = Number(e.dataTransfer?.getData('text/plain'));
        liste.classList.remove('fa-birak');
        if (!id) return;
        e.preventDefault();
        const uzerinde = e.target.closest?.('[data-belge]');
        const konum = uzerinde && typeof hedef === 'number' ? is.duzen.gruplar[hedef].belgeler.indexOf(Number(uzerinde.dataset.belge)) : null;
        duzenle(sayfaTasi(is.duzen, id, hedef, konum !== null && konum >= 0 ? konum : null));
      });
    }

    function duzenle(yeni) {
      if (!aktif || yeni === aktif.duzen) return;
      aktif.duzen = yeni;
      odakKoru(ciz);
    }

    function duzenEditoru(is) {
      const dz = is.duzen;
      if (!dz) return null;
      const onaylanabilir = oneriOnaylanabilir(is.durum);
      const kok2 = el('section', { id: 'fa-kuyruk-duzen', 'aria-labelledby': 'fa-kuyruk-duzen-baslik' },
        el('h4', { id: 'fa-kuyruk-duzen-baslik', metin: 'Gruplama önizlemesi' }),
        el('p', { sinif: 'form-ipucu', metin: 'Sayfaları sürükleyerek sıralayın ya da başka faturaya taşıyın. Klavyede ↑/↓, "Ayır" ve "Taşı…" ile aynı işlemler yapılır. Hiçbir sayfa sessizce atlanmaz: çıkarmak istediğiniz sayfayı "Dışarıda bırak" ile ayırın.' }));
      dz.gruplar.forEach((g, gi) => {
        const liste = el('ol', { sinif: 'fa-kuyruk-sayfalar', 'aria-label': `Fatura ${gi + 1} sayfaları` }, g.belgeler.map((id, bi) => belgeKarti(is, id, gi, bi, g)));
        surukleHedefi(liste, is, gi);
        const benzer = g.benzerler.length ? el('div', { sinif: 'fa-kuyruk-benzer' },
          el('label', {}, el('input', { type: 'checkbox', checked: g.ayri_belge, veri: { odak: `ayri-${gi}` }, onchange: (e) => {
            const d2 = duzenKopya(dz);
            d2.gruplar[gi].ayri_belge = e.target.checked;
            if (e.target.checked) d2.gruplar[gi].iliskili_fatura_id = null;
            duzenle(d2);
          } }), ' Benzer faturadan ayrı belge olarak aç'),
          el('label', {}, ' İlişkili fatura ', el('select', { veri: { odak: `iliski-${gi}` }, onchange: (e) => {
            const d2 = duzenKopya(dz);
            d2.gruplar[gi].iliskili_fatura_id = e.target.value ? Number(e.target.value) : null;
            if (d2.gruplar[gi].iliskili_fatura_id) d2.gruplar[gi].ayri_belge = false;
            duzenle(d2);
          } }, el('option', { value: '', metin: 'Yok' }), g.benzerler.map((id) => el('option', { value: String(id), selected: g.iliskili_fatura_id === id, metin: `#${id}` }))))) : null;
        kok2.append(el('div', { sinif: `card fa-kuyruk-grup${g.kontrol ? ' fa-kuyruk-kontrol' : ''}`, veri: { grup: String(gi) } },
          el('div', { sinif: 'fa-kuyruk-grup-ust' },
            el('b', { metin: `Fatura ${gi + 1}` }),
            el('span', { sinif: `badge ${g.kontrol ? 'warn' : 'ok'}`, metin: g.kontrol ? 'Kontrol edin' : '✓ Önerildi' }),
            el('small', { sinif: 'form-ipucu', metin: `${g.belgeler.length} belge` }),
            gi < dz.gruplar.length - 1 ? el('button', { type: 'button', sinif: 'secondary', veri: { odak: `birlestir-${gi}` }, onclick: () => duzenle(grupBirlestir(dz, gi)) }, `Fatura ${gi + 2} ile birleştir`) : null),
          g.gerekceler.length || g.hata ? el('ul', { sinif: 'fa-kuyruk-gerekce form-ipucu' }, [...(g.hata ? [g.hata] : []), ...g.gerekceler].map((m) => el('li', { metin: m }))) : null,
          liste, benzer));
      });
      const disari = el('ol', { sinif: 'fa-kuyruk-sayfalar fa-kuyruk-disarida', 'aria-label': 'Dışarıda bırakılan sayfalar' },
        dz.disarida.map((id) => {
          const b = is.durum.belgeler.find((x) => x.id === id);
          return el('li', { sinif: 'fa-kuyruk-sayfa', draggable: 'true', veri: { belge: String(id) } },
            el('span', { sinif: 'fa-kuyruk-ad', metin: b ? `${b.sira}. ${b.ad || ''}` : `#${id}` }),
            el('button', { type: 'button', sinif: 'secondary', veri: { odak: `geri-${id}` }, onclick: () => duzenle(sayfaTasi(dz, id, 'yeni')) }, 'Yeni faturaya al'));
        }));
      surukleHedefi(disari, is, 'disarida');
      kok2.append(el('div', { sinif: 'fa-kuyruk-disari-kutu' }, el('b', { metin: `Dışarıda bırakılan (${dz.disarida.length})` }), disari));
      const yeniHedef = el('div', { sinif: 'fa-kuyruk-yeni-hedef', metin: 'Yeni fatura açmak için sayfayı buraya bırakın' });
      surukleHedefi(yeniHedef, is, 'yeni');
      kok2.append(yeniHedef);
      const gonder = async (govde, dugme) => {
        dugme.disabled = true;
        try {
          const r = await Api.post(`/api/faturalar/kuyruk/${is.isId}/grupla`, govde);
          is.durum = r.durum;
          is.duzen = duzenKur(r.durum);
          is.duzenImza = '';
          bildir(`${r.onaylanan} fatura onaylandı; taslaklar açılıyor`, 'success');
          await durumuYenile(is).catch(() => {});
          ciz();
          yoklamaBaslat();
        } catch (err) {
          dugme.disabled = false;
          bildir(err.message, 'error');
        }
      };
      kok2.append(el('div', { sinif: 'modal-actions fa-kuyruk-onay' },
        el('button', { type: 'button', sinif: 'secondary', id: 'fa-kuyruk-oneri', disabled: !onaylanabilir, title: onaylanabilir ? 'Önerilen gruplarla taslak aç' : 'Kontrol gerektiren grup var; düzenleyip onaylayın',
          onclick: (e) => gonder({ oneriyi_onayla: true }, e.currentTarget) }, 'Öneriyi onayla'),
        el('button', { type: 'button', id: 'fa-kuyruk-onayla', onclick: (e) => gonder(gruplaGovdesi(is.duzen), e.currentTarget) }, `Bu düzenle ${dz.gruplar.length} taslak aç`)));
      return kok2;
    }

    function taslakListesi(is) {
      const g = (is.durum.gruplar || []).filter((x) => x.fatura_id && x.durum === 'taslak');
      if (!g.length) return null;
      const grupNo = new Map(is.durum.gruplar.map((x, i) => [x.id, i + 1]));
      return el('div', { id: 'fa-kuyruk-taslaklar' },
        el('h4', { metin: `Açılan taslaklar (${g.length})` }),
        el('ul', { sinif: 'fa-kuyruk-liste' }, g.map((x) => el('li', {},
          el('button', { type: 'button', sinif: 'secondary', veri: { taslak: String(x.fatura_id) }, onclick: () => ayar.taslakAc?.(x.fatura_id) },
            `${grupNo.get(x.id)}. fatura${x.fatura_no ? ' · ' + x.fatura_no : ''}${x.tedarikci ? ' · ' + x.tedarikci : ''} (${x.sayfa_sayisi} sayfa) · kayıt no ${x.fatura_id}`)))));
    }

    function isPaneli(is) {
      const d = is.durum;
      if (!d) return el('p', { sinif: 'form-ipucu', metin: 'Yükleme hazırlanıyor…' });
      const o = d.ozet;
      const basarisiz = (o.hata || 0) + (o.yeniden_taranmali || 0) + (d.gruplar || []).filter((g) => g.durum === 'hata').length;
      return el('section', { id: 'fa-kuyruk-is', 'aria-labelledby': 'fa-kuyruk-is-baslik', veri: { is: String(is.isId), durum: d.is.durum } },
        el('div', { sinif: 'fa-kuyruk-grup-ust' },
          el('h4', { id: 'fa-kuyruk-is-baslik', metin: `Yükleme #${d.is.id} · ${KIP_ADI[d.is.kip] || d.is.kip}` }),
          el('span', { sinif: `badge ${d.is.durum === 'tamamlandi' ? 'ok' : d.is.durum === 'acik' ? 'muted' : 'warn'}`, metin: { acik: 'Sürüyor', tamamlandi: 'Tamamlandı', iptal: 'İptal edildi', kapandi: 'Kapandı' }[d.is.durum] || d.is.durum })),
        ilerlemeKutusu(is),
        d.is.durum === 'acik' ? el('div', { sinif: 'fa-kuyruk-dugmeler' },
          el('button', { type: 'button', sinif: 'secondary', id: 'fa-kuyruk-yeniden', disabled: !basarisiz, onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              const r = await Api.post(`/api/faturalar/kuyruk/${is.isId}/yeniden`, {});
              is.durum = r.durum;
              bildir(`${r.belgeler.length} belge ve ${r.gruplar.length} grup yeniden sıraya alındı`, 'success');
              ciz();
              yoklamaBaslat();
            } catch (err) {
              bildir(err.message, 'error');
              ciz();
            }
          } }, 'Yalnız başarısızları yeniden işle'),
          el('button', { type: 'button', sinif: 'secondary', id: 'fa-kuyruk-iptal', onclick: async () => {
            if (!(await UI.onay('Bu yükleme iptal edilsin mi? Açılmış taslaklar kalır; bekleyen belgeler kuyruktan çıkarılır.', { baslik: 'Yüklemeyi iptal et', onayMetni: 'İptal et', vazgecMetni: 'Vazgeç' }))) return;
            try {
              await Api.del(`/api/faturalar/kuyruk/${is.isId}`);
              await durumuYenile(is);
              ciz();
            } catch (err) {
              bildir(err.message, 'error');
            }
          } }, 'Yüklemeyi iptal et')) : null,
        belgeTablosu(is),
        duzenEditoru(is),
        taslakListesi(is));
    }

    function ciz() {
      if (!kokEl.isConnected) return;
      kokEl.replaceChildren(el('div', { sinif: 'card', id: 'fa-kuyruk' },
        el('h3', { metin: 'Çoklu belge yükleme' }),
        el('p', { sinif: 'form-ipucu', metin: 'Birden çok faturayı ya da çok sayfalı uzun faturaları tek seferde yükleyin. Her belgenin durumu ayrı izlenir; başarısız bir belge diğerlerini durdurmaz.' }),
        yuklemeFormu(),
        islerListesi(),
        aktif ? isPaneli(aktif) : null));
    }

    ciz();
    Api.get('/api/faturalar/kuyruk').then((r) => {
      isler = r.isler || [];
      if (kokEl.isConnected) odakKoru(ciz);
    }).catch(() => {});
    if (aktif) {
      aktif.ciz = () => kokEl.isConnected && odakKoru(ciz);
      durumuYenile(aktif).then(() => { odakKoru(ciz); yoklamaBaslat(); }).catch(() => {});
    }
  }

  // ---- Ürün eşleşme hafızası (Paket 19 uçları): arama, Unut ve geçmişten geri alma ----
  const ISLEM_ADI = { ogren: 'Öğrenildi', duzelt: 'Düzeltildi', unut: 'Unutuldu', geri_al: 'Geri alındı' };
  const ANAHTAR_ADI = { kod: 'Tedarikçi kodu', barkod: 'Barkod', ad: 'Ad' };
  function hafizaCiz(kokEl) {
    let q = '';
    let gecikme = null;
    const arama = el('input', { type: 'search', id: 'fa-hafiza-ara', placeholder: 'Ürün adı, kod ya da barkod', 'aria-label': 'Eşleşme hafızasında ara' });
    const liste = el('div', { id: 'fa-hafiza-liste', 'aria-live': 'polite' });
    const gecmisKutu = el('div', { id: 'fa-hafiza-gecmis' });
    async function yukle() {
      let h;
      let g;
      try {
        [h, g] = await Promise.all([
          Api.get(`/api/faturalar/eslesme-hafizasi?limit=50&q=${encodeURIComponent(q)}`),
          Api.get('/api/faturalar/eslesme-hafizasi/gecmis')
        ]);
      } catch (err) {
        liste.replaceChildren(el('p', { sinif: 'form-ipucu', metin: err.message }));
        return;
      }
      if (!kokEl.isConnected) return;
      liste.replaceChildren(
        el('p', { sinif: 'form-ipucu', metin: `${h.toplam} öğrenilmiş eşleşme${h.aidiyeti_belirsiz ? ` · şubesi belirsiz ${h.aidiyeti_belirsiz} eski kayıt yalnız öneri olarak kullanılır` : ''}` }),
        h.kayitlar.length ? el('div', { sinif: 'tablo-kaydir' }, el('table', { sinif: 'mobil-dar' },
          el('thead', {}, el('tr', {}, ['Faturadaki', 'Bağlanan ürün', 'Kullanım', ''].map((b) => el('th', { scope: 'col', metin: b })))),
          el('tbody', {}, h.kayitlar.map((k) => el('tr', { veri: { hafiza: String(k.id) } },
            el('td', {}, el('span', { metin: k.ornek_ad || k.anahtar.deger }), el('br'), el('small', { sinif: 'form-ipucu', metin: `${ANAHTAR_ADI[k.anahtar.tur] || k.anahtar.tur}: ${k.anahtar.deger}` })),
            el('td', {}, el('span', { metin: k.ilac_ad }), k.ilac_barkod ? el('small', { sinif: 'form-ipucu', metin: ` · ${k.ilac_barkod}` }) : null),
            el('td', { metin: String(k.kullanim ?? '') }),
            el('td', {}, el('button', { type: 'button', sinif: 'secondary', veri: { unut: String(k.id) }, onclick: async (e) => {
              if (!(await UI.onay(`"${k.ornek_ad || k.anahtar.deger}" için öğrenilen bağlantı unutulsun mu? Geçmişten geri alınabilir.`, { baslik: 'Eşleşmeyi unut', onayMetni: 'Unut', vazgecMetni: 'Vazgeç' }))) return;
              e.target.disabled = true;
              try {
                await Api.del(`/api/faturalar/eslesme-hafizasi/${k.id}`);
                UI.toast('Eşleşme unutuldu', 'success');
                yukle();
              } catch (err) {
                e.target.disabled = false;
                UI.toast(err.message, 'error');
              }
            } }, 'Unut'))))))) : el('p', { sinif: 'form-ipucu', metin: q ? 'Aramaya uyan eşleşme yok.' : 'Henüz öğrenilmiş eşleşme yok. Faturada bir satırı katalogdaki ürüne bağladığınızda burada görünür.' }));
      const son = (g || []).slice(0, 15);
      gecmisKutu.replaceChildren(el('details', {}, el('summary', { metin: `Son işlemler (${son.length})` }),
        el('ul', { sinif: 'fa-kuyruk-liste' }, son.map((x) => el('li', {},
          el('span', { metin: `${ISLEM_ADI[x.islem] || x.islem} · ${x.ornek_ad || x.anahtar?.deger || ''}: ${x.onceki_ilac_ad || '—'} → ${x.yeni_ilac_ad || '—'}` }), ' ',
          el('small', { sinif: 'form-ipucu', metin: x.olusturma || '' }), ' ',
          x.islem !== 'geri_al' ? el('button', { type: 'button', sinif: 'secondary', veri: { geriAl: String(x.id) }, onclick: async (e) => {
            e.target.disabled = true;
            try {
              await Api.post(`/api/faturalar/eslesme-hafizasi/gecmis/${x.id}/geri-al`, {});
              UI.toast('İşlem geri alındı', 'success');
              yukle();
            } catch (err) {
              e.target.disabled = false;
              UI.toast(err.message, 'error');
            }
          } }, 'Geri al') : null)))));
    }
    arama.addEventListener('input', () => {
      clearTimeout(gecikme);
      gecikme = setTimeout(() => {
        q = arama.value.trim();
        if (kokEl.isConnected) yukle();
      }, 300);
    });
    kokEl.replaceChildren(el('label', { for: 'fa-hafiza-ara', sinif: 'gizli-metin', metin: 'Eşleşme hafızasında ara' }), arama, liste, gecmisKutu);
    return yukle();
  }

  // ---- Aynı fatura başka yerde değişti (revizyon çakışması) ----
  const satirOzeti = (s) => JSON.stringify([...ALANLAR.map((a) => String(s[a] ?? '')), ...['ilac', 'parti', 'skt'].map((a) => s._ds?.[a] || '')]);
  const ayniSatirlar = (a, b) => a.length === b.length && a.every((s, i) => satirOzeti(s) === satirOzeti(b[i]));
  // temel: formun açıldığı hal, benim: kullanıcının yazdığı, guncel: sunucudaki; her biri { baslik, satirlar }.
  // Başlıkta kullanıcının değiştirdiği alan korunur, dokunmadığı alan güncellenir. Satırlar tahminle birleştirilmez:
  // iki yerde farklı değiştiyse satirKaynagi 'sor' olur, seçilene kadar kullanıcının satırları durur.
  function cakismaCoz(temel, benim, guncel) {
    const baslik = {};
    const degisen = [];
    for (const alan of Object.keys(guncel.baslik)) {
      const [t, b, g] = [temel, benim, guncel].map((x) => x.baslik[alan] ?? '');
      baslik[alan] = b === t ? g : b;
      if (g !== t) degisen.push({ alan, onceki: t, guncel: g, benim: b !== t && b !== g ? b : null });
    }
    const benimki = !ayniSatirlar(temel.satirlar, benim.satirlar);
    const onlarinki = !ayniSatirlar(temel.satirlar, guncel.satirlar);
    const satirKaynagi = !benimki || ayniSatirlar(benim.satirlar, guncel.satirlar) ? 'guncel' : onlarinki ? 'sor' : 'benim';
    let satirlar = satirKaynagi === 'guncel' ? guncel.satirlar : benim.satirlar;
    if (satirKaynagi === 'benim') {
      // İçerik aynı kalsa da kayıt satır numaralarını yenilemiş olabilir
      const yeni = new Map(temel.satirlar.map((s, i) => [s._ds?.kalemId, guncel.satirlar[i]]).filter(([id]) => id));
      satirlar = satirlar.map((s) => {
        const g = yeni.get(s._ds?.kalemId);
        return g ? { ...s, _anahtar: g._anahtar, _ds: { ...s._ds, kalemId: g._ds.kalemId, sira: g._ds.sira } } : s;
      });
    }
    return { baslik, degisen, satirlar, satirKaynagi, satirDegisti: onlarinki };
  }

  // Neyin değiştiğini gösterir. Satır seçimi gerekiyorsa 'benim' | 'guncel' döner; seçmeden kapatılırsa null
  function cakismaPenceresi(sonuc, benim, guncel, form) {
    const t = WebDil.t;
    const goster = (alan, v) => {
      const k = form.elements[alan];
      if (v === '') return t('(boş)');
      if (k?.tagName === 'SELECT') return [...k.options].find((o) => o.value === v)?.textContent || v;
      return k?.type === 'date' ? UI.tarih(v) : v;
    };
    const adi = (alan) => {
      const k = form.elements[alan];
      return k?.getAttribute('aria-label') || k?.closest('div')?.querySelector('label')?.textContent.trim() || alan;
    };
    const tablo = (kaynak, baslik, satirlar) => `<h4>${UI.esc(t(baslik))}</h4><div class="table-wrap" data-cakisma="${kaynak}"><table><thead><tr>${['Ürün', 'Barkod', 'Miktar', 'MF', 'Birim fiyat', 'İskonto %', 'KDV %', 'KDV', 'Tutar', 'Katalog'].map((x) => `<th>${UI.esc(t(x))}</th>`).join('')}</tr></thead>
      <tbody>${satirlar.map((s) => `<tr>${['urun_adi', 'barkod', 'miktar', 'mf', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'kdv_tutari', 'tutar'].map((a) => `<td>${UI.esc(a === 'iskonto_orani' ? window.SayiOku.yaz(s[a]) : s[a])}</td>`).join('')}<td>${UI.esc(t(s._ds?.ilac ? 'Bağlı' : 'Bağlı değil'))}</td></tr>`).join('')}</tbody></table></div>`;
    const sor = sonuc.satirKaynagi === 'sor';
    return new Promise((coz) => {
      let secilen = null;
      const m = UI.openModal(`<div${sor ? ' class="modal-genis"' : ''}><h3>${UI.esc(t('Fatura başka yerde değişti'))}</h3>
        <p>${UI.esc(t('Yazdıklarınız duruyor, henüz kaydedilmedi. Kontrol edip yeniden Kaydet’e basın.'))}</p>
        ${sonuc.degisen.length ? `<ul>${sonuc.degisen.map((d) => `<li>${UI.esc(`${t(adi(d.alan))}: ${goster(d.alan, d.onceki)} → ${goster(d.alan, d.guncel)}`)}${d.benim === null ? '' : ` · ${UI.esc(t('sizin yazdığınız korundu'))}: <strong>${UI.esc(goster(d.alan, d.benim))}</strong>`}</li>`).join('')}</ul>` : ''}
        ${sor ? `<p><strong>${UI.esc(t('Satırlar iki yerde de değişti. Hangisi kalsın?'))}</strong></p>${tablo('benim', 'Sizin satırlarınız', benim.satirlar)}${tablo('guncel', 'Diğer yerde kaydedilen satırlar', guncel.satirlar)}`
          : sonuc.satirDegisti ? `<p>${UI.esc(t('Satırlar da değişti; formda son kaydedilen satırlar var.'))}</p>` : ''}
        <div class="modal-actions">${sor ? `<button type="button" class="secondary" data-satir="guncel">${UI.esc(t('Diğer satırları al'))}</button><button type="button" data-satir="benim">${UI.esc(t('Benim satırlarım kalsın'))}</button>`
          : `<button type="button" data-satir="">${UI.esc(t('Tamam'))}</button>`}</div></div>`, { ilkOdak: sor ? '[data-satir="benim"]' : '[data-satir]', kapaninca: () => coz(secilen) });
      m.addEventListener('click', (e) => {
        const b = e.target.closest('[data-satir]');
        if (!b) return;
        secilen = b.dataset.satir || null;
        UI.closeModal(m);
      });
    });
  }

  FaturaTablo.cakismaCoz = cakismaCoz;
  FaturaTablo.cakismaPenceresi = cakismaPenceresi;
  FaturaTablo.kuyrukCiz = kuyrukCiz;
  FaturaTablo.hafizaCiz = hafizaCiz;
  FaturaTablo.el = el;

  if (typeof module !== 'undefined' && module.exports) module.exports = FaturaTablo;
  else kok.FaturaTablo = FaturaTablo;
})(typeof window !== 'undefined' ? window : globalThis);
