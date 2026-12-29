'use strict';
// Fatura satırını hesapla çözer. OCR'ın sayı sütunlarında karıştırdığı işaretler (T/I/l/| = 1, O/o/Q/D = 0, S = 5, B = 8,
// Z = 2, oran önündeki "*", "4", "9", "96" = %) yalnız ADAY okumadır; hangisinin doğru olduğuna
// miktar × birim fiyat × (1 − iskonto) = tutar hesabı, KDV oranında da belgenin KDV toplamı karar verir.
// Hesabın tek başına doğrulamadığı okuma kullanılmaz: satır kalır, şüpheli hücre boş bırakılır.
const { sayiCoz } = require('./faturaOku');
const { satirMaliyeti, kurus, para } = require('./faturaMaliyet');

const HARF_RAKAM = { T: '1', t: '1', I: '1', İ: '1', ı: '1', i: '1', l: '1', '|': '1', O: '0', o: '0', Q: '0', D: '0', S: '5', s: '5', B: '8', Z: '2', z: '2' };
const HARF = /[TtIİıil|OoQDSsBZz]/g;
const KDV_ORANLARI = [0, 1, 10, 20];
const EN_COK_ADAY = 4000;
const yakin = (a, b) => {
  const x = kurus(a);
  const y = kurus(b);
  return x !== null && y !== null && x - y <= 2n && y - x <= 2n;
};
const katlaAscii = (s) => String(s || '').toLocaleUpperCase('tr-TR').replace(/[ÇĞİÖŞÜÂÎÛ]/g, (h) => ({ Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U', Â: 'A', Î: 'I', Û: 'U' })[h]);

// Hücre rakam gibi mi okunur: en az bir rakam ya da yalnız karışan harflerden oluşan en çok üç karakter ("TO", "o")
function hucreMi(tok) {
  if (/^[%*]?-?[\dTtIİıil|OoQDSsBZz.,+?#_]+%?$/.test(tok)) return /\d/.test(tok) || tok.replace(/[%*]/g, '').length <= 3;
  return /^\*{2,}$/.test(tok);
}
const paraMi = (tok) => hucreMi(tok) && /[\dTtIİıil|OoQDSsBZz?#_][.,][\dTtIİıil|OoQDSsBZz?#]{2}$/.test(tok);

function rakamlastir(tok) {
  const degisim = (tok.match(HARF) || []).length;
  return { yeni: tok.replace(HARF, (h) => HARF_RAKAM[h]), degisim };
}

function sayiAdaylari(tok) {
  const adaylar = [];
  const ekle = (ham, ek) => {
    const { yeni: duz, degisim } = rakamlastir(ham);
    // Kuruş virgülü nokta okunmuş binlikli tutarın başka okuması yoktur: "2.666.64" = 2.666,64
    const yeni = duz.replace(/^(-?\d{1,3}(?:\.\d{3})+)\.(\d{2})$/, '$1,$2');
    const noktali = yeni !== duz;
    if (!/^-?\d+(?:[.,]\d+)*$/.test(yeni)) return;
    const deger = sayiCoz(yeni);
    if (deger !== null) adaylar.push({ deger, yeni, degisim: degisim + ek, ham: tok, ...(noktali ? { noktali } : {}) });
  };
  ekle(tok, 0);
  // Para simgesi harf okunabilir: "t21,35" hem 121,35 hem ₺21,35 adayıdır
  if (/^[tT]\d[\d.,]*[.,]\d{2}$/.test(tok)) ekle(tok.slice(1), 1);
  return adaylar;
}
const paraAdaylari = (tok) => sayiAdaylari(tok).filter((a) => a.deger >= 0 && /[.,]\d{1,4}$/.test(a.yeni));
const miktarAdaylari = (tok) => sayiAdaylari(tok).filter((a) => a.deger > 0 && a.deger < 100000 && !/[.,]\d{3}/.test(a.yeni));
// Zincir iskontonun ("10+5+5") birleşik yüzdesi. İki haneye yuvarlanan oran (18,775 -> 18,78) satır hesabını bozar; maliyet
// hesabının tuttuğu sekiz ondalık kalır.
const birlesikOran = (oranlar) => Math.round((1 - oranlar.reduce((kalan, o) => kalan * (1 - o / 100), 1)) * 1e10) / 1e8;
function oranAdaylari(tok) {
  const yalin = tok.replace(/^%|%$/g, '');
  const liste = [];
  const ekle = (parca, ek) => {
    if (!parca) return;
    for (const a of sayiAdaylari(parca)) if (a.deger >= 0 && a.deger <= 100) liste.push({ ...a, ham: tok, degisim: a.degisim + ek });
  };
  ekle(yalin, 0);
  if (yalin === tok) for (const on of [/^\*/, /^[xX×]/, /^96/, /^[49]/]) if (on.test(tok)) ekle(tok.replace(on, ''), 1);
  // Zincir iskonto ("10+5")
  if (/^\d{1,2}(?:[.,]\d+)?(?:\+\d{1,2}(?:[.,]\d+)?)+$/.test(yalin)) {
    liste.push({ deger: birlesikOran(yalin.split('+').map(sayiCoz)), yeni: yalin, ham: tok, degisim: 0 });
  }
  return liste;
}
const kdvAdaylari = (tok) => oranAdaylari(tok).filter((a) => KDV_ORANLARI.includes(a.deger) && /^\d+(?:[.,]0+)?$/.test(a.yeni)).sort((a, b) => a.degisim - b.degisim);

// "5+1" miktar hücresi: ücretli adet + mal fazlası
function miktarHucresi(tok) {
  const m = tok.match(/^([^+]+)\+([^+]+)$/);
  if (!m) return { adaylar: miktarAdaylari(tok), mf: null };
  return { adaylar: miktarAdaylari(m[1]), mf: m[2] };
}

// Satır sonundaki hücreleri sütunlara eşler. birimMi: adetten sonra yazılan birim sözcüğünü tanır.
// Boş bırakılabilen MF ve iskonto hücreleri OCR'da düşebilir; o seçenekler de hesapla denenir.
function hizalamalar(parcalar, sutunlar, birimMi) {
  const yerler = [];
  parcalar.forEach((p, i) => { if (!(i > 0 && birimMi(p) && hucreMi(parcalar[i - 1]))) yerler.push(i); });
  const bos = ['mf', 'iskonto_orani'].filter((a) => sutunlar.includes(a));
  const cikti = [];
  for (let m = 0; m < 1 << bos.length; m++) {
    const dolu = sutunlar.filter((a) => !bos.some((b, j) => b === a && m & (1 << j)));
    const bas = yerler.length - dolu.length;
    if (bas < 1) continue;
    const secilen = yerler.slice(bas);
    const ad = parcalar.slice(0, secilen[0]).join(' ');
    if (!/\p{L}{3}/u.test(ad) || secilen[0] < (parcalar.adUzunlugu || 0)) continue;
    const hucre = Object.fromEntries(dolu.map((a, j) => [a, parcalar[secilen[j]]]));
    const birim = birimMi(parcalar[secilen[dolu.indexOf('miktar')] + 1] || '') || null;
    cikti.push({ ad, hucre, birim, ilk: secilen[0], tam: dolu.length === sutunlar.length });
  }
  return cikti;
}

// Tek hizalamadaki aday okumalardan hesabı tutanlar
function hesabiTutanlar({ ad, hucre, birim, tam = true }, basliksiz) {
  const mh = miktarHucresi(hucre.miktar);
  if (mh.mf !== null && hucre.mf !== undefined) return [];
  const pl = paraAdaylari(hucre.birim_fiyat);
  const tl = hucre.tutar === undefined ? [null] : paraAdaylari(hucre.tutar);
  const dl = hucre.iskonto_orani === undefined ? [null] : oranAdaylari(hucre.iskonto_orani);
  const nl = hucre.net === undefined ? [null] : paraAdaylari(hucre.net);
  const ql = basliksiz ? mh.adaylar.filter((a) => /^\d{1,5}$/.test(a.yeni)) : mh.adaylar;
  if (!pl.length || !tl.length || !dl.length || !nl.length || ql.length * pl.length * tl.length * dl.length * nl.length > EN_COK_ADAY) return [];
  const cozumler = [];
  for (const q of ql) for (const p of pl) for (const d of dl) for (const n of nl) for (const t of tl) {
    const isk = d ? d.deger : null;
    if (n && !yakin(satirMaliyeti({ miktar: 1, birim_fiyat: p.deger, iskonto_orani: isk }).hesaplanan_tutar, n.deger)) continue;
    if (t) {
      const dogrudan = yakin(satirMaliyeti({ miktar: q.deger, birim_fiyat: p.deger, iskonto_orani: isk }).hesaplanan_tutar, t.deger);
      const netten = n && yakin(satirMaliyeti({ miktar: q.deger, birim_fiyat: n.deger }).hesaplanan_tutar, t.deger);
      if (!dogrudan && !netten) continue;
    } else if (!n || q.degisim) continue; // tutar sütunu yoksa düzeltilmiş adet doğrulanamaz
    // Sıfır tutarı her adet ve (iskonto %100 ise) her fiyat verir: 0 = 0 düzeltilmiş okumayı doğrulamaz
    if ((t || n).deger === 0 && (q.degisim || (p.degisim && p.deger > 0))) continue;
    const secim = { miktar: q, birim_fiyat: p, iskonto_orani: d, tutar: t };
    cozumler.push({
      ad, birim, hucre, tam, mfHam: mh.mf ?? hucre.mf, secim,
      maliyet: q.degisim + p.degisim + (d?.degisim || 0) + (n?.degisim || 0) + (t?.degisim || 0)
    });
  }
  return cozumler;
}

const bosMeta = () => ({ belirsiz: [], duzeltilen: [], hesaplanan: [] });
// Hesapla doğrulanamayan hücre (MF, PSF): açık rakam olduğu gibi alınır, harfli ya da eksi okuma boş kalır
function dogrudanHucre(k, alan, ham, tamsayi = false) {
  const a = sayiAdaylari(ham).find((x) => !x.degisim && x.deger >= 0 && (tamsayi ? Number.isInteger(x.deger) && x.deger < 100000 : true));
  k[alan] = a ? a.deger : null;
  if (!a) k._meta.belirsiz.push(alan);
  else if (a.noktali) k._meta.duzeltilen.push({ alan, ham, yeni: a.yeni });
}
// KDV oranı satır hesabına girmez: açık okuma alınır, düzeltilmiş okuma belgenin KDV toplamıyla doğrulanana dek bekler
// (birden çok aday varsa yazılı KDV tutarını veren öne geçer: "t0,00" hem 10 hem 0 olabilir)
const kdvTutarinaUyan = (ham, tutarHam, tutar) => kdvAdaylari(ham).find((o) => paraAdaylari(tutarHam).some((a) => yakin(satirMaliyeti({ tutar, kdv_orani: o.deger }).kdv_tutari, a.deger)));
function kdvHucresi(k, ham, tutarHam) {
  const a = (tutarHam !== undefined && k.tutar !== null && kdvTutarinaUyan(ham, tutarHam, k.tutar)) || kdvAdaylari(ham)[0];
  k.kdv_orani = a && !a.degisim ? a.deger : null;
  if (k.kdv_orani !== null) return;
  k._meta.belirsiz.push('kdv_orani');
  if (a) k._meta.kdv_aday = { oran: a.deger, ham };
}

function kalemYap(c) {
  const k = {
    _meta: bosMeta(), urun_adi: c.ad, barkod: null, miktar: c.secim.miktar.deger, mf: 0, birim: c.birim, birim_fiyat: c.secim.birim_fiyat.deger, psf: null,
    iskonto_orani: c.secim.iskonto_orani ? c.secim.iskonto_orani.deger : null, kdv_orani: null, kdv_tutari: null,
    tutar: c.secim.tutar ? c.secim.tutar.deger : null, parti_no: null, skt: null
  };
  for (const [alan, a] of Object.entries(c.secim)) if (a?.degisim || a?.noktali) k._meta.duzeltilen.push({ alan, ham: a.ham, yeni: a.yeni });
  if (c.mfHam !== undefined && c.mfHam !== null) {
    // Tek başına "o" sıfırdan başka rakam olamaz; diğer harfli okumalar doğrulanamadığından boş kalır
    if (/^[oO]$/.test(c.mfHam)) k._meta.duzeltilen.push({ alan: 'mf', ham: c.mfHam, yeni: '0' });
    else dogrudanHucre(k, 'mf', c.mfHam, true);
  }
  if (c.hucre.psf !== undefined) dogrudanHucre(k, 'psf', c.hucre.psf);
  if (c.hucre.kdv_orani !== undefined) kdvHucresi(k, c.hucre.kdv_orani, c.hucre.kdv_tutari);
  k._meta.degisim = c.maliyet;
  if (c.hucre.kdv_orani === undefined && c.hucre.kdv_tutari !== undefined && k.tutar !== null) {
    // Oran sütunu yok: yazılı KDV tutarını satır tutarından yalnız bir yasal oran veriyorsa oran odur
    const a = paraAdaylari(c.hucre.kdv_tutari).find((x) => !x.degisim);
    const oranlar = a ? KDV_ORANLARI.filter((o) => yakin(satirMaliyeti({ tutar: k.tutar, kdv_orani: o }).kdv_tutari, a.deger)) : [];
    if (oranlar.length === 1) (k.kdv_orani = oranlar[0], k._meta.hesaplanan.push('kdv_orani'));
    else k._meta.belirsiz.push('kdv_orani');
  }
  kdvTutariHesapla(k);
  if (c.hucre.kdv_tutari !== undefined && k.tutar !== null) {
    // Yazılı KDV tutarı yalnız oran ve satır tutarıyla uyuşuyorsa alınır
    const a = paraAdaylari(c.hucre.kdv_tutari).find((x) => k.kdv_tutari !== null && yakin(x.deger, k.kdv_tutari));
    k._meta.hesaplanan = k._meta.hesaplanan.filter((x) => x !== 'kdv_tutari');
    k.kdv_tutari = a ? a.deger : null;
    if (!a) k._meta.belirsiz.push('kdv_tutari');
  }
  return k;
}
function kdvTutariHesapla(k) {
  if (k.tutar === null || k.kdv_orani === null) return;
  k.kdv_tutari = satirMaliyeti({ tutar: k.tutar, kdv_orani: k.kdv_orani }).kdv_tutari;
  k._meta.hesaplanan.push('kdv_tutari');
}

// Hesabı tutan tek okuma varsa kalemi döner. secenek.basliksiz: sütun sırası başlıktan değil varsayılan dizilişten gelir.
function satiriHesaplaCoz(parcalar, sutunlar, birimMi, secenek = {}) {
  let cozumler = hizalamalar(parcalar, sutunlar, birimMi).flatMap((h) => hesabiTutanlar(h, secenek.basliksiz));
  if (secenek.basliksiz) {
    cozumler = cozumler.filter((c) => {
      const son = c.ad.split(' ').pop();
      if (paraMi(son) && !/%/.test(son)) return false; // para hücresi ürün adında kalmış: diziliş bu değil
      if (c.hucre.kdv_orani !== undefined && !kdvAdaylari(c.hucre.kdv_orani).length) return false;
      if (c.mfHam !== undefined && c.mfHam !== null && !miktarAdaylari(c.mfHam).length && !/^[0Oo]$/.test(c.mfHam)) return false;
      if (c.hucre.psf !== undefined && !paraAdaylari(c.hucre.psf).some((a) => a.deger >= c.secim.birim_fiyat.deger)) return false;
      return c.hucre.kdv_tutari === undefined || Boolean(kdvTutarinaUyan(c.hucre.kdv_orani, c.hucre.kdv_tutari, c.secim.tutar.deger));
    });
  }
  if (!cozumler.length) return null;
  // Bütün sütunları dolu hizalama hesabı tutuyorsa önce gelir (adet ile MF aynı sayıysa "5 5" iki hücredir); arada birim
  // sözcüğü varsa ("5 AMPUL 5") baştaki sayı ürün adının da olabilir, seçim yapılmaz
  // Adet hücresinde hiç rakam yoksa ("TB" = 18) hücre ürün adının son sözcüğü olabilir: öncelik verilmez, az düzeltilen kazanır
  const dolu = (c) => Number(c.tam && !c.birim && /\d/.test(c.hucre.miktar));
  cozumler.sort((a, b) => dolu(b) - dolu(a) || a.maliyet - b.maliyet);
  const imza = (c) => JSON.stringify([c.ad, c.mfHam ?? null, ...Object.values(c.secim).map((a) => a?.deger ?? null), c.hucre.kdv_orani ?? null]);
  if (cozumler.some((c) => c.maliyet === cozumler[0].maliyet && dolu(c) === dolu(cozumler[0]) && imza(c) !== imza(cozumler[0]))) return null;
  const k = kalemYap(cozumler[0]);
  k._meta.tam = cozumler[0].tam;
  k._meta.mf_dustu = sutunlar.includes('mf') && cozumler[0].hucre.mf === undefined && cozumler[0].mfHam == null;
  k._meta.mf_ikili = cozumler[0].tam && cozumler.some((c) => !c.tam);
  return k;
}

// ---- Okunamayan adet: yazılı tutar ÷ net birim tek bir tam sayı veriyorsa hesaplanır (her zaman uyarıyla) ----
// Adet hücresinde rakam yerine kalan iz: "↑", "|", "?" ya da bir hanesi okunamayan "1?"
const adetIzi = (tok) => /^[^\p{L}\d%]+$/u.test(tok) || (/^[\d?*#_]+$/.test(tok) && /[?*#_]/.test(tok));
const izeUyar = (tok, adet) => !/\d/.test(tok) || new RegExp(`^${tok.replace(/[?*#_]/g, '\\d')}$`).test(String(adet));
function tekAdet(birim_fiyat, tutar, iskonto_orani = null) {
  const net = Number(birim_fiyat) * (1 - (iskonto_orani || 0) / 100);
  if (!(net > 0) || !(tutar > 0)) return null;
  const adet = Math.round(tutar / net);
  const tutar_ = (n) => n > 0 && yakin(satirMaliyeti({ miktar: n, birim_fiyat, iskonto_orani }).hesaplanan_tutar, tutar);
  return adet < 100000 && tutar_(adet) && !tutar_(adet - 1) && !tutar_(adet + 1) ? adet : null;
}
// Adet hücresi iz olan ya da hiç okunmayan satır. Diğer hücreler harf düzeltmesiz okunmalıdır; olası dizilişler farklı sonuç
// veriyorsa null döner.
function adetiHesapla(parcalar, sutunlar, birimMi) {
  if (!['miktar', 'birim_fiyat', 'tutar'].every((a) => sutunlar.includes(a))) return null;
  const acik = (liste) => liste.find((a) => !a.degisim);
  const yerler = [];
  parcalar.forEach((p, i) => { if (!(i > 0 && birimMi(p) && adetIzi(parcalar[i - 1]))) yerler.push(i); });
  const bos = ['mf', 'iskonto_orani'].filter((a) => sutunlar.includes(a));
  const bulunan = new Map();
  for (const izli of [true, false]) for (let m = 0; m < 1 << bos.length; m++) {
    const dolu = sutunlar.filter((a) => !bos.some((b, j) => b === a && m & (1 << j)) && (izli || a !== 'miktar'));
    if (!izli && dolu.includes('mf')) continue; // tek tam sayının adet mi mal fazlası mı olduğu bilinmez
    const secilen = yerler.slice(yerler.length - dolu.length);
    if (yerler.length <= dolu.length) continue;
    const adParcalari = parcalar.slice(0, secilen[0]);
    const sonAd = adParcalari[adParcalari.length - (yerler.includes(secilen[0] - 1) ? 1 : 2)]; // izin birimi ("↑ KUTU") atlanır
    if (!/\p{L}{3}/u.test(adParcalari.join(' ')) || adetIzi(sonAd) || (!izli && hucreMi(sonAd))) continue;
    const hucre = Object.fromEntries(dolu.map((a, j) => [a, parcalar[secilen[j]]]));
    if (izli && !adetIzi(hucre.miktar)) continue;
    const p = acik(paraAdaylari(hucre.birim_fiyat));
    const t = acik(paraAdaylari(hucre.tutar));
    const i = hucre.iskonto_orani === undefined ? null : acik(oranAdaylari(hucre.iskonto_orani));
    const n = hucre.net === undefined ? null : acik(paraAdaylari(hucre.net));
    const k = hucre.kdv_orani === undefined ? null : acik(kdvAdaylari(hucre.kdv_orani));
    if (!p || !t || i === undefined || n === undefined || k === undefined || (hucre.psf !== undefined && !paraAdaylari(hucre.psf).length)) continue;
    const isk = i ? i.deger : null;
    if (n && !yakin(satirMaliyeti({ miktar: 1, birim_fiyat: p.deger, iskonto_orani: isk }).hesaplanan_tutar, n.deger)) continue;
    const adetler = new Set([tekAdet(p.deger, t.deger, isk), n && tekAdet(n.deger, t.deger)].filter(Boolean));
    // Tek yüzde okunduysa KDV değil iskonto da olabilir; o okuma başka adet veriyorsa hesap kesin değildir
    if (!adetler.size) continue;
    if (!n && !i && k?.deger && sutunlar.includes('iskonto_orani')) adetler.add(tekAdet(p.deger, t.deger, k.deger) ?? [...adetler][0]);
    if (adetler.size !== 1) continue;
    const [adet] = adetler;
    if (!adet || (izli && !izeUyar(hucre.miktar, adet))) continue;
    const birim = izli ? birimMi(parcalar[secilen[dolu.indexOf('miktar')] + 1] || '') || null : null;
    const c = { ad: adParcalari.join(' '), birim, hucre, tam: false, mfHam: hucre.mf, maliyet: 0, secim: { miktar: { deger: adet }, birim_fiyat: p, iskonto_orani: i, tutar: t } };
    bulunan.set(JSON.stringify([c.ad, adet, p.deger, isk, t.deger, k?.deger ?? null]), c);
  }
  if (bulunan.size !== 1) return null;
  const k = kalemYap([...bulunan.values()][0]);
  if (sutunlar.includes('mf') && k.mf !== null && [...bulunan.values()][0].mfHam === undefined) (k.mf = null, k._meta.belirsiz.push('mf'));
  k._meta.adet_hesap = true;
  return k;
}

// Satır tablo kalemine benziyor mu: ad + sonda en az üç sayı hücresi, en az ikisi kuruşlu
function hucreBasi(parcalar, birimMi) {
  let bas = parcalar.length;
  while (bas > 1 && (hucreMi(parcalar[bas - 1]) || birimMi(parcalar[bas - 1]))) bas--;
  return bas;
}
const sonHucreler = (parcalar, birimMi) => parcalar.slice(hucreBasi(parcalar, birimMi)).filter((p) => hucreMi(p));
// Hücresi eksik satırda adın bittiği yer: "5 KUTU" adettir, "20 AMPUL" adın parçası olabilir
const SATIS_BIRIMI = /^(?:KUTU|KUT|KT|ADET|AD|PKT|KOLI|KARTON|PAKET|PAK|PK)\.?$/;
function adSonu(parcalar, birimMi) {
  let son = hucreBasi(parcalar, birimMi);
  while (son < parcalar.length && birimMi(parcalar[son])) son++;
  while (birimMi(parcalar[son + 1] || '') && !SATIS_BIRIMI.test(katlaAscii(parcalar[son + 1]))) son += 2;
  return son;
}
function kalemeBenzer(parcalar, birimMi) {
  const son = sonHucreler(parcalar, birimMi);
  const iz = adetIzi(parcalar[hucreBasi(parcalar, birimMi) - 1] || 'x') ? 1 : 0;
  return son.length + iz >= 3 && son.filter(paraMi).length >= 2 && /\p{L}{3}/u.test(parcalar.slice(0, parcalar.length - son.length).join(' '));
}
// Başlığı bilinen tabloda en çok bir hücresi eksik satır: tek para hücresi kalsa da kalemdir
function hucresiEksikKalem(parcalar, sutunlar, birimMi) {
  let bas = parcalar.length;
  while (bas > 1 && (hucreMi(parcalar[bas - 1]) || adetIzi(parcalar[bas - 1]) || birimMi(parcalar[bas - 1]))) bas--;
  const son = parcalar.slice(bas).filter((p) => hucreMi(p) || adetIzi(p));
  return son.length >= Math.max(3, sutunlar.length - 1) && son.some((p) => paraMi(p) && /\d/.test(p)) && /\p{L}{3}/u.test(parcalar.slice(0, bas).join(' '));
}

const BENZER_RAKAM = { 0: '869', 1: '74', 2: '7', 3: '89', 4: '19', 5: '63', 6: '580', 7: '12', 8: '036', 9: '0348' };
function kusurluHucreler(k, hucre, mh) {
  if (k.tutar === null) return [];
  const alanlar = { miktar: [mh.mf === null ? hucre.miktar : hucre.miktar.split('+')[0], miktarAdaylari], birim_fiyat: [hucre.birim_fiyat, paraAdaylari], tutar: [hucre.tutar, paraAdaylari] };
  if (hucre.iskonto_orani !== undefined) alanlar.iskonto_orani = [hucre.iskonto_orani, oranAdaylari];
  const degerler = { miktar: k.miktar, birim_fiyat: k.birim_fiyat, iskonto_orani: k.iskonto_orani, tutar: k.tutar };
  return Object.entries(alanlar).filter(([alan, [ham, adaylar]]) => [...ham].some((h, i) => [...(BENZER_RAKAM[h] || '')].some((yeni) => adaylar(ham.slice(0, i) + yeni + ham.slice(i + 1)).some((a) => {
    const d = { ...degerler, [alan]: a.deger };
    return yakin(satirMaliyeti({ miktar: d.miktar, birim_fiyat: d.birim_fiyat, iskonto_orani: d.iskonto_orani }).hesaplanan_tutar, d.tutar);
  })))).map(([alan]) => alan);
}

// Hesabı tutmayan satır düşürülmez: açık okunan hücreler kalır, şüpheli hücre boş bırakılır (meta.supheli).
function supheliKalem(parcalar, sutunlar, birimMi) {
  const son = sonHucreler(parcalar, birimMi);
  const h = hizalamalar(parcalar, sutunlar, birimMi).find((x) => x.tam);
  const k = { _meta: { ...bosMeta(), supheli: true }, urun_adi: null, barkod: null, miktar: null, mf: null, birim: null, birim_fiyat: null, psf: null, iskonto_orani: null, kdv_orani: null, kdv_tutari: null, tutar: null, parti_no: null, skt: null };
  if (!h || son.length < sutunlar.length) {
    // Hücre eksik: hangi sayının hangi sütun olduğu bilinmez; yalnız sondaki tutar açıksa alınır
    // Hücre sayısı tamsa ve okunamayanlar yalnız iz ise adın nerede bittiği bellidir ("TABLET 7 ↑ 10 149,45")
    k.urun_adi = h && Object.values(h.hucre).every((x) => hucreMi(x) || adetIzi(x)) ? h.ad : parcalar.slice(0, adSonu(parcalar, birimMi)).join(' ');
    const t = sutunlar[sutunlar.length - 1] === 'tutar' ? paraAdaylari(parcalar[parcalar.length - 1]).find((a) => !a.degisim) : null;
    k.tutar = t ? t.deger : null;
    k._meta.belirsiz.push('miktar', 'birim_fiyat', ...(sutunlar.includes('kdv_orani') ? ['kdv_orani'] : []), ...(t ? [] : ['tutar']));
    return k;
  }
  k.urun_adi = h.ad;
  k.birim = h.birim;
  const mh = miktarHucresi(h.hucre.miktar);
  const al = (alan, adaylar) => {
    const a = adaylar.find((x) => !x.degisim);
    k[alan] = a ? a.deger : null;
    if (!a) k._meta.belirsiz.push(alan);
  };
  al('miktar', mh.adaylar);
  // Fiyat hücresinde para yoksa sütunlar kaymıştır; adet sanılan sayı adın parçası olabilir
  if (k.miktar !== null && !paraMi(h.hucre.birim_fiyat)) (k.miktar = null, k._meta.belirsiz.push('miktar'));
  al('birim_fiyat', paraAdaylari(h.hucre.birim_fiyat));
  if (h.hucre.iskonto_orani !== undefined) al('iskonto_orani', oranAdaylari(h.hucre.iskonto_orani));
  if (h.hucre.tutar !== undefined) al('tutar', paraAdaylari(h.hucre.tutar));
  const mf = mh.mf ?? h.hucre.mf;
  if (mf !== undefined) dogrudanHucre(k, 'mf', mf, true);
  if (h.hucre.psf !== undefined) dogrudanHucre(k, 'psf', h.hucre.psf);
  if (h.hucre.kdv_orani !== undefined) kdvHucresi(k, h.hucre.kdv_orani);
  // Hepsi açık rakam ama hesap tutmuyor: bir rakam başka rakam okunmuştur. Hangi hücredeki tek benzer rakam değişince hesap
  // tutuyorsa o hücreler boş kalır (değiştirilmiş değer yazılmaz); bulunamazsa yazılı tutar kalır, fiyat boş bırakılır.
  // Tutar da net fiyat da yoksa karşılaştırılacak hesap, dolayısıyla çelişki yoktur.
  if ((h.hucre.tutar ?? h.hucre.net) !== undefined && !k._meta.belirsiz.some((a) => ['miktar', 'birim_fiyat', 'iskonto_orani', 'tutar'].includes(a))) {
    k._meta.celiskili = true;
    const kusurlu = kusurluHucreler(k, h.hucre, mh);
    if (kusurlu.length && !(kusurlu.length === 1 && kusurlu[0] === 'birim_fiyat')) {
      for (const alan of kusurlu) k[alan] = null;
      k._meta.belirsiz.push(...kusurlu);
    } else {
      // Fiyat ve tutar başka bir tam adedi veriyorsa okunan sayı adet değil adın parçası olabilir ("ORNEKSIN 20")
      const baska = tekAdet(k.birim_fiyat, k.tutar, k.iskonto_orani);
      k._meta.okunan_fiyat = k.birim_fiyat;
      if (baska && baska !== k.miktar) {
        k.miktar = null;
        k._meta.belirsiz.push('miktar');
        delete k._meta.okunan_fiyat;
      }
      k.birim_fiyat = null;
      k._meta.belirsiz.push('birim_fiyat');
    }
  }
  // Adet × net fiyat yazılı tutarı vermiyorsa ya da başlıktaki sütundan çok sayı hücresi varsa (tanınmayan sütun) adet kesin değildir
  const net = h.hucre.net === undefined ? null : paraAdaylari(h.hucre.net).find((a) => !a.degisim);
  const celiski = net && k.miktar && k.tutar !== null && !yakin(satirMaliyeti({ miktar: k.miktar, birim_fiyat: net.deger }).hesaplanan_tutar, k.tutar);
  if (k.miktar !== null && (celiski || son.length > sutunlar.length)) {
    k.miktar = null;
    k._meta.belirsiz.push('miktar');
    delete k._meta.okunan_fiyat;
  }
  kdvTutariHesapla(k);
  return k;
}

// ---- Başlığı tanınmayan tablo: olası sütun dizilişleri bütün satırlarda denenir, en çok satırı tutan kullanılır ----
const DIZILIS = Object.entries({
  q: 'miktar', p: 'birim_fiyat', t: 'tutar', K: 'kdv_orani', D: 'iskonto_orani', M: 'mf', S: 'psf', V: 'kdv_tutari', N: 'net'
});
const DIZILISLER = ['qpt', 'qpKt', 'qpDt', 'qpDKt', 'qpKDt', 'qpKVt', 'qpDKVt', 'qMpt', 'qMpKt', 'qMpDt', 'qMpDKt', 'qMpKDt', 'qMpDKVt',
  'SqpKt', 'SqpDKt', 'SqMpDKt', 'qSpKt', 'qSpDKt', 'qMSpDKt', 'qpDNKt', 'qMpDNKt', 'pqt', 'pqKt', 'pqDt', 'pqDKt', 'pqKDt', 'SpqDKt',
  'qptK', 'qpDtK', 'qMptK', 'qMpDtK', 'qpKtS', 'qpDKtS', 'qMpDKtS', 'qMpDKNtS']
  .map((d) => [...d].map((h) => DIZILIS.find(([k]) => k === h)[1]));

function ilkCozum(bicimler, coz) {
  for (const b of bicimler) {
    const k = coz(b);
    if (k) return k;
  }
  return null;
}
// satirlar: Map(sıra -> hücreleri ayırmanın olası biçimleri; ilk tutan kullanılır). Dönüş: { sutunlar, kalemler: Map } ya da null (birden çok diziliş eşit ölçüde tutuyorsa)
function dizilisBul(satirlar, birimMi, kdvToplami = null) {
  let en = [];
  const dolu = (d) => [...d.kalemler.values()].filter((k) => k._meta.tam).length;
  const sira = (a, b) => a.kalemler.size - b.kalemler.size || dolu(a) - dolu(b);
  for (const sutunlar of DIZILISLER) {
    const kalemler = new Map();
    for (const [i, bicimler] of satirlar) {
      const k = ilkCozum(bicimler, (parcalar) => satiriHesaplaCoz(parcalar, sutunlar, birimMi, { basliksiz: true }));
      if (k) kalemler.set(i, k);
    }
    const d = { sutunlar, kalemler };
    if (!kalemler.size || (en.length && sira(d, en[0]) < 0)) continue;
    if (en.length && sira(d, en[0]) > 0) en = [];
    en.push(d);
  }
  if (!en.length) return null;
  if (en.length > 1 && kdvToplami !== null) {
    const uyan = en.filter((d) => kdvToplamiTutar([...d.kalemler.values()].map((k) => ({ tutar: k.tutar, oran: k.kdv_orani ?? k._meta.kdv_aday?.oran ?? null })), kdvToplami));
    if (uyan.length) en = uyan;
  }
  const imza = (d) => JSON.stringify([...d.kalemler].map(([i, k]) => [i, k.urun_adi, k.miktar, k.mf, k.birim_fiyat, k.iskonto_orani || 0, k.kdv_orani ?? k._meta.kdv_aday?.oran ?? null, k.tutar]));
  return en.every((d) => imza(d) === imza(en[0])) ? en[0] : null;
}

// Satır KDV'leri (satır satır ya da oran başına yuvarlanmış) belgenin KDV toplamını verir mi. indirim: belge altı iskonto
function kdvToplamiTutar(satirlar, kdvToplami, indirim = 0) {
  if (kdvToplami === null || !satirlar.length || satirlar.some((s) => s.tutar === null || s.oran === null)) return false;
  const brut = satirlar.reduce((t, s) => t + kurus(s.tutar), 0n);
  const isk = kurus(indirim) || 0n;
  const oranli = new Map();
  let satirSatir = 0n;
  for (const s of satirlar) {
    satirSatir += kurus(satirMaliyeti({ tutar: s.tutar, kdv_orani: s.oran }).kdv_tutari);
    oranli.set(s.oran, (oranli.get(s.oran) || 0n) + kurus(s.tutar));
  }
  const grup = [...oranli].reduce((t, [oran, matrah]) => t + kurus(satirMaliyeti({ tutar: para(matrah), kdv_orani: oran }).kdv_tutari), 0n);
  const hedef = kurus(kdvToplami);
  const uyar = (x) => x - hedef <= 2n && hedef - x <= 2n;
  if (isk > 0n && isk < brut) return [satirSatir, grup].some((x) => uyar((x * (brut - isk) + brut / 2n) / brut));
  return uyar(satirSatir) || uyar(grup);
}

// ---- Termal fiş: ad / adet x fiyat / oran tutar (iki ya da üç satır) ----
const T_SAYI = '[\\dTtIİıil|OoQDSsBZz.,]+';
const TERMAL_ADET = new RegExp(`^(${T_SAYI})(?:\\s*\\+\\s*(${T_SAYI}))?\\s*(?:(AD|ADET|KT|KUTU)\\.?\\s*)?[xX×*]\\s*(${T_SAYI})$`, 'i');
const TERMAL_ORAN = new RegExp(`^((?:%\\s*)?\\S{1,4})\\s+(${T_SAYI})$`);
const TERMAL_TEK = new RegExp(`^(${T_SAYI}(?:\\s*\\+\\s*${T_SAYI})?\\s*(?:(?:AD|ADET|KT|KUTU)\\.?\\s*)?[xX×*]\\s*${T_SAYI})\\s+((?:%\\s*)?\\S{1,4}\\s+${T_SAYI})$`, 'i');
// Adedi okunamayan fiş kalemi: "↑ AD x 20,00" / "%10 60,00" (oran ve tutar aynı satırda da olabilir)
const TERMAL_IZLI = new RegExp(`^([^\\p{L}\\d\\s]{1,3})?\\s*(?:(AD|ADET|KT|KUTU)\\.?\\s*)?[xX×*]\\s*(${T_SAYI})(?:\\s+((?:%\\s*)?\\S{1,4}\\s+${T_SAYI}))?$`, 'iu');
function termalAdetsiz(ad, alt1, alt2) {
  const m = String(alt1 || '').match(TERMAL_IZLI);
  const v = m && String(m[4] || alt2 || '').match(TERMAL_ORAN);
  if (!v || !paraMi(m[3]) || !paraMi(v[2])) return null;
  const oranHam = v[1].replace(/\s+/g, '');
  const [p, t] = [m[3], v[2]].map((x) => paraAdaylari(x).find((a) => !a.degisim));
  if (!p || !t || !kdvAdaylari(oranHam).length) return null;
  const adet = tekAdet(p.deger, t.deger);
  const k = kalemYap({ ad, birim: m[2] ? katlaAscii(m[2]) : null, hucre: { kdv_orani: oranHam }, maliyet: 0, secim: { miktar: { deger: adet }, birim_fiyat: p, tutar: t } });
  if (adet) k._meta.adet_hesap = true;
  else {
    Object.assign(k, { birim_fiyat: null });
    k._meta.belirsiz.push('miktar', 'birim_fiyat');
    k._meta.supheli = true;
  }
  return { kalem: k, supheli: !adet, devam: m[4] ? 1 : 2 };
}
// Fiyatı okunamayan fiş kalemi ("2 x ??" / "%10 91,20"): açık okunan adet ve tutar kalır, fiyat boş bırakılır
const TERMAL_FIYATSIZ = /^(\d{1,4})\s*(?:(AD|ADET|KT|KUTU)\.?\s*)?[xX×*]\s*([\d?*#_.,]*[?#_][\d?*#_.,]*)(?:\s+(.+))?$/i;
function termalFiyatsiz(ad, alt1, alt2) {
  const m = String(alt1 || '').match(TERMAL_FIYATSIZ);
  const v = m && String(m[4] || alt2 || '').match(TERMAL_ORAN);
  if (!v || !paraMi(v[2])) return null;
  const oranHam = v[1].replace(/\s+/g, '');
  if (!kdvAdaylari(oranHam).length) return null;
  const kalem = supheliKalem(['URUN', m[1], '0?,??', oranHam, v[2]], ['miktar', 'birim_fiyat', 'kdv_orani', 'tutar'], () => null);
  Object.assign(kalem, { urun_adi: ad, birim: m[2] ? katlaAscii(m[2]) : null });
  return { kalem, supheli: true, devam: m[4] ? 1 : 2 };
}
// Oranı yazılmayan ya da okunamayan fiş kalemi ("3 AD x 54,20" / "162,60"): adet ve fiyat açıksa kalır, oran boş bırakılır
function termalOransiz(ad, m, alt2) {
  const yalin = /^\d[\d.,]*$/.test(String(alt2 || '')) && paraMi(alt2) ? alt2 : null;
  const kalem = supheliKalem(['URUN', m[2] ? `${m[1]}+${m[2]}` : m[1], m[4], ...(yalin ? [yalin] : [])], ['miktar', 'birim_fiyat', ...(yalin ? ['tutar'] : [])], () => null);
  Object.assign(kalem, { urun_adi: ad, birim: m[3] ? katlaAscii(m[3]) : null });
  if (yalin && kalem._meta.celiskili && yakin(satirMaliyeti({ miktar: kalem.miktar, birim_fiyat: kalem._meta.okunan_fiyat }).hesaplanan_tutar, kalem.tutar)) {
    kalem.birim_fiyat = kalem._meta.okunan_fiyat;
    delete kalem._meta.okunan_fiyat;
    delete kalem._meta.celiskili;
    kalem._meta.belirsiz = kalem._meta.belirsiz.filter((a) => a !== 'birim_fiyat');
  }
  kalem._meta.belirsiz.push('kdv_orani', ...(yalin ? [] : ['tutar']));
  return { kalem, supheli: true, devam: yalin ? 2 : 1 };
}
// Dönüş: null (termal kalem biçimi değil) ya da { kalem, supheli, devam: satır sayısı }; oran/tutar satırı okunamadıysa kalem null
function termalCoz(ad, alt1, alt2) {
  let m = String(alt1 || '').match(TERMAL_ADET);
  let v = m ? String(alt2 || '').match(TERMAL_ORAN) : null;
  let devam = 2;
  if (!m || !v) {
    const tek = String(alt1 || '').match(TERMAL_TEK);
    if (!tek) return m && paraMi(m[4]) ? termalOransiz(ad, m, alt2) : termalAdetsiz(ad, alt1, alt2) || termalFiyatsiz(ad, alt1, alt2);
    m = tek[1].match(TERMAL_ADET);
    v = tek[2].match(TERMAL_ORAN);
    devam = 1;
    if (!m || !v) return null;
  }
  const oranHam = v[1].replace(/\s+/g, '');
  if (!hucreMi(m[1]) || !paraMi(m[4]) || !paraMi(v[2]) || !(kdvAdaylari(oranHam).length || /^\D?\d{1,4}$/.test(oranHam))) return { kalem: null, supheli: true, devam };
  const hucre = { miktar: m[1], birim_fiyat: m[4], kdv_orani: oranHam, tutar: v[2] };
  const cozumler = hesabiTutanlar({ ad, hucre, birim: m[3] ? katlaAscii(m[3]) : null }, false).sort((a, b) => a.maliyet - b.maliyet);
  const tek = cozumler.length && (cozumler.length === 1 || cozumler[1].maliyet > cozumler[0].maliyet);
  // Oranı okunamayan satırın hesabı tutsa da biçim kesin değildir; satır oranı boş kalarak şüpheli sayılır
  if (tek) {
    const k = kalemYap({ ...cozumler[0], mfHam: m[2] ?? null });
    const supheli = !kdvAdaylari(oranHam).length;
    if (supheli) k._meta.supheli = true;
    return { kalem: k, supheli, devam };
  }
  const kalem = supheliKalem(['URUN', m[2] ? `${m[1]}+${m[2]}` : m[1], m[4], oranHam, v[2]], ['miktar', 'birim_fiyat', 'kdv_orani', 'tutar'], () => null);
  kalem.urun_adi = ad;
  return { kalem, supheli: true, devam };
}

// İki kuruşluk pay içinde kalan ama yuvarlamayla açıklanamayan fark: yarım kuruştan büyük birim fiyat yuvarlaması olmaz.
// Belge toplamı da aynı farkı gösteriyorsa satırın bir hanesi yanlış okunmuştur. Dönüş: satır sıraları
function kurusSuphesi(kalemler, { kdv_haric = null, iskonto = null }) {
  const farklar = kalemler.map((k) => {
    if (!(k.miktar > 0) || k.birim_fiyat === null || k.tutar === null || k._meta?.net_fiyat || k._meta?.kdv_dahil) return 0;
    const h = kurus(satirMaliyeti({ miktar: k.miktar, birim_fiyat: k.birim_fiyat, iskonto_orani: k.iskonto_orani }).hesaplanan_tutar);
    return h === null ? 0 : Number(kurus(k.tutar) - h);
  });
  const toplam = kdv_haric === null || kalemler.some((k) => k.tutar === null) ? 0
    : Number(kalemler.reduce((t, k) => t + kurus(k.tutar), 0n) - kurus(kdv_haric) - (kurus(iskonto || 0) || 0n));
  return kalemler.flatMap((k, i) => {
    const f = farklar[i];
    const buyuk = Math.abs(f);
    return buyuk && buyuk <= 2 && (buyuk > k.miktar / 2 + (k.iskonto_orani ? 1 : 0) || f === toplam) ? [i] : [];
  });
}

// ---- Belge hesabı: bekleyen KDV oranları ve tek şüpheli satır belge toplamlarıyla kesinleşir ----
function belgeyleKesinlestir(kalemler, { kdv_haric = null, kdv = null, toplam = null, iskonto = null }) {
  const kdvToplami = kdv ?? (toplam !== null && kdv_haric !== null ? para(kurus(toplam) - kurus(kdv_haric)) : null);
  const supheliler = kalemler.filter((k) => k._meta?.okunan_fiyat !== undefined);
  if (supheliler.length === 1 && kdv_haric !== null && kalemler.every((k) => k.tutar !== null)) {
    const [k] = supheliler;
    const brut = kurus(kdv_haric) + (kurus(iskonto || 0) || 0n);
    const kalan = para(brut - kalemler.reduce((t, x) => t + (x === k ? 0n : kurus(x.tutar)), 0n));
    const hesap = satirMaliyeti({ miktar: k.miktar, birim_fiyat: k._meta.okunan_fiyat, iskonto_orani: k.iskonto_orani }).hesaplanan_tutar;
    if (!yakin(kalan, k.tutar) && yakin(kalan, hesap)) {
      // Belge toplamı adet × fiyatı doğruluyor: yanlış okunan hücre tutardır
      k.birim_fiyat = k._meta.okunan_fiyat;
      k.tutar = null;
      k.kdv_tutari = null;
      k._meta.belirsiz = [...k._meta.belirsiz.filter((a) => a !== 'birim_fiyat'), 'tutar'];
    }
  }
  const bekleyen = kalemler.filter((k) => k._meta?.kdv_aday && k.kdv_orani === null);
  if (bekleyen.length && kdvToplamiTutar(kalemler.map((k) => ({ tutar: k.tutar ?? null, oran: k.kdv_orani ?? k._meta?.kdv_aday?.oran ?? null })), kdvToplami, iskonto || 0)) {
    for (const k of bekleyen) {
      const { oran, ham } = k._meta.kdv_aday;
      k.kdv_orani = oran;
      k._meta.belirsiz = k._meta.belirsiz.filter((a) => a !== 'kdv_orani');
      k._meta.duzeltilen.push({ alan: 'kdv_orani', ham, yeni: `%${oran}` });
      kdvTutariHesapla(k);
    }
  }
}

// ---- Sıra numarası ----
// adlar: ürün adları (baştaki sayı duruyor). Yalnız satırlar boyunca birer artan ya da "Sıra/No" sütunundan gelen sayı atılır;
// "3 M BANT" gibi sayıyla başlayan ürün adı korunur. Dönüş: [{ ad, supheli }]
// Tablo çizgisi harf okunup sıra numarasına yapışabilir ("F1 ORNEKOL"): yalnız kod sütunu yoksa ve öbür bütün satırlar
// (en az iki) kendi sıra numarasını taşıyorsa atılır.
function siraNumaralariniAyir(adlar, sirali, kodSutunu = true) {
  const onler = adlar.map((ad) => {
    const m = String(ad || '').match(/^\s*(\S{1,3}?)([.)]?)\s+(?=.*\p{L}{3})/u);
    if (!m || (m[2] && !/\d/.test(m[1]))) return null; // "B. ORNEK" ad kısaltmasıdır
    let sayi = /^\d{1,3}$/.test(m[1]) ? Number(m[1]) : null;
    let harfli = false;
    if (sayi === null && sirali) {
      const { yeni } = rakamlastir(m[1]);
      if (/^\d{1,3}$/.test(yeni)) [sayi, harfli] = [Number(yeni), true];
    }
    return sayi === null ? null : { sayi, harfli, noktali: Boolean(m[2]), uzunluk: m[0].length };
  });
  const sayac = new Map();
  onler.forEach((o, j) => { if (o && !o.harfli) sayac.set(o.sayi - j, (sayac.get(o.sayi - j) || 0) + 1); });
  // Başlıkta sıra sütunu yoksa sayılar 1'den başlayıp satırların çoğunda birer artmalı (ilk satır okunamadıysa hepsinde)
  const destek = sayac.get(1) || 0;
  const numarali = sirali || (destek >= 2 && destek * 2 >= adlar.length) || (adlar.length >= 3 && [...sayac.values()].includes(adlar.length)) || (adlar.length === 1 && onler[0]?.sayi === 1);
  const komsu = (j, yon) => {
    for (let x = j + yon; x >= 0 && x < onler.length; x += yon) if (onler[x] && !onler[x].harfli) return { sayi: onler[x].sayi, noktali: onler[x].noktali, uzaklik: x - j };
    return null;
  };
  const yapisik = adlar.map((ad, j) => (onler[j] ? null : String(ad || '').match(/^\s*[FILJ](\d{1,2})\s+(?=\p{L}{3})/u)));
  const yapisikAtilir = (j) => yapisik[j] && !kodSutunu && Number(yapisik[j][1]) === j + 1 && adlar.length >= 3
    && onler.every((o, x) => x === j || o && !o.harfli && o.sayi === x + 1);
  return adlar.map((ad, j) => {
    const o = onler[j];
    if (yapisikAtilir(j)) return { ad: String(ad).slice(yapisik[j][0].length) };
    if (!o) return { ad };
    const kisa = String(ad).slice(o.uzunluk);
    const onceki = komsu(j, -1);
    const sonraki = komsu(j, 1);
    const artar = (n) => n && n.sayi - o.sayi === n.uzaklik;
    // Başlıksız listede "2." yalnız noktalı komşusuyla birer artıyorsa sıradır; "3. DERECE" gibi ad başı kalır
    if (!numarali) return { ad: o.noktali && [onceki, sonraki].some((n) => n?.noktali && artar(n)) ? kisa : ad };
    // Arada okunamayan satır varsa sıra atlayabilir; başlıkta sıra sütunu varken iki komşunun arasındaki sayı yine sıradır
    const arada = sirali && onceki && sonraki && onceki.sayi < o.sayi && o.sayi < sonraki.sayi;
    const yalniz = !onceki && !sonraki && !o.harfli && (sirali || o.sayi === 1);
    if (o.sayi === j + 1 || artar(onceki) || artar(sonraki) || arada || yalniz) return { ad: kisa };
    return { ad, supheli: sirali && !o.harfli };
  });
}

// ---- Barkod sütunu ----
const barkodSutunuVar = (satir) => /(?:^|\s)(?:BARKODU?|BARK0D|GTIN|EAN(?:-?13)?)(?=\s|$)/.test(katlaAscii(satir)) && !/\d{3}/.test(satir);
// Adın başındaki ya da sonundaki barkod hücresi addan ayrılır. sutun: başlıkta barkod sütunu var (kontrol hanesi tutmayan ya
// da eksik okunan numara da addan çıkar ama kaydedilmez); yoksa yalnız geçerli barkod ayrılır.
function barkoduAyir(ad, sutun, gecerli) {
  const parcalar = String(ad || '').split(/\s+/);
  const coz = (tok) => {
    const { yeni } = rakamlastir(tok);
    return (tok.match(/\d/g) || []).length >= 6 && /^\d{8,14}$/.test(yeni) ? yeni : null;
  };
  const dene = (bas, son) => {
    const ham = parcalar.slice(bas, son).join('');
    const no = coz(ham);
    const tek = son - bas === 1;
    if (!no || !/\p{L}{3}/u.test([...parcalar.slice(0, bas), ...parcalar.slice(son)].join(' '))) return null;
    const gecer = gecerli(no);
    if (!gecer && !(sutun && tek)) return null;
    return { ad: [...parcalar.slice(0, bas), ...parcalar.slice(son)].join(' '), barkod: gecer ? no : null };
  };
  const n = parcalar.length;
  // Boşlukla bölünmüş okuma ("8691000 000002") yalnız birleşince geçerliyse barkoddur
  const sonuc = dene(0, 1) || dene(n - 1, n) || (sutun && n > 2 ? dene(0, 2) || dene(n - 2, n) : null);
  return sonuc || { ad, barkod: null };
}
// ---- Raf (yer) sütunu ----
const rafSutunuVar = (satir) => {
  const k = katlaAscii(satir).replace(/[|]/g, ' ').replace(/\s+/g, ' ').trim();
  return /^(?:(?:SIRA(?: NO)?|S\.?NO|NO|SN|#)\.? )?(?:RAF )?YER[I1L](?= )/.test(k) && (k.match(/\b(?:URUN|ISIM|MAL|MIKTAR|ADET|FIYAT\w*|TUTAR\w*|PSF|DSF|KDV)\b/g) || []).length >= 2;
};
// Yalnız başlıkta "Yeri" sütunu varken: "4DG- ORNEKSOL" -> "ORNEKSOL". Raf kodu rakam ve harf içerir; 3M, 0,1, 7 GUN gibi ad başları kalır.
const RAF_KODU = /^(?:(?=[A-Z]*\d)(?=\d*[A-Z])(?!3M)[A-Z\d]{2,5}(?:\s?-(?=\s)|-[A-Z]?\d{1,3}[A-Z]?(?:-(?=\s))?(?=\s))|\d{1,2}(?!(?:MG|ML|GR|IU|KG|CC|LI|LU|LIK|LUK|GUN|MCG)\s)[A-Z]{2,3}\d{0,2}(?=\s))\s+/;
function rafKodunuAyir(ad) {
  const kalan = String(ad || '').replace(RAF_KODU, '');
  return /\p{L}{3}/u.test(kalan) ? kalan : ad;
}

// ---- Dozdaki O harfi: "2OMG", "1O ML", "5OO MG" -> 0. Yalnız rakamla başlayıp ölçü birimiyle biten parçada ----
const dozHarfiDuzelt = (ad) => String(ad || '').replace(/(?<![\p{L}\d])(\d[\dOo]*)(\s?)(?=(?:MG|MCG|ML|GR|G|IU|KG|CC)(?![\p{L}\d]))/giu, (_, sayi, bosluk) => sayi.replace(/[Oo]/g, '0') + bosluk);

// Eski okuma adın sonundaki "1 FLAKON" gibi parçayı miktar + birim sanıp adı kısaltmış olabilir. Hesapla bulunan sütun sınırı
// adı daha uzun gösteriyorsa ve fark yalnız sayı ile sözcükse tam ad, sayı hücreleri ada karışmışsa kısa ad döner.
function eksikAdiTamamla(kisa, uzun, barkod) {
  const sade = (ad) => String(ad || '').split(/\s+/).filter((p) => p !== barkod).join(' ');
  const [k, tam] = [sade(kisa), sade(uzun)];
  const sirasiz = tam.replace(/^\d{1,3}\s+/, '');
  for (const t of [tam, sirasiz]) {
    const fazla = k.startsWith(`${t} `) ? k.slice(t.length).trim().split(' ') : [];
    if (fazla.length && fazla.every(hucreMi)) return t;
  }
  const yer = tam.indexOf(k);
  if (!k || yer < 0 || (yer > 0 && !/^\S{1,3}\s$/.test(tam.slice(0, yer)))) return null;
  const ek = tam.slice(yer + k.length);
  return /^(?:\s+\d+(?:[.,]\d+)?\s*\p{L}+){1,2}$/u.test(ek) ? k + ek : null;
}

// ---- Tablo başlığı sözcükleri: tek harfi bozuk okunan başlık ("Siıra", "Mıktar", "Tular") düzeltilir ----
const BASLIK_SOZCUKLERI = ['SIRA', 'URUN', 'MIKTAR', 'BIRIM', 'FIYAT', 'TUTAR', 'ISKONTO', 'ADET', 'BARKOD'];
function tekFark(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
}
function baslikDuzelt(satir) {
  const k = katlaAscii(satir).replace(/\s+/g, ' ').trim();
  if (/\d{2}/.test(k)) return null;
  const sozcukler = k.split(' ').map((s, i, hepsi) => {
    const m = s.match(/^([^A-Z0-9|]*)([A-Z0-9|]+)(.*)$/);
    if (!m) return s;
    if (/^K[DO0]V$/.test(m[2])) return `${m[1]}KDV${m[3]}`;
    if (/^[I1L|]SK$/.test(m[2])) return `${m[1]}ISK${m[3]}`;
    // "KDV Tutarı" kendi sütunudur; "Tutar" yapılırsa KDV oranı ile satır tutarı sanılır
    if (/^K[DO0]V$/.test(hepsi[i - 1]) && m[2].length === 6 && tekFark(m[2], 'TUTARI')) return `${m[1]}TUTARI${m[3]}`;
    const tam = BASLIK_SOZCUKLERI.find((b) => m[2].length >= 4 && tekFark(m[2], b));
    return tam ? `${m[1]}${tam}${m[3]}` : s;
  });
  const metin = sozcukler.join(' ');
  return BASLIK_SOZCUKLERI.filter((b) => sozcukler.some((s) => s.includes(b))).length >= 3 ? metin : null;
}
const SIRA_BASI = /^(?:SIRA(?:\s*NO\.?)?|S\.?\s?NO\.?|NO\.?|SN|#)(?=\s|$)/;
const siraBasligiMi = (duzeltilmis) => Boolean(duzeltilmis && SIRA_BASI.test(duzeltilmis));
// Esnek başlık: sütun adlarının sırası ("KDV Tutar" iki sütun, "KDV Tutarı" tek sütundur). Tanınmayan sütun varsa hesap tutmaz ve diziliş taramasına düşülür.
function esnekSutunlar(duzeltilmis) {
  if (!duzeltilmis) return null;
  const desen = /MAL\s*FAZLASI|\bM\.?F\b\.?|MIKTAR|ADET|NET\s*(?:BIRIM\s*)?FIYAT|(?:BIRIM\s*)?FIYATI?|ISKONTO|\bISK\b|KDV\s*TUTARI\b|\bKDV\b|(?:NET\s*)?TUTARI?|\bPSF\b/g;
  const ad = (s) => /^M\.?F|^MAL/.test(s) ? 'mf' : /^MIKTAR|^ADET/.test(s) ? 'miktar' : /^NET.*FIYAT/.test(s) ? 'net' : /FIYAT/.test(s) ? 'birim_fiyat'
    : /^ISK/.test(s) ? 'iskonto_orani' : /^KDV\s*TUTAR/.test(s) ? 'kdv_tutari' : /^KDV/.test(s) ? 'kdv_orani' : s === 'PSF' ? 'psf' : 'tutar';
  const sutunlar = [...duzeltilmis.matchAll(desen)].map((m) => ad(m[0]));
  if (new Set(sutunlar).size !== sutunlar.length || !['miktar', 'birim_fiyat', 'tutar'].every((a) => sutunlar.includes(a))) return null;
  // Oranı da KDV tutarı da olan e-fatura tablosunu genel satır çözücüsü okur (bedelsiz ve binlik adetli satırlar dahil)
  if (sutunlar.includes('kdv_orani') && sutunlar.includes('kdv_tutari')) return null;
  return sutunlar;
}
// Son para sütunu "KDV Tutarı" olan, satır tutarı sütunu bulunmayan başlık
const tutarSutunuYok = (duzeltilmis) => Boolean(duzeltilmis) && /\bKDV TUTARI\b/.test(duzeltilmis) && /MIKTAR|ADET/.test(duzeltilmis) && /FIYAT/.test(duzeltilmis)
  && !/TUTAR|TOPLAM|BEDEL/.test(duzeltilmis.replace(/\bKDV TUTARI\b/, ''));

module.exports = {
  birlesikOran, satiriHesaplaCoz, supheliKalem, kalemeBenzer, hucresiEksikKalem, termalCoz, dizilisBul, belgeyleKesinlestir, kurusSuphesi, ilkCozum, siraNumaralariniAyir,
  barkodSutunuVar, barkoduAyir, eksikAdiTamamla, tekFark, baslikDuzelt, siraBasligiMi, esnekSutunlar, tutarSutunuYok, adetIzi, izeUyar, tekAdet, adetiHesapla, rafSutunuVar, rafKodunuAyir, dozHarfiDuzelt, rakamlastir, SIRA_BASI, paraMi, hucreMi
};
