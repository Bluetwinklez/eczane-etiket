const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { dosyadanTablolar } = require('../server/veriOkuyucu');
const { turTahmin, eslestir, tarih } = require('../server/veriTasima');

const ORNEK = path.join(__dirname, 'ornekler', 'tasima');
const oku = (ad) => fs.readFileSync(path.join(ORNEK, ad));

test('okuyucu: eski xls, Turkce DOS dbf, Windows-1254 csv ve SQL dokumu', () => {
  const xls = dosyadanTablolar(oku('stok.xls'), 'stok.xls').tablolar;
  assert.equal(xls.length, 2);
  assert.deepEqual(xls[0].basliklar.slice(0, 3), ['Barkod', 'İlaç Adı', 'Firma']);
  assert.equal(xls[0].satirlar[2][1], 'ŞURUP ÇOCUK İĞDE');
  assert.equal(xls[0].satirlar[0][3], 26.5);
  const dbf = dosyadanTablolar(oku('stok.dbf'), 'stok.dbf').tablolar[0];
  assert.equal(dbf.satirlar[1][1], 'ŞURUP ÇOCUK İĞDE');
  assert.equal(dbf.satirlar[0][4], '2027-03-01');
  const csv = dosyadanTablolar(oku('stok1254.csv'), 'stok1254.csv').tablolar[0];
  assert.equal(csv.basliklar[1], 'İlaç Adı');
  const sql = dosyadanTablolar(oku('dump.sql'), 'dump.sql').tablolar[0];
  assert.equal(sql.satirlar[1][1], 'Hedef İlaç, Dağıtım');
  assert.equal(sql.satirlar[1][3], null);
  assert.match(dosyadanTablolar(Buffer.from('x'), 'yedek.bak').uyarilar[0], /Excel'e aktar/);
});

test('tur ve sutun tahmini, tarih bicimleri', () => {
  const [stok, hasta] = dosyadanTablolar(oku('stok.xls'), 'stok.xls').tablolar;
  assert.equal(turTahmin(stok.kaynak, stok.basliklar), 'urun');
  assert.equal(turTahmin(hasta.kaynak, hasta.basliklar), 'musteri');
  const e = eslestir('urun', stok.basliklar);
  assert.deepEqual(Object.values(e).sort(), ['ad', 'alis_fiyati', 'barkod', 'raf_konumu', 'recete_turu', 'satis_fiyati', 'skt', 'stok', 'uretici'].sort());
  const m = eslestir('musteri', hasta.basliklar);
  assert.deepEqual(Object.values(m).sort(), ['adres', 'ad_soyad', 'bakiye', 'tc_no', 'telefon'].sort());
  assert.equal(tarih('15.08.2026'), '2026-08-15');
  assert.equal(tarih(46249), '2026-08-15');
  assert.equal(tarih('08/2026'), '2026-08-31');
});

test('analiz, onizleme ve aktarim; tekrar aktarimda mukerrer olusmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const yukle = (c, ad, govde, token) => fetch(`${s.base}/api/veri-tasima/analiz?ad=${encodeURIComponent(ad)}${token ? `&token=${token}` : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: c.cerez() }, body: govde }).then(async (r) => ({ status: r.status, data: await r.json() }));
    assert.equal((await yukle(eczaci, 'stok.xls', oku('stok.xls'))).status, 403, 'yalnizca yonetici');
    const a = await yukle(admin, 'stok.xls', oku('stok.xls'));
    assert.equal(a.status, 200);
    const b = await yukle(admin, 'dump.sql', oku('dump.sql'), a.data.token);
    assert.equal(b.data.token, a.data.token);
    const [stok, hasta] = a.data.tablolar;
    const cari = b.data.tablolar[0];
    assert.equal(cari.id, 2);
    assert.equal(cari.tur, 'tedarikci');

    const on = (await admin.post('/api/veri-tasima/onizle', { token: a.data.token, id: stok.id, tur: 'urun', eslestirme: stok.eslestirme })).data;
    assert.deepEqual([on.eklendi, on.guncellendi], [2, 1], 'Parol barkodla eslesir, 2 yeni urun');
    assert.equal((await admin.post('/api/veri-tasima/onizle', { token: a.data.token, id: stok.id, tur: 'urun', eslestirme: {} })).status, 400);

    const islemler = [
      { id: stok.id, tur: 'urun', eslestirme: stok.eslestirme },
      { id: hasta.id, tur: 'musteri', eslestirme: hasta.eslestirme },
      { id: cari.id, tur: 'tedarikci', eslestirme: cari.eslestirme }
    ];
    const r = (await admin.post('/api/veri-tasima/aktar', { token: a.data.token, islemler })).data.sonuclar;
    const u = r.find((x) => x.tur === 'urun');
    assert.equal(u.eklendi, 2);
    assert.equal(u.guncellendi, 1);
    const il = (await admin.get('/api/ilaclar')).data;
    const surup = il.find((i) => i.ad === 'ŞURUP ÇOCUK İĞDE');
    assert.equal(surup.satis_fiyati, 99.99);
    assert.equal(surup.recete_turu, 'yesil');
    assert.equal(surup.receteli, 1);
    assert.equal(surup.raf_konumu, 'B3');
    const parol = il.find((i) => i.barkod === '8699504010012');
    assert.equal(parol.satis_fiyati, 26.5, 'fiyat guncellendi');
    const m = r.find((x) => x.tur === 'musteri');
    // Ilk satirin TC'si demo musteriyle ayni: yeni kayit acilmaz, mevcut musteriyle eslesir
    assert.equal(m.eklendi, 1);
    assert.equal(m.bakiye_aktarilan, 150.75);
    const musteriler = (await admin.get('/api/musteriler')).data;
    assert.ok(!musteriler.some((x) => x.ad_soyad === 'Ayşe Çağlar'));
    assert.equal(musteriler.find((x) => x.ad_soyad === 'Mehmet Öztürk').telefon, '05441234567');
    const t = r.find((x) => x.tur === 'tedarikci');
    assert.equal(t.eklendi, 2);

    // Ikinci kez: yeni kayit ve cift bakiye yok
    const r2 = (await admin.post('/api/veri-tasima/aktar', { token: a.data.token, islemler })).data.sonuclar;
    assert.equal(r2.find((x) => x.tur === 'urun').eklendi, 0);
    assert.equal(r2.find((x) => x.tur === 'musteri').eklendi, 0);
    assert.equal(r2.find((x) => x.tur === 'musteri').bakiye_aktarilan, 0);
    assert.equal(r2.find((x) => x.tur === 'tedarikci').eklendi, 0);
    assert.equal((await admin.get('/api/ilaclar')).data.filter((i) => i.ad === 'ŞURUP ÇOCUK İĞDE').length, 1);
    assert.equal((await admin.post('/api/veri-tasima/aktar', { token: 'yok', islemler })).status, 400);
  } finally {
    await s.kapat();
  }
});
