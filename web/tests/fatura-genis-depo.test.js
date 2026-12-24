'use strict';
// Geniş depo tablosu, iskonto özeti, bozuk tarih etiketi, eksik kimlikli mükerrer ve karttan satıcı adı. Bütün değerler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.ECZANEM_DB_PATH = ':memory:';
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { kontrolEt } = require('../server/faturaOku');
const { satirMaliyeti } = require('../server/faturaMaliyet');
const { belgeAdaylari } = require('../server/faturaKimligi');

const BASLIK = ["Isim Miktar MF PSF Depocu Krm- Tcr Web Prim Anlş. Birim Kdv'siz Kdv Vade", 'Fiyatı % % CP% Fiyatı Top. Tutar %'];
const SATIR = 'DENEMEX 0.5 MG INTRAVITREAL IMPLANT 1 12.500.00 10.000,00 31 9 6.279,00 6.279,00 10 14-12-26';
const OZET = ['MF isk. Top. 0.00 Net Toplam: 6.279,00TL', 'Kurum isk. Top. 3.100,00 Matrah (KDV %10 ) 6.279,00TL', 'Web. Isk. Top. 0.00 KDV(%10)',
  'Anlaşma Cp. 621,00 Fatura Toplami: 6.906,90TL', 'Ek isk. Top. 0.00', 'Toplam iskonto 3.721.00'];
const ust = (tarih = 'Fatura Tarihi: 03.12.2026') => ['ORNEK ECZA DEPOSU A.S.', 'VKN: 4445556667', 'Fatura No: ABC2026000000123', tarih, 'SAYIN', 'DENEME ECZANESI'];
const oku = (...satirlar) => metindenFaturaCoz(satirlar.flat().join('\n'));
const uyarilar = (r) => [...r.kaynak.uyarilar, ...kontrolEt(r)];
const kisa = (k) => [k.urun_adi, k.miktar, k.mf, k.psf, k.birim_fiyat, k.kdv_orani, k.tutar];

test('geniş depo tablosu: iki satırlı başlık, noktalı kuruş ve boş sütunlarla satır eksiksiz okunur', () => {
  for (const ozet of [OZET, OZET.map((s) => s.replace('3.721.00', '3.721,00').replace(/ 0\.00/g, ' 0,00'))]) {
    const r = oku(ust(), BASLIK, SATIR, ozet);
    assert.deepEqual(r.kalemler.map(kisa), [['DENEMEX 0.5 MG INTRAVITREAL IMPLANT', 1, 0, 12500, 6279, 10, 6279]]);
    assert.deepEqual([r.baslik.tarih, r.baslik.vade_tarihi, r.baslik.kdv_haric, r.baslik.toplam], ['2026-12-03', '2026-12-14', 6279, 6906.9]);
    assert.deepEqual(uyarilar(r), []);
  }
});

const tr = (n) => n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+,)/g, '.');
test('geniş depo tablosu: çok satır, adet > 1, dolu MF, 0-4 yüzde sütunu ve sayıyla biten ad', () => {
  const urunler = ['DENEMEX 28 TABLET', 'ORNEKOL 100 MG/5 ML SURUP', '3M DENEME BANT 5', 'TESTAMIN B12 5 AMPUL', '0,1 DENEKORT KREM', 'TESTASEF 1 GR 1 FLAKON'];
  const yuzdeler = [[31, 9], [31], [], [7.5, 2, 3], [10, 5, 2, 1], [4]];
  const beklenen = [];
  const satirlar = urunler.flatMap((ad, i) => [1, 3, 12, 40].map((q, j) => {
    const depocu = 1234.5 / (i + 1) + j * 10;
    const net = Math.round(yuzdeler[i].reduce((t, y) => t * (1 - y / 100), depocu) * 100) / 100;
    const mf = [null, 1, 2, null][j];
    const tutar = satirMaliyeti({ miktar: q, birim_fiyat: net }).hesaplanan_tutar;
    const psf = Math.round(depocu * 125) / 100;
    beklenen.push([ad, q, mf || 0, psf, net, [1, 10, 20][i % 3], tutar]);
    return [ad, q, ...(mf ? [mf] : []), j === 2 ? tr(psf).replace(',', '.') : tr(psf), tr(depocu), ...yuzdeler[i].map((y) => String(y).replace('.', ',')), tr(net), tr(tutar), [1, 10, 20][i % 3], '14-12-26'].join(' ');
  }));
  const r = oku(ust(), BASLIK, satirlar);
  assert.deepEqual(r.kalemler.map(kisa), beklenen);
  assert.deepEqual(r.kaynak.uyarilar, []);
});

