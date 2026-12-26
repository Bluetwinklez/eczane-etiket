// Ilac kutularindaki karekod (GS1 DataMatrix) cozucu. Sunucu (server/karekod.js) ve telefon ayni dosyayi kullanir.
// ITS karekodunda tipik alanlar: (01) GTIN, (21) seri no, (17) SKT, (10) parti no.
// Barkod okuyucular klavye gibi yazdigi icin GS (\x1d, FNC1) ayirici bazen kaybolur. Kodda ayirici varsa
// alanlar yalniz ona gore ayrilir; hic yoksa parti/seri alaninin nerede bittigi asagidaki kurallarla bulunur.
/* global module */
(function (kok, fabrika) {
  const api = fabrika();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else kok.EczamGS1 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const GS = '\x1d';

  const SABIT_UZUNLUK = { '01': 14, 11: 6, 15: 6, 17: 6 };
  const DEGISKEN = new Set(['10', '21']);
  const TARIH_AI = new Set(['11', '15', '17']);

  function ayiriciliMetin(ham) {
    let s = String(ham || '').trim();
    // Okuyucu sembol tanimlayicisi on eki (orn. ]d2 = GS1 DataMatrix, ]C1 = GS1-128, ]Q3 = GS1 QR)
    s = s.replace(/^\][A-Za-z]\d/, '');
    // Okuyucu ayarina gore GS (FNC1) farkli gorunebilir; ISO 8859-1'de FNC1 kod 232 ('è') olarak da gelir
    return s.replace(/<GS>|\{GS\}|<FNC1>|\[FNC1\]|\{FNC1\}|␝|\\x1d|\||è/gi, GS);
  }

  function normallestir(ham) {
    let s = ayiriciliMetin(ham);
    while (s.startsWith(GS)) s = s.slice(1);
    while (s.endsWith(GS)) s = s.slice(0, -1);
    return s;
  }

  // YYMMDD -> YYYY-AA-GG; GS1'de gun "00" ayin son gunu demektir
  function tarihCevir(yymmdd) {
    if (typeof yymmdd !== 'string' || !/^\d{6}$/.test(yymmdd)) return null;
    const yil = 2000 + Number(yymmdd.slice(0, 2));
    const ay = Number(yymmdd.slice(2, 4));
    const gun = Number(yymmdd.slice(4, 6));
    if (ay < 1 || ay > 12) return null;
    const sonGun = new Date(Date.UTC(yil, ay, 0)).getUTCDate();
    if (gun > sonGun) return null;
    return `${yil}-${yymmdd.slice(2, 4)}-${String(gun || sonGun).padStart(2, '0')}`;
  }

  function alanGecerliMi(ai, deger) {
    if (ai === '01') return /^\d{14}$/.test(deger);
    return deger.length >= 1 && deger.length <= 20 && !deger.includes(GS);
  }

  // Ayiricili kod: degisken alan sonraki GS'ye, GS yoksa kodun sonuna kadardir; icindeki 11/15/17/21 yeni alan sayilmaz
  function ayiriciliAyristir(s) {
    const alanlar = {};
    while (s) {
      if (s[0] === GS) { s = s.slice(1); continue; }
      const ai = s.slice(0, 2);
      if (alanlar[ai] !== undefined) return TARIH_AI.has(ai) ? { ...alanlar, [ai]: null } : null;
      if (!SABIT_UZUNLUK[ai] && !DEGISKEN.has(ai)) return null;
      const deger = s.slice(2, SABIT_UZUNLUK[ai] ? 2 + SABIT_UZUNLUK[ai] : undefined).split(GS, 1)[0];
      if (!TARIH_AI.has(ai) && !alanGecerliMi(ai, deger)) return null;
      alanlar[ai] = deger;
      s = s.slice(2 + deger.length);
    }
    return alanlar;
  }

  const digeri = (ai) => (ai === '10' ? '21' : '10');
  const tarihMi = (metin) => Boolean(tarihCevir(metin));

  // Icinde SKT aranmayan metin. 20 karaktere sigan parti/seri bolunmez: 01-17-10 sirali kodda okuyucu ayirici gonderse de
  // GS bulunmaz, "274218" partisinden "8" serisi uydurmak ayni partinin kutularini tek kutu saydirirdi.
  function kalaniAyristir(s, alanlar) {
    if (!s) return alanlar;
    const ai = s.slice(0, 2);
    if (alanlar[ai] !== undefined) return null;
    if (TARIH_AI.has(ai)) {
      return /^\d{6}/.test(s.slice(2)) ? kalaniAyristir(s.slice(8), { ...alanlar, [ai]: s.slice(2, 8) }) : null;
    }
    if (!DEGISKEN.has(ai)) return null;
    const govde = s.slice(2);
    if (alanGecerliMi(ai, govde)) return { ...alanlar, [ai]: govde };
    let ilk = null;
    for (let i = 1; i <= 20 && i < govde.length; i++) {
      const sonraki = govde.slice(i, i + 2);
      if (sonraki !== digeri(ai) && !(TARIH_AI.has(sonraki) && tarihMi(govde.slice(i + 2, i + 8)))) continue;
      const sonuc = kalaniAyristir(govde.slice(i), { ...alanlar, [ai]: govde.slice(0, i) });
      if (sonuc && ilk) return { ...ilk, belirsiz: true };
      ilk = ilk || sonuc;
    }
    return ilk;
  }

  // SKT'den onceki parti/seri metni; hemen onundeki uretim tarihi (SKT'den once, en cok 10 yil) ayrilir. Seri de oyle
  // bitebilir ("52151201.."): kisalan seri baska kutununkiyle ayni olabileceginden kesin sayilmaz. SKT'den sonra parti yoksa seri icindeki
  // "10" partinin basi sayilir (01-21-10-17), ama seri kesin degildir. Parti icindeki "21" seri sayilmaz.
  function sktOncesi(ai, metin, alanlar) {
    const tarihAi = metin.slice(-8, -6);
    if (metin.length > 8 && ['11', '15'].includes(tarihAi) && alanlar[tarihAi] === undefined && tarihMi(metin.slice(-6)) &&
        metin.slice(-6) <= alanlar['17'] && alanlar['17'].slice(0, 2) - metin.slice(-6, -4) <= 10) {
      return sktOncesi(ai, metin.slice(0, -8), { ...alanlar, [tarihAi]: metin.slice(-6), belirsiz: true });
    }
    const obur = digeri(ai);
    if (alanlar[obur] === undefined && (ai === '21' || metin.length > 20)) {
      for (let i = metin.indexOf(obur, 1); i !== -1; i = metin.indexOf(obur, i + 1)) {
        const [a, b] = [metin.slice(0, i), metin.slice(i + 2)];
        if (alanGecerliMi(ai, a) && alanGecerliMi(obur, b)) return { ...alanlar, [ai]: a, [obur]: b, belirsiz: true };
      }
    }
    return alanGecerliMi(ai, metin) ? { ...alanlar, [ai]: metin } : null;
  }

  // Hic GS yok: SKT okunmadiysa parti/seri, ardindaki "17 + tarih"e kadardir; SKT okunduysa kalan metin tek alandir.
  function ayiricisizAyristir(s) {
    let alanlar = {};
    while (SABIT_UZUNLUK[s.slice(0, 2)]) {
      const ai = s.slice(0, 2);
      if (alanlar[ai] !== undefined) return TARIH_AI.has(ai) ? { ...alanlar, [ai]: null } : null;
      const deger = s.slice(2, 2 + SABIT_UZUNLUK[ai]);
      if (ai === '01' && !alanGecerliMi(ai, deger)) return null;
      alanlar = { ...alanlar, [ai]: deger };
      s = s.slice(2 + deger.length);
    }
    const ai = s.slice(0, 2);
    if (!s || alanlar['17'] !== undefined || !DEGISKEN.has(ai)) return kalaniAyristir(s, alanlar);

    const govde = s.slice(2);
    let ilk = null;
    for (let i = govde.indexOf('17', 1); i !== -1; i = govde.indexOf('17', i + 1)) {
      const skt = govde.slice(i + 2, i + 8);
      if (!/^\d+$/.test(skt) || (skt.length < 6 && i + 2 + skt.length < govde.length)) continue;
      const onceki = govde.slice(0, i);
      // Arka arkaya iki SKT: hangisinin dogru oldugu bilinemez
      const yinelenen = /17\d\d(0[1-9]|1[0-2])([0-2]\d|3[01])$/.test(onceki.slice(1));
      const kalan = skt.length < 6 ? alanlar : kalaniAyristir(govde.slice(i + 8), { ...alanlar, [ai]: '', 17: skt });
      const sonuc = kalan && sktOncesi(ai, onceki, { ...kalan, [ai]: undefined, 17: skt });
      if (!sonuc) continue;
      if (ilk && (yinelenen || !tarihMi(skt))) continue;
      if (ilk) return { ...ilk, belirsiz: true };
      // Takvimde olmayan ya da yarim SKT kendi yerindeyse kod reddedilir, tarih seri/partiye gomulmez
      if (yinelenen || !tarihMi(skt)) return { ...sonuc, 17: yinelenen ? null : skt };
      ilk = sonuc;
    }
    return ilk || kalaniAyristir(s, alanlar);
  }

  function parantezliAyristir(s) {
    const alanlar = {};
    const re = /\((\d{2})\)([^(]*)/g;
    let m;
    let eslesen = '';
    while ((m = re.exec(s)) !== null) {
      if (Object.hasOwn(alanlar, m[1])) return null;
      alanlar[m[1]] = m[2].trim();
      eslesen += m[0];
    }
    if (eslesen.replace(/\s/g, '') !== s.replace(/\s/g, '')) return null;
    for (const [ai, deger] of Object.entries(alanlar)) {
      if ((ai === '01' || DEGISKEN.has(ai)) && !alanGecerliMi(ai, deger)) return null;
    }
    return alanlar;
  }

  function karekodAlanlari(ham) {
    const s = normallestir(ham);
    if (!s || s.length > 240) return null;
    if (s.startsWith('(')) return parantezliAyristir(s);
    return ayiriciliMetin(ham).includes(GS) ? ayiriciliAyristir(s) : ayiricisizAyristir(s);
  }

  // Takvim doğrulaması ayrıştırmadan sonra yapılır. Böylece ayırıcı kaybolduğunda
  // takvim dışı bir tarih geriye izleme sırasında seri/parti alanına yutulmaz.
  const tarihHatasi = (alanlar) => [...TARIH_AI].some((ai) => Object.hasOwn(alanlar, ai) && !tarihCevir(alanlar[ai]));

  function karekodOlustur(alanlar) {
    const gtin = alanlar['01'];
    return {
      gtin,
      // Turkiye'deki ilac barkodlari EAN-13; GTIN-14 basindaki 0 atilinca elde edilir
      barkod: gtin.startsWith('0') ? gtin.slice(1) : gtin,
      seri_no: alanlar['21'] || null,
      parti_no: alanlar['10'] || null,
      skt: tarihCevir(alanlar['17']),
      uretim_tarihi: tarihCevir(alanlar['11']),
      ...(alanlar.belirsiz && alanlar['21'] ? { seri_belirsiz: true } : {})
    };
  }

  function karekodCoz(ham) {
    const alanlar = karekodAlanlari(ham);
    return alanlar?.['01'] && !tarihHatasi(alanlar) ? karekodOlustur(alanlar) : null;
  }

  // Okutulan metin GS1 karekoda benziyor mu (sembol on eki, GS ayirici, parantezli bicim ya da 01+14 hane)
  function karekodMu(metin) {
    const t = String(metin || '').trim();
    const s = normallestir(t);
    return /^\][A-Za-z]\d/.test(t) || t.includes(GS) || s.includes(GS) || s.startsWith('(01)') || /^01\d{14}/.test(s);
  }

  // Seri numarasiz duz barkod (EAN-13, EAN-8, GTIN-14)
  const barkodMu = (metin) => /^\d{8}$|^\d{12,14}$/.test(String(metin || '').trim());

  // Raf kodu yalnızca şube kataloğundaki bir kaydı işaret eder.
  const RAF_ETIKETI_ONEKI = 'ECZAM-RAF:1:';
  const rafEtiketiMetni = (ham) => String(ham ?? '').trim().replace(/^\]Q\d/, '');
  const rafEtiketiMi = (ham) => rafEtiketiMetni(ham).startsWith(RAF_ETIKETI_ONEKI);
  const rafEtiketiKimligiGecerli = (id) => typeof id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
  function rafEtiketiCoz(ham) {
    const metin = rafEtiketiMetni(ham);
    const id = metin.slice(RAF_ETIKETI_ONEKI.length);
    return metin.startsWith(RAF_ETIKETI_ONEKI) && rafEtiketiKimligiGecerli(id) ? id : null;
  }

  function rafOkumasiCoz(ham) {
    if (rafEtiketiMi(ham)) return { hata: 'raf_etiketi' };
    const alanlar = karekodAlanlari(ham);
    if (alanlar?.['01']) {
      if (!alanlar['17'] || tarihHatasi(alanlar)) {
        return { hata: 'skt_belirsiz', gtin: alanlar['01'], seri_no: alanlar['21'] || null, parti_no: alanlar['10'] || null };
      }
      const { seri_belirsiz: belirsiz, ...karekod } = karekodOlustur(alanlar);
      // Tahmin edilen seriyle ayni serili kutu "zaten sayildi" denip dusmesin: kutu serisiz sayilir
      return { karekod: belirsiz ? { ...karekod, seri_no: null } : karekod };
    }
    if (karekodMu(ham)) return { hata: 'bozuk' };
    if (barkodMu(ham)) return { barkod: String(ham).trim() };
    return { hata: 'tanimsiz' };
  }

  // GTIN karsilastirma anahtari: bastaki sifirlar atilir (EAN-13 ile GTIN-14 ayni urunu gosterir)
  const gtinAnahtar = (g) => String(g || '').replace(/\D/g, '').replace(/^0+/, '');

  return { karekodCoz, rafOkumasiCoz, karekodMu, barkodMu, gtinAnahtar, normallestir, tarihCevir, GS,
    RAF_ETIKETI_ONEKI, rafEtiketiCoz, rafEtiketiMi, rafEtiketiKimligiGecerli };
});
