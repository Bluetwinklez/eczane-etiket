const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-test-'));
const { sunucuBaslat, girisliIstemci, sahteSayfaOcr, bilgisizSayfaOcr, okumaBitince } = require('./helpers');
const app = require('../server/app');
// Sahte sayfa baytları gerçek OCR'la okunamaz; maskeleme sahte OCR konumlarıyla çalışır
app.locals.faturaSayfaOcr = sahteSayfaOcr();
const { xlsxOku } = require('../server/xlsxOku');
const { qrCoz, sayiCoz, kontrolEt } = require('../server/faturaOku');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7), Buffer.from([0xff, 0xd9])]);
const SAYFA = `data:image/jpeg;base64,${JPEG.toString('base64')}`;
// İkinci sayfa ayrı bir fotoğraftır; aynı fotoğraf iki kez gelirse tek sayfa sayılır
const SAYFA2 = `data:image/jpeg;base64,${Buffer.concat([JPEG.subarray(0, 4), Buffer.alloc(300, 9), JPEG.subarray(-2)]).toString('base64')}`;
const QR = JSON.stringify({ vkntckn: '1234567890', avkntckn: '9876543210', no: 'ABC2026000000012', ettn: 'b1d2-aa', tarih: '03.12.2026', parabirimi: 'TRY', malhizmettoplam: '1000,00', 'hesaplanankdv(10)': '100,00', odenecek: '1100,00' });
const XML = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'));

