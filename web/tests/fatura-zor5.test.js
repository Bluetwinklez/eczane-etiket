'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.ECZANEM_DB_PATH = ':memory:';
const { metindenFaturaCoz, alanKaynaklari } = require('../server/faturaMetinCoz');
const { kurus } = require('../server/faturaMaliyet');
// Görevde sağlanan kurgusal OCR metinleri ve sabit beklentiler; dış klasöre bağımlı değildir.
const ornekler = {
  "J": {
    "metin": "--- SAYFA 1 ---\nKURGU ECZA DEPOSU A.Ş.\nVKN: 5554443332\nSAYIN: DENEME ECZANESİ\nFatura No: KRG2026000004177 15.12 teslim aldim √\nFatura Tarihi: 09.12.2026\nVade Tarihi: 09.03.2027\nÜrün Adı Miktar MF Birim Fiyat isk.% KDV% Tutar\nORNEKTAZ 1000 MG 14 TABLET 12 2 84,35 5,00 10 961,59\nDENEVIT D3 DAMLA 15 ML 6 131,90 10 791,40\nSAMPLEKS SAMPUAN 200 ML 3 245,50 10,00 20 662,85\nMal Hizmet Toplam Tutari: 2.415,84 TL\nHesaplanan KDV: 307,87 TL\nÖdenecek Tutar: 2.723,71 TL\n2 kutu eksik 168,70",
    "beklenen": {
      "fatura_no": "KRG2026000004177",
      "vkn": "5554443332",
      "tarih": "2026-12-09",
      "vade_tarihi": "2027-03-09",
      "kdv_haric": 2415.84,
      "kdv": 307.87,
      "toplam": 2723.71,
      "kalem": [
        [
          "ORNEKTAZ 1000 MG 14 TABLET",
          12,
          2,
          84.35,
          5,
          10,
          961.59
        ],
        [
          "DENEVIT D3 DAMLA 15 ML",
          6,
          0,
          131.9,
          0,
          10,
          791.4
        ],
        [
          "SAMPLEKS SAMPUAN 200 ML",
          3,
          0,
          245.5,
          10,
          20,
          662.85
        ]
      ]
    }
  },
  "K": {
    "metin": "--- SAYFA 1 ---\nTERMAL ÖRNEK DEPO LTD.\nVKN 2223334445\ne-Ar$iv No: TRM2026000009031\nTarih : 14/12/2026\nSaat : 16:42\nÖdeme : Havale 15 gün\nKURGUAL 5MG 28TB\n1 AD x 23,45 %10 23,45\nKURGUBL 10MG 30TB\n2 AD x 40,58 %10 81,16\nKURGUCL 20MG 20TB\n3 AD x 57,71 %10 173,13\nKURGUDL 40MG 28TB\n4 AD x 74,84 %10 299,36\nKURGUEL 5MG 30TB\n5 AD x 91,97 %10 459,85\nKURGUFL 10MG 20TB\n1+1 AD x 109,10 %10 109,10\nKURGUGL 20MG 28TB\n2 AD x 126,23 %20 252,46\nKURGUHL 40MG 30TB\n3 AD x 143,36 %10 430,08\nKURGUIL 5MG 20TB\n4 AD x 160,49 %10 641,96\nKURGUJL 10MG 28TB\n5 AD x 177,62 %10 888,10\nKURGUKL 20MG 30TB\n1 AD x 194,75 %10 194,75\nKURGULL 40MG 20TB\n2+1 AD x 211,88 %10 423,76\nKURGUML 5MG 28TB\n3 AD x 229,01 %10 687,03\nKURGUNL 10MG 30TB\n4 AD x 246,14 %20 984,56\nARA TOPLAM 5.648,75\nKDV 688,57\nGENEL TOPLAM 6.337,32",
    "beklenen": {
      "fatura_no": "TRM2026000009031",
      "vkn": "2223334445",
      "tarih": "2026-12-14",
      "vade_tarihi": "2026-12-29",
      "kdv_haric": 5648.75,
      "kdv": 688.57,
      "toplam": 6337.32,
      "kalem": [
        [
          "KURGUAL 5MG 28TB",
          1,
          0,
          23.45,
          0,
          10,
          23.45
        ],
        [
          "KURGUBL 10MG 30TB",
          2,
          0,
          40.58,
          0,
          10,
          81.16
        ],
        [
          "KURGUCL 20MG 20TB",
          3,
          0,
          57.71,
          0,
          10,
          173.13
        ],
        [
          "KURGUDL 40MG 28TB",
          4,
          0,
          74.84,
          0,
          10,
          299.36
        ],
        [
          "KURGUEL 5MG 30TB",
          5,
          0,
          91.97,
          0,
          10,
          459.85
        ],
        [
          "KURGUFL 10MG 20TB",
          1,
          1,
          109.1,
          0,
          10,
          109.1
        ],
        [
          "KURGUGL 20MG 28TB",
          2,
          0,
          126.23,
          0,
          20,
          252.46
        ],
        [
          "KURGUHL 40MG 30TB",
          3,
          0,
          143.36,
          0,
          10,
          430.08
        ],
        [
          "KURGUIL 5MG 20TB",
          4,
          0,
          160.49,
          0,
          10,
          641.96
        ],
        [
          "KURGUJL 10MG 28TB",
          5,
          0,
          177.62,
          0,
          10,
          888.1
        ],
        [
          "KURGUKL 20MG 30TB",
          1,
          0,
          194.75,
          0,
          10,
          194.75
        ],
        [
          "KURGULL 40MG 20TB",
          2,
          1,
          211.88,
          0,
          10,
          423.76
        ],
        [
          "KURGUML 5MG 28TB",
          3,
          0,
          229.01,
          0,
          10,
          687.03
        ],
        [
          "KURGUNL 10MG 30TB",
          4,
          0,
          246.14,
          0,
          20,
          984.56
        ]
      ]
    }
  },
  "L1": {
    "metin": "--- SAYFA 1 ---\nİKİZ ÖRNEK ECZA DEPOSU\nVergi No: 8889990001\nBelge No: IKZ2026000000808\nTarih: 11.12.2026\nÖdeme Tarihi: 25.01.2027\nÜrün Adı Miktar MF Birim Fiyat İsk.% KDV% Tutar\nORNEKPRIL 5 MG 30 TABLET 8 62,18 10 497,44\nDENEMOKS 875/125 MG 14 TABLET 10 1 118,40 3,00 10 1.148,48\nKURGUFEN 100 MG/5 ML SURUP 15 57,05 10 855,75\nORNEKDERM MASKE 50 LI 4 89,90 20 359,60\nMal Hizmet Toplam Tutari: 2.861,27 TL\nHesaplanan KDV: 322,09 TL\nÖdenecek Tutar: 3.183,36 TL",
    "beklenen": {
      "fatura_no": "IKZ2026000000808",
      "vkn": "8889990001",
      "tarih": "2026-12-11",
      "vade_tarihi": "2027-01-25",
      "kdv_haric": 2861.27,
      "kdv": 322.09,
      "toplam": 3183.36,
      "kalem": [
        [
          "ORNEKPRIL 5 MG 30 TABLET",
          8,
          0,
          62.18,
          0,
          10,
          497.44
        ],
        [
          "DENEMOKS 875/125 MG 14 TABLET",
          10,
          1,
          118.4,
          3,
          10,
          1148.48
        ],
        [
          "KURGUFEN 100 MG/5 ML SURUP",
          15,
          0,
          57.05,
          0,
          10,
          855.75
        ],
        [
          "ORNEKDERM MASKE 50 LI",
          4,
          0,
          89.9,
          0,
          20,
          359.6
        ]
      ]
    }
  },
  "L2": {
    "metin": "--- SAYFA 1 ---\nİKİZ ÖRNEK ECZA DEPOSU\nVergi No: 8889990001\nBelge No: IKZ2026000000808\nTarih: 11.12.2026\nÖdeme Tarihi: 25.01.2027\nÜrün Adı Miktar MF Birim Fiyat isk.% KDV% Tutar\nORNEKPRIL 5 MG 30 TABLET 8 62,18 10 497,44\nDENEMOKS 875/125 MG 14 TABLET 10 1 118,40 3.00 10 1.148,48\nKURGUFEN 100 MG/5 ML SURUP 15 57,05 10 855,75\nORNEKDERM MASKE 50 LI 4 89,90 20 359,60\nMal Hizmet Toplam Tutari: 2.861,27 TL\nHesaplanan KDV: 322,09 TL\nÖdenecek Tutar: 3.183,36 TL",
    "beklenen": {
      "fatura_no": "IKZ2026000000808",
      "vkn": "8889990001",
      "tarih": "2026-12-11",
      "vade_tarihi": "2027-01-25",
      "kdv_haric": 2861.27,
      "kdv": 322.09,
      "toplam": 3183.36,
      "kalem": [
        [
          "ORNEKPRIL 5 MG 30 TABLET",
          8,
          0,
          62.18,
          0,
          10,
          497.44
        ],
        [
          "DENEMOKS 875/125 MG 14 TABLET",
          10,
          1,
          118.4,
          3,
          10,
          1148.48
        ],
        [
          "KURGUFEN 100 MG/5 ML SURUP",
          15,
          0,
          57.05,
          0,
          10,
          855.75
        ],
        [
          "ORNEKDERM MASKE 50 LI",
          4,
          0,
          89.9,
          0,
          20,
          359.6
        ]
      ]
    }
  },
  "M": {
    "metin": "--- SAYFA 1 ---\nDÖVİZLİ ÖRNEK KOZMETİK A.Ş.\nVKN: 3334445556\nFatura No: DVZ2026000000321\nFatura Tarihi: 10.12.2026\nPara Birimi: EUR Döviz Kuru: 50,1234\nÖdeme: Peşin\nÜrün Adı Miktar Birim Fiyat KDV% Tutar\nIMPORTEX SERUM 30 ML 4 12,50 EUR 20 50,00 EUR\nIMPORTEX KREM 50 ML 6 8,75 EUR 20 52,50 EUR\nMal Hizmet Toplam Tutari: 102,50 EUR\nHesaplanan KDV: 20,50 EUR\nÖdenecek Tutar: 123,00 EUR\nMal Hizmet Toplam Tutari (TL): 5.137,65 TL\nHesaplanan KDV (TL): 1.027,53 TL\nÖdenecek Tutar (TL): 6.165,18 TL",
    "beklenen": {
      "fatura_no": "DVZ2026000000321",
      "vkn": "3334445556",
      "tarih": "2026-12-10",
      "vade_tarihi": null,
      "odeme": "pesin",
      "kdv_haric": 102.5,
      "kdv": 20.5,
      "toplam": 123,
      "kalem": [
        [
          "IMPORTEX SERUM 30 ML",
          4,
          0,
          12.5,
          0,
          20,
          50
        ],
        [
          "IMPORTEX KREM 50 ML",
          6,
          0,
          8.75,
          0,
          20,
          52.5
        ]
      ],
      "para_birimi": "EUR"
    }
  }
};

