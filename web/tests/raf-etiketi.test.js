const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const GS1 = require('../public/mobil/gs1');
const C = require('../public/mobil/raf-sayim-cekirdek');
const { QRCodeReader, RGBLuminanceSource, HybridBinarizer, BinaryBitmap, DecodeHintType } = require('../public/mobil/vendor/zxing.min.js');

const yol = '/api/raf-sayim/etiketler';
let sunucu, eczaci, kasiyer;
before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu?.kapat());

test('raf etiketleri toplu ve tek oluşturulur, düzenlenir, seçilerek PDF alınır ve şubeyle sınırlıdır', async () => {
  assert.equal((await kasiyer.post(yol, { adlar: ['Deneme Raf'] })).status, 403);
  const { status, data: etiketler } = await eczaci.post(yol, { adlar: ['A1', 'A2', 'B1', 'Depo 1', 'Soğuk zincir', 'Çekmece 1'] });
  assert.equal(status, 201);
  assert.equal(etiketler.length, 6);
  const { data: [etiket] } = await eczaci.post(yol, { adlar: ['Deneme IŞIK'] });
  assert.equal((await eczaci.post(yol, { adlar: ['Deneme Raf', 'deneme ışık'] })).status, 409);
  assert.ok(!(await eczaci.get(yol)).data.some(({ ad }) => ad === 'Deneme Raf'));
  assert.equal((await eczaci.put(`${yol}/${etiket.id}`, { ad: 'A1' })).status, 409);
  const duzenlenen = await eczaci.put(`${yol}/${etiket.id}`, { ad: 'Deneme Raf 2' });
  assert.deepEqual(duzenlenen.data, { ...etiket, ad: 'Deneme Raf 2' });
  const cozumYolu = `${yol}/${etiket.id}`;
  assert.deepEqual((await kasiyer.get(cozumYolu)).data, duzenlenen.data);
  const gorsel = await eczaci.get(cozumYolu + '/gorsel');
  assert.equal(gorsel.status, 200);
  const modul = Number(gorsel.data.match(/viewBox="0 0 (\d+) /)[1]);
  const olcek = 4;
  const kenar = modul * olcek;
  const pikseller = new Uint8ClampedArray(kenar * kenar).fill(255);
  for (const [, x, y, w] of gorsel.data.matchAll(/M(\d+) (\d+)h(\d+)v1H\d+z/g)) {
    for (let i = Number(y) * olcek; i < (Number(y) + 1) * olcek; i++) {
      pikseller.fill(0, i * kenar + Number(x) * olcek, i * kenar + (Number(x) + Number(w)) * olcek);
    }
  }
  const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(pikseller, kenar, kenar)));
  assert.equal(new QRCodeReader().decode(bitmap, new Map([[DecodeHintType.PURE_BARCODE, true]])).getText(), etiket.kod);
  const pdfYolu = yol + '/pdf?id=' + etiket.id + '&id=' + etiketler[0].id;
  const pdf = await eczaci.get(pdfYolu);
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type'), /^application\/pdf/);
  assert.match(pdf.headers.get('content-disposition'), /^attachment/);
  assert.match(pdf.data, /^%PDF-/);

  const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube 2')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'eczaci'").run(sube);
  try {
    assert.deepEqual((await eczaci.get(yol)).data, []);
    assert.equal((await eczaci.get(cozumYolu)).status, 404);
    assert.equal((await eczaci.get(pdfYolu)).status, 404);
    assert.equal((await eczaci.put(cozumYolu, { ad: 'Deneme Raf 3' })).status, 404);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = 1 WHERE kullanici_adi = 'eczaci'").run();
  }
});

