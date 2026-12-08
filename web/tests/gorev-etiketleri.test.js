// Gorev etiketleri (SGK ret, Rapor bitiyor, ...) ve Recete Kontrol'den gorev acma.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

let sunucu;
let eczaci;
let kasiyer;
before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('gorev etiketleri: eklenir, suzulur, degistirilir; gecersiz etiket ve tekrarli parametre 400', async () => {
  const et = (await kasiyer.get('/api/gorevler/etiketler')).data;
  assert.equal(et.sgk_ret, 'SGK ret');
  assert.equal(et.doktor, 'Doktor aranacak');
  const g = await kasiyer.post('/api/gorevler', { baslik: 'Dr. Yılmaz aranacak', etiketler: ['doktor', 'acil', 'doktor'] });
  assert.equal(g.status, 201, JSON.stringify(g.data));
  assert.deepEqual(g.data.etiketler, ['doktor', 'acil'], 'tekrar eden etiket bir kez');
  assert.equal((await kasiyer.post('/api/gorevler', { baslik: 'x', etiketler: ['yok'] })).status, 400);
  assert.equal((await kasiyer.post('/api/gorevler', { baslik: 'x', etiketler: 'acil' })).status, 400);
  assert.equal((await kasiyer.post('/api/gorevler', { baslik: 'x', etiketler: [{ a: 1 }] })).status, 400);
  const diger = (await kasiyer.post('/api/gorevler', { baslik: 'Etiketsiz' })).data;
  assert.deepEqual(diger.etiketler, []);

  const suz = (await kasiyer.get('/api/gorevler?etiket=doktor')).data;
  assert.deepEqual(suz.map((x) => x.id), [g.data.id]);
  assert.equal((await kasiyer.get('/api/gorevler?etiket=yok')).status, 400);
  assert.equal((await kasiyer.get('/api/gorevler?durum=bekliyor&durum=tamamlandi')).status, 400);
  assert.equal((await kasiyer.get('/api/gorevler?durum=')).status, 200);

  // Yalnizca durum degisince etiketler kalir; etiket listesi verilince degisir
  await kasiyer.put(`/api/gorevler/${g.data.id}`, { durum: 'tamamlandi' });
  let x = (await kasiyer.get('/api/gorevler')).data.find((y) => y.id === g.data.id);
  assert.deepEqual(x.etiketler, ['doktor', 'acil']);
  assert.equal((await kasiyer.put(`/api/gorevler/${g.data.id}`, { etiketler: ['xx'] })).status, 400);
  await kasiyer.put(`/api/gorevler/${g.data.id}`, { etiketler: ['sgk_ret'] });
  x = (await kasiyer.get('/api/gorevler')).data.find((y) => y.id === g.data.id);
  assert.deepEqual(x.etiketler, ['sgk_ret']);
});

test('recete kontrolden gorev: sorunlu ilaclar baslik ve aciklamaya yazilir, etiket ve atama secilir', async () => {
  const r = await eczaci.post('/api/recete-kontrol', { recete_no: '4KX2P9Q', tanilar: 'I25', kalemler: [{ ad: 'PLAVIX 75 MG', etken_madde: 'klopidogrel' }, { ad: 'PAROL 500 MG', etken_madde: 'parasetamol', kullanim: '3x1' }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const ekip = (await eczaci.get('/api/gorevler/ekip')).data;
  const k = ekip.find((u) => u.rol === 'kasiyer');
  const g = await eczaci.post(`/api/recete-kontrol/${r.data.id}/gorev`, { etiketler: ['doktor', 'acil'], atanan_kullanici_id: k.id, not: 'Hasta öğleden sonra gelecek' });
  assert.equal(g.status, 201, JSON.stringify(g.data));
  assert.match(g.data.baslik, /^Reçete 4KX2P9Q: PLAVIX 75 MG$/);
  assert.match(g.data.aciklama, /^Hasta öğleden sonra gelecek\nPLAVIX 75 MG: Hatalı\n {2}- Bu ilaç için rapor gerekiyor/);
  assert.doesNotMatch(g.data.aciklama, /PAROL/, 'sorunsuz ilac yazilmaz');
  assert.equal(g.data.oncelik, 'yuksek', 'acil etiketi yuksek oncelik');
  assert.equal(g.data.recete_kontrol_id, r.data.id);
  assert.equal(g.data.atanan_kullanici_id, k.id);
  const liste = (await kasiyer.get('/api/gorevler?etiket=doktor')).data;
  assert.ok(liste.some((x) => x.id === g.data.id));

  assert.equal((await eczaci.post(`/api/recete-kontrol/${r.data.id}/gorev`, { etiketler: ['yok'] })).status, 400);
  assert.equal((await eczaci.post(`/api/recete-kontrol/${r.data.id}/gorev`, { oncelik: 'cok' })).status, 400);
  assert.equal((await eczaci.post(`/api/recete-kontrol/${r.data.id}/gorev`, { atanan_kullanici_id: 999999 })).status, 400);
  assert.equal((await eczaci.post(`/api/recete-kontrol/${r.data.id}/gorev`, { not: 'a'.repeat(501) })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol/999999/gorev', {})).status, 404);
  // Recete silinince gorev kalir, baglanti bosalir
  assert.equal((await eczaci.del(`/api/recete-kontrol/${r.data.id}`)).status, 204);
  const kalan = (await eczaci.get('/api/gorevler')).data.find((x) => x.id === g.data.id);
  assert.ok(kalan);
  assert.equal(kalan.recete_kontrol_id, null);
});
