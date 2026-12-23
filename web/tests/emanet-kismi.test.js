const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const EMANET = '/api/emanetler';
let sunucu, admin, eczaci;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
});
after(() => sunucu.kapat());

async function urun(ad, barkod, partiler = [['P1', 30, 5]]) {
  const cevap = await admin.post('/api/ilaclar', { ad, barkod, alis_fiyati: 10, satis_fiyati: 15 });
  assert.equal(cevap.status, 201, JSON.stringify(cevap.data));
  const id = cevap.data.id;
  for (const [parti_no, gun, adet] of partiler) {
    const giris = await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet, parti_no, skt: yerelGun(gun) });
    assert.equal(giris.status, 200, JSON.stringify(giris.data));
  }
  return id;
}
const stok = (id) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id)?.stok ?? 0;
const partiler = (id) => db.prepare('SELECT parti_no, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1 ORDER BY id').all(id)
  .map((p) => [p.parti_no, p.miktar]);
const ac = async (ilac_id, adet, yon = 'verilen', ek = {}) => {
  const r = await admin.post(EMANET, { ilac_id, adet, yon, karsi_eczane: 'Deneme Komşu', ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.id;
};
const oku = async (id) => (await admin.get(EMANET)).data.emanetler.find((e) => e.id === id);
const kismi = (id, govde, istemci = admin) => istemci.post(`${EMANET}/${id}/kismi-kapat`, govde);
const karekodlar = (barkod, adet, onEk, parti, gun) => Array.from({ length: adet }, (_, i) =>
  `(01)0${barkod}(21)${onEk}${i}(17)${yerelGun(gun).slice(2).replaceAll('-', '')}(10)${parti}`);

test('karekodsuz emanet adetle kısmi döner: 3 kutunun 1 tanesi stoğa girer, gerisi açık kalır, adımlar tarih-kullanıcı-adetle durur', async () => {
  const ilac = await urun('Adetle kısmi iade', '8690000055501');
  const id = await ac(ilac, 3);
  assert.equal(stok(ilac), 2);
  const ilk = await kismi(id, { adet: 1 });
  assert.equal(ilk.status, 200, JSON.stringify(ilk.data));
  assert.equal(ilk.data.kalan, 2);
  assert.equal(ilk.data.durum, 'acik');
  assert.equal(stok(ilac), 3);
  assert.deepEqual(partiler(ilac), [['P1', 3]], 'kutu çıktığı partiye döner');
  const e = await oku(id);
  assert.equal(e.acik_adet, 2);
  assert.equal(e.iade_adedi, 1);
  assert.equal(e.karekod_sayisi, 0);
  assert.equal(e.adimlar.length, 1);
  assert.equal(e.adimlar[0].adet, 1);
  assert.equal(e.adimlar[0].sekil, 'urun_iade');
  assert.ok(e.adimlar[0].kullanici);
  assert.match(e.adimlar[0].tarih, /^\d{4}-\d{2}-\d{2} /);

  for (const adet of [3, 0, -1, 1.5, 'iki']) assert.equal((await kismi(id, { adet })).status, 400, `adet ${adet}`);
  assert.equal((await kismi(id, {})).status, 400);
  assert.equal(stok(ilac), 3);
  const ozet = (await admin.get(EMANET)).data.eczaneler.find((o) => o.karsi_eczane === 'Deneme Komşu');
  assert.equal(ozet.verilen_adet, 2);
  assert.equal(ozet.alacak_degeri, 20);
  const csv = await admin.get(`${EMANET}/mutabakat?format=csv&eczane=${encodeURIComponent('Deneme Komşu')}`);
  assert.match(csv.data, /20\.00/);
  assert.doesNotMatch(csv.data, /adim:|cikis:/);

  // Kalanı tek seferde kapatmak yalnız açık 2 kutuyu geri alır
  assert.equal((await admin.post(`${EMANET}/${id}/kapat`)).status, 200);
  assert.equal(stok(ilac), 5);
  assert.deepEqual(partiler(ilac), [['P1', 5]]);
  assert.deepEqual((await oku(id)).adimlar.map((a) => a.adet), [1, 2]);
  assert.equal((await kismi(id, { adet: 1 })).status, 409);
  assert.equal(stok(ilac), 5);
});

test('karekodsuz emanet: iki partiden çıkan kutular partilerine döner; adetle mahsup stoğa dokunmaz', async () => {
  const ilac = await urun('İki partili emanet', '8690000055502', [['ESKI', 30, 2], ['YENI', 60, 3]]);
  const id = await ac(ilac, 4);
  assert.deepEqual(partiler(ilac), [['ESKI', 0], ['YENI', 1]]);
  assert.equal((await kismi(id, { adet: 3 })).status, 200);
  assert.deepEqual(partiler(ilac), [['ESKI', 2], ['YENI', 2]]);
  const mahsup = await kismi(id, { adet: 1, sekil: 'mahsup' });
  assert.equal(mahsup.status, 200, JSON.stringify(mahsup.data));
  assert.equal(mahsup.data.durum, 'kapandi');
  assert.equal(mahsup.data.kapanis_sekli, 'mahsup');
  assert.equal(stok(ilac), 4);
  assert.equal((await oku(id)).mahsup_adedi, 1);
  assert.equal((await kismi(id, { adet: 1, sekil: 'satis' })).status, 400);
});

test('alınan karekodsuz emanet adetle geri verilir; stoktan fazlası verilemez', async () => {
  const ilac = await urun('Alınan adetle iade', '8690000055503', [['P1', 30, 1]]);
  const id = await ac(ilac, 3, 'alinan');
  assert.equal(stok(ilac), 4);
  assert.equal((await kismi(id, { adet: 2 })).status, 200);
  assert.equal(stok(ilac), 2);
  db.prepare('UPDATE ilac_stok SET stok = 0 WHERE ilac_id = ? AND sube_id = 1').run(ilac);
  assert.equal((await kismi(id, { adet: 1 })).status, 409);
  assert.equal((await oku(id)).acik_adet, 1);
});

test('tek emanette karekodlu ve karekodsuz kutular birlikte döner', async () => {
  const barkod = '8690000055504';
  const ilac = await urun('Karışık emanet', barkod);
  const kutular = karekodlar(barkod, 2, 'KARISIK', 'P1', 30);
  const govde = { karsi_gln: '8680000000001', karekodlar: kutular };
  const eksik = await admin.post(EMANET, { ilac_id: ilac, adet: 3, yon: 'verilen', karsi_eczane: 'Deneme Komşu', ...govde });
  assert.equal(eksik.status, 400, 'okutma eksikse açıkça onay istenir');
  const id = await ac(ilac, 3, 'verilen', { ...govde, karekodsuz_kalan: true });
  assert.equal(stok(ilac), 2);
  assert.equal((await kismi(id, { adet: 2 })).status, 400, 'karekodlu kutu adetle kapatılamaz');
  const adimlar = await kismi(id, { adet: 1, karekodlar: [kutular[0]] });
  assert.equal(adimlar.status, 200, JSON.stringify(adimlar.data));
  assert.equal(adimlar.data.kalan, 1);
  assert.equal(stok(ilac), 4);
  assert.equal((await admin.post(`${EMANET}/${id}/kapat`)).status, 409, 'açık karekodlu kutu okutulmadan kapanmaz');
  const son = await kismi(id, { karekodlar: [kutular[1]] });
  assert.equal(son.data.durum, 'kapandi');
  assert.equal(stok(ilac), 5);
  assert.deepEqual(partiler(ilac), [['P1', 5]]);
  const e = await oku(id);
  assert.equal(e.iade_adedi, 3);
  assert.equal(e.karekod_sayisi, 2);
  assert.deepEqual(e.adimlar.map((a) => a.adet), [2, 1]);
});

test('aynı işlem kimliğiyle tekrar gelen kısmi iade kutuyu ikinci kez döndürmez; başka şube göremez', async () => {
  const ilac = await urun('Tekrar gelen iade', '8690000055505');
  const id = await ac(ilac, 3);
  const gonder = () => admin.post(`${EMANET}/${id}/kismi-kapat`, { adet: 1 }, { 'Idempotency-Key': 'emanet-kismi-1' });
  assert.equal((await gonder()).status, 200);
  const tekrar = await gonder();
  assert.equal(tekrar.status, 200);
  assert.equal(tekrar.headers.get('idempotency-replayed'), 'true');
  assert.equal(stok(ilac), 3);
  assert.equal((await oku(id)).adimlar.length, 1);

  const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Diğer Şube')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(sube);
  assert.equal((await kismi(id, { adet: 1 }, eczaci)).status, 404);
  assert.equal(stok(ilac), 3);
});
