const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db } = require('../server/db');
const { psfUyarisi } = require('../server/routes/malKabul');
const { otomatikStogaAl } = require('../server/faturaOtomatikStok');
const { yerelGun } = require('../server/zaman');

let s, admin, eczaci, kasiyer, sira = 0;
before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  eczaci = await girisliIstemci(s.base, 'eczaci');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
});
after(() => s.kapat());

async function belge(psf = 120, satis = 100) {
  const no = ++sira;
  const urun = Number(db.prepare('INSERT INTO ilaclar(ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 25, ?)')
    .run(`Sentetik PSF ürünü ${no}`, `99000000${String(no).padStart(5, '0')}`, satis).lastInsertRowid);
  const f = (await admin.post('/api/faturalar/elle', {})).data.id;
  db.prepare(`UPDATE faturalar SET tedarikci_ad='Sentetik PSF Deposu', fatura_no=?, tarih=?,
    durum='onaylandi', para_birimi='TRY', toplam=55, kdv_haric=50, kdv=5 WHERE id=?`).run(`PSF-TEST-${no}`, yerelGun(), f);
  const k = Number(db.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id,sira,urun_adi,barkod,ilac_id,miktar,mf,birim,birim_fiyat,tutar,kdv_orani,kdv_tutari,psf)
    SELECT ?,1,ad,barkod,id,2,0,'KUTU',25,50,10,5,? FROM ilaclar WHERE id=?`).run(f, psf, urun).lastInsertRowid);
  return { f, k, urun, body: { fatura_id: f, fatura_kalem_id: k, eski_fiyat: satis, yeni_fiyat: psf } };
}
const fiyat = (id) => db.prepare('SELECT satis_fiyati FROM ilaclar WHERE id=?').get(id).satis_fiyati;
const yol = '/api/mal-kabul/psf-guncelle';

test('PSF kuruş eşiği: eşit ve ±1 kuruş sessiz, ±2 kuruş uyarı verir', () => {
  const u = { id: 1, ad: 'Sentetik', satis_fiyati: 10.10 };
  for (const n of [10.09, 10.10, 10.11]) assert.equal(psfUyarisi(n, u), null);
  assert.equal(psfUyarisi(10.12, u).yeni_fiyat, 10.12);
  assert.equal(psfUyarisi(10.08, u).degisim_yuzde, -0.2);
  assert.equal(psfUyarisi(120, { ...u, satis_fiyati: 100 }).degisim_yuzde, 20);
  assert.equal(psfUyarisi(80, { ...u, satis_fiyati: 100 }).degisim_yuzde, -20);
  assert.equal(psfUyarisi(10.085, { ...u, satis_fiyati: 10.075 }), null);
});

test('eksik/geçersiz PSF veya katalog fiyatı uyarı üretmez; sıfır taban yüzde uydurmaz', () => {
  const u = { id: 1, satis_fiyati: 100 };
  for (const n of [null, undefined, '', 'bozuk', NaN, Infinity, -1, 0, 1e8, {}, []]) assert.equal(psfUyarisi(n, u), null);
  assert.equal(psfUyarisi(120, null), null);
  assert.equal(psfUyarisi(120, { ...u, satis_fiyati: null }), null);
  assert.equal(psfUyarisi(120, { ...u, satis_fiyati: 0 }).degisim_yuzde, null);
});

test('önizleme PSF’yi kayıtlı satırdan getirir, fiyatları otomatik değiştirmez', async () => {
  const b = await belge();
  const r = await admin.get(`/api/faturalar/${b.f}/mal-kabul-onizleme`);
  assert.equal(r.status, 200);
  assert.equal(r.data.satirlar[0].psf, 120);
  assert.deepEqual(r.data.satirlar[0].psf_uyarisi, { ilac_id: b.urun, ad: `Sentetik PSF ürünü ${sira}`, eski_fiyat: 100, yeni_fiyat: 120, degisim_yuzde: 20 });
  assert.equal(fiyat(b.urun), 100);
  assert.equal((await admin.get(`/api/mal-kabul/psf-uyarilari/${b.f}`)).data.length, 1);
});

for (const rol of ['admin', 'eczaci']) test(`${rol}: tek istek fiyatı günceller, kullanıcı ve eski/yeni fiyat denetim kaydına yazılır`, async () => {
  const b = await belge(80);
  const once = db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id=?').get(b.urun);
  const r = await (rol === 'admin' ? admin : eczaci).post(yol, b.body);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(fiyat(b.urun), 80);
  assert.deepEqual(db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id=?').get(b.urun), once);
  assert.deepEqual({ ...db.prepare('SELECT eski_fiyat,yeni_fiyat FROM fiyat_gecmisi WHERE ilac_id=?').get(b.urun) }, { eski_fiyat: 100, yeni_fiyat: 80 });
  const f = db.prepare('SELECT toplam,degisiklik_gecmisi FROM faturalar WHERE id=?').get(b.f);
  assert.equal(f.toplam, 55);
  const olay = JSON.parse(f.degisiklik_gecmisi).at(-1);
  assert.equal(olay.islem_turu, 'psf_guncelle');
  assert.ok(olay.kullanici_id && olay.olusturma);
  assert.equal(olay.onceki.satis_fiyati, 100);
  assert.equal(olay.sonraki.satis_fiyati, 80);
  assert.equal((await admin.post(yol, b.body)).status, 409);
  assert.deepEqual((await admin.get(`/api/mal-kabul/psf-uyarilari/${b.f}`)).data, []);
});

test('oturumsuz ve kasiyer yeni okuma/yazma yollarına erişemez', async () => {
  const b = await belge();
  for (const [c, kod] of [[istemci(s.base), 401], [kasiyer, 403]]) {
    assert.equal((await c.post(yol, b.body)).status, kod);
    assert.equal((await c.get(`/api/mal-kabul/psf-uyarilari/${b.f}`)).status, kod);
  }
  assert.equal(fiyat(b.urun), 100);
});

test('yabancı şube, yabancı satır ve farklı köken engellenir', async () => {
  const b = await belge(), diger = await belge();
  assert.equal((await admin.post(yol, { ...b.body, fatura_kalem_id: diger.k })).status, 404);
  assert.equal((await admin.post(yol, b.body, { Origin: 'https://sentetik.invalid' })).status, 403);
  const sube = Number(db.prepare('INSERT INTO subeler(ad) VALUES (?)').run('Sentetik PSF şubesi').lastInsertRowid);
  db.prepare('UPDATE faturalar SET sube_id=? WHERE id=?').run(sube, b.f);
  for (const c of [admin, eczaci]) {
    assert.equal((await c.post(yol, b.body)).status, 404);
    assert.equal((await c.get(`/api/mal-kabul/psf-uyarilari/${b.f}`)).status, 404);
  }
  assert.equal(fiyat(b.urun), 100);
});

test('bozuk gövde, eski fiyat, PSF değişimi ve eşleşmeyen satır yazma yapmaz', async () => {
  const b = await belge();
  for (const veri of [[], {}, { ...b.body, eski_fiyat: {} }, { ...b.body, fatura_id: -1 }]) assert.equal((await admin.post(yol, veri)).status, 400);
  assert.equal((await admin.post(yol, { ...b.body, yeni_fiyat: 999 })).status, 409);
  db.prepare('UPDATE ilaclar SET satis_fiyati=101 WHERE id=?').run(b.urun);
  assert.equal((await admin.post(yol, b.body)).status, 409);
  db.prepare('UPDATE ilaclar SET satis_fiyati=100 WHERE id=?').run(b.urun);
  db.prepare('UPDATE fatura_kalemleri SET psf=121 WHERE id=?').run(b.k);
  assert.equal((await admin.post(yol, b.body)).status, 409);
  db.prepare("UPDATE fatura_kalemleri SET ilac_id=NULL,barkod=NULL WHERE id=?").run(b.k);
  assert.equal((await admin.post(yol, b.body)).status, 404);
  assert.equal(fiyat(b.urun), 100);
});

test('döviz, iptal ve iade faturasında PSF uygulanmaz', async () => {
  for (const sql of ["para_birimi='EUR'", "iptal_tarihi='2026-12-01'", "belge_turu='iade',belge_tipi='iade'"]) {
    const b = await belge();
    db.prepare(`UPDATE faturalar SET ${sql} WHERE id=?`).run(b.f);
    assert.equal((await admin.post(yol, b.body)).status, 409);
    assert.deepEqual((await admin.get(`/api/mal-kabul/psf-uyarilari/${b.f}`)).data, []);
    assert.equal(fiyat(b.urun), 100);
  }
});

test('denetim kaydı yazılamazsa fiyat ve fiyat geçmişi de geri alınır', async () => {
  const b = await belge();
  db.exec(`CREATE TEMP TRIGGER psf_denetim_hatasi BEFORE UPDATE OF degisiklik_gecmisi ON faturalar BEGIN SELECT RAISE(ABORT, 'sentetik'); END`);
  try { assert.equal((await admin.post(yol, b.body)).status, 500); }
  finally { db.exec('DROP TRIGGER psf_denetim_hatasi'); }
  assert.equal(fiyat(b.urun), 100);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fiyat_gecmisi WHERE ilac_id=?').get(b.urun).n, 0);
});

test('otomatik stok sonucu PSF uyarısını taşır; satış, alış, maliyet ve borç hesabı korunur', async () => {
  const b = await belge();
  const kullanici = db.prepare("SELECT id FROM kullanicilar WHERE rol='eczaci' AND sube_id=1 LIMIT 1").get();
  db.exec('BEGIN');
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik PSF Deposu', '7770001111')").run();
  db.prepare("UPDATE faturalar SET tedarikci_vkn = '7770001111' WHERE id = ?").run(b.f);
  let r;
  try { r = otomatikStogaAl(b.f, 1, kullanici.id, true); db.exec('COMMIT'); }
  finally { if (db.isTransaction) db.exec('ROLLBACK'); }
  assert.ok(r.mal_kabul_id, JSON.stringify(r));
  assert.equal(r.stok_adedi, 2);
  assert.equal(r.psf_uyarilari[0].yeni_fiyat, 120);
  assert.match(r.uyarilar.at(-1), /PSF değişimi.*100 TL → 120 TL.*%20/);
  assert.equal(fiyat(b.urun), 100);
  assert.equal(db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id=?').get(b.urun).alis_fiyati, 25);
  assert.equal(db.prepare('SELECT toplam_tutar FROM mal_kabulleri WHERE id=?').get(r.mal_kabul_id).toplam_tutar, 55);
  assert.equal(db.prepare('SELECT birim_maliyet FROM mal_kabul_kalemleri WHERE mal_kabul_id=?').get(r.mal_kabul_id).birim_maliyet, 27.5);
  assert.equal((await admin.post(yol, b.body)).status, 200);
});
