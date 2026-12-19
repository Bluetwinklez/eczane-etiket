// Yalnız sentetik metin ve bellekte üretilen kelime kutuları; OCR modeli/ağ/veritabanı kullanılmaz.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { kurus } = require('../server/faturaMaliyet');
const M = require('../server/faturaKisiselMaske');

const DIZIN = path.join(__dirname, 'fixtures', 'fatura-kiyas');
const jsonOku = (ad) => JSON.parse(fs.readFileSync(path.join(DIZIN, ad), 'utf8'));
const TABAN = jsonOku('baseline.json');
const BASLIK_ALANLARI = ['fatura_no', 'tarih', 'vade_tarihi', 'toplam', 'kdv', 'kdv_haric'];
const KALEM_ALANLARI = ['miktar', 'tutar'];
const ALANLAR = [...BASLIK_ALANLARI, ...KALEM_ALANLARI.map((a) => `items.${a}`)];
const ORNEKLER = fs.readdirSync(DIZIN).filter((ad) => ad.endsWith('.txt')).sort().map((ad) => ({
  ad: ad.slice(0, -4),
  metin: fs.readFileSync(path.join(DIZIN, ad), 'utf8'),
  beklenen: jsonOku(ad.replace(/\.txt$/, '.expected.json'))
}));

function dogrulukOlc(ornekler) {
  const alanlar = Object.fromEntries(ALANLAR.map((a) => [a, { dogru: 0, toplam: 0 }]));
  const farklar = [];
  function ekle(ad, alan, beklenen, bulunan) {
    alanlar[alan].toplam++;
    if (beklenen !== undefined && bulunan === beklenen) alanlar[alan].dogru++;
    else farklar.push({ ornek: ad, alan, beklenen, bulunan });
  }
  for (const { ad, beklenen, bulunan } of ornekler) {
    for (const alan of BASLIK_ALANLARI) ekle(ad, alan, beklenen[alan], bulunan.baslik?.[alan]);
    const kalemler = bulunan.kalemler || [];
    // Sıra önemlidir. Hem eksik hem fazladan bulunan kalemler paydaya girer ve yanlış sayılır.
    for (let i = 0; i < Math.max(beklenen.items.length, kalemler.length); i++) {
      for (const alan of KALEM_ALANLARI) {
        ekle(`${ad} / kalem ${i + 1}`, `items.${alan}`, beklenen.items[i]?.[alan], kalemler[i]?.[alan]);
      }
    }
  }
  return { alanlar, farklar };
}

const tabaninAltinda = (olcum, taban) => olcum.dogru * taban.toplam < taban.dogru * olcum.toplam;

test('kıyas kümesi: 12 bağımsız beklenti ve kuruş toplamları tutarlı', () => {
  assert.equal(TABAN.surum, 1);
  assert.equal(ORNEKLER.length, 12);
  assert.equal(ORNEKLER.length, TABAN.ornek_sayisi);
  assert.deepEqual(Object.keys(TABAN.alanlar).sort(), [...ALANLAR].sort());
  assert.equal(fs.readdirSync(DIZIN).filter((ad) => ad.endsWith('.expected.json')).length, ORNEKLER.length);
  for (const { ad, metin, beklenen } of ORNEKLER) {
    assert.match(metin, /SENTETİK ÖRNEK/, ad);
    assert.deepEqual(Object.keys(beklenen).sort(), [...BASLIK_ALANLARI, 'items'].sort(), ad);
    assert.match(beklenen.fatura_no, /^(?:(?:SYN|SNA)2026\d{9}|2026\d{8})$/, ad);
    assert.match(beklenen.tarih, /^\d{4}-\d{2}-\d{2}$/, ad);
    if (beklenen.vade_tarihi !== null) assert.match(beklenen.vade_tarihi, /^\d{4}-\d{2}-\d{2}$/, ad);
    for (const alan of ['toplam', 'kdv', 'kdv_haric']) {
      assert.ok(Number.isFinite(beklenen[alan]) && beklenen[alan] > 0, `${ad}: ${alan}`);
    }
    assert.ok(beklenen.items.length > 0, ad);
    for (const item of beklenen.items) {
      assert.deepEqual(Object.keys(item).sort(), [...KALEM_ALANLARI].sort(), ad);
      assert.ok(Number.isFinite(item.miktar) && item.miktar > 0, ad);
      assert.ok(Number.isFinite(item.tutar) && item.tutar > 0, ad);
    }
    assert.equal(kurus(beklenen.kdv_haric) + kurus(beklenen.kdv), kurus(beklenen.toplam), ad);
    assert.equal(beklenen.items.reduce((t, k) => t + kurus(k.tutar), 0n), kurus(beklenen.kdv_haric), ad);
  }
  for (const taban of Object.values(TABAN.alanlar)) {
    assert.ok(Number.isInteger(taban.dogru) && Number.isInteger(taban.toplam));
    assert.ok(taban.toplam > 0 && taban.dogru > 0 && taban.dogru <= taban.toplam);
  }
});

