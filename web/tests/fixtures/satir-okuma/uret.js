'use strict';
// Sentetik alış faturası metinleri: çeşitli sütun dizilişleri, 1-60 satır ve sayı sütunlarında tohumlu OCR karıştırması.
const { satirMaliyeti, kurus, para } = require('../../../server/faturaMaliyet');

function rastgele(tohum) {
  let a = tohum >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Adında, başında ve sonunda sayı geçen kurgusal ürünler
const URUNLER = ['ORNEKSIN 500 MG 20 FILM TABLET', 'DENEMOL KREM 30 G', 'TESTAMIN B12 5 AMPUL', 'ORNEKVIT D3 50.000 IU DAMLA', 'DENEKAST 4 MG 28 TABLET',
  'TESTODERM 0,1 KREM 15 G', '3 M DENEME BANT 5 CM', 'ORNEKPRIL 10 MG 28 TABLET', 'DENEPAR SURUP 150 ML', '5 HTP DENEME KAPSUL 60', 'TESTOKSIL 1000 MG 10 FLAKON',
  'ORNEK MASKE 50 LI', 'DENEVIT C 1000', 'KURGUFEN 100 MG/5 ML SURUP'];
const tr = (n) => {
  const [t, k] = Number(n).toFixed(2).split('.');
  return `${t.replace(/\B(?=(\d{3})+$)/g, '.')},${k}`;
};
// Diziliş: başlık satırı ve hücre sırası. u: birim yazılır, y: oranlar % ile yazılır, bas: başlık okunmuş mu
const DUZENLER = [
  { ad: 'iskontolu', baslik: 'Sıra Ürün Adı Miktar Birim Fiyat İsk. % KDV % Tutar', s: 'qpDKt', sira: 1 },
  { ad: 'iskontosuz', baslik: 'Sıra Ürün Adı Miktar Birim Fiyat KDV % Tutar', s: 'qpKt', sira: 1 },
  { ad: 'mf', baslik: 'Sıra Ürün Adı Miktar MF Birim Fiyat İsk. % KDV % Tutar', s: 'qMpDKt', sira: 1 },
  { ad: 'mf-psf', baslik: 'Ürün Adı Miktar MF PSF Birim Fiyat İsk. % KDV % Tutar', s: 'qMSpDKt' },
  { ad: 'psf-sonda', baslik: 'Ürün Adı Miktar MF Birim Fiyat İsk. % KDV % Tutar PSF', s: 'qMpDKtS' },
  { ad: 'kdv-once', baslik: 'Sira Ürün Adı Miktar Birim Fiyat KDV % İsk. % Tutar', s: 'qpKDt', sira: 1 },
  { ad: 'fiyat-once', baslik: 'Ürün Adı Birim Fiyat Miktar İsk. % KDV % Tutar', s: 'pqDKt' },
  { ad: 'bozuk-baslik', baslik: 'Siıra Ürün Adı Mıktar Birim Fiyat isk. % KDV % Tular', s: 'qpDKt', sira: 1 },
  { ad: 'baska-baslik', baslik: 'No Ürün Adet Fiyat İskonto KDV Tutar', s: 'qpDKt', sira: 1, y: 1 },
  { ad: 'basliksiz', baslik: '', s: 'qpDKt' },
  { ad: 'basliksiz-sirali', baslik: '', s: 'qpKt', sira: 1 },
  { ad: 'termal-uc', termal: 3 },
  { ad: 'termal-iki', termal: 2 }
];
// Barkod sütunlu dizilişler: barkod adın önünde (bar 1) ya da arkasında (bar 2); adlar "1 FLAKON" gibi sayı + birimle biter
const BARKODLU = [
  { ad: 'barkod-psf', baslik: 'Barkod Malzeme / Hizmet Açıklaması Adet PSF B.Fiyat İsk % Net Tutar KDV %', s: 'qSpDtK', bar: 1 },
  { ad: 'sira-barkod-mf', baslik: 'No Barkod No Mal Hizmet Cinsi PSF Miktar MF Br. Fiyat İsk % Tutar KDV %', s: 'SqMpDtK', bar: 1, sira: 1 },
  { ad: 'ad-barkod', baslik: 'Sıra Ürün Adı Barkod Miktar Birim Fiyat İsk. % KDV % Tutar', s: 'qpDKt', bar: 2, sira: 1 },
  { ad: 'gtin-psf-sonda', baslik: 'GTIN Ürün Açıklaması Adet Fiyat KDV % Tutar PSF', s: 'qpKtS', bar: 1 }
];
const BARKODLU_URUNLER = ['TESTASEF 1000 MG 1 FLAKON', '3M DENEMON KREM 28 G', '0,1 DENEKORT POMAD 30 G', '7 GUN VITAMIN 30 KAPSUL', 'TESTOMAX 2X1 14 SASE', 'ORNEKSOL %0,9 100 ML SET',
  'ORNEKVIT D3 50.000 IU 1 AMPUL', 'B12 DENEVIT 1000 MCG 10 AMPUL', 'DENEKAST 4 MG 28 TABLET'];
function ean13(govde) {
  const t = [...govde].reduce((x, c, i) => x + Number(c) * (i % 2 ? 3 : 1), 0);
  return govde + ((10 - (t % 10)) % 10);
}
const HARFLER = { 0: ['O', 'o', 'Q', 'D'], 1: ['T', 'I', 'l', '|'], 5: ['S'], 8: ['B'], 2: ['Z'] };
const RAKAMLAR = { 0: '8', 1: '7', 2: '7', 3: '8', 5: '6', 6: '5', 7: '1', 8: '3', 9: '4', 4: '9' };

// tur 'harf': rakam yerine benzer harf; 'rakam': rakam yerine benzer başka rakam. oran: rakam başına olasılık
function faturaUret({ duzen, satir, tohum, oran = 0, tur = 'harf', toplamli = true }) {
  const r = rastgele(tohum);
  const d = [...DUZENLER, ...BARKODLU].find((x) => x.ad === duzen);
  const sec = (liste) => liste[Math.floor(r() * liste.length)];
  const boz = (hucre) => hucre.replace(/\d/g, (h) => {
    if (r() >= oran) return h;
    return tur === 'rakam' ? RAKAMLAR[h] : HARFLER[h] ? sec(HARFLER[h]) : h;
  }).replace(/^%(?=\d)/, (y) => (oran && r() < oran * 3 ? sec(['*', '4', '9', '96']) : y));
  const kalemler = [];
  const ekler = [];
  const metin = [];
  const kdvler = new Map();
  let net = 0n;
  for (let i = 0; i < satir; i++) {
    const urunler = d.bar ? BARKODLU_URUNLER : URUNLER;
    const ad = urunler[(i + Math.floor(r() * 3)) % urunler.length];
    const q = sec([1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 50, 100]);
    const p = Math.round((4 + r() * (r() < 0.2 ? 3000 : 300)) * 100) / 100;
    const D = d.termal || !d.s.includes('D') ? null : sec([0, 0, 0, 5, 10, 12, 2.5]);
    const M = d.termal ? sec([0, 0, 0, 1, 2]) : d.s.includes('M') ? sec([0, 0, 0, 1, 2, 5]) : 0;
    const K = sec([10, 10, 10, 20, 1]);
    const S = Math.round(p * 135) / 100;
    const t = satirMaliyeti({ miktar: q, birim_fiyat: p, iskonto_orani: D }).hesaplanan_tutar;
    kdvler.set(K, (kdvler.get(K) || 0n) + kurus(t));
    net += kurus(t);
    kalemler.push([ad, q, M, p, D || 0, K, t]);
    if (d.termal) {
      const adet = `${boz(String(q))}${M ? `+${boz(String(M))}` : ''} AD x ${boz(tr(p))}`;
      const vergi = `${boz(`%${K}`)} ${boz(tr(t))}`;
      metin.push(ad, ...(d.termal === 3 ? [adet, vergi] : [`${adet} ${vergi}`]));
      continue;
    }
    const y = d.y ? '%' : '';
    const hucre = { q: String(q), p: tr(p), D: `${y}${String(D).replace('.', ',')}`, K: `${y}${K}`, t: tr(t), M: String(M), S: tr(S) };
    const bar = d.bar ? ean13(`869200${String((tohum % 1000) * 100 + i).padStart(6, '0')}`) : null;
    if (bar) ekler.push({ barkod: bar, psf: d.s.includes('S') ? S : null });
    metin.push([...(d.sira ? [String(i + 1)] : []), ...(d.bar === 1 ? [bar] : []), ad, ...(d.bar === 2 ? [bar] : []), ...[...d.s].map((h) => boz(hucre[h]))].join(' '));
  }
  const kdv = para([...kdvler].reduce((x, [o, m]) => x + kurus(satirMaliyeti({ tutar: para(m), kdv_orani: o }).kdv_tutari), 0n));
  const baslik = { kdv_haric: para(net), kdv, toplam: para(net + kurus(kdv)) };
  const ust = ['--- SAYFA 1 ---', 'ÖRNEK ECZA DEPOSU A.Ş.', 'VKN: 4445556667', `Fatura No: SET2026${String(tohum % 1e9).padStart(9, '0')}`, 'Fatura Tarihi: 10.12.2026', 'SAYIN', 'DENEME ECZANESİ'];
  const alt = toplamli ? [`KDV Matrahı: ${tr(baslik.kdv_haric)}`, `Hesaplanan KDV: ${tr(kdv)}`, `Ödenecek Tutar: ${tr(baslik.toplam)} TL`] : [];
  return { metin: [...ust, ...(d.baslik ? [d.baslik] : []), ...metin, ...alt].join('\n'), kalemler, baslik, ekler };
}

module.exports = { faturaUret, DUZENLER, BARKODLU, rastgele };
