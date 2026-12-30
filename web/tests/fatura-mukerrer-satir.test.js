const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-mukerrer-satir-'));
process.env.ECZAM_FATURA_KLASORU = path.join(gecici, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(gecici, 'ozgun');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(gecici, 'olmayan-ayar');
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const { sunucuBaslat, girisliIstemci, sahteSayfaOcr } = require('./helpers');
const { db } = require('../server/db');
const app = require('../server/app');
const { belgeAdaylari } = require('../server/faturaKimligi');
const { kontrolEt, kalemGuveni, normalize } = require('../server/faturaOku');

const baslik = (ek = {}) => ({
  tedarikci_ad: 'SENTETİK DEPO', tedarikci_vkn: '1112223334',
  fatura_no: 'TST2026000000101', tarih: '2026-12-01', toplam: 110, para_birimi: 'TRY', ...ek
});
function kaydet(b, sube = 1) {
  return Number(db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, para_birimi, ettn)
    VALUES (?, 'foto', 'okundu', ?, ?, ?, ?, ?, ?, ?)`).run(
    sube, b.tedarikci_ad, b.tedarikci_vkn, b.fatura_no, b.tarih, b.toplam, b.para_birimi, b.ettn ?? null
  ).lastInsertRowid);
}
test.after(() => fs.rmSync(gecici, { recursive: true, force: true }));
test.afterEach(() => db.exec('DELETE FROM faturalar'));

test('aynı numara, VKN, toplam ve tarihte farklı ETTN kesin eşleşmeyi engellemez', () => {
  const b = baslik({ ettn: '7BD62568-D140-2C0B-E100-123456789ABC' });
  const id = kaydet(b);
  for (const ettn of ['7BD6256B-D140-2C0B-F100-123456789ABC', 'AAAAAAAA-CCCC-4444-9999-DDDDDDDDDDDD']) {
    assert.deepEqual(belgeAdaylari(1, { ...b, ettn }).kesin.map((a) => a.kayit.id), [id]);
  }
});

test('fişteki numarayla kayıtlı fatura e-Fatura numarasıyla gelince onaydan önce sorulur; iki e-Fatura numarası sorulmaz', () => {
  const { kontrolListesi } = require('../server/faturaKontrol');
  const eski = kaydet(baslik({ fatura_no: '7000000123' }));
  const sor = (ek) => {
    const id = kaydet(baslik(ek));
    const f = db.prepare('SELECT * FROM faturalar WHERE id = ?').get(id);
    const m = kontrolListesi(f, []).find((x) => x.kod === 'mukerrer');
    db.prepare('DELETE FROM faturalar WHERE id = ?').run(id);
    return m;
  };
  const m = sor({ fatura_no: 'DNM2026000000777' });
  assert.equal(m.sorun, true);
  assert.match(m.detay.join(' '), new RegExp(`#${eski} numaralı fatura var`));
  assert.equal(sor({ fatura_no: 'DNM2026000000777', toplam: 111 }).sorun, false);
  assert.equal(sor({ fatura_no: 'DNM2026000000777', tarih: '2026-12-02' }).sorun, false);
  db.prepare("UPDATE faturalar SET fatura_no = 'DNM2026000000555' WHERE id = ?").run(eski);
  assert.equal(sor({ fatura_no: 'DNM2026000000777' }).sorun, false);
});

test('ETTN karşılaştırması OCR benzerliklerini katlar', () => {
  const b = baslik({ ettn: 'OQILSZBE-0000-1111-5555-88882222FFFF' });
  const id = kaydet(b);
  const aday = baslik({ fatura_no: null, tedarikci_vkn: null, ettn: '0011528F-OOQQ-IILL-SSSS-BBBBZZZZEEEE' });
  assert.deepEqual(belgeAdaylari(1, aday).kesin.map((a) => a.kayit.id), [id]);
});

test('iki VKN de yokken OCR ile eşit fatura numarası, toplam ve tarih yeterlidir', () => {
  const b = baslik({ tedarikci_vkn: null, tedarikci_ad: null, fatura_no: 'ISQ2026017373767' });
  const id = kaydet(b);
  const aday = { ...b, fatura_no: 'IS02026017373767' };
  assert.deepEqual(belgeAdaylari(1, aday).kesin.map((a) => a.kayit.id), [id]);
  assert.deepEqual(belgeAdaylari(1, { ...aday, toplam: 111 }).kesin, []);
  assert.deepEqual(belgeAdaylari(1, { ...aday, tarih: '2026-12-02' }).kesin, []);
  assert.deepEqual(belgeAdaylari(1, { ...aday, para_birimi: 'EUR' }).kesin, []);
  assert.deepEqual(belgeAdaylari(1, aday, { haricId: id }).kesin, []);
  assert.deepEqual(belgeAdaylari(2, aday).kesin, []);
});

