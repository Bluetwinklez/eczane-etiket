// Bilgisayarin saati geri gittiyse satis ve kasa ekranlari uyarir; satis engellenmez
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

let sunucu;
before(async () => { sunucu = await sunucuBaslat(); });
after(async () => { await sunucu.kapat(); });

test('en yeni kayıt ileride kalınca uyarı döner; küçük fark uyarmaz; satış yine kaydedilir', async () => {
  const { db } = require('../server/db');
  const c = await girisliIstemci(sunucu.base, 'eczaci');
  const sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE rol = 'eczaci' ORDER BY id LIMIT 1").get().sube_id;
  const uyarilar = async () => [(await c.get('/api/ayarlar')).data.saat_geride, (await c.get('/api/kasa-kapanislari/ozet')).data.saat_geride];
  assert.deepEqual(await uyarilar(), [undefined, undefined]);
  const ekle = (saat) => Number(db.prepare("INSERT INTO satislar (sube_id, tarih) VALUES (?, datetime('now', ?))").run(sube, saat).lastInsertRowid);

  // yaz saati ya da kucuk duzeltme
  const yakin = ekle('+61 minutes');
  assert.deepEqual(await uyarilar(), [undefined, undefined]);

  const ileri = ekle('+40 days');
  for (const u of await uyarilar()) assert.ok(Date.parse(u.son_kayit) - Date.parse(u.simdi) > 39 * 86400000);
  const ilac = (await c.get('/api/ilaclar')).data.find((i) => i.stok > 0 && !i.receteli);
  assert.equal((await c.post('/api/satislar', { odeme_tipi: 'nakit', kalemler: [{ ilac_id: ilac.id, adet: 1 }] })).status, 201);
  db.prepare('DELETE FROM satislar WHERE id IN (?, ?)').run(yakin, ileri);

  // yalniz kasa hareketi ileride
  db.prepare("INSERT INTO kasa_hareketleri (sube_id, tip, tutar, aciklama, tarih) VALUES (?, 'giris', 1, 'sentetik', datetime('now', '+3 days'))").run(sube);
  assert.ok((await uyarilar())[0]);
});

test('saat sorguları dizinle ya da sondan sınırlı okur', () => {
  const { db } = require('../server/db');
  const { SORGULAR } = require('../server/saatDenetimi');
  const plan = (sql) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...(sql.includes('?') ? [1] : [])).map((r) => r.detail).join(' | ');
  assert.match(plan(SORGULAR.satis), /SEARCH satislar USING COVERING INDEX idx_satislar_sube_tarih/);
  assert.match(plan(SORGULAR.kapanis), /SEARCH kasa_kapanislari USING INDEX/);
  assert.doesNotMatch(plan(SORGULAR.kapanis) + plan(SORGULAR.hareket), /TEMP B-TREE/);
});