test('geniş depo tablosu: hesabı tutmayan satır düşmez, boş alanla işaretlenir; farklı vadelerde en uzunu alınır', () => {
  const r = oku(ust(), BASLIK, 'DENEMEX TABLET 2 125,00 100,00 10 90,00 180,00 10 14-12-26', 'ORNEKOL TABLET 3 125,00 100,00 10 90,00 280,00 10 24-12-26', 'Net Toplam: 460,00TL', 'Fatura Toplami: 506,00TL');
  assert.deepEqual(r.kalemler.map((k) => [k.urun_adi, k.miktar, k.birim_fiyat, k.tutar]), [['DENEMEX TABLET', 2, 90, 180], ['ORNEKOL TABLET', null, null, 280]]);
  assert.match(uyarilar(r).join('\n'), /2\. satır \(ORNEKOL TABLET\): miktar, birim fiyat, mal fazlası kesin okunamadı/);
  const v = oku(ust(), BASLIK, 'DENEMEX TABLET 2 125,00 100,00 10 90,00 180,00 10 14-12-26', 'ORNEKOL TABLET 3 125,00 100,00 10 90,00 270,00 10 24-12-26');
  assert.equal(v.baslik.vade_tarihi, '2026-12-24');
  assert.match(uyarilar(v).join('\n'), /farklı vade tarihleri/);
});

test('iskonto özeti hiçbir düzende ürün satırı olmaz; ürün yoksa bunu söyler', () => {
  for (const bas of [[], BASLIK, ['Ürün Adı Miktar Birim Fiyat KDV % Tutar']]) for (const ozet of [OZET, OZET.map((s) => s.replace(/0\.00/g, '0,00').replace('3.721.00', '3.721,00'))]) {
    const r = oku(ust(), bas, ozet);
    assert.deepEqual(r.kalemler, []);
    assert.ok(uyarilar(r).includes('Hiç ürün satırı okunamadı.'));
  }
});

test('tarih etiketinde tek yanlış harf kabul edilir; vade, irsaliye ve üretim tarihi fatura tarihi sayılmaz', () => {
  for (const e of ['Fatura Taribi : 03.12.2026', 'Fatura Tarıhi: 03.12.2026', 'Fatura Tarlhi: 03.12.2026', 'Fatura Tarih1: 03.12.2026', 'Fatuna Tarihi: 03.12.2026', 'Düzenleme Taribi: 03.12.2026', 'Fatura Tarihi: 07- 12-2026']) {
    assert.equal(oku(ust(e), BASLIK, SATIR.replace('14-12-26', '')).baslik.tarih, e.includes('07-') ? '2026-12-07' : '2026-12-03', e);
  }
  for (const e of ['Üretim Taribi: 03.12.2026', 'Fatuna Taribi: 03.12.2026', 'Son Kullanma Taribi: 03.12.2026']) assert.equal(oku(ust(e)).baslik.tarih, null, e);
  const v = oku(ust('Vade Taribi: 13.12.2026')).baslik;
  assert.deepEqual([v.tarih, v.vade_tarihi], [null, '2026-12-13']);
});

test('etiketi okunamayan saatli tarih uyarıyla alınır; birden çok aday ya da vade alınmaz', () => {
  const s = 'FATIH / ISTANBUL AVRUPA ie T:18.12.2026 14:57:54';
  const r = oku(ust(s), BASLIK, SATIR, OZET);
  assert.equal(r.baslik.tarih, '2026-12-18');
  assert.match(uyarilar(r).join('\n'), /saatli tarih \(18\.12\.2026\) alındı, belgeyle kontrol edin/);
  const iki = oku(ust(s), '17.12.2026 10:00', BASLIK, SATIR);
  assert.equal(iki.baslik.tarih, null);
  assert.match(uyarilar(iki).join('\n'), /birden çok tarih/);
  for (const x of ['Vade: 18.12.2026 14:57', 'Son Ödeme 18.12.2026 14:57', 'ie T:18.12.2026']) assert.equal(oku(ust(x), BASLIK, SATIR).baslik.tarih, null, x);
  assert.equal(oku(ust('x'), BASLIK, SATIR, OZET, s).baslik.tarih, null, 'tablonun altındaki tarih alınmaz');
});

