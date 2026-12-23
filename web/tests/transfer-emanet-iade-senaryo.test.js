const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const TRANSFER = '/api/transferler';
const EMANET = '/api/emanetler';
const DEPO = '/api/depo-iade';
let sunucu, admin, eczaci, kasiyer, ucuncuSube;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  ucuncuSube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Üçüncü Şube')").run().lastInsertRowid);
});
after(() => sunucu.kapat());

async function urun(ad, adet = 5, barkod) {
  const cevap = await admin.post('/api/ilaclar', { ad, barkod, alis_fiyati: 10, satis_fiyati: 15 });
  assert.equal(cevap.status, 201, JSON.stringify(cevap.data));
  const id = cevap.data.id;
  const giris = await admin.post('/api/ilaclar/' + id + '/stok', { tip: 'giris', adet, parti_no: 'P1', skt: yerelGun(30) });
  assert.equal(giris.status, 200, JSON.stringify(giris.data));
  return { id, parti: db.prepare('SELECT id FROM ilac_partileri WHERE ilac_id = ?').get(id).id };
}

const stok = (id, sube = 1) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(id, sube)?.stok ?? 0;
const partide = (id) => db.prepare('SELECT miktar FROM ilac_partileri WHERE id = ?').get(id).miktar;
const kayitSayisi = (yol) => admin.get(yol).then(({ data }) => data.length);
const gonder = (ilac_id, adet, istemci = admin, hedef_sube_id = 2) => istemci.post(TRANSFER, { hedef_sube_id, kalemler: [{ ilac_id, adet }] });
const emanet = (ilac_id, adet, yon = 'verilen', ek = {}) => admin.post(EMANET, { ilac_id, adet, yon, karsi_eczane: 'Komşu', ...ek });
const depoya = (parti_id, adet, ek = {}) => admin.post(DEPO, { kalemler: [{ parti_id, adet }], ...ek });

// Başka bir yazıcının değişikliği, bu istek yazma kilidini tam almadan önce görünür olur.
function kilittenOnce(t, degisiklik) {
  const exec = DatabaseSync.prototype.exec;
  let uygulandi = false;
  t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    if (!uygulandi && /^BEGIN(?: IMMEDIATE)?$/.test(sql)) {
      uygulandi = true;
      degisiklik();
    }
    return exec.call(this, sql);
  });
  return () => assert.ok(uygulandi, 'stok değişikliği işlem başlamadan uygulandı');
}

function stokAzalt(id, parti, adet) {
  db.prepare('UPDATE ilac_stok SET stok = stok - ? WHERE ilac_id = ? AND sube_id = 1').run(adet, id);
  db.prepare('UPDATE ilac_partileri SET miktar = miktar - ? WHERE id = ?').run(adet, parti);
}

test('transfer: son anda azalan stokla gönderim kaydedilmez', async (t) => {
  const { id, parti } = await urun('Son anda azalan transfer stoku');
  const once = await kayitSayisi(TRANSFER);
  const degisti = kilittenOnce(t, () => stokAzalt(id, parti, 2));
  const cevap = await gonder(id, 5);
  degisti();
  assert.equal(cevap.status, 400);
  assert.equal(stok(id), 3);
  assert.equal(partide(parti), 3);
  assert.equal(await kayitSayisi(TRANSFER), once);
});

test('transfer: işlem kilidi alınmadan iptal edilen kayıt teslim alınmaz', async (t) => {
  const { id, parti } = await urun('Teslim sırasında iptal');
  const { status, data } = await gonder(id, 3);
  assert.equal(status, 201);
  const degisti = kilittenOnce(t, () => {
    db.prepare("UPDATE transferler SET durum = 'iptal' WHERE id = ?").run(data.id);
    stokAzalt(id, parti, -3);
  });
  const cevap = await admin.post(TRANSFER + '/' + data.id + '/teslim-al');
  degisti();
  assert.equal(cevap.status, 400);
  assert.equal(stok(id, 2), 0);
  assert.equal(stok(id), 5);
  assert.equal((await admin.get(TRANSFER + '/' + data.id)).data.durum, 'iptal');
});