const bekle = async (fn) => {
  for (let i = 0; i < 50; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('zaman asimi');
};

test('sayi ve QR cozumleme', () => {
  assert.equal(sayiCoz('1.234,56'), 1234.56);
  assert.equal(sayiCoz('1,234.56'), 1234.56);
  assert.equal(sayiCoz('%10'), 10);
  const q = qrCoz(QR);
  assert.equal(q.fatura_no, 'ABC2026000000012');
  assert.equal(q.tarih, '2026-12-03');
  assert.equal(q.kdv, 100);
  assert.equal(q.toplam, 1100);
  assert.equal(qrCoz('bozuk'), null);
  assert.ok(kontrolEt({ baslik: { fatura_no: 'X', tarih: '2026-01-01', toplam: 500 }, kalemler: [{ urun_adi: 'A', miktar: 2, birim_fiyat: 10, tutar: 20, kdv_tutari: 2 }] }).length > 0, 'toplam uyusmazligi');
});

test('fatura tarama: telefon gonderir, yapay zeka okur, web duzeltir, Excel indirir', async () => {
  require('./helpers').bilgisayarOkusun();
  process.env.ANTHROPIC_API_KEY = 'test-anahtar';
  let gelen = null;
  app.locals.faturaOkuyucu = async ({ gorseller, qr }) => {
    gelen = { sayfa: gorseller.length, qr };
    return {
      okuyan: 'test',
      veri: {
        baslik: { tedarikci_ad: 'Selçuk Ecza Deposu', tedarikci_vkn: qr.tedarikci_vkn, fatura_no: qr.fatura_no, tarih: qr.tarih, ettn: null, para_birimi: 'TRY', kdv_haric: 1000, iskonto: null, kdv: 100, toplam: 1100, notlar: null },
        kalemler: [
          { urun_adi: 'PAROL 500 MG 20 TABLET', barkod: '8699546090115', miktar: 10, mf: 2, birim: 'ADET', birim_fiyat: 60, iskonto_orani: null, kdv_orani: 10, kdv_tutari: 60, tutar: 600 },
          { urun_adi: 'Bilinmeyen krem', barkod: null, miktar: 4, mf: null, birim: 'ADET', birim_fiyat: 100, iskonto_orani: null, kdv_orani: 10, kdv_tutari: 40, tutar: 400 }
        ]
      }
    };
  };
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await kasiyer.get('/api/faturalar')).status, 403);
    assert.equal((await eczaci.post('/api/faturalar', { sayfalar: [] })).status, 400);
    assert.equal((await eczaci.post('/api/faturalar', { sayfalar: ['data:image/jpeg;base64,PHN2Zz4='] })).status, 415);

    // Cok sayfali buyuk fotograflar genel 10 MB govde sinirina takilmaz
    const BUYUK = [3, 4, 5, 6].map((n) => `data:image/jpeg;base64,${Buffer.concat([JPEG.subarray(0, 4), Buffer.alloc(2.5 * 1024 * 1024, n)]).toString('base64')}`);
    const buyuk = await eczaci.post('/api/faturalar', { sayfalar: BUYUK, dis_aktarim_onayi: true });
    assert.equal(buyuk.status, 201, JSON.stringify(buyuk.data));
    await bekle(async () => (await eczaci.get(`/api/faturalar/${buyuk.data.id}`)).data.durum !== 'okunuyor');
    assert.equal((await eczaci.del(`/api/faturalar/${buyuk.data.id}`)).status, 204);
    const r = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA, SAYFA2], qr: QR, dis_aktarim_onayi: true });
    assert.equal(r.status, 201);
    assert.equal(r.data.qr, true);
    const f = await bekle(async () => {
      const d = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
      return d.durum !== 'okunuyor' && d;
    });
    assert.deepEqual(gelen, { sayfa: 2, qr: { ...qrCoz(QR), alici_vkn: null } });
    assert.equal(f.durum, 'okundu', JSON.stringify(f.uyarilar));
    assert.equal(f.tedarikci_ad, 'Selçuk Ecza Deposu');
    assert.equal(f.kalemler.length, 2);
    assert.equal(f.kalemler[0].mf, 2);
    assert.equal(f.qr_veri, undefined, 'ham QR disari verilmez');

    const sayfa = await fetch(`${s.base}/api/faturalar/${f.id}/sayfa/2`, { headers: { Cookie: eczaci.cerez() } });
    assert.equal(sayfa.status, 200);
    assert.deepEqual(Buffer.from(await sayfa.arrayBuffer()), Buffer.from(SAYFA2.split(',')[1], 'base64'));

    // Web panelinden duzeltme: kalem tutarini bozunca uyari, onaylayinca onaylandi
    const kalemler = f.kalemler.map((k) => ({ ...k }));
    kalemler[1].tutar = 900;
    assert.equal((await eczaci.put(`/api/faturalar/${f.id}`, { kalemler })).status, 200);
    const f2 = (await eczaci.get(`/api/faturalar/${f.id}`)).data;
    assert.equal(f2.durum, 'kontrol');
    assert.ok(f2.uyarilar.length > 0);
    assert.equal((await eczaci.put(`/api/faturalar/${f.id}`, { tarih: '03/12/2026' })).status, 400);
    kalemler[1].tutar = 400;
    // Onaydan once kontrol listesi: sorunlu maddeler isaretlenmeden onay reddedilir
    const ret = await eczaci.put(`/api/faturalar/${f.id}`, { kalemler, tedarikci_ad: 'Selçuk Ecza', onayla: true });
    assert.equal(ret.status, 409);
    assert.ok(ret.data.eksik.length > 0);
    assert.equal((await eczaci.put(`/api/faturalar/${f.id}`, { kalemler, tedarikci_ad: 'Selçuk Ecza', onayla: true, kontrol_onay: ret.data.eksik })).status, 200);
    assert.equal((await eczaci.get(`/api/faturalar/${f.id}`)).data.durum, 'onaylandi');

    // e-Fatura XML yukleme
    const x = await fetch(`${s.base}/api/faturalar/xml`, { method: 'POST', headers: { 'Content-Type': 'application/xml', Cookie: eczaci.cerez() }, body: XML });
    assert.equal(x.status, 201);
    const fx = (await eczaci.get(`/api/faturalar/${(await x.json()).id}`)).data;
    assert.equal(fx.kaynak, 'xml');
    assert.ok(fx.fatura_no && fx.tarih && fx.kalemler.length > 0);

    const liste = (await eczaci.get('/api/faturalar?q=ABC2026')).data;
    assert.equal(liste.length, 1);
    assert.equal(liste[0].kalem_sayisi, 2);

    // Excel: ozet + kalemler sayfalari
    const e = await fetch(`${s.base}/api/faturalar/excel?bas=2026-01-01`, { headers: { Cookie: eczaci.cerez() } });
    assert.equal(e.status, 200);
    assert.match(e.headers.get('content-type'), /spreadsheetml/);
    const sayfalar = xlsxOku(Buffer.from(await e.arrayBuffer()));
    const ad = (x) => (Array.isArray(sayfalar) ? sayfalar[x] : Object.values(sayfalar)[x]);
    const kalemSayfasi = ad(1).satirlar || ad(1);
    assert.ok(kalemSayfasi.some((satir) => satir.includes('PAROL 500 MG 20 TABLET')));
    const tek = await fetch(`${s.base}/api/faturalar/${f.id}/excel`, { headers: { Cookie: eczaci.cerez() } });
    assert.equal(tek.status, 200);

    assert.equal((await eczaci.del(`/api/faturalar/${f.id}`)).status, 204);
    assert.equal(fs.existsSync(path.join(process.env.ECZAM_FATURA_KLASORU, String(f.id))), false);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    await s.kapat();
  }
});