test('raf kodu ilaç sayımına girmez, etiketle açılan rafta uyuşmazlık ayrı bilgi olarak döner', async () => {
  const { data: [raf] } = await eczaci.post(yol, { adlar: ['Deneme Raf A'] });
  const taslak = C.yeniTaslak({ sahip: '2:1', sayimId: 1, bolumAdi: raf.ad });
  assert.equal(GS1.rafEtiketiCoz(raf.kod), raf.id);
  assert.equal(GS1.rafEtiketiCoz('8699504010012'), null);
  assert.equal(GS1.rafEtiketiCoz('010869950401001221DENEME1'), null);
  assert.equal(C.okumaEkle(taslak, raf.kod).durum, 'raf_etiketi');
  assert.equal(C.ozet(taslak).bekleyen, 0);
  assert.equal(taslak.okumalar.length, 0);

  const { data: sayim } = await eczaci.post('/api/sayimlar', { tur: 'karekod' });
  const sayimYolu = `/api/raf-sayim/${sayim.id}`;
  const bolum = { istemci_id: randomUUID(), raf_etiketi_id: raf.id, ad: 'Deneme Eski Ad', cihaz_id: 'deneme-cihaz-1', raf_ac: true };
  const gonder = (okumalar) => kasiyer.post(sayimYolu + '/okumalar', { bolum, okumalar, paketli: true });
  const urun = db.prepare("SELECT id, barkod, raf_konumu FROM ilaclar WHERE barkod = '8699504010012'").get();
  const rafYaz = db.prepare('UPDATE ilaclar SET raf_konumu = ? WHERE id = ?');
  rafYaz.run('Deneme Raf B', urun.id);
  try {
    assert.equal((await gonder([{ id: randomUUID(), ham: raf.kod, sira: 1 }])).status, 400);
    const acilis = await gonder([]);
    assert.equal(acilis.status, 200);
    assert.equal(acilis.data.bolum.ad, raf.ad);
    assert.equal((await kasiyer.get('/api/raf-sayim/acik')).data.bolumler[0].raf_etiketi_id, raf.id);
    const okuma = { id: randomUUID(), ham: urun.barkod, sira: 1 };
    const yanit = await gonder([okuma]);
    assert.equal(yanit.status, 200);
    const sonuc = yanit.data.sonuclar[0];
    assert.equal(sonuc.sayilan, 1);
    assert.deepEqual(sonuc.raf_uyarisi, { kod: 'YANLIS_RAFTAKI_URUN', okunan_raf: raf.ad, beklenen_raf: 'Deneme Raf B' });
    const yerel = C.okumaEkle(taslak, urun.barkod, { kimlik: () => okuma.id }).okuma;
    C.yanitIsle(taslak, yanit.data);
    assert.deepEqual(yerel.sonuc.raf_uyarisi, sonuc.raf_uyarisi);
    const ozet = await kasiyer.get(sayimYolu + '/raflar/' + bolum.istemci_id + '/ozet');
    assert.deepEqual(ozet.data.okumalar[0].raf_uyarisi, sonuc.raf_uyarisi);
    rafYaz.run('deneme raf a', urun.id);
    assert.deepEqual((await gonder([okuma])).data.sonuclar[0], sonuc);
    const eslesen = await gonder([{ ...okuma, id: randomUUID(), sira: 2 }]);
    assert.equal(eslesen.data.sonuclar[0].raf_uyarisi, undefined);
    assert.equal(eslesen.data.sonuclar[0].sayilan, 2);
  } finally {
    rafYaz.run(urun.raf_konumu, urun.id);
  }
});

test('masaüstü raf seçimi PDF bağlantısını ve yazdırılabilir karekod önizlemesini doldurur', async () => {
  const id = randomUUID();
  let yazdirildi = false;
  const resim = { isConnected: true, decode: async () => {} };
  const dugumler = new Map();
  const container = {
    isConnected: true,
    querySelector(secici) {
      if (!dugumler.has(secici)) dugumler.set(secici, {
        isConnected: true, value: 'orta', style: { setProperty() {} }, querySelectorAll: () => [resim]
      });
      return dugumler.get(secici);
    }
  };
  const ortam = {
    Views: {}, UI: { esc: String }, URLSearchParams, location: { search: '' }, window: { print: () => { yazdirildi = true; } },
    Api: { get: async (adres) => { assert.equal(adres, yol); return [{ id, ad: 'Deneme Raf' }]; } }
  };
  vm.runInNewContext(readFileSync(require.resolve('../public/js/views/etiketler.js'), 'utf8'), ortam);
  await ortam.Views.etiketler.render(container, { user: { rol: 'kasiyer' }, sorgu: new URLSearchParams({ tur: 'raf' }) });
  const secim = container.querySelector('#are-liste');
  const pdf = container.querySelector('#are-pdf');
  const yazdir = container.querySelector('#are-yazdir');
  assert.equal(pdf.hidden, true);
  assert.equal(yazdir.disabled, true);
  secim.onchange({ target: { value: id, checked: true } });
  assert.equal(pdf.href, yol + '/pdf?sutun=4&id=' + id);
  assert.equal(pdf.hidden, false);
  assert.ok(container.querySelector('#etiket-sayfa').innerHTML.includes(yol + '/' + id + '/gorsel'));
  assert.equal(yazdir.disabled, false);
  await yazdir.onclick();
  assert.equal(yazdirildi, true);
});

test('özellik anahtarı kapatılınca akıllı etiket ekranları kapanır ve açık sayım erişilebilir kalır', async () => {
  const onceki = process.env.ECZANEM_RAF_ETIKETI;
  process.env.ECZANEM_RAF_ETIKETI = '0';
  try {
    const durum = await eczaci.get(yol + '/durum');
    assert.equal(durum.status, 404);
    assert.equal(durum.data.kod, 'RAF_ETIKETI_KAPALI');
    const bilgi = await kasiyer.get('/api/raf-sayim/acik');
    assert.equal(bilgi.status, 200);
    assert.equal(bilgi.data.raf_etiketi_acik, false);
  } finally {
    if (onceki === undefined) delete process.env.ECZANEM_RAF_ETIKETI;
    else process.env.ECZANEM_RAF_ETIKETI = onceki;
  }
});