const alanlar = ['urun_adi', 'miktar', 'mf', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'tutar'];
// Kıyas aracında olduğu gibi yazılmamış iskonto sıfır etkiyle karşılaştırılır.
const deger = (k, a) => a === 'iskonto_orani' ? k[a] ?? 0 : k[a];
for (const [ad, { metin, beklenen: b }] of Object.entries(ornekler)) test(`zor5 ${ad}: başlık ve kalemler sabit beklentiyle aynı`, () => {
  const r = metindenFaturaCoz(metin);
  for (const a of ['fatura_no', 'tarih', 'vade_tarihi', 'kdv_haric', 'kdv', 'toplam']) assert.equal(r.baslik[a], b[a], a);
  assert.equal(r.baslik.tedarikci_vkn, b.vkn);
  assert.equal(r.baslik.para_birimi, b.para_birimi || 'TRY');
  if (b.odeme) assert.equal(r.baslik.odeme_sekli, b.odeme);
  assert.deepEqual(r.kalemler.map((k) => alanlar.map((a) => deger(k, a))), b.kalem);
  assert.equal(r.kalemler.reduce((t, k) => t + kurus(k.tutar), 0n), kurus(b.kdv_haric));
  if (ad === 'K') {
    assert.equal(r.kaynak.kalemler[0].satir.metin, 'KURGUAL 5MG 28TB');
  }
});