test('yapay zeka bagli degilken QR basligiyla kaydedilir, okuma hatasi kullaniciya iletilir', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  app.locals.faturaSayfaOcr = bilgisizSayfaOcr();
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const r = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA], qr: QR });
    assert.equal(r.data.durum, 'okunuyor');
    const f = await okumaBitince(eczaci, r.data.id);
    assert.equal(f.durum, 'bekliyor');
    assert.equal(f.fatura_no, 'ABC2026000000012');
    assert.equal(f.toplam, 1100);
    assert.equal((await eczaci.post(`/api/faturalar/${f.id}/yeniden-oku`)).status, 503);

    process.env.ANTHROPIC_API_KEY = 'test-anahtar';
    app.locals.faturaOkuyucu = async () => {
      throw Object.assign(new Error('Fatura okunamadı: görüntü bulanık.'), { kullanici: true });
    };
    assert.equal((await eczaci.post(`/api/faturalar/${f.id}/yeniden-oku`, { dis_aktarim_onayi: true })).status, 202);
    const h = await bekle(async () => {
      const d = (await eczaci.get(`/api/faturalar/${f.id}`)).data;
      return d.durum === 'hata' && d;
    });
    assert.match(h.hata, /bulanık/);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    app.locals.faturaSayfaOcr = sahteSayfaOcr();
    await s.kapat();
  }
});

test('fatura duzeltmesi: olmayan tarih, eksi ya da dev sayi ve nesne alanlar reddedilir, fatura bozulmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    // Ornek XML onceki testte alinmis olabilir (ayni ETTN ikinci kez alinmaz)
    await fetch(`${s.base}/api/faturalar/xml`, { method: 'POST', headers: { Cookie: eczaci.cerez(), 'Content-Type': 'application/xml' }, body: XML });
    const { id } = (await eczaci.get('/api/faturalar')).data.find((f) => f.kaynak === 'xml');
    const once = (await eczaci.get(`/api/faturalar/${id}`)).data;
    const satir = { urun_adi: 'Deneme', miktar: 2, birim_fiyat: 10, tutar: 20 };
    const bozuklar = [
      { tarih: '2026-02-31' },
      { tarih: '2026-13-01' },
      { tarih: 20260101 },
      { tedarikci_ad: { a: 1 } },
      { fatura_no: ['x'] },
      { notlar: 'n'.repeat(301) },
      { toplam: -5e300 },
      { kdv: 'abc' },
      { kdv_haric: { x: 1 } },
      { kalemler: 'liste degil' },
      { kalemler: ['yazi'] },
      { kalemler: [null] },
      { kalemler: [{ ...satir, urun_adi: { a: 1 } }] },
      { kalemler: [{ ...satir, miktar: -5 }] },
      { kalemler: [{ ...satir, miktar: 1e300 }] },
      { kalemler: [{ ...satir, mf: -2 }] },
      { kalemler: [{ ...satir, tutar: 1e300 }] },
      { kalemler: [{ ...satir, kdv_orani: 9999 }] },
      { kalemler: [{ ...satir, iskonto_orani: 500 }] },
      { kalemler: [{ ...satir, barkod: { x: 1 } }] }
    ];
    for (const bozuk of bozuklar) {
      const p = await eczaci.put(`/api/faturalar/${id}`, bozuk);
      assert.equal(p.status, 400, JSON.stringify(bozuk));
    }
    const sonra = (await eczaci.get(`/api/faturalar/${id}`)).data;
    assert.equal(sonra.tarih, once.tarih);
    assert.equal(sonra.tedarikci_ad, once.tedarikci_ad);
    assert.equal(sonra.toplam, once.toplam);
    assert.equal(sonra.kalemler.length, once.kalemler.length);

    // Dogru duzeltme calismaya devam eder; Turkce yazilan sayi ve bos satir kabul edilir
    const iyi = await eczaci.put(`/api/faturalar/${id}`, { tarih: '2028-02-29', toplam: '1.234,50', kalemler: [{ ...satir, miktar: '2', iskonto_orani: '' }, { urun_adi: '' }] });
    assert.equal(iyi.status, 200);
    const son = (await eczaci.get(`/api/faturalar/${id}`)).data;
    assert.equal(son.tarih, '2028-02-29');
    assert.equal(son.toplam, 1234.5);
    assert.equal(son.kalemler.length, 1);
  } finally {
    await s.kapat();
  }
});

