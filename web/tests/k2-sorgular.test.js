const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { baseDb, hashPassword } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let sunucu;
let admin;
let eczaci;
let kasiyer;

test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
test.after(() => sunucu.kapat());

test('ilaç özeti listeyle aynı yetkide ve satır içermeyen doğru sayaçları verir', async (t) => {
  const ilac = baseDb.prepare("INSERT INTO ilaclar (ad) VALUES ('K2 Özet')").run().lastInsertRowid;
  baseDb.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, 'K2', ?, 1, 1)").run(ilac, yerelGun(-1));
  const liste = await kasiyer.get('/api/ilaclar');
  const uyarilar = await kasiyer.get('/api/ilaclar/uyarilar');
  const ozet = await kasiyer.get('/api/ilaclar/ozet');
  t.diagnostic(`Liste: ${liste.data.length} satır; uyarılar: ${uyarilar.data.kritik_stok.length + uyarilar.data.skt_yaklasan.length} satır / ${Buffer.byteLength(JSON.stringify(uyarilar.data))} bayt; özet: ${Buffer.byteLength(JSON.stringify(ozet.data))} bayt`);
  assert.equal(ozet.status, 200);
  assert.deepEqual(ozet.data, { toplam: liste.data.length, kritik_stok: uyarilar.data.kritik_stok.length, skt_yaklasan: uyarilar.data.skt_yaklasan.length });
  const kart = await kasiyer.get('/api/ilaclar/ozet?skt_ornek=1');
  t.diagnostic(`Tek SKT örneğiyle özet: ${Buffer.byteLength(JSON.stringify(kart.data))} bayt`);
  assert.deepEqual(kart.data.skt_ornek, uyarilar.data.skt_yaklasan[0]);
  assert.equal((await istemci(sunucu.base).get('/api/ilaclar/ozet')).status, 401);
});

test('stok özeti temsili sorguyu iki istekte bir kez çalıştırır, stok değişimini ve şube/rol ayrımını görür', async (t) => {
  const ilac = baseDb.prepare("INSERT INTO ilaclar (ad, alis_fiyati) VALUES ('K2 Stok', 3)").run().lastInsertRowid;
  const ikinciSube = baseDb.prepare("INSERT INTO subeler (ad) VALUES ('K2 Şube')").run().lastInsertRowid;
  baseDb.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 50)').run(ilac);
  baseDb.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 40)').run(ilac, ikinciSube);
  const sifre = 'K2YerelDeneme2026';
  const { hash, salt } = hashPassword(sifre);
  baseDb.prepare(`INSERT INTO kullanicilar (kullanici_adi, sifre_hash, sifre_salt, ad_soyad, rol, sube_id)
    VALUES ('k2-eczaci', ?, ?, 'K2 Eczacı', 'eczaci', ?)`).run(hash, salt, ikinciSube);
  const sube2 = istemci(sunucu.base);
  assert.equal((await sube2.girisYap('k2-eczaci', sifre)).status, 200);
  const sorgu = baseDb.prepare;
  let adet = 0;
  t.mock.method(baseDb, 'prepare', function (sql) {
    if (sql.includes('FROM ilaclar i LEFT JOIN ilac_stok s')) adet++;
    return sorgu.call(this, sql);
  });
  const get = (c) => c.get('/api/stok-analizi/ozet');
  const ilk = (await get(eczaci)).data;
  assert.deepEqual((await get(eczaci)).data, ilk);
  t.diagnostic(`İki ardışık istekte hesap: ${adet}`);
  assert.equal(adet, 1);
  baseDb.prepare('UPDATE ilac_stok SET stok = 0 WHERE ilac_id = ? AND sube_id = 1').run(ilac);
  assert.equal((await get(eczaci)).data.satmayan, ilk.satmayan - 1);
  assert.equal(adet, 2);
  assert.equal((await get(admin)).status, 200);
  assert.equal(adet, 3);
  assert.equal((await get(sube2)).data.satmayan_deger, 120);
  assert.equal(adet, 4);
  assert.equal((await get(eczaci)).data.satmayan_deger, ilk.satmayan_deger - 150);
  assert.equal((await get(sube2)).data.satmayan_deger, 120);
  assert.equal(adet, 4);
});

