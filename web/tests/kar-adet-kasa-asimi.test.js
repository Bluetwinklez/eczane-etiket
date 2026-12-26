// Ürün kârında adet satılan eksi iade edilendir; kasadaki paradan büyük nakit depo ödemesi ancak onayla yazılır
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let sunucu, admin;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
after(() => sunucu.kapat());

const bugun = yerelGun();
const tamam = (r, durum = 200) => { assert.equal(r.status, durum, JSON.stringify(r.data)); return r.data; };
const urunKar = async (ilac) => tamam(await admin.get(`/api/raporlar/urun-kar?baslangic=${bugun}&bitis=${bugun}`)).find((r) => r.ilac_id === ilac);
const sat = async (ilac, adet) => tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet }] }), 201);
const iade = async (s, adet) => tamam(await admin.post('/api/iadeler', { satis_id: s.id, kalemler: [{ satis_kalem_id: s.kalemler[0].id, adet }] }), 201);

test('ürün kârında adet iade düşülmüş nettir; para tutarları aynı satırı anlatır', async () => {
  const s = await sat(1, 4);
  await iade(s, 1);
  const r = await urunKar(1);
  assert.equal(r.adet, 3);
  const fiyat = s.toplam_tutar / 4;
  assert.equal(Math.round(r.ciro * 100), Math.round(fiyat * 3 * 100));
  assert.equal(Math.round(r.maliyet * 100), Math.round(s.kalemler[0].alis_fiyati * 3 * 100));
  const csv = tamam(await admin.get(`/api/raporlar/urun-kar?baslangic=${bugun}&bitis=${bugun}&format=csv`));
  const satir = csv.split('\n').find((x) => x.includes(s.kalemler[0].ilac_adi));
  assert.equal(satir.split(';')[1].replaceAll('"', ''), '3', satir);
});

test('dönemde yalnız iadesi olan ürün sıfır adetle ve "Yalnız iade" durumuyla görünür', async () => {
  const s = await sat(2, 2);
  db.prepare("UPDATE satislar SET tarih = '2026-01-10 10:00:00' WHERE id = ?").run(s.id);
  await iade(s, 2);
  const r = await urunKar(2);
  assert.deepEqual([r.adet, r.durum], [0, 'Yalnız iade']);
  assert.equal(Math.round(r.ciro * 100), -Math.round(s.toplam_tutar * 100));
});

test('kasadaki paradan büyük nakit ödeme sorulur; onayla yazılır, kasadan olmayan sorulmaz', async () => {
  const t = tamam(await admin.post('/api/tedarikciler', { firma_adi: 'Aşım Deneme Deposu' }), 201);
  const nakit = async () => tamam(await admin.get('/api/kasa-kapanislari/ozet')).beklenen_nakit;
  const ode = (ek) => admin.post(`/api/tedarikciler/${t.id}/hareketler`, { tip: 'odeme', odeme_sekli: 'nakit', kasadan: true, kasa_sor: true, ...ek });
  tamam(await admin.post('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: 1000, aciklama: 'açılış' }), 201);
  const kasada = await nakit();
  assert.ok(kasada > 0);
  const govde = { tutar: kasada + 0.01, tahsisler: [], istek_anahtari: 'asim-1' };
  const soru = await ode(govde);
  assert.deepEqual([soru.status, soru.data.kod, soru.data.kasadaki_nakit, soru.data.tutar], [409, 'kasa_asimi', kasada, govde.tutar]);
  assert.match(soru.data.error, /^Kasada .+ TL görünüyor; ödenecek tutar .+ TL\.$/);
  assert.equal(await nakit(), kasada, 'onaysız yazılmaz');
  assert.equal((await ode({ ...govde, kasa_asimi_onay: 'evet' })).status, 409);
  tamam(await ode({ ...govde, kasa_asimi_onay: true }), 201);
  assert.equal(Math.round((await nakit()) * 100), -1);
  tamam(await ode(govde), 200);
  // Kasa eksideyken de engellenmez, sorulur; kasadan olmayan ödeme sorulmaz
  assert.equal((await ode({ tutar: 1 })).data.kod, 'kasa_asimi');
  tamam(await ode({ tutar: 1, kasa_asimi_onay: true }), 201);
  tamam(await ode({ tutar: 500, kasadan: false }), 201);
  tamam(await ode({ tutar: 500, odeme_sekli: 'havale' }), 201);
  // Tam kasadaki kadar ödeme sorulmaz
  tamam(await admin.post('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: 100, aciklama: 'deneme' }), 201);
  tamam(await ode({ tutar: await nakit() }), 201);
  assert.equal(await nakit(), 0);
});