const kayit = (ek = {}) => {
  const b = { fatura_no: 'ABC2026000000123', tedarikci_vkn: null, tedarikci_ad: null, tarih: null, ettn: null, toplam: 6906.9, ...ek };
  return Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tedarikci_vkn, tedarikci_ad, tarih, ettn, toplam, para_birimi) VALUES (1, 'foto', 'okundu', ?, ?, ?, ?, ?, ?, 'TRY')")
    .run(b.fatura_no, b.tedarikci_vkn, b.tedarikci_ad, b.tarih, b.ettn, b.toplam).lastInsertRowid);
};
const yeni = { fatura_no: 'ABC2026000000123', tedarikci_vkn: '4445556667', tedarikci_ad: 'ORNEK ECZA DEPOSU', tarih: '2026-12-03', ettn: '11111111-2222-4333-8444-555555555555', toplam: 6906.9, para_birimi: 'TRY' };
test('mükerrer: vergi no ve tarihi okunamamış aynı numara + tutar olası adaydır, çelişki varsa değildir', () => {
  const dene = (eski, y = {}) => {
    const id = kayit(eski);
    try {
      const a = belgeAdaylari(1, { ...yeni, ...y });
      return [a.kesin.length, a.olasi.map((x) => x.kayit.id === id && x.neden), a.uyarilar.length];
    } finally {
      db.prepare('DELETE FROM faturalar WHERE id = ?').run(id);
    }
  };
  assert.deepEqual(dene({}), [0, ['belge_bilgileri'], 1]);
  assert.deepEqual(dene({ tedarikci_vkn: '4445556667', tarih: '2026-12-03' }, { tedarikci_vkn: null, tarih: null }), [0, ['belge_bilgileri'], 1]);
  assert.deepEqual(dene({ tarih: '2026-12-03' }), [1, [], 0], 'tarih de aynıysa eskisi gibi kesindir');
  for (const [ad, eski, y] of [
    ['farklı satıcı', { tedarikci_vkn: '9998887776' }], ['farklı tarih', { tarih: '2026-12-04' }],
    ['farklı ETTN', { ettn: '99999999-2222-4333-8444-555555555555' }], ['farklı tutar', { toplam: 6906.91 }],
    ['kısa numara', { fatura_no: 'A-12' }, { fatura_no: 'A-12' }]
  ]) assert.deepEqual(dene(eski, y), [0, [], 0], ad);
});

test('aynı fiş iki kez: ikinci fotoğraf uyarı alır, stoğa kendiliğinden girmez; satıcı adı karttan gelir', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'eczaci');
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Örnek Kart Deposu', '4445556667')").run();
  db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('DENEME KREM', '8691000000002', 90)").run();
  const govde = ['DENEME KREM 8691000000002 10 KUTU 50,00 %0 %10 50,00 500,00', 'Hesaplanan KDV: 50,00 TL', 'Genel Toplam: 550,00 TL'];
  const gonder = (n, bas, sorgu = '') => e.post(`/api/faturalar${sorgu}`, {
    sayfalar: ['data:image/jpeg;base64,' + Buffer.from([255, 216, 255, 224, n, 255, 217]).toString('base64')], okuma: 'yerel', otomatik_stok: true, ocr_metin: [...bas, ...govde].join('\n')
  });
  const ilk = await gonder(1, ['Fatura No: ABC2026000000777']);
  assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
  const ikinci = ['VKN: 4445556667', 'Fatura No: ABC2026000000777', 'Fatura Tarihi: 03.12.2026'];
  const soru = await gonder(2, ikinci);
  assert.deepEqual([soru.status, soru.data.kod, soru.data.adaylar?.map((a) => a.id)], [409, 'olasi_mukerrer', [ilk.data.id]]);
  // Kullanıcı "ayrı belge" dese de stok kendiliğinden girmez ve onayda yeniden sorulur
  const kabul = await gonder(2, ikinci, '?ayri_belge=1');
  assert.equal(kabul.status, 201, JSON.stringify(kabul.data));
  const f = (await e.get(`/api/faturalar/${kabul.data.id}`)).data;
  assert.equal(f.mal_kabul_id, null);
  assert.equal(f.tedarikci_ad, 'Örnek Kart Deposu');
  assert.match(JSON.stringify(f.uyarilar), /mükerrer olabilir/);
  const k = (await e.get(`/api/faturalar/${f.id}/kontrol`)).data;
  assert.deepEqual(k.olasi_adaylar.map((a) => a.id), [ilk.data.id]);
  const onay = await e.put(`/api/faturalar/${f.id}`, { onayla: true, revizyon: f.revizyon });
  assert.equal(onay.status, 409, JSON.stringify(onay.data));
  assert.ok(onay.data.eksik.includes('mukerrer'), JSON.stringify(onay.data));
  const isaretli = await e.put(`/api/faturalar/${f.id}`, { onayla: true, revizyon: f.revizyon, kontrol_onay: onay.data.eksik });
  assert.equal(isaretli.status, 200, JSON.stringify(isaretli.data));
});