test('müşteri sayfalaması Türkçe aramadan ve segment filtresinden sonra uygulanır', async (t) => {
  const ekle = baseDb.prepare('INSERT INTO musteriler (ad_soyad, telefon, tc_no) VALUES (?, ?, ?)');
  const a = Number(ekle.run('K2 IŞIK A', '555001', '12345678901').lastInsertRowid);
  const b = Number(ekle.run('K2 IŞIK B', '555002', null).lastInsertRowid);
  baseDb.prepare('INSERT INTO satislar (musteri_id, sube_id, toplam_tutar) VALUES (?, 1, 10)').run(a);
  const tam = (await admin.get('/api/musteriler?q=k2%20ışık')).data;
  const sayfa = (await admin.get('/api/musteriler?q=k2%20ışık&limit=1&offset=1')).data;
  t.diagnostic(`Aynı müşteri araması: ${tam.length} → ${sayfa.length} satır`);
  assert.deepEqual(tam.map(x => x.id), [a, b]);
  assert.deepEqual(sayfa.map(x => x.id), [b]);
  assert.deepEqual((await admin.get('/api/musteriler?q=k2%20ışık&segment=hic&limit=1')).data.map(x => x.id), [b]);
  assert.deepEqual((await kasiyer.get('/api/musteriler?q=12345678901&limit=1')).data, []);
  assert.deepEqual(Object.keys((await kasiyer.get('/api/musteriler?q=555001&limit=1')).data[0]), ['id', 'ad_soyad', 'telefon', 'puan']);
  const webSayfasi = (await admin.get('/api/musteriler?q=k2%20ışık&segment=hic&segmentler=1&limit=1')).data;
  assert.equal(webSayfasi[0].segment, 'hic');
  assert.deepEqual(Object.keys((await admin.get('/api/musteriler/segmentler?ozet=1')).data), ['ozet']);
});

test('eski ilaç listesi ve mevcut katalog sayfalaması aynı kayıtları erişilebilir tutar', async () => {
  const tam = (await kasiyer.get('/api/ilaclar')).data;
  const bir = await kasiyer.get('/api/ilaclar?limit=1');
  const iki = await kasiyer.get('/api/ilaclar?limit=1&offset=1');
  assert.equal(Number(bir.headers.get('x-toplam')), tam.length);
  assert.equal(bir.data.length, 1);
  assert.equal(iki.data.length, 1);
  assert.notEqual(bir.data[0].id, iki.data[0].id);
});

test('bildirim sorguları şube, durum ve SKT araması için dizin kullanır', () => {
  const sorgular = [
    ["SELECT COUNT(*) FROM ilac_partileri WHERE sube_id = ? AND miktar > 0 AND skt < ?", 1, yerelGun()],
    ["SELECT COUNT(*) FROM ilac_partileri WHERE sube_id = ? AND miktar > 0 AND skt >= ? AND skt <= date(?, '+30 days')", 1, yerelGun(), yerelGun()],
    ["SELECT COUNT(*) FROM istekler ist JOIN ilac_stok s ON s.ilac_id = ist.ilac_id AND s.sube_id = ist.sube_id WHERE ist.sube_id = ? AND ist.durum = 'bekliyor' AND s.stok >= ist.adet", 1],
    ["SELECT COUNT(*) FROM vardiya_notlari WHERE sube_id = ? AND tamamlandi = 0", 1],
    ["SELECT COUNT(*) FROM faturalar WHERE sube_id = ? AND durum = 'hata'", 1],
    ["SELECT DISTINCT tedarikci_id FROM tedarikci_hareketleri WHERE sube_id = ?", 1],
    ["SELECT COUNT(*) FROM transferler WHERE hedef_sube_id = ? AND durum = 'yolda'", 1],
    ["SELECT COUNT(*) FROM siparisler WHERE sube_id = ? AND durum IN ('beklemede', 'gonderildi') AND olusturma_tarihi < datetime('now', '-3 days')", 1],
    ["SELECT COUNT(*) FROM emanetler WHERE sube_id = ? AND durum = 'acik'", 1],
    ["SELECT COUNT(*) FROM sayimlar WHERE sube_id = ? AND durum = 'acik'", 1]
  ];
  for (const [sql, ...params] of sorgular) {
    const plan = baseDb.prepare('EXPLAIN QUERY PLAN ' + sql).all(...params).map(x => x.detail).join('\n');
    assert.doesNotMatch(plan, /SCAN/);
    assert.match(plan, /SEARCH .* INDEX/);
    if (sql.includes('FROM faturalar')) assert.match(plan, /durum=\?/);
  }
});
