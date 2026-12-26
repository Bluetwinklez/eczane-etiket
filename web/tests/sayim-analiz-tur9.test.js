// Girilmemiş ikinci sayım, masaüstünde serisiz cihaz karekodu, cihaz satırında parti/SKT ve Stok Analizi'nde net ciro/kâr.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu, admin, sira = 0;
test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
test.after(() => sunucu.kapat());

const GS = '\x1d';
async function urun(ek = {}) {
  sira++;
  const r = await admin.post('/api/ilaclar', { ad: `Deneme Kalem ${sira}`, barkod: String(8690000300000 + sira), satis_fiyati: 40, alis_fiyati: 25, stok: 10, ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}
const serisiz = (u, lot = '274218', skt = '290630') => `01${u.barkod.padStart(14, '0')}17${skt}10${lot}`;
const serili = (u, seri) => `01${u.barkod.padStart(14, '0')}21${seri}${GS}17290630${GS}10P1`;
async function sayimAc() {
  for (const x of (await admin.get('/api/sayimlar')).data.filter((y) => y.durum === 'acik')) await admin.post(`/api/sayimlar/${x.id}/iptal`, {});
  return (await admin.post('/api/sayimlar', { tur: 'karekod' })).data;
}
const kalem = (s, u) => db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(s.id, u.id)?.sayilan;

test('girilmemiş ikinci sayım esas alınamaz; açıkça yazılan 0 alınır', async () => {
  const a = await urun();
  const b = await urun();
  const s = await sayimAc();
  const url = `/api/raf-sayim/${s.id}`;
  for (const u of [a, b]) assert.equal((await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: u.id, sayilan: 1 })).status, 200);
  assert.equal((await admin.post(`${url}/ikinci-sayim/baslat`, {})).status, 201);
  const satir = async (u) => (await admin.get(`${url}/ikinci-sayim`)).data.satirlar.find((x) => x.ilac_id === u.id);
  const karar = (u) => admin.post(`${url}/ikinci-sayim/${u.id}/karar`, { karar: 'ikinci', gerekce: 'Deneme kararı' });

  assert.equal((await satir(a)).girildi, false);
  const red = await karar(a);
  assert.equal(red.status, 409, JSON.stringify(red.data));
  assert.equal(red.data.kod, 'IKINCI_SAYIM_GIRILMEDI');
  assert.equal(kalem(s, a), 1, 'birinci sayım yerinde');

  for (const [u, ek] of [[a, { tamamla: true }], [b, {}]]) {
    assert.equal((await admin.post(`${url}/ikinci-sayim/okumalar`, { ilac_id: u.id, sayilan: 0, ...ek })).status, 200);
    const x = await satir(u);
    assert.deepEqual([x.girildi, x.ikinci_sayim, x.uyum], [true, 0, 'farkli']);
    const tamam = await karar(u);
    assert.equal(tamam.status, 200, JSON.stringify(tamam.data));
    assert.equal(kalem(s, u), 0);
  }
  // Yeniden başlatılan ikinci sayım yine girilmemiş sayılır
  assert.equal((await admin.post(`${url}/ikinci-sayim/baslat`, { ilac_idler: [a.id] })).status, 201);
  assert.equal((await satir(a)).girildi, false);
  assert.equal((await karar(a)).status, 409);
});

test('masaüstü okutma serisiz cihaz karekodunu sayar, ilaç için seri ister; satırda parti ve SKT görünür', async () => {
  const cihaz = await urun({ urun_tipi: 'medikal' });
  const ilac = await urun({ urun_tipi: 'ilac' });
  const s = await sayimAc();
  const oku = (...karekodlar) => admin.put(`/api/sayimlar/${s.id}/karekod`, { karekodlar });

  for (let n = 1; n <= 3; n++) {
    const r = await oku(serisiz(cihaz));
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([r.data.sonuclar[0].sayilan, r.data.sonuclar[0].zaten_sayildi], [n, false]);
  }
  const red = await oku(serisiz(ilac));
  assert.equal(red.status, 400);
  assert.equal(red.data.error, 'Seri numaralı ilaç karekodu gerekli');
  assert.equal((await oku(cihaz.barkod)).status, 400, 'düz barkod bu yoldan alınmaz');
  assert.equal((await oku(serisiz(cihaz), serisiz(ilac))).status, 400, 'listede tek hatalı kod varsa hiçbiri yazılmaz');
  assert.equal(kalem(s, cihaz), 3);
  assert.equal((await oku(serili(ilac, 'S1'))).status, 200);

  const satir = (await admin.get(`/api/raf-sayim/${s.id}/sonuc`)).data.satirlar.find((x) => x.id === cihaz.id);
  assert.deepEqual([satir.parti_ozeti, satir.en_yakin_skt, satir.skt_durumu === 'belirsiz'], ['274218', '2029-06-30', false]);

  // Aynı üründe telefondan ikinci bir lot: ikisi de görünür, yakın olan SKT yazılır
  assert.equal((await admin.post(`/api/raf-sayim/${s.id}/okumalar`, { okumalar: [{ id: randomUUID(), ham: serisiz(cihaz, 'L2', '280131') }] })).status, 200);
  const iki = (await admin.get(`/api/raf-sayim/${s.id}/sonuc`)).data.satirlar.find((x) => x.id === cihaz.id);
  assert.deepEqual([iki.partiler.sort(), iki.en_yakin_skt], [['274218', 'L2'], '2028-01-31']);
});

test('stok analizi: adet, ciro ve kâr iadeden sonra net; Ürün kârı raporuyla aynı', async () => {
  const a = await urun();
  const b = await urun({ satis_fiyati: 60 });
  const c = await urun();
  const satis = async (kalemler, ek = {}) => {
    const r = await admin.post('/api/satislar', { kalemler, odeme_tipi: 'nakit', ...ek });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const iade = async (s, u, adet, ek = {}) => {
    const k = db.prepare('SELECT id FROM satis_kalemleri WHERE satis_id = ? AND ilac_id = ?').get(s.id, u.id);
    const r = await admin.post('/api/iadeler', { satis_id: s.id, kalemler: [{ satis_kalem_id: k.id, adet }], neden: 'Deneme', ...ek });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  };
  // İndirimli sepetten kısmi iade, hasarlı (stoğa alınmayan) iade ve tamamı iade edilen satış
  const s1 = await satis([{ ilac_id: a.id, adet: 4 }, { ilac_id: b.id, adet: 3 }], { indirim_yuzdesi: 10 });
  await iade(s1, a, 1);
  await iade(s1, b, 2, { stoga_geri_al: false });
  const s2 = await satis([{ ilac_id: c.id, adet: 2 }]);
  await iade(s2, c, 2);

  const analiz = (await admin.get('/api/stok-analizi?gun=30')).data.urunler;
  const rapor = (await admin.get('/api/raporlar/urun-kar')).data;
  const sec = (liste, id) => liste.find((x) => (x.ilac_id ?? x.id) === id);
  for (const u of [a, b, c]) {
    const x = sec(analiz, u.id);
    const y = sec(rapor, u.id);
    assert.deepEqual([x.adet, x.ciro, x.kar], [y.adet, y.ciro, y.kar], u.ad);
  }
  assert.deepEqual([sec(analiz, a.id).adet, sec(analiz, a.id).ciro, sec(analiz, a.id).kar], [3, 108, 33]);
  assert.deepEqual([sec(analiz, b.id).adet, sec(analiz, b.id).ciro, sec(analiz, b.id).kar], [1, 54, -21]);
});