for (const birim of ['AD', 'KT', 'KUTU', 'ADET']) test(`zor5 termal ${birim}: MF, çarpı, boşluk ve yüzde çeşitleri`, () => {
  for (const carp of ['x', 'X', '×', '*']) for (const oran of ['%10', '% 10', '10']) {
    const ad = 'SENTETİK KUTU 5MG 28TB';
    const r = metindenFaturaCoz(`${ad}\n 2 + 1 ${birim} ${carp} 211,88  ${oran}  423,76 `);
    assert.equal(r.kalemler.length, 1, `${carp} ${oran}`);
    assert.deepEqual(alanlar.map((a) => deger(r.kalemler[0], a)), [ad, 2, 1, 211.88, 0, 10, 423.76]);
    assert.equal(r.kalemler[0].birim, birim);
  }
});

test('zor5 termal: farklı miktarlar ve OCR adedi mevcut kontrol işaretiyle korunur', () => {
  for (const [s, adet, mf, fiyat, tutar] of [
    ['1 AD x 23,45 %10 23,45', 1, 0, 23.45, 23.45],
    ['3KT*57,71 10 173,13', 3, 0, 57.71, 173.13],
    ['4 ADET × 74,84 %10 299,36', 4, 0, 74.84, 299.36],
    ['1+1 KUTU X 109,10 10 109,10', 1, 1, 109.1, 109.1],
    ['I AD x 23,45 %10 23,45', 1, 0, 23.45, 23.45]
  ]) {
    const r = metindenFaturaCoz(`DENEME PAKET 40MG 30TB\n${s}`);
    assert.equal(r.kalemler.length, 1, s);
    assert.deepEqual(['miktar', 'mf', 'birim_fiyat', 'tutar'].map((a) => r.kalemler[0][a]), [adet, mf, fiyat, tutar]);
    if (s.startsWith('I ')) assert.ok(alanKaynaklari(r, { yol: 'ocr' }).satirlar.some((a) => a.alan === 'miktar' && a.kontrol));
  }
});

