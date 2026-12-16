const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { backup, DatabaseSync } = require('node:sqlite');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { bosDiskDbOlustur } = require('./hiz-fiksturu');
const { baseDb, db, dbContext } = require('../server/db');
const app = require('../server/app');

let sunucu;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('panel ozeti: 14 gunluk seri, kategori dagilimi ve son satislar', async () => {
  const bos = (await kasiyer.get('/api/satislar/panel-ozet')).data;
  assert.equal(bos.gunluk.length, 14);
  assert.ok(bos.gunluk.every((g) => g.toplam === 0 && g.adet === 0));
  assert.deepEqual(bos.son_satislar, []);

  const s1 = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }] })).data;
  const s2 = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }, { ilac_id: 2, adet: 1 }] })).data;
  // Ikinci satisi 40 gun once yap: onceki_30 sutununa dusmeli; 70 gun onceki satis hic sayilmamali
  db.prepare("UPDATE satislar SET tarih = datetime('now', '-40 days') WHERE id = ?").run(s2.id);
  const s3 = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 5 }] })).data;
  db.prepare("UPDATE satislar SET tarih = datetime('now', '-70 days') WHERE id = ?").run(s3.id);

  const r = (await kasiyer.get('/api/satislar/panel-ozet')).data;
  const bugun = r.gunluk[r.gunluk.length - 1];
  assert.equal(bugun.adet, 1);
  assert.equal(bugun.toplam, s1.toplam_tutar);
  assert.equal(r.son_satislar[0].id, s1.id);
  assert.equal(r.son_satislar.length, 3);
  assert.equal(r.son_satislar[0].kalem_sayisi, 1);
  assert.ok(r.son_satislar[0].ilk_urun);

  const kategori1 = db.prepare('SELECT kategori FROM ilaclar WHERE id = 1').get().kategori;
  const k = r.kategoriler.find((x) => x.kategori === kategori1);
  const kategoriBul = db.prepare('SELECT kategori FROM ilaclar WHERE id = ?');
  const beklenenOnceki = s2.kalemler
    .filter((x) => kategoriBul.get(x.ilac_id).kategori === kategori1)
    .reduce((t, x) => t + x.ara_toplam, 0);
  assert.equal(k.son_30, s1.toplam_tutar);
  assert.equal(k.onceki_30, Math.round(beklenenOnceki * 100) / 100);
  assert.ok(r.kategoriler.length <= 6);
});

test('panel ozeti: gosterge icin saatlik, 12 aylik seri ve haftanin yildizi', async () => {
  const r = (await kasiyer.get('/api/satislar/panel-ozet')).data;
  assert.equal(r.saatlik.length, 15);
  assert.equal(r.saatlik[0].saat, 8);
  assert.equal(r.aylik.length, 12);
  const buAy = r.aylik[r.aylik.length - 1];
  const bugun = r.gunluk[r.gunluk.length - 1];
  assert.ok(buAy.toplam >= bugun.toplam);
  const saatToplami = Math.round(r.saatlik.reduce((t, s) => t + s.toplam, 0) * 100) / 100;
  assert.ok(saatToplami <= bugun.toplam + 0.01);
  assert.ok(r.yildiz && r.yildiz.adet > 0 && r.yildiz.ad);
});

test('dosya veritabanında panel toplamları ana iş parçacığındaki bağlantıyı meşgul etmez', async (t) => {
  const satis = await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }] });
  assert.equal(satis.status, 201);
  const beklenen = (await kasiyer.get('/api/satislar/panel-ozet')).data;
  assert.equal(beklenen.son_satislar[0].id, satis.data.id);
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-panel-');
  let baglanti;
  let server;
  t.after(async () => {
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    baglanti?.close();
    temizle();
  });
  await backup(baseDb, dbYolu);
  baglanti = new DatabaseSync(dbYolu);
  baglanti.exec(`INSERT INTO satislar (sube_id, toplam_tutar, odeme_tipi)
    VALUES (2, 98765, 'nakit')`);
  const hazirla = baglanti.prepare.bind(baglanti);
  let isciOncesi;
  t.mock.method(baglanti, 'prepare', (sql) => {
    assert.doesNotMatch(sql, /SUM\(.*\)|FROM satislar sa LEFT JOIN musteriler/i);
    if (sql.includes('pragma_database_list')) isciOncesi?.();
    return hazirla(sql);
  });

  server = createServer((req, res) => dbContext.run(baglanti, () => app(req, res)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const istemci = await girisliIstemci(`http://127.0.0.1:${server.address().port}`, 'kasiyer');
  const sonuc = await istemci.get('/api/satislar/panel-ozet?sube_id=2');
  assert.equal(sonuc.status, 200);
  assert.deepEqual(sonuc.data, beklenen);

  isciOncesi = () => hazirla("UPDATE kullanicilar SET sube_id = 2 WHERE kullanici_adi = 'kasiyer'").run();
  const eskiSube = await istemci.get('/api/satislar/panel-ozet');
  assert.equal(eskiSube.status, 403);
  assert.equal(eskiSube.data.son_satislar, undefined);

  isciOncesi = () => {
    baseDb.prepare(`UPDATE oturumlar SET veri = '{}'
      WHERE json_extract(veri, '$.userId') = (SELECT id FROM kullanicilar WHERE kullanici_adi = 'kasiyer')`).run();
  };
  const iptalEdilen = await istemci.get('/api/satislar/panel-ozet');
  assert.equal(iptalEdilen.status, 401);
  assert.equal(iptalEdilen.data.son_satislar, undefined);
});
