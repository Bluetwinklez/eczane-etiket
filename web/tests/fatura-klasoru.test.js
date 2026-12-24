const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

const XML = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'));
const UCTAN = '/api/faturalar/klasor';

test('e-Fatura klasörü hazır dosyayı alır, ETTN tekrarını önler ve hatalı dosyayı ayırır', async () => {
  const s = await sunucuBaslat();
  const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-gelen-fatura-'));
  function dosyaYaz(ad, veri, eski = true) {
    const yol = path.join(klasor, ad);
    fs.writeFileSync(yol, veri);
    if (eski) {
      const zaman = new Date(Date.now() - 60_000);
      fs.utimesSync(yol, zaman, zaman);
    }
  }
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await kasiyer.get(UCTAN)).status, 403);
    assert.equal((await eczaci.put(UCTAN, { yol: klasor })).status, 403);
    assert.equal((await admin.put(UCTAN, { yol: '../gelen' })).status, 400);
    const ayar = await admin.put(UCTAN, { yol: klasor });
    assert.equal(ayar.status, 200, JSON.stringify(ayar.data));
    assert.equal((await eczaci.get(UCTAN)).data.yol, '');

    dosyaYaz('gecerli.xml', XML);
    dosyaYaz('tekrar.XML', XML);
    dosyaYaz('gecersiz.xml', '<tamamlanmis-ama-fatura-degil/>');
    dosyaYaz('yaziliyor.xml', XML, false);
    dosyaYaz('ilgilenme.txt', XML);
    dosyaYaz('taranmis.PDF', '%PDF-1.4');
    const sonuc = await admin.post(UCTAN + '/tara');
    assert.equal(sonuc.status, 200);
    assert.equal(sonuc.data.alinan, 1);
    assert.equal(sonuc.data.tekrar, 1);
    assert.equal(sonuc.data.hatali, 1);
    assert.equal(sonuc.data.bekleyen, 1);
    assert.equal(sonuc.data.desteklenmeyen, 1);
    assert.ok(fs.existsSync(path.join(klasor, 'taranmis.PDF')));
    assert.equal(sonuc.data.hata, null);
    assert.deepEqual(fs.readdirSync(path.join(klasor, 'islenen')).sort(), ['gecerli.xml', 'tekrar.XML']);
    assert.deepEqual(fs.readdirSync(path.join(klasor, 'hatali')), ['gecersiz.xml']);
    assert.ok(fs.existsSync(path.join(klasor, 'yaziliyor.xml')));
    assert.ok(fs.existsSync(path.join(klasor, 'ilgilenme.txt')));

    const liste = await eczaci.get('/api/faturalar');
    assert.equal(liste.data.length, 1);
    assert.equal(liste.data[0].klasorden, 1);
    assert.equal(liste.data[0].kalem_sayisi, 3);
    assert.equal((await eczaci.get(UCTAN)).data.son.tarih, sonuc.data.tarih);
    const tekrar = await fetch(s.base + '/api/faturalar/xml', {
      method: 'POST', headers: { Cookie: eczaci.cerez(), 'Content-Type': 'application/xml' }, body: XML
    });
    assert.equal(tekrar.status, 409);
    await admin.put(UCTAN, { yol: '' });
    assert.equal((await admin.post(UCTAN + '/tara')).status, 404);
  } finally {
    await s.kapat();
    fs.rmSync(klasor, { recursive: true, force: true });
  }
});
