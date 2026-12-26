// Deneme alanlarında her ziyaretçinin kendi veritabanı vardır. Asistan modülleri ilk isteğin veritabanına bağlı kalmamalı:
// o veritabanı kapanınca sohbet çalışmaya devam etmeli ve herkes yalnız kendi verisini okumalıdır.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, readdirSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
require('./helpers');
const { baseDb, dbContext } = require('../server/db');

test('asistan modülleri kapanan ilk veritabanına bağlı kalmaz, ikinci alan yalnız kendi verisini okur', () => {
  const klasor = mkdtempSync(join(tmpdir(), 'eczam-asistan-alan-'));
  const ac = (ad, urun, firma) => {
    const dosya = join(klasor, `${ad}.db`);
    baseDb.exec(`VACUUM INTO '${dosya}'`);
    const v = new DatabaseSync(dosya);
    v.prepare('INSERT INTO ilaclar (ad, satis_fiyati) VALUES (?, 10)').run(urun);
    v.prepare('INSERT INTO tedarikciler (firma_adi) VALUES (?)').run(firma);
    v.prepare('INSERT INTO musteriler (ad_soyad) VALUES (?)').run('Zambakova Deneme');
    return v;
  };
  const birinci = ac('birinci', 'Zambakova krem', 'Kestaneci Ecza');
  const ikinci = ac('ikinci', 'Lavantin şurup', 'Papatyacı Ecza');
  const bak = () => {
    const { kimlikHaritasi } = require('../server/asistan/kimlikHaritasi');
    const { hedefSoyleniyorMu, yanitKusuru } = require('../server/asistan/yanitDenetimi');
    const hedef = (ad, soz) => hedefSoyleniyorMu({ ad: 'urun.fiyat-degistir', hedef: ad, sozler: [soz], urunIsi: true });
    const kusur = (yanit) => Boolean(yanitKusuru(yanit, { gorulen: [], soru: 'merhaba', yer: /$^/g }));
    kimlikHaritasi().maskele('zambakova var mı');
    // Söz bir ürünü adıyla anıyorsa "bunu" başka ürünün kartını açtırmaz: ürünün bu veritabanında olup olmadığı görülür.
    return { zambakova: !hedef('Başka ürün', 'zambakova bunu yap'), lavantin: !hedef('Başka ürün', 'lavantin bunu yap'),
      kestaneci: kusur('Bunu Kestaneci getirir.'), papatyaci: kusur('Bunu Papatyacı getirir.'), krem: kusur('Bunun için Zambakova var.'), surup: kusur('Bunun için Lavantin var.') };
  };
  try {
    assert.deepEqual(dbContext.run(birinci, bak), { zambakova: true, lavantin: false, kestaneci: true, papatyaci: false, krem: true, surup: false });
    birinci.close();
    assert.deepEqual(dbContext.run(ikinci, bak), { zambakova: false, lavantin: true, kestaneci: false, papatyaci: true, krem: false, surup: true });
  } finally {
    ikinci.close();
    rmSync(klasor, { recursive: true, force: true });
  }
});

test('asistan modüllerinde yüklenirken hazırlanan sorgu yok', () => {
  const klasor = join(__dirname, '../server/asistan');
  for (const ad of readdirSync(klasor)) {
    assert.doesNotMatch(readFileSync(join(klasor, ad), 'utf8'), /^(?:const|let|var) \w+ = db\.prepare\(/m, ad);
  }
});
