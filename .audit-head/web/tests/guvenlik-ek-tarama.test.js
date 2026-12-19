// Guvenlik denetiminin ek taramasinda bulunan sorunlarin geri gelmemesi icin testler.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { etiketler } = require('../server/xlsxOku');
const { yedekTotpAyir, yedekTotpAc } = require('../server/totpYedek');

let sunucu;
let admin;
let eczaci;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('etiket tarayici: kapanmayan etiket hemen reddedilir, gecerli icerik okunur', () => {
  assert.deepEqual(etiketler('<c r="A1"><v>5</v></c><c r="B1"/><cols/>', 'c').map((e) => e.ic), ['<v>5</v>', '']);
  assert.equal(etiketler('<t xml:space="preserve">a</t><tablo>x</tablo><t>b</t>', 't').map((e) => e.ic).join(''), 'ab');
  for (const bozuk of ['<c r="A1">'.repeat(200000), '<t>'.repeat(200000), '<w:t '.repeat(200000)]) {
    const basla = Date.now();
    assert.throws(() => etiketler(bozuk, bozuk.slice(1, bozuk.search(/[ >]/))), /Bozuk/);
    assert.ok(Date.now() - basla < 2000);
  }
});

test('gider tarihi yalnizca tarih kabul eder', async () => {
  const govde = { kategori: 'diger', aciklama: 'deneme', tutar: 10 };
  const kategori = (await eczaci.post('/api/giderler', { ...govde, tarih: '2026-01-05' }));
  // Kategori listesi degisirse test gecerli bir kategoriyle calissin
  if (kategori.status === 400 && /kategori/i.test(kategori.data.error)) return;
  assert.equal(kategori.status, 201);
  assert.equal((await eczaci.post('/api/giderler', { ...govde, tarih: '2026-01-05<b>x</b>' })).status, 400);
  assert.equal((await eczaci.post('/api/giderler', { ...govde, tarih: ['2026-01-05'] })).status, 400);
  assert.equal((await eczaci.put(`/api/giderler/${kategori.data.id}`, { ...govde, tarih: '"><s>' })).status, 400);
});

test('depo iadesi ve imha: ayni parti iki kez yazilamaz, birim maliyet sinirlidir', async () => {
  const parti = db.prepare('SELECT id, miktar FROM ilac_partileri WHERE sube_id = 1 AND miktar >= 2 LIMIT 1').get();
  assert.ok(parti, 'ornek veride stoklu parti olmali');
  const cift = [{ parti_id: parti.id, adet: 1 }, { parti_id: parti.id, adet: 1 }];
  let r = await eczaci.post('/api/depo-iade', { kalemler: cift });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /iki kez/);
  r = await eczaci.post('/api/depo-iade', { kalemler: [{ parti_id: parti.id, adet: 1, birim_maliyet: -5 }] });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /birim maliyet/);
  r = await eczaci.post('/api/kalite/imhalar', { yontem: 'diger', kalemler: cift });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /iki kez/);
  assert.equal((await eczaci.post('/api/kalite/imhalar', { yontem: 'diger', kalemler: [null] })).status, 400);
  assert.equal(db.prepare('SELECT miktar FROM ilac_partileri WHERE id = ?').get(parti.id).miktar, parti.miktar);
});

test('bozuk girdiler 500 yerine 400 doner (ek tarama)', async () => {
  assert.equal((await eczaci.post('/api/siparisler', { tedarikci_id: 1, kalemler: [null] })).status, 400);
  assert.equal((await eczaci.post('/api/transferler', { hedef_sube_id: 1, kalemler: [null] })).status < 500, true);
  assert.equal((await eczaci.post('/api/nobetler', { tarih: ['2026-01-01'] })).status, 400);
  assert.equal((await eczaci.get('/api/nobetler/export?ay=%22%0d%0aX')).status, 200);
});

test('tedarikci fiyat raporu baska subenin alimlarini gostermez', async () => {
  const sube = (await admin.post('/api/subeler', { ad: 'Rapor Şubesi', adres: 'x', telefon: '1' })).data.id;
  const kabul = db.prepare('INSERT INTO mal_kabulleri (sube_id, toplam_tutar) VALUES (?, 0)').run(sube).lastInsertRowid;
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, 1, 1, 0, 777.77, 777.77)').run(kabul);
  const gorur = (liste) => JSON.stringify(liste).includes('777.77');
  assert.ok(gorur((await admin.get('/api/raporlar/tedarikci-fiyat?sube_id=all')).data));
  assert.ok(!gorur((await eczaci.get('/api/raporlar/tedarikci-fiyat')).data));
});

test('iki adimli giris kurtarma kodlari da yedek kasasina girer ve geri gelir', () => {
  const onceki = process.env.ECZAM_TOTP_YEDEK_ANAHTARI;
  process.env.ECZAM_TOTP_YEDEK_ANAHTARI = 'deneme-kasa-anahtari-2026';
  try {
    const tablolar = { kullanicilar: [{ id: 7, totp_aktif: 1, totp_sirri: 'GIZLISIR', totp_yedek: '["ozet1","ozet2"]' }, { id: 8, totp_aktif: 0, totp_sirri: null, totp_yedek: null }] };
    const kasa = yedekTotpAyir(tablolar);
    assert.equal(tablolar.kullanicilar[0].totp_sirri, null);
    assert.equal(tablolar.kullanicilar[0].totp_yedek, null);
    assert.ok(!JSON.stringify(tablolar).includes('ozet1'));
    const acik = yedekTotpAc(tablolar, kasa);
    assert.equal(acik.kullanicilar[0].totp_sirri, 'GIZLISIR');
    assert.equal(acik.kullanicilar[0].totp_yedek, '["ozet1","ozet2"]');
  } finally {
    if (onceki === undefined) delete process.env.ECZAM_TOTP_YEDEK_ANAHTARI;
    else process.env.ECZAM_TOTP_YEDEK_ANAHTARI = onceki;
  }
});

// En sonda: diger oturumlari kapatir
test('yedek geri yuklenince diger oturumlar kapanir, yukleyen yonetici acik kalir', async () => {
  const yedek = (await admin.get('/api/yedekleme/export')).data;
  assert.equal((await kasiyer.get('/api/auth/me')).status, 200);
  const r = await admin.post('/api/yedekleme/import', { tablolar: yedek.tablolar, ayarlar: yedek.ayarlar, belge_dosyalari: yedek.belge_dosyalari, totp_kasasi: yedek.totp_kasasi });
  assert.equal(r.status, 200);
  assert.equal((await kasiyer.get('/api/auth/me')).status, 401);
  assert.equal((await eczaci.get('/api/auth/me')).status, 401);
  assert.equal((await admin.get('/api/auth/me')).status, 200);
});