test('eksik VKN tam e-fatura numarasıyla eşleşir; çelişen VKN eşleşmez', () => {
  const b = baslik();
  const id = kaydet(b);
  assert.deepEqual(belgeAdaylari(1, { ...b, tedarikci_vkn: null }).kesin.map((a) => a.kayit.id), [id]);
  assert.deepEqual(belgeAdaylari(1, { ...b, tedarikci_vkn: '5556667778' }).kesin, []);
});

test('farklı numarada uyarı yalnız aynı depo, gün, para birimi ve tutarda üretilir', () => {
  const b = baslik();
  const id = kaydet(b);
  const aday = { ...b, fatura_no: '1234567890' };
  const sonuc = belgeAdaylari(1, aday);
  assert.deepEqual(sonuc.kesin, []);
  assert.deepEqual(sonuc.olasi, [], 'uyarı yüklemeyi engelleyen olası aday değildir');
  assert.deepEqual(sonuc.uyarilar, [`Aynı depo, tarih ve tutarda başka bir fatura var (#${id}); mükerrer olabilir.`]);
  for (const fark of [{ tedarikci_vkn: '5556667778' }, { tarih: '2026-12-02' }, { toplam: 111 }, { para_birimi: 'EUR' }]) {
    assert.deepEqual(belgeAdaylari(1, { ...aday, ...fark }).uyarilar, []);
  }
  assert.deepEqual(belgeAdaylari(2, aday).uyarilar, []);
});

test('yapay zekâ okumasından sonra mükerrer hata mesajı ve farklı numara uyarısı korunur', async (t) => {
  const s = await sunucuBaslat();
  // Gerçek sağlayıcı çağrılmaz; yalnız okuma yolunu açan sentetik değer.
  process.env.ANTHROPIC_API_KEY = ['sentetik', 'okuyucu'].join('-');
  t.after(async () => {
    delete app.locals.faturaSayfaOcr;
    delete app.locals.faturaOkuyucu;
    delete process.env.ANTHROPIC_API_KEY;
    await s.kapat();
  });
  const e = await girisliIstemci(s.base, 'eczaci');
  const durumlar = [
    [baslik({ ettn: '7BD62568-D140-2C0B-E100-123456789ABC' }), { ettn: '7BD6256B-D140-2C0B-F100-123456789ABC' }, true],
    [baslik({ fatura_no: 'ISQ2026017373767', tedarikci_vkn: null }), { fatura_no: 'IS02026017373767' }, true],
    [baslik(), { fatura_no: '1234567890' }, false],
    [baslik({ tedarikci_vkn: null }), { fatura_no: '1234567890' }, false]
  ];
  for (const [i, [eski, fark, kesin]] of durumlar.entries()) {
    app.locals.faturaSayfaOcr = sahteSayfaOcr(fark.fatura_no || eski.fatura_no);
    db.exec('DELETE FROM faturalar');
    const id = kaydet(eski);
    // Gerçek okuyucu normalize edilmiş veri döndürür. Ham kalemdeki eksik alanlar
    // Node 22/24 SQLite bağlamasında undefined hatası verir; Node 26 bunu null sayar.
    const okuyucu = t.mock.fn(async () => ({
      okuyan: 'sentetik-test', veri: normalize({ ...eski, ...fark, kalemler: [
        { urun_adi: 'SENTETİK ÜRÜN', miktar: 1, birim_fiyat: 100, tutar: 100, kdv_orani: 10, kdv_tutari: 10 }
      ] })
    }));
    app.locals.faturaOkuyucu = okuyucu;
    const sayfa = 'data:image/jpeg;base64,' + Buffer.from([255, 216, 255, 224, i, 255, 217]).toString('base64');
    const r = await e.post('/api/faturalar', { sayfalar: [sayfa], dis_aktarim_onayi: true });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    let f;
    for (let n = 0; n < 200; n++) {
      f = (await e.get(`/api/faturalar/${r.data.id}`)).data;
      if (f.durum !== 'okunuyor') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(okuyucu.mock.callCount(), 1, `senaryo ${i}: sentetik okuyucu çağrılmalı`);
    assert.notEqual(f.durum, 'okunuyor', `senaryo ${i}: okuma tamamlanmadı`);
    assert.equal(db.prepare('SELECT COUNT(*) AS adet FROM faturalar').get().adet, 2);
    if (kesin) {
      assert.equal(f.durum, 'hata', JSON.stringify(f));
      assert.equal(f.hata, `Bu belge #${id} numaralı faturayla eşleşiyor.`);
    } else {
      assert.equal(f.durum, 'kontrol', JSON.stringify(f));
      assert.equal(f.hata, null);
      assert.equal(f.okuyan, 'sentetik-test');
      assert.ok(f.uyarilar.includes(`Aynı depo, tarih ve tutarda başka bir fatura var (#${id}); mükerrer olabilir.`));
      assert.equal(f.fatura_no, fark.fatura_no);
      assert.equal(f.kalemler.length, 1);
      assert.equal(f.kalemler[0].urun_adi, 'SENTETİK ÜRÜN');
      assert.equal(f.kalemler[0].tutar, 100);
    }
  }
});

test('yerel OCR farklı belge numarasını engellemeden mükerrerlik uyarısını kaydeder', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'eczaci');
  const b = baslik();
  const id = kaydet(b);
  const ocr_metin = [
    b.tedarikci_ad, `VKN: ${b.tedarikci_vkn}`, 'Fatura No: 1234567890', 'Fatura Tarihi: 01.12.2026',
    'Sıra Ürün Adı Barkod Miktar Birim Birim Fiyat İsk% KDV% KDV Tutarı Tutar',
    '1 SENTETİK ÜRÜN 1 KUTU 100,00 %0 %10 10,00 100,00',
    'Mal Hizmet Toplam Tutarı: 100,00 TL', 'Hesaplanan KDV: 10,00 TL', 'Ödenecek Tutar: 110,00 TL'
  ].join('\n');
  const sayfa = 'data:image/jpeg;base64,' + Buffer.from([255, 216, 255, 224, 99, 255, 217]).toString('base64');
  const r = await e.post('/api/faturalar', { sayfalar: [sayfa], ocr_metin });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = (await e.get(`/api/faturalar/${r.data.id}`)).data;
  assert.equal(f.fatura_no, '1234567890');
  assert.equal(f.okuyan, 'yerel-ocr');
  assert.equal(f.durum, 'kontrol');
  assert.ok(f.uyarilar.includes(`Aynı depo, tarih ve tutarda başka bir fatura var (#${id}); mükerrer olabilir.`));
});