test('transfer: 5 kutudan gönderilen 3 kutu bir kez teslim alınır', async () => {
  const { id } = await urun('Kısmi transfer');
  const { status, data } = await gonder(id, 3);
  assert.equal(status, 201);
  assert.equal(data.kalemler[0].adet, 3);
  assert.equal(stok(id), 2);
  const yol = TRANSFER + '/' + data.id;
  const sonuclar = await Promise.all([admin.post(yol + '/teslim-al'), admin.post(yol + '/teslim-al')]);
  assert.deepEqual(sonuclar.map((x) => x.status).sort(), [200, 400]);
  assert.equal(stok(id, 2), 3);
  assert.equal((await admin.post(yol + '/iptal')).status, 400);
});

test('transfer: iptalden sonra teslim alınamaz ve ikinci iptal stok eklemez', async () => {
  const { id } = await urun('İptal edilen transfer');
  const { status, data } = await gonder(id, 3);
  assert.equal(status, 201);
  const yol = TRANSFER + '/' + data.id;
  assert.equal((await admin.post(yol + '/iptal')).status, 200);
  assert.equal((await admin.post(yol + '/iptal')).status, 400);
  assert.equal((await admin.post(yol + '/teslim-al')).status, 400);
  assert.equal(stok(id), 5);
  assert.equal(stok(id, 2), 0);
});

test('transfer: fazla, sıfır ve ondalık adet ile toplamı stoğu aşan satırlar reddedilir', async () => {
  const { id } = await urun('Geçersiz transfer miktarları');
  for (const adet of [6, 0, 1.5]) assert.equal((await gonder(id, adet)).status, 400);
  const kalem = { ilac_id: id, adet: 3 };
  assert.equal((await admin.post(TRANSFER, { hedef_sube_id: 2, kalemler: [kalem, kalem] })).status, 400);
  assert.equal(stok(id), 5);
});

test('emanet: aynı karşı taraf onayı ilk onayın zamanını değiştirmez', async () => {
  const { id } = await urun('Emanet yanıt kaydı');
  const { status, data } = await emanet(id, 3, 'verilen', { karsi_gln: '8680000000001' });
  assert.equal(status, 201);
  const yol = EMANET + '/' + data.id + '/kabul';
  assert.equal((await admin.put(yol, { durum: 'kabul' })).status, 200);
  const ilkZaman = yerelGun(-1) + ' 12:00:00';
  db.prepare('UPDATE emanetler SET kabul_zamani = ? WHERE id = ?').run(ilkZaman, data.id);
  const tekrar = await eczaci.put(yol, { durum: 'kabul' });
  assert.equal(tekrar.status, 200);
  assert.equal(tekrar.data.kabul_zamani, ilkZaman);
  assert.equal(tekrar.data.kabul_kullanici_id, data.kullanici_id);
  assert.equal(stok(id), 2);
});

test('emanet: 5 kutudan 3 iade, 2 mahsup; tekrarda sadece dönen kutular sayılır', async () => {
  const barkod = '8690000043211';
  const { id } = await urun('Kısmi iade ve mahsup', 5, barkod);
  const skt = yerelGun(30).slice(2).replaceAll('-', '');
  const kutular = Array.from({ length: 5 }, (_, i) => `(01)0${barkod}(21)KISMI${i}(17)${skt}(10)P1`);
  const { status, data } = await emanet(id, 5, 'verilen', { karsi_gln: '8680000000001', karekodlar: kutular });
  assert.equal(status, 201);
  const yol = EMANET + '/' + data.id;
  const iade = () => admin.post(yol + '/kismi-kapat', { karekodlar: kutular.slice(0, 3) });
  const ilk = await iade();
  assert.equal(ilk.status, 200);
  assert.equal(ilk.data.kalan, 2);
  assert.equal((await iade()).data.iade_adedi, 3);
  assert.equal((await admin.post(yol + '/kapat', { sekil: 'mahsup' })).status, 200);
  assert.equal((await admin.post(yol + '/kapat')).status, 400);
  assert.equal((await admin.put(yol + '/kabul', { durum: 'kabul' })).status, 409);
  assert.equal((await admin.post(yol + '/kismi-kapat', { karekodlar: kutular.slice(3) })).status, 400);
  const tekrar = await iade();
  assert.equal(tekrar.status, 200);
  assert.equal(tekrar.data.kalan, 0);
  assert.equal(stok(id), 3);
  assert.equal(tekrar.data.iade_adedi, 3);
});

