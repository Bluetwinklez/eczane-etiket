const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let sunucu;
let admin;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

const gunSonra = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

test('SKT yaklaşan reçetesiz ürünlere indirim önerisi; kampanya açılınca listeden düşer', async () => {
  const krem = (await admin.post('/api/ilaclar', { ad: 'Miadı Yakın Krem', satis_fiyati: 80, stok: 4, skt: gunSonra(10) })).data;
  const vit = (await admin.post('/api/ilaclar', { ad: 'Miadı Orta Vitamin', satis_fiyati: 50, stok: 3, skt: gunSonra(45) })).data;
  await admin.post('/api/ilaclar', { ad: 'Reçeteli Yakın', satis_fiyati: 50, stok: 3, skt: gunSonra(5), receteli: true });
  assert.equal((await kasiyer.get('/api/kampanyalar/skt-onerileri')).status, 403);
  const liste = (await admin.get('/api/kampanyalar/skt-onerileri')).data;
  const k = liste.find((o) => o.ilac_id === krem.id);
  const v = liste.find((o) => o.ilac_id === vit.id);
  assert.equal(k.onerilen_yuzde, 30);
  assert.equal(v.onerilen_yuzde, 10);
  assert.ok(!liste.some((o) => o.ad === 'Reçeteli Yakın'));

  await admin.post('/api/kampanyalar', { ad: 'SKT', tip: 'yuzde', indirim_yuzdesi: 30, hedef_tip: 'urun', hedef_deger: krem.id, bitis: k.skt });
  assert.ok(!(await admin.get('/api/kampanyalar/skt-onerileri')).data.some((o) => o.ilac_id === krem.id));
});

test('stok yaşlandırma raporu bekleme süresine göre dilimler', async () => {
  const eski = (await admin.post('/api/ilaclar', { ad: 'Eski Stok Şurup', satis_fiyati: 40, alis_fiyati: 20, stok: 5 })).data;
  db.prepare("UPDATE ilac_partileri SET giris_tarihi = datetime('now', '-200 days') WHERE ilac_id = ?").run(eski.id);
  const rows = (await admin.get('/api/raporlar/stok-yaslandirma')).data;
  const r = rows.find((x) => x.ad === 'Eski Stok Şurup');
  assert.equal(r.dilim, '180+ gün');
  assert.equal(r.maliyet, 100);
  assert.ok(rows[0].bekleme_gun >= rows[rows.length - 1].bekleme_gun);
});

test('sipariş formu PDF olarak indirilir', async () => {
  const s = (await admin.post('/api/siparisler', { tedarikci_id: 1, kalemler: [{ ilac_id: 1, istenen_adet: 12, tahmini_birim_fiyat: 15 }] })).data;
  const res = await fetch(`${sunucu.base}/api/siparisler/${s.id}/form`, { headers: { Cookie: admin.cerez() } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal((await admin.get('/api/siparisler/99999/form')).status, 404);
});

test('stok ve miat çipleri aynı süzgeçleri kullanır, ürün iki ayrı miat uyarısı alabilir', async () => {
  const kategori = 'Deneme Kategori';
  const raf = 'Buzdolabı Deneme';
  const urun = async (no, ek) => {
    const r = await admin.post('/api/ilaclar', {
      ad: `Deneme Urun ${no}`, kategori, raf_konumu: raf, alis_fiyati: 5, satis_fiyati: 10, ...ek
    });
    assert.equal(r.status, 201);
    return r.data;
  };
  const karisik = await urun(1, { stok: 4, kritik_stok: 4, skt: yerelGun(-1) });
  const bugun = await urun(2, { stok: 3, kritik_stok: 1, skt: yerelGun() });
  const bos = await urun(3, { stok: 0 });
  await urun(4, { stok: 5, kritik_stok: 1, skt: yerelGun(91) });
  await urun(5, { stok: 5, skt: yerelGun(-1), raf_konumu: 'Deneme Diğer Raf' });

  const sonuc = await admin.post(`/api/ilaclar/${karisik.id}/stok`, {
    tip: 'giris', adet: 1, skt: yerelGun(90), parti_no: 'Deneme Parti'
  });
  assert.equal(sonuc.status, 200);
  // Sıfır kutu kalmış eski bir parti, dolu miat filtresini etkilemez.
  db.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, skt, giris_miktari, miktar) VALUES (?, 1, ?, 1, 0)')
    .run(bugun.id, yerelGun(-1));
  const bas = '/api/ilaclar/ara?' + new URLSearchParams({
    q: 'deneme urun', kategori, raf_konumu: raf, stok_ozeti: '1', sirala: 'oncelik'
  });
  const tumu = (await admin.get(bas)).data;
  assert.deepEqual(tumu.stok_ozeti, {
    toplam: 4, kritik: 1, miadi_yaklasan: 2, miadi_dolmus: 1, soguk_raf: 4, stok_disi: 1, kutu: 13, stok_degeri: 65
  });
  assert.equal(tumu.satirlar[0].id, karisik.id);
  assert.equal(tumu.satirlar[0].miadi_dolmus, 1);
  assert.equal(tumu.satirlar[0].miadi_yaklasan, 1);
  const yaklasan = (await admin.get(bas + '&filtre=miadi_yaklasan')).data;
  assert.deepEqual(yaklasan.satirlar.map((r) => r.id), [karisik.id, bugun.id]);
  assert.deepEqual(yaklasan.stok_ozeti, tumu.stok_ozeti);
  assert.deepEqual((await admin.get(bas + '&filtre=miadi_dolmus')).data.satirlar.map((r) => r.id), [karisik.id]);
  assert.deepEqual((await admin.get(bas + '&filtre=stok_disi')).data.satirlar.map((r) => r.id), [bos.id]);
  const kasiyerGorunumu = (await kasiyer.get(bas)).data;
  assert.equal(kasiyerGorunumu.stok_ozeti.stok_degeri, undefined);
  assert.ok(kasiyerGorunumu.satirlar.every((r) => r.alis_fiyati === undefined));
  const raflar = (await admin.get('/api/ilaclar/filtreler?alan=raf_konumu')).data;
  assert.ok(raflar.includes(raf));
  const anaSayfa = (await kasiyer.get('/api/ilaclar/ozet?skt_ornek=1')).data;
  assert.ok(anaSayfa.miadi_yaklasan >= 2);
  assert.ok(anaSayfa.miat_ornekleri.some((r) => r.id === karisik.id && r.durum === 'sona_ermis'));
});
