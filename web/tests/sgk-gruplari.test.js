// SGK recete gruplari: raporlu recete A, digerleri B; C kayitlardan ayirt edilemez. Medula tutari onceliklidir.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu;
let eczaci;
let kasiyer;
before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

function receteliSatis(receteNo, tutar, { musteriId = null, ilacAdi = 'PAROL 500 MG', gunOnce = 0 } = {}) {
  const id = Number(db.prepare(`INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, odeme_tipi, recete_no, musteri_id, tarih)
    VALUES (1, ?, ?, 'sgk', ?, ?, datetime('now', ?))`).run(tutar, tutar, receteNo, musteriId, `-${gunOnce} days`).lastInsertRowid);
  db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, 1, ?, 1, ?, 1, ?)').run(id, ilacAdi, tutar, tutar);
  return id;
}

test('sgk gruplari: raporlu (Recete Kontrol ya da hasta raporu) A, digerleri B; Medula tutari once gelir; C ayirt edilemez', async () => {
  const bos = (await eczaci.get('/api/satislar/sgk-gruplari')).data;
  assert.equal(bos.bugun.toplam.adet, 0);
  assert.equal(bos.bugun.C, null);
  assert.equal(bos.c_ayirt_edilemiyor, true);

  // 1) Recete Kontrol'de "rapor var" isaretli recete -> A
  receteliSatis('SGKA1', 100);
  db.prepare(`INSERT INTO recete_kontrolleri (sube_id, recete_no, rapor) VALUES (1, 'SGKA1', '{"var":true}')`).run();
  // 2) Musterinin suresi icindeki raporu satilan ilacla eslesir -> A
  const musteri = Number(db.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('Rapor Hastasi')").run().lastInsertRowid);
  db.prepare("INSERT INTO hasta_raporlari (musteri_id, sube_id, ilac, baslangic, bitis) VALUES (?, 1, 'Coraspin 100', date('now', '-30 days'), date('now', '+300 days'))").run(musteri);
  receteliSatis('SGKA2', 40, { musteriId: musteri, ilacAdi: 'CORASPIN 100 MG 30 TABLET' });
  // 3) Ayni musteri, raporda olmayan ilac -> B
  receteliSatis('SGKB1', 30, { musteriId: musteri, ilacAdi: 'PAROL 500 MG' });
  // 4) Raporu bitmis ilac -> B
  const eski = Number(db.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('Eski Rapor')").run().lastInsertRowid);
  db.prepare("INSERT INTO hasta_raporlari (musteri_id, sube_id, ilac, bitis) VALUES (?, 1, 'Coraspin', date('now', '-5 days'))").run(eski);
  receteliSatis('SGKB2', 20, { musteriId: eski, ilacAdi: 'CORASPIN 100 MG' });
  // 5) Medula kaydi olan recete: tutar Medula'dan
  const medulali = receteliSatis('SGKB3', 999);
  db.prepare("INSERT INTO medula_receteler (sube_id, recete_no, toplam, satis_id) VALUES (1, 'SGKB3', 55.5, ?)").run(medulali);
  // 6) Recetesiz satis sayilmaz; gecen ayin recetesi bu aya girmez
  db.prepare("INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, odeme_tipi) VALUES (1, 10, 10, 'nakit')").run();
  receteliSatis('SGKESKI', 70, { gunOnce: 45 });

  const r = (await eczaci.get('/api/satislar/sgk-gruplari')).data;
  assert.deepEqual(r.bugun.A, { adet: 2, tutar: 140 });
  assert.deepEqual(r.bugun.B, { adet: 3, tutar: 105.5 });
  assert.deepEqual(r.bugun.toplam, { adet: 5, tutar: 245.5 });
  assert.equal(r.bugun.medula, 1);
  assert.equal(r.bugun.C, null);
  // Bu ay: bugunku 5 recete eklendi; 45 gun onceki recete bu aya girmez
  assert.equal(r.ay.toplam.adet, bos.ay.toplam.adet + 5);
});

test('sgk gruplari: kasiyer goremez', async () => {
  assert.equal((await kasiyer.get('/api/satislar/sgk-gruplari')).status, 403);
});