function satirUyarisi(k) {
  return kontrolEt({ baslik: {}, kalemler: [{ urun_adi: 'SENTETİK ÜRÜN', ...k }] })
    .some((u) => u.includes('miktar × fiyat'));
}
function guvenUyarisi(k) {
  return kalemGuveni(k).uyari_bayraklari.some((u) => u.kod === 'tutar_uyusmaz');
}
for (const [ad, k] of [
  ['adetle büyüyen birim fiyat yuvarlaması', { miktar: 10, birim_fiyat: 8518.37, iskonto_orani: 41, tutar: 85183.67 }],
  ['iskontosu uygulanmış net birim fiyat', { miktar: 1, birim_fiyat: 14333.30, iskonto_orani: 31, tutar: 14333.30 }],
  ['iskonto öncesi birim fiyat', { miktar: 2, birim_fiyat: 100, iskonto_orani: 25, tutar: 150 }],
  ['iskontolu KDV dahil tutar', { miktar: 2, birim_fiyat: 100, iskonto_orani: 25, kdv_orani: 20, tutar: 180 }],
  ['net fiyatla KDV dahil tutar', { miktar: 2, birim_fiyat: 100, iskonto_orani: 25, kdv_orani: 20, tutar: 240 }],
  ['KDV dahil birim fiyat', { miktar: 2, birim_fiyat: 120, kdv_orani: 20, tutar: 200 }],
  ['iki kuruş tolerans sınırı', { miktar: 1, birim_fiyat: 100, tutar: 99.98 }],
  ['miktar toleransı sınırı', { miktar: 10, birim_fiyat: 100, tutar: 999.94 }]
]) {
  test(`satır kontrolü ve güveni kabul eder: ${ad}`, () => {
    assert.equal(satirUyarisi(k), false);
    assert.equal(guvenUyarisi(k), false);
  });
}
for (const k of [
  { miktar: 1, birim_fiyat: 100, tutar: 99.97 },
  { miktar: 10, birim_fiyat: 100, tutar: 999.93 },
  { miktar: 1, birim_fiyat: 14333.30, iskonto_orani: 31, tutar: 12000 },
  { miktar: 2, birim_fiyat: 100, iskonto_orani: 25, kdv_orani: 20, tutar: 170 }
]) {
  test(`gerçek satır uyuşmazlığı uyarılır: ${JSON.stringify(k)}`, () => {
    assert.equal(satirUyarisi(k), true);
    assert.equal(guvenUyarisi(k), true);
  });
}