test('zor5 termal: yanlış çarpım, MF dahil yanlış bedel ve bozuk hücreler tahmin edilmez', () => {
  for (const s of ['2 AD x 211,88 %10 423,79', '2 KUTU x 211,88 %10 423,79', '2 ADET x 211,88 %10 423,79', '2+1 AD x 211,88 %10 635,64', '2 AD x ??? %10 423,76', '2 AD x 211,88 %18 423,76']) {
    const r = metindenFaturaCoz(`SENTETİK PAKET 5MG 28TB\n${s}`);
    assert.equal(r.kalemler.length, 1, s);
    const [k] = r.kalemler;
    assert.equal(k.urun_adi, 'SENTETİK PAKET 5MG 28TB', s);
    // Fiyatı okunamayan ve oranı geçersiz satırda açık okunan hücreler kalır; hesabı tutmayan satırda üçü de boştur
    const beklenen = s.includes('???') ? [2, null, 10, 423.76] : s.includes('%18') ? [2, 211.88, null, 423.76] : [null, null, 10, null];
    assert.deepEqual([k.miktar, k.birim_fiyat, k.kdv_orani, k.tutar], beklenen, s);
    assert.ok(r.kaynak.uyarilar.some((u) => u.includes('SENTETİK PAKET')), s);
  }
  for (const tutar of ['423,74', '423,76', '423,78']) {
    assert.equal(metindenFaturaCoz(`SENTETİK PAKET 5MG 28TB\n2 AD x 211,88 %10 ${tutar}`).kalemler[0].tutar, Number(tutar.replace(',', '.')));
  }
});

for (const etiket of ['Ödeme', 'Ödeme Şekli', 'Ödeme Koşulu']) test(`zor5 ${etiket}: yalnız ödeme gününden vade hesaplanır`, () => {
  for (const son of ['15 gün', 'Havale 15 gün', '15 gün vadeli', 'EFT 15 gün vadeli', 'Banka havalesi 15 gün', 'Açık hesap 15 gün']) {
    const r = metindenFaturaCoz(`Tarih: 14.12.2026\n${etiket}: ${son}`);
    assert.equal(r.baslik.vade_gunu, 15, son);
    assert.equal(r.baslik.vade_tarihi, '2026-12-29', son);
  }
  const acik = metindenFaturaCoz(`Tarih: 14.12.2026\nVade Tarihi: 25.01.2027\n${etiket}: Havale 15 gün`);
  assert.equal(acik.baslik.vade_tarihi, '2027-01-25');
});