test('emanet: alınan kutunun kısmi iadesi okutulan partiyi düşer', async () => {
  const barkod = '8690000043212';
  const { id, parti } = await urun('İade edilen kutunun partisi', 5, barkod);
  const skt = yerelGun(60).slice(2).replaceAll('-', '');
  const kutular = Array.from({ length: 5 }, (_, i) => `(01)0${barkod}(21)ALINAN${i}(17)${skt}(10)P2`);
  const { status, data } = await emanet(id, 5, 'alinan', { karsi_gln: '8680000000001', karekodlar: kutular });
  assert.equal(status, 201);
  const iade = await admin.post(EMANET + '/' + data.id + '/kismi-kapat', { karekodlar: kutular.slice(0, 3) });
  assert.equal(iade.status, 200);
  assert.equal(iade.data.kalan, 2);
  assert.equal(stok(id), 7);
  assert.equal(partide(parti), 5, 'önceki P1 stoğuna dokunulmaz');
  const ikinci = db.prepare("SELECT id FROM ilac_partileri WHERE ilac_id = ? AND parti_no = 'P2'").get(id).id;
  assert.equal(partide(ikinci), 2);
  stokAzalt(id, ikinci, 1);
  const eksik = await admin.post(EMANET + '/' + data.id + '/kismi-kapat', { karekodlar: kutular.slice(3) });
  assert.equal(eksik.status, 409);
  assert.equal(partide(parti), 5);
  assert.equal(partide(ikinci), 1, 'başarısız toplu iade ilk kutuyu da geri alır');
  assert.equal(stok(id), 6);
});

test('emanet: alınan kutuların stoku kapanış sırasında azalırsa iade reddedilir', async (t) => {
  const { id } = await urun('Emanet kapanış stoku', 1);
  const { status, data } = await emanet(id, 5, 'alinan');
  assert.equal(status, 201);
  const parti = db.prepare('SELECT MAX(id) AS id FROM ilac_partileri WHERE ilac_id = ?').get(id).id;
  const degisti = kilittenOnce(t, () => stokAzalt(id, parti, 2));
  const cevap = await admin.post(EMANET + '/' + data.id + '/kapat');
  degisti();
  assert.equal(cevap.status, 400);
  assert.equal(stok(id), 4);
  assert.equal((await admin.get(EMANET)).data.emanetler.find((e) => e.id === data.id).durum, 'acik');
});

test('emanet: işlem kilidi alınmadan mahsup edilen emanet stoğa geri eklenmez', async (t) => {
  const { id } = await urun('Eş zamanlı emanet kapanışı');
  const { status, data } = await emanet(id, 3);
  assert.equal(status, 201);
  const degisti = kilittenOnce(t, () => {
    db.prepare("UPDATE emanetler SET durum = 'kapandi', kapanis_sekli = 'mahsup' WHERE id = ?").run(data.id);
  });
  const cevap = await admin.post(EMANET + '/' + data.id + '/kapat');
  degisti();
  assert.equal(cevap.status, 400);
  assert.equal(stok(id), 2);
  assert.equal((await admin.get(EMANET)).data.emanetler.find((e) => e.id === data.id).kapanis_sekli, 'mahsup');
});

test('emanet: stoktan fazla, sıfır ve ondalık adet reddedilir', async () => {
  const { id } = await urun('Geçersiz emanet miktarları');
  for (const adet of [6, 0, 1.5]) assert.equal((await emanet(id, adet)).status, 400);
  assert.equal(stok(id), 5);
});