test('okunan veride takvimde olmayan tarih ve aralik disi sayilar bos birakilir', () => {
  const { normalize } = require('../server/faturaOku');
  assert.equal(qrCoz(JSON.stringify({ no: 'A1', tarih: '31.02.2026' })).tarih, null);
  const v = normalize({
    tarih: '2026-02-30', tedarikci_ad: { a: 1 }, toplam: 1e300,
    kalemler: [{ urun_adi: 'A', miktar: -3, mf: 1e9, birim_fiyat: 12.5, kdv_orani: 1000, tutar: -40 }, { urun_adi: ['x'], miktar: 1 }]
  });
  assert.equal(v.baslik.tarih, null);
  assert.equal(v.baslik.tedarikci_ad, null);
  assert.equal(v.baslik.toplam, null);
  assert.equal(v.kalemler.length, 1, 'adi yazi olmayan satir alinmaz');
  assert.deepEqual([v.kalemler[0].miktar, v.kalemler[0].mf, v.kalemler[0].birim_fiyat, v.kalemler[0].kdv_orani, v.kalemler[0].tutar], [null, null, 12.5, null, -40]);
});

test('yeniden okuma: suren okuma ikinci kez baslamaz, stoga alinan fatura okunmaz, yarida kalan okuma acilista kapanir', async () => {
  const { db } = require('../server/db');
  const { yaridaKalanlariKapat } = require('../server/routes/faturalar');
  process.env.ANTHROPIC_API_KEY = 'test-anahtar';
  let cagri = 0;
  let birak;
  app.locals.faturaOkuyucu = () => new Promise((coz) => {
    cagri += 1;
    birak = () => coz({ okuyan: 'test', veri: { baslik: { fatura_no: 'Y1', tarih: '2026-01-05' }, kalemler: [] } });
  });
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const yenidenSayfa = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 9), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
    const { id } = (await eczaci.post('/api/faturalar', { sayfalar: [yenidenSayfa], dis_aktarim_onayi: true })).data;
    await bekle(() => cagri === 1);
    const ikinci = await eczaci.post(`/api/faturalar/${id}/yeniden-oku`, { dis_aktarim_onayi: true });
    assert.equal(ikinci.status, 409);
    assert.equal(cagri, 1, 'yapay zeka ikinci kez cagrilmadi');
    birak();
    await bekle(async () => (await eczaci.get(`/api/faturalar/${id}`)).data.durum !== 'okunuyor');

    // Program okuma surerken kapanmis gibi
    db.prepare("UPDATE faturalar SET durum = 'okunuyor' WHERE id = ?").run(id);
    assert.equal(yaridaKalanlariKapat(), 1);
    const f = (await eczaci.get(`/api/faturalar/${id}`)).data;
    assert.equal(f.durum, 'kontrol');
    assert.equal(f.hata, 'Okuma yarıda kaldı; yeniden okutun.');
    assert.ok(f.uyarilar.includes('Okuma yarıda kaldı; yeniden okutun.'));

    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare('UPDATE faturalar SET mal_kabul_id = 77 WHERE id = ?').run(id);
    db.exec('PRAGMA foreign_keys = ON');
    const stoklu = await eczaci.post(`/api/faturalar/${id}/yeniden-oku`, { dis_aktarim_onayi: true });
    assert.equal(stoklu.status, 409);
    assert.match(stoklu.data.error, /mal kabul #77/);
    assert.equal(cagri, 1);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    await s.kapat();
  }
});