test('zor5: teslim, iade ve raf ömrü ödeme vadesi olmaz', () => {
  for (const s of ['Teslim: 15 gün', 'Teslim süresi: 15 gün', '7 gün içinde iade', 'Raf ömrü: 15 gün',
    'Ödeme: Peşin; 7 gün içinde iade', 'Ödeme Koşulu: Teslim 15 gün', 'Ödeme Şekli: Havale; 7 gün içinde iade',
    'Ödeme: 15 gün içinde iade', 'Ödeme: Raf ömrü 15 gün', 'Ödeme: 15 gün, teslim süresi']) {
    const r = metindenFaturaCoz(`Tarih: 14.12.2026\n${s}`);
    assert.equal(r.baslik.vade_gunu, null, s);
    assert.equal(r.baslik.vade_tarihi, null, s);
  }
});

for (const [simge, kod] of [['EUR', 'EUR'], ['USD', 'USD'], ['€', 'EUR'], ['$', 'USD']]) test(`zor5 ${simge}: belge dövizi ile TL karşılıkları karışmaz`, () => {
  const m = ornekler.M.metin.replace(/EUR/g, simge);
  for (const metin of [m, m.replace('Ödeme: Peşin', 'Ödeme: Peşin\nKDV Hariç: 5.137,65 TL\nHesaplanan KDV: 1.027,53 TL\nÖdenecek Tutar: 6.165,18 TL')]) {
    const r = metindenFaturaCoz(metin);
    assert.equal(r.baslik.para_birimi, kod);
    assert.deepEqual(['mal_hizmet_toplam', 'kdv_haric', 'kdv', 'toplam'].map((a) => r.baslik[a]), [102.5, 102.5, 20.5, 123]);
    assert.equal(r.kalemler.length, 2);
    assert.deepEqual(r.kalemler.map((k) => [k.urun_adi, k.miktar, k.birim_fiyat, k.tutar]), [
      ['IMPORTEX SERUM 30 ML', 4, 12.5, 50], ['IMPORTEX KREM 50 ML', 6, 8.75, 52.5]
    ]);
    assert.ok(r.kaynak.baslik.toplam.satir.metin.includes(`123,00 ${simge}`));
  }
});

test('zor5 döviz: bitişik simgeli ve farklı ürün adlı satırlar da aynı kuralla okunur', () => {
  for (const simge of ['EUR', 'USD', '€', '$']) {
    const r = metindenFaturaCoz(`Ürün Adı Miktar Birim Fiyat KDV% Tutar\nSENTETİK PAKET 5MG 28TB 4 12,50${simge} 20 50,00${simge}`);
    assert.equal(r.kalemler.length, 1, simge);
    assert.deepEqual(['urun_adi', 'miktar', 'birim_fiyat', 'kdv_orani', 'tutar'].map((a) => r.kalemler[0][a]), ['SENTETİK PAKET 5MG 28TB', 4, 12.5, 20, 50]);
  }
  assert.deepEqual(metindenFaturaCoz('Ürün Adı Miktar Birim Fiyat KDV% Tutar\nSENTETİK PAKET 4 12,50 EUR 20 52,50 EUR').kalemler.map((k) => [k.urun_adi, k.miktar, k.birim_fiyat, k.tutar]), [['SENTETİK PAKET', null, null, null]]);
});