test('depoya iade: kısmi iade aynı belgeyle ikinci kez stok ve cariye işlenmez', async () => {
  const { id, parti } = await urun('Kısmi depo iadesi', 7);
  const { data: [tedarikci] } = await admin.get('/api/tedarikciler');
  const belge_no = 'KISMI-IADE-1';
  const iade = () => depoya(parti, 3, { tedarikci_id: tedarikci.id, belge_no });
  const sonuclar = await Promise.all([iade(), iade()]);
  assert.deepEqual(sonuclar.map((x) => x.status).sort(), [201, 409]);
  assert.equal(stok(id), 4);
  assert.equal(partide(parti), 4);
  assert.equal((await admin.get(DEPO)).data.filter((x) => x.belge_no === belge_no).length, 1);
  const cari = db.prepare("SELECT tutar FROM tedarikci_hareketleri WHERE odeme_sekli = 'iade' AND belge_no = ?").all(belge_no);
  assert.deepEqual(cari.map((h) => h.tutar), [30]);
  const baskaBelge = await depoya(parti, 3, { tedarikci_id: tedarikci.id, belge_no: 'KISMI-IADE-2' });
  assert.equal(baskaBelge.status, 201);
  assert.equal(stok(id), 1);
});

test('depoya iade: belge numarası boşken bekleyen onay ikinci istek göndermez', async () => {
  const { id, parti } = await urun('Belgesiz iade onayı', 7);
  const dugme = { dataset: { g: '0' }, disabled: false };
  const alan = { value: '120', addEventListener() {} };
  const olaylar = {};
  const panel = {
    addEventListener: (ad, isleyici) => { olaylar[ad] = isleyici; },
    querySelectorAll: () => [{ dataset: { parti: String(parti) } }],
    querySelector: (secici) => ({ value: secici.startsWith('.di-adet') ? '3' : '' })
  };
  const Views = {};
  const bekleyen = Promise.withResolvers();
  const gonderilenler = [];
  const gosterge = { gruplar: [{ tedarikci_id: null, tedarikci_adi: 'Depo', toplam: 0, kalemler: [] }] };
  runInNewContext(readFileSync(require.resolve('../public/js/views/depoIade.js'), 'utf8'), {
    Views, document: { getElementById: () => alan }, WebDil: { t: String }, SayiAlani: { engel: () => false },
    UI: { kilitli: (f) => f, esc: String, tl: String, toast() {}, onay: async () => true },
    Api: {
      get: async (yol) => yol.startsWith(DEPO + '/adaylar') ? gosterge : [],
      post: async (yol, govde) => {
        gonderilenler.push(govde);
        await bekleyen.promise;
        await admin.post(yol, govde);
        throw new Error('Yanıt alınamadı');
      }
    }
  });
  await Views.depoIade.render(panel);
  const tikla = () => olaylar.click({ target: { closest: (secici) => secici === '.di-iade' ? dugme : null } });
  const ilk = tikla();
  const ikinci = tikla();
  bekleyen.resolve();
  await Promise.all([ilk, ikinci]);
  assert.equal(gonderilenler.length, 1);
  assert.equal(gonderilenler[0].belge_no, null);
  assert.equal(stok(id), 4);
});

test('depoya iade: işlem başlamadan azalan partiden eski miktar iade edilemez', async (t) => {
  const { id, parti } = await urun('Son anda azalan iade partisi');
  const once = await kayitSayisi(DEPO);
  const degisti = kilittenOnce(t, () => stokAzalt(id, parti, 2));
  const cevap = await depoya(parti, 5);
  degisti();
  assert.equal(cevap.status, 400);
  assert.equal(stok(id), 3);
  assert.equal(partide(parti), 3);
  assert.equal(await kayitSayisi(DEPO), once);
});

test('depoya iade: tek tek yeterli partiler bir arada toplam şube stokunu aşamaz', async () => {
  const { id, parti } = await urun('Toplam şube stoku yetersiz');
  assert.equal((await admin.post('/api/ilaclar/' + id + '/stok', {
    tip: 'giris', adet: 5, parti_no: 'P2', skt: yerelGun(40)
  })).status, 200);
  const ikinci = db.prepare("SELECT id FROM ilac_partileri WHERE ilac_id = ? AND parti_no = 'P2'").get(id).id;
  db.prepare('UPDATE ilac_stok SET stok = 5 WHERE ilac_id = ? AND sube_id = 1').run(id);
  const once = await kayitSayisi(DEPO);
  const cevap = await admin.post(DEPO, { kalemler: [{ parti_id: parti, adet: 3 }, { parti_id: ikinci, adet: 3 }] });
  assert.equal(cevap.status, 400);
  assert.equal(stok(id), 5);
  assert.equal(partide(parti), 5);
  assert.equal(partide(ikinci), 5);
  assert.equal(await kayitSayisi(DEPO), once);
});

