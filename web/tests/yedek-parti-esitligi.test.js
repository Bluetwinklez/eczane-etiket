const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-p2-parti-'));
process.env.ECZANEM_DB_PATH = path.join(dizin, 'test.db');
process.env.ECZANEM_YEDEK_DIZINI = path.join(dizin, 'yedekler');
const { baseDb, dbContext } = require('../server/db');
const { yedekVerisi, geriYukle, yedegiDogrula, otomatikYedekAl, TABLO_SIRASI } = require('../server/yedek');
const { partiGiris, partileriEsitle } = require('../server/partiler');

test.after(() => {
  baseDb.close();
  fs.rmSync(dizin, { recursive: true, force: true });
});

function bosKopya() {
  const sema = baseDb.prepare(
    `SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
       AND name NOT IN (SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'shadow')
     ORDER BY CASE type WHEN 'table' THEN 1 WHEN 'index' THEN 2 WHEN 'view' THEN 3 ELSE 4 END, rowid`
  ).all();
  const kopya = new DatabaseSync(':memory:');
  for (const { sql } of sema) kopya.exec(sql);
  return kopya;
}

const satirlar = (baglanti, tablo) => JSON.parse(JSON.stringify(baglanti.prepare(`SELECT * FROM ${tablo}`).all())).map((x) => JSON.stringify(x)).sort().map((x) => JSON.parse(x));
const sirali = (dizi) => dizi.map((x) => JSON.stringify(x)).sort().map((x) => JSON.parse(x));

function urunVeStok(ad, stok, partili) {
  const id = Number(baseDb.prepare('INSERT INTO ilaclar (ad, skt) VALUES (?, ?)').run(ad, '2030-01-01').lastInsertRowid);
  baseDb.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, stok);
  if (partili) partiGiris(id, 1, stok, { partiNo: 'P-' + id, skt: '2029-06-01' });
  return id;
}

test('yedek → geri yükle: tutarlı veride tüm tabloların satır sayısı ve içeriği eşit', () => {
  partileriEsitle();
  urunVeStok('Deneme Urun 1', 10, true);
  urunVeStok('Deneme Urun 2', 5, true);
  baseDb.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('Deneme Musteri 1')").run();
  const yedek = JSON.parse(JSON.stringify(yedekVerisi()));
  assert.ok(yedek.tablolar.ilac_partileri.length >= 2);
  const kopya = bosKopya();
  try {
    dbContext.run(kopya, () => geriYukle(yedek.tablolar, yedek.ayarlar));
    for (const tablo of TABLO_SIRASI) {
      assert.deepEqual(satirlar(kopya, tablo), sirali(yedek.tablolar[tablo]), tablo);
    }
  } finally {
    kopya.close();
  }
});

test('stoğu partilerden fazla olan veride yedek eksiksiz alınır; sınama geçer, yalnızca açılış partisi eklenir', (t) => {
  partileriEsitle(); // uygulama açılışı: önceki stoklar eşitlenir
  // Parti kaydı olmayan stok (uygulama yeniden açılana kadar eşitlenmemiş durum).
  const bos = urunVeStok('Deneme Urun 3', 7, false);
  const yedek = JSON.parse(JSON.stringify(yedekVerisi()));
  assert.deepEqual(sirali(yedek.tablolar.ilac_partileri), satirlar(baseDb, 'ilac_partileri'), 'yedek parti satırlarını süzmemeli');

  const sonuc = otomatikYedekAl({ zorla: true });
  const semaIslemleri = [];
  const exec = DatabaseSync.prototype.exec;
  const iz = t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    if (/^CREATE\b/i.test(sql)) semaIslemleri.push(this.isTransaction);
    return exec.call(this, sql);
  });
  assert.ok(yedegiDogrula(sonuc.dosya) > 0);
  iz.mock.restore();
  assert.ok(semaIslemleri.length > 0, 'sınama geçici veritabanında şemayı kurmalı');
  assert.ok(semaIslemleri.every(Boolean), 'geçici şema tek işlemde kurulmalı');

  const kopya = bosKopya();
  try {
    dbContext.run(kopya, () => geriYukle(yedek.tablolar, yedek.ayarlar));
    const yuklenen = satirlar(kopya, 'ilac_partileri');
    const yedekIdleri = new Set(yedek.tablolar.ilac_partileri.map((x) => x.id));
    assert.deepEqual(yuklenen.filter((x) => yedekIdleri.has(x.id)), sirali(yedek.tablolar.ilac_partileri));
    const ek = yuklenen.filter((x) => !yedekIdleri.has(x.id));
    assert.equal(ek.length, 1);
    assert.equal(ek[0].kaynak, 'acilis');
    assert.equal(ek[0].ilac_id, bos);
    assert.equal(ek[0].miktar, 7);
  } finally {
    kopya.close();
  }
});