test('kıyas sayacı: boş başlık, eksik/fazla ve sırası değişmiş kalem başarıyı düşürür', () => {
  const beklenen = ORNEKLER[0].beklenen;
  const tam = { baslik: beklenen, kalemler: beklenen.items };
  const olc = (bulunan) => dogrulukOlc([{ ad: 'sentetik sayaç', beklenen, bulunan }]).alanlar;
  assert.deepEqual(olc(tam)['items.tutar'], { dogru: 2, toplam: 2 });
  assert.deepEqual(olc({ ...tam, kalemler: tam.kalemler.slice(0, 1) })['items.tutar'], { dogru: 1, toplam: 2 });
  assert.deepEqual(olc({ ...tam, kalemler: [...tam.kalemler, tam.kalemler[0]] })['items.miktar'], { dogru: 2, toplam: 3 });
  assert.deepEqual(olc({ ...tam, kalemler: [...tam.kalemler].reverse() })['items.tutar'], { dogru: 0, toplam: 2 });
  assert.equal(olc({}).fatura_no.dogru, 0);
  const taban = { dogru: 10, toplam: 12 };
  assert.equal(tabaninAltinda(taban, taban), false);
  assert.equal(tabaninAltinda({ dogru: 9, toplam: 12 }, taban), true);
  assert.equal(tabaninAltinda({ dogru: 11, toplam: 12 }, taban), false);
});

test('yerel fatura ayrıştırma: alan doğruluğu kayıtlı tabanın altına düşmez', async (t) => {
  // Gürültülü OCR tarih onarımı bugüne bağlıdır; kümenin referans gününü sabitle.
  t.mock.timers.enable({ apis: ['Date'], now: new Date(TABAN.referans_tarih).getTime() });
  const { alanlar, farklar } = dogrulukOlc(ORNEKLER.map((ornek) => ({
    ...ornek, bulunan: metindenFaturaCoz(ornek.metin)
  })));
  for (const [alan, olcum] of Object.entries(alanlar)) {
    const taban = TABAN.alanlar[alan];
    t.diagnostic(`${alan}: ${olcum.dogru}/${olcum.toplam} = %${(100 * olcum.dogru / olcum.toplam).toFixed(2)}; taban ${taban.dogru}/${taban.toplam}`);
  }
  for (const fark of farklar) t.diagnostic(`Fark: ${JSON.stringify(fark)}`);
  for (const [alan, olcum] of Object.entries(alanlar)) {
    await t.test(alan, () => {
      const taban = TABAN.alanlar[alan];
      // Veri kümesi/kalem sayısı değişince taban da ayrıca gözden geçirilmelidir.
      assert.equal(olcum.toplam, taban.toplam, `${alan}: gözlem sayısı değişti`);
      assert.ok(!tabaninAltinda(olcum, taban), `${alan}: ${olcum.dogru}/${olcum.toplam}, taban ${taban.dogru}/${taban.toplam}`);
    });
  }
});