test('depoya iade: stoktan fazla, sıfır, ondalık ve iki kez yazılan parti reddedilir', async () => {
  const { id, parti } = await urun('Geçersiz depo iadesi miktarları');
  for (const adet of [6, 0, 1.5]) assert.equal((await depoya(parti, adet)).status, 400);
  const kalem = { parti_id: parti, adet: 2 };
  assert.equal((await admin.post(DEPO, { kalemler: [kalem, kalem] })).status, 400);
  assert.equal(stok(id), 5);
  assert.equal(partide(parti), 5);
});

test('miktar alanı: doğru sayısal metinler kabul edilir; boolean veya liste stok değiştiremez', async (t) => {
  for (const [ad, yaz] of [
    ['transfer', ({ id }, adet) => gonder(id, adet)],
    ['emanet', ({ id }, adet) => emanet(id, adet)],
    ['depoya iade', ({ parti }, adet) => depoya(parti, adet)]
  ]) {
    await t.test(ad, async () => {
      const kayit = await urun(ad + ' miktar türü');
      for (const adet of [true, [1]]) assert.equal((await yaz(kayit, adet)).status, 400);
      assert.equal(stok(kayit.id), 5);
      assert.equal((await yaz(kayit, '1')).status, 201);
      assert.equal(stok(kayit.id), 4);
    });
  }
});

test('şube sınırı: başka şubedeki kayıtlar listelenmez, erişim ve değişiklik 404 döner', async () => {
  const { id, parti } = await urun('Şubeye ait kayıtlar');
  const transfer = await gonder(id, 1);
  const takas = await emanet(id, 1, 'verilen', { karsi_gln: '8680000000001' });
  const iade = await depoya(parti, 1);
  for (const kayit of [transfer, takas, iade]) assert.equal(kayit.status, 201);
  const transferYolu = TRANSFER + '/' + transfer.data.id;
  const emanetYolu = EMANET + '/' + takas.data.id;
  const oncekiSube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().sube_id;
  const subeDegistir = db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'eczaci'");
  subeDegistir.run(ucuncuSube);
  try {
    assert.deepEqual((await eczaci.get(TRANSFER)).data, []);
    assert.deepEqual((await eczaci.get(EMANET + '?sube_id=1')).data.emanetler, []);
    assert.deepEqual((await eczaci.get(DEPO)).data, []);
    for (const cevap of [
      await eczaci.get(transferYolu),
      await eczaci.post(transferYolu + '/teslim-al'),
      await eczaci.post(transferYolu + '/iptal'),
      await eczaci.put(emanetYolu + '/kabul', { durum: 'kabul' }),
      await eczaci.post(emanetYolu + '/kapat'),
      await eczaci.post(emanetYolu + '/kismi-kapat'),
      await eczaci.get(DEPO + '/' + iade.data.id),
      await eczaci.post(DEPO, { kalemler: [{ parti_id: parti, adet: 1 }] })
    ]) assert.equal(cevap.status, 404);
    assert.equal(stok(id), 2);
  } finally {
    subeDegistir.run(oncekiSube);
  }
});

test('kasiyer rolü üç işlemde de 403 alır', async () => {
  for (const yol of [TRANSFER, EMANET, DEPO]) {
    assert.equal((await kasiyer.get(yol)).status, 403);
    assert.equal((await kasiyer.post(yol)).status, 403);
  }
  assert.equal((await kasiyer.post(TRANSFER + '/1/teslim-al')).status, 403);
  assert.equal((await kasiyer.put(EMANET + '/1/kabul', { durum: 'kabul' })).status, 403);
});