test('zor5 döviz: onay belge dövizini korur; elle ve otomatik stok, alış fiyatı ve cari borç yazılmaz', async (t) => {
  const { sunucuBaslat, girisliIstemci } = require('./helpers');
  const { db } = require('../server/db');
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'eczaci');
  const urunId = Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, ?)')
    .run('SENTETİK DÖVİZ PAKETİ', '8691234567890', 12.5, 50).lastInsertRowid);
  const ted = await e.post('/api/tedarikciler', { firma_adi: 'Sentetik Döviz Deposu' });
  assert.equal(ted.status, 201);
  const subeId = 1;
  const durum = (id) => ({
    urun: db.prepare('SELECT alis_fiyati, satis_fiyati FROM ilaclar WHERE id = ?').get(urunId),
    stok: db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').all(urunId, subeId),
    kabuller: db.prepare('SELECT id FROM mal_kabulleri WHERE fatura_id = ? AND sube_id = ?').all(id, subeId),
    borclar: db.prepare('SELECT id, tutar FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND sube_id = ?').all(ted.data.id, subeId)
  });
  for (const kod of ['EUR', 'USD']) {
    const r = metindenFaturaCoz(ornekler.M.metin.replace(/EUR/g, kod));
    const yeni = await e.post('/api/faturalar/elle', {});
    assert.equal(yeni.status, 201);
    const id = yeni.data.id, yol = `/api/faturalar/${id}`;
    const once = durum(id);
    assert.equal((await e.put(yol, { ...r.baslik, fatura_no: `SENTETIK-${kod}`,
      kalemler: r.kalemler.map((k) => ({ ...k, ilac_id: urunId })) })).status, 200);
    const kontrol = await e.get(`${yol}/kontrol`);
    assert.equal(kontrol.status, 200);
    const onay = await e.put(yol, { onayla: true, otomatik_stok: true,
      kontrol_onay: kontrol.data.maddeler.filter((m) => m.sorun).map((m) => m.kod) });
    assert.equal(onay.status, 200, JSON.stringify(onay.data));
    assert.match(onay.data.stok_bekleme_nedeni, /Dövizli.*yalnız TL/);
    const f = (await e.get(yol)).data;
    assert.equal(f.durum, 'onaylandi');
    assert.equal(f.para_birimi, kod);
    assert.equal(f.toplam, 123);
    assert.equal(f.kalemler[0].maliyet.para_birimi, kod);
    assert.equal(f.mal_kabul_id, null);
    const mk = await e.post('/api/mal-kabul', { fatura_id: id, tedarikci_id: ted.data.id,
      kalemler: [{ ilac_id: urunId, adet: 4, alis_fiyati: 12.5 }] });
    assert.equal(mk.status, 409, JSON.stringify(mk.data));
    assert.equal(mk.data.kod, 'fatura_doviz');
    assert.match(mk.data.error, /Dövizli.*yalnız TL/);
    const psf = await e.post('/api/mal-kabul/psf-guncelle', {
      fatura_id: id, fatura_kalem_id: f.kalemler[0].id, eski_fiyat: 50, yeni_fiyat: 12.5
    });
    assert.equal(psf.status, 409);
    for (const tur of ['alis', 'hizmet', 'genel_gider', 'iade', 'fiyat_farki']) {
      // Her belge türünde aynı döviz koruması; yalnız sentetik belgenin türü değiştirilir.
      db.prepare('UPDATE faturalar SET belge_turu = ? WHERE id = ? AND sube_id = ?').run(tur, id, subeId);
      const cari = await e.post(`${yol}/tedarikci-hesabina-isle`, { tedarikci_id: ted.data.id });
      assert.equal(cari.status, 409, `${tur}: ${JSON.stringify(cari.data)}`);
      assert.equal(cari.data.kod, 'fatura_doviz');
      assert.match(cari.data.error, /Dövizli.*yalnız TL/);
    }
    assert.deepEqual(durum(id), once, 'stok, fiyatlar, mal kabul ve borç değişmez');
  }
  // Eski doğrudan XML önizlemesi de döviz tutarını TL mal kabul formuna taşıyamaz.
  const fs = require('node:fs'), path = require('node:path');
  const xml = fs.readFileSync(path.join(__dirname, 'ornekler/e-fatura-ornek.xml'), 'utf8');
  for (const kod of ['EUR', 'USD']) {
    const once = durum(0);
    const r = await fetch(`${s.base}/api/mal-kabul/e-fatura`, {
      method: 'POST', headers: { Cookie: e.cerez(), 'Content-Type': 'application/xml' },
      body: xml.replace(/TRY/g, kod)
    });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).kod, 'fatura_doviz');
    assert.deepEqual(durum(0), once);
  }
});