function kelimeKutuluSayfa(sayfa) {
  const genislik = 1120;
  const yukseklik = 440;
  const gri = new Uint8Array(genislik * yukseklik).fill(255);
  const kontroller = [];
  const satirlar = sayfa.satirlar.map(({ y, parcalar }) => {
    const kelimeler = parcalar.flatMap((parca) => {
      let x = parca.x;
      return parca.metin.split(' ').map((metin, i) => {
        const k = { metin, x, y, genislik: metin.length * 8, yukseklik: 16 };
        x += k.genislik + 8;
        assert.ok(k.x >= 0 && x <= genislik && y + k.yukseklik <= yukseklik, metin);
        for (let yy = y; yy < y + k.yukseklik; yy++) gri.fill(80, yy * genislik + k.x, yy * genislik + k.x + k.genislik);
        if (parca.koru) kontroller.push({ ...k, beklenti: 'gorunur' });
        else if (parca.maske && i >= (parca.etiketKelimesi || 0)) kontroller.push({ ...k, beklenti: parca.maske });
        return k;
      });
    });
    const x = Math.min(...kelimeler.map((k) => k.x));
    return {
      metin: kelimeler.map((k) => k.metin).join(' '), x, y,
      genislik: Math.max(...kelimeler.map((k) => k.x + k.genislik)) - x,
      yukseklik: 16, bolge: 1, kelimeler
    };
  });
  return { png: M.griPngYaz({ genislik, yukseklik, gri }), satirlar, kontroller };
}

for (const sayfa of jsonOku('maske-sayfalar.json')) {
  test(`kişisel maske kıyası: ${sayfa.ad}`, async (t) => {
    assert.equal(M.tcGecerli(sayfa.tc), true, 'sentetik TC sağlaması geçmeli');
    const { png, satirlar, kontroller } = kelimeKutuluSayfa(sayfa);
    const gizliTurler = ['tc', 'telefon', 'kisi_adresi', 'kisi_adi'];
    for (const tur of gizliTurler) assert.ok(kontroller.some((k) => k.beklenti === tur), tur);
    let cagrilar = 0;
    const sonuc = await M.gorselleriMaskele([{ tur: 'image/png', veri: png }], {
      eczaneAdi: 'SENTETİK ECZANE',
      ocr: async (veri, tur) => {
        cagrilar++;
        assert.equal(tur, 'image/png');
        assert.deepEqual(veri, png);
        return { png, satirlar };
      }
    });
    assert.equal(cagrilar, 1);
    assert.equal(sonuc.gorseller.length, 1);
    assert.equal(sonuc.gorseller[0].maskeli, true);
    assert.equal(sonuc.gorseller[0].tur, 'image/png');
    for (const tur of gizliTurler) assert.ok(sonuc.turler.includes(tur), tur);
    const cikti = M.pngCoz(sonuc.gorseller[0].veri);
    assert.equal(cikti.genislik, 1120);
    assert.equal(cikti.yukseklik, 440);
    for (const k of kontroller) {
      const pikseller = new Set();
      for (let y = k.y; y < k.y + k.yukseklik; y++) {
        for (let x = k.x; x < k.x + k.genislik; x++) pikseller.add(cikti.gri[y * cikti.genislik + x]);
      }
      const aciklama = `${sayfa.ad} / ${k.metin} / ${k.beklenti}`;
      if (k.beklenti === 'gorunur') assert.deepEqual([...pikseller], [80], aciklama);
      else if (k.beklenti === 'kisi_adi') {
        assert.ok(!pikseller.has(80), aciklama);
        assert.ok(pikseller.has(255), `${aciklama}: özgün ad silinmeli`);
      } else assert.deepEqual([...pikseller], [0], aciklama);
    }
    t.diagnostic(`${gizliTurler.join(', ')} maskelendi; fatura no, satıcı VKN ve toplamlar korundu (kelime kutularının tüm pikselleri).`);
  });
}
