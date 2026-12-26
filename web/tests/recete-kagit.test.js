// Kâğıt reçete kontrol listesi: bulgular, tarih ve yaş karşılaştırması, kayıt, yeniden kontrol, gizlilik, şube ayrımı, yedek ve eski kayıtlar.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { bosDiskDbOlustur } = require('./hiz-fiksturu');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { yedekVerisi, geriYukle } = require('../server/yedek');
const RK = require('../server/receteKontrol');

let sunucu;
let eczaci;
let kasiyer;

test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
test.after(() => sunucu.kapat());

const TAM = {
  kullanildi: true, kase: 'var', imza: 'var', erecete_notu: 'var', tarih_kutusu: 'var', protokol: 'var',
  brans: 'ayni', diploma: 'ayni', tescil: 'ayni', kase_medula: 'ayni', etiket_tarihi: '2026-12-07', yas_uyumsuz: false, protokol_hasta_no: false, profilaksi_notu: false
};
const kontrol = (kagit, ek = {}) => RK.kagitKontrol({ kagit: { ...TAM, ...kagit }, tarih: '2026-12-07', hasta_yas: 34, ...ek });
const kalem = [{ ad: 'DENEME ŞURUP', etken_madde: 'deneme maddesi' }];
const satir = (id) => db.prepare('SELECT * FROM recete_kontrolleri WHERE id = ?').get(id);
const gonder = (kagit, ek = {}) => eczaci.post('/api/recete-kontrol', { recete_tarihi: yerelGun(), hasta_yas: 34, tanilar: 'J06.9', kalemler: kalem, kagit, ...ek });

test('bölüm kullanılmadıysa hiçbir şey eklenmez; hepsi uygunsa bulgu ve "bakılmadı" yoktur', () => {
  for (const kagit of [undefined, null, {}, { kase: 'yok' }]) assert.deepEqual(RK.kagitKontrol({ kagit, tarih: '2026-12-07' }), []);
  assert.deepEqual(kontrol({}), []);
});

test('her eksik ve her farklı bilgi kendi cümlesiyle "incele" olur, hiçbiri "hatalı" olmaz', () => {
  const beklenen = {
    kase: ['yok', /kaşesi yok/], imza: ['yok', /imzası yok/], erecete_notu: ['yok', /e-reçete çalışmıyor.* notu yok/], tarih_kutusu: ['yok', /tarih kutusu boş/],
    protokol: ['yok', /protokol numarası yok/], brans: ['farkli', /branşı Medula’daki bilgiden farklı/], diploma: ['farkli', /diploma numarası Medula’daki/],
    tescil: ['farkli', /tescil numarası Medula’daki/], kase_medula: ['farkli', /Kaşedeki bilgiler Medula’daki/], protokol_hasta_no: [true, /hasta numarasıyla aynı/],
    yas_uyumsuz: [true, /yazan yaş \(34\).*uyuşmuyor/]
  };
  for (const [alan, [deger, kalip]] of Object.entries(beklenen)) {
    const n = kontrol({ [alan]: deger });
    assert.equal(n.length, 1, alan);
    assert.equal(n[0].seviye, 'incele', alan);
    assert.match(n[0].metin, kalip, alan);
  }
});

test('etiket ve randevu tarihi ayrı ayrı, önce ya da sonra diye yazılır', () => {
  const metinler = (k) => kontrol(k).map((n) => n.metin);
  assert.match(metinler({ etiket_tarihi: '2026-12-05' })[0], /etiketindeki tarih \(05\.12\.2026\), reçete tarihinden \(07\.12\.2026\) önce/);
  assert.match(metinler({ etiket_tarihi: '2026-12-08' })[0], /08\.12\.2026.* sonra/);
  assert.match(metinler({ randevu_tarihi: '2026-12-06' })[0], /Randevu tarihi \(06\.12\.2026\).* önce/);
  assert.match(metinler({ randevu_tarihi: '2027-01-02' })[0], /Randevu tarihi \(02\.01\.2027\).* sonra/);
  assert.equal(metinler({ etiket_tarihi: '2026-12-05', randevu_tarihi: '2026-12-09' }).length, 2);
  assert.deepEqual(metinler({ randevu_tarihi: '2026-12-07' }), []);
  const tarihsiz = kontrol({ randevu_tarihi: '2026-12-06' }, { tarih: null });
  assert.equal(tarihsiz.length, 1);
  assert.equal(tarihsiz[0].seviye, 'bilgi');
  assert.match(tarihsiz[0].metin, /reçete tarihi girilmedi/);
});

test('bakılmayan her satır "bakılmadı" bilgisinde yazılır; sonuç bundan değişmez', () => {
  const n = RK.kagitKontrol({ kagit: { kullanildi: true }, tarih: '2026-12-07' });
  assert.equal(n.length, 1);
  assert.equal(n[0].seviye, 'bilgi');
  assert.match(n[0].metin, /bakılmadı: /);
  for (const ad of ['kaşe', 'imza', 'e-reçete çalışmıyor', 'tarih kutusu', 'protokol numarası', 'branş', 'diploma', 'tescil', 'kaşedeki bilgiler', 'etiketindeki tarih', 'doğum tarihine', 'hasta numarasıyla', 'profilaksi notu']) assert.ok(n[0].metin.includes(ad), ad);
  const calis = (kagit, ayar) => RK.kontrolEt({ recete: { tarih: '2026-12-07', tanilar: ['J06.9'], kagit }, kalemler: kalem, kurallar: [], ayar, bugun: '2026-12-07' });
  assert.equal(calis({ kullanildi: true }).sonuc, 'hata_yok');
  assert.equal(calis({ kullanildi: true, imza: 'yok' }).sonuc, 'incele');
  assert.deepEqual(calis({ kullanildi: true, imza: 'yok' }, { kagit: false }).recete_nedenleri, [], 'ayar kapalı');
  assert.equal(RK.enKotu(['bilgi', 'hata_yok']), 'hata_yok');
  assert.equal(RK.enKotu(['bilgi', 'incele', 'bilgi']), 'incele');
  assert.equal(RK.enKotu(['hatali', 'bilgi', 'incele']), 'hatali');
});

test('yaş tam doğum tarihine göre hesaplanır: aynı doğum yılı iki farklı yaş verebilir', () => {
  assert.equal(RK.tarihtekiYas('1992-12-08', '2026-12-07'), 33);
  assert.equal(RK.tarihtekiYas('1992-12-07', '2026-12-07'), 34);
  assert.equal(RK.tarihtekiYas('1992-01-15', '2026-12-07'), 34);
  assert.equal(RK.tarihtekiYas('2024-02-29', '2026-02-28'), 1);
  assert.equal(RK.tarihtekiYas('2024-02-29', '2026-03-01'), 2);
  assert.equal(RK.tarihtekiYas('2026-12-01', '2026-12-07'), 0);
});

test('kayıt: bulgular döner, yalnız yaş işareti saklanır; doğum tarihi ne kayıtta ne işlem kaydında ne hatada görünür', async () => {
  const yil = Number(yerelGun().slice(0, 4));
  const DOGUM = `${yil - 34}-01-01`;
  const r = await gonder({ imza: 'yok', dogum_tarihi: DOGUM });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.sonuc, 'incele');
  assert.equal(r.data.kagit.yas_uyumsuz, false);
  assert.equal(r.data.kagit.kullanildi, true);
  const yanlis = await gonder({ dogum_tarihi: DOGUM }, { hasta_yas: 35 });
  assert.equal(yanlis.data.kagit.yas_uyumsuz, true);
  assert.ok(yanlis.data.recete_nedenleri.some((n) => n.seviye === 'incele' && /yazan yaş \(35\)/.test(n.metin)));
  // Reddedilen isteklerde de hata yazısı ve işlem kaydı doğum tarihini taşımaz
  const red = [await gonder({ kase: 'belki', dogum_tarihi: DOGUM }), await gonder({ dogum_tarihi: DOGUM + 'x' }), await gonder({ dogumgunu: DOGUM }), await gonder({ dogum_tarihi: `${yil + 1}-01-01` })];
  for (const x of red) {
    assert.equal(x.status, 400);
    assert.ok(!JSON.stringify(x.data).includes(DOGUM));
  }
  for (const x of [r, yanlis]) assert.ok(!JSON.stringify(x.data).includes(DOGUM));
  const tablolar = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name);
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM islem_kayitlari WHERE yol LIKE '/api/recete-kontrol%'").get().n > 0, 'istekler kayda girmiş olmalı');
  for (const t of tablolar) {
    let metin;
    try {
      metin = JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all(), (_a, v) => (typeof v === 'bigint' ? String(v) : v));
    } catch {
      continue; // sanal arama tablosu
    }
    assert.ok(!metin.includes(DOGUM), `${t} tablosunda doğum tarihi var`);
  }
  assert.deepEqual(Object.keys(JSON.parse(satir(r.data.id).kagit)).sort(), [...Object.keys(TAM), 'randevu_tarihi', 'kullanim_gun'].sort());
});

test('geçersiz ve bilinmeyen girdi reddedilir', async () => {
  for (const kagit of ['x', [1], 5, { kase: 'x' }, { brans: 'var' }, { kase: 1 }, { protokol_hasta_no: 'evet' }, { etiket_tarihi: '2026-02-30' }, { randevu_tarihi: 5 }, { tc: '1' }, { hasta_adi: 'Deneme' }, { diploma: '12345' }]) {
    const r = await gonder(kagit);
    assert.equal(r.status, 400, JSON.stringify(kagit));
    assert.ok(r.data.error);
  }
  // Reddedilen numara işlem kaydına da yazılmaz
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM islem_kayitlari WHERE yol = '/api/recete-kontrol' AND detay LIKE '%12345%'").get().n, 0);
  for (const kagit of [undefined, null, {}, { kase: null, imza: '' }]) {
    const r = await gonder(kagit);
    assert.equal(r.status, 201);
    assert.deepEqual(r.data.kagit, {});
    assert.equal(r.data.sonuc, 'hata_yok');
  }
});

test('düzenleme ve yeniden kontrol yaş sonucunu korur; yaş ya da tarih değişince yeniden "bakılmadı" olur', async () => {
  const yil = Number(yerelGun().slice(0, 4));
  const id = (await gonder({ dogum_tarihi: `${yil - 34}-01-01` }, { hasta_yas: 33 })).data.id;
  const govde = { recete_tarihi: yerelGun(), hasta_yas: 33, tanilar: 'J06.9', kalemler: kalem };
  const uyusmuyor = (r) => r.data.recete_nedenleri.some((n) => /uyuşmuyor/.test(n.metin));
  let r = await eczaci.post(`/api/recete-kontrol/${id}/yeniden`);
  assert.equal(r.data.kagit.yas_uyumsuz, true);
  assert.ok(uyusmuyor(r));
  assert.equal((await eczaci.post('/api/recete-kontrol/toplu', { ids: [id] })).data.sonuclar[id], 'incele');
  // Ekran bölümü geri gönderir; doğum tarihi boştur. İstekteki yas_uyumsuz yok sayılır.
  r = await eczaci.put(`/api/recete-kontrol/${id}`, { ...govde, kagit: { ...r.data.kagit, yas_uyumsuz: false, kase: 'var' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.kagit.yas_uyumsuz, true);
  assert.equal(r.data.kagit.kase, 'var');
  // Bölümü bilmeyen istemci bölümü silmez
  r = await eczaci.put(`/api/recete-kontrol/${id}`, govde);
  assert.equal(r.data.kagit.kase, 'var');
  assert.ok(uyusmuyor(r));
  r = await eczaci.put(`/api/recete-kontrol/${id}`, { ...govde, hasta_yas: 34 });
  assert.equal(r.data.kagit.yas_uyumsuz, null);
  assert.ok(!uyusmuyor(r));
  assert.ok(r.data.recete_nedenleri.some((n) => /doğum tarihine/.test(n.metin)));
  // null = bölüm boşaltıldı
  r = await eczaci.put(`/api/recete-kontrol/${id}`, { ...govde, kagit: null });
  assert.deepEqual(r.data.kagit, {});
  assert.deepEqual(r.data.recete_nedenleri, []);
});

test('yetki ve şube: kasiyer doldurabilir, ayarı değiştiremez; başka şubenin kaydı görünmez', async () => {
  const govde = { recete_tarihi: yerelGun(), tanilar: 'J06.9', kalemler: kalem, kagit: { imza: 'yok' } };
  assert.equal((await istemci(sunucu.base).post('/api/recete-kontrol', govde)).status, 401);
  const r = await kasiyer.post('/api/recete-kontrol', govde);
  assert.equal(r.status, 201);
  assert.equal((await kasiyer.put('/api/recete-kontrol/ayar', { kagit: false })).status, 403);
  assert.equal((await eczaci.put('/api/recete-kontrol/ayar', { kagit: 'hayır' })).status, 400);
  assert.equal((await eczaci.put('/api/recete-kontrol/ayar', { kagit: false })).status, 200);
  const kapali = await eczaci.post(`/api/recete-kontrol/${r.data.id}/yeniden`);
  assert.deepEqual(kapali.data.recete_nedenleri, []);
  assert.equal(kapali.data.kagit.imza, 'yok', 'işaret kayıtta kalır');
  await eczaci.put('/api/recete-kontrol/ayar', { kagit: true });
  assert.ok((await eczaci.get('/api/recete-kontrol/kurallar')).data.ek_kontroller.kagit.kapatilinca);
  const baska = Number(db.prepare(`INSERT INTO recete_kontrolleri (sube_id, recete_no, kalemler, sonuc, kagit) VALUES (2, 'BASKA09', '[{"ad":"X"}]', 'hata_yok', '{"kullanildi":true,"imza":"yok"}')`).run().lastInsertRowid);
  assert.equal((await eczaci.get(`/api/recete-kontrol/${baska}`)).status, 404);
  assert.equal((await eczaci.put(`/api/recete-kontrol/${baska}`, govde)).status, 404);
  assert.equal((await eczaci.post(`/api/recete-kontrol/${baska}/yeniden`)).status, 404);
  assert.equal(satir(baska).sonuc, 'hata_yok');
});

test('eski kayıt ve Medula’dan doldurulan kayıt kâğıt kontrolüne girmez; bozuk veri ekranı bozmaz', async () => {
  const ekle = (kagit) => Number(db.prepare(`INSERT INTO recete_kontrolleri (sube_id, recete_no, recete_tarihi, kalemler, sonuc${kagit === undefined ? '' : ', kagit'}) VALUES (1, 'ESKI01', ?, '[{"ad":"DENEME","etken_madde":"deneme maddesi"}]', 'hata_yok'${kagit === undefined ? '' : ', ?'})`)
    .run(yerelGun(), ...(kagit === undefined ? [] : [kagit])).lastInsertRowid);
  for (const id of [ekle(), ekle('bozuk'), ekle('[]')]) {
    const r = await eczaci.post(`/api/recete-kontrol/${id}/yeniden`);
    assert.equal(r.status, 200);
    assert.equal(r.data.sonuc, 'hata_yok');
    assert.deepEqual(r.data.recete_nedenleri, []);
    assert.deepEqual(r.data.kagit, {});
  }
  const no = 'MEDK001';
  db.prepare("INSERT INTO ayarlar (anahtar, deger) VALUES ('recete_kontrol_ayar', '{\"medula_otomatik\":true}') ON CONFLICT(anahtar) DO UPDATE SET deger = excluded.deger").run();
  const s = require('../server/routes/receteKontrol').medulaReceteleriniKontrolEt(1, null, [{ recete_no: no, recete_tarihi: yerelGun(), ilaclar: [{ ad: 'DENEME TABLET', adet: 1 }] }]);
  assert.equal(s.eklenen, 1);
  const k = db.prepare('SELECT * FROM recete_kontrolleri WHERE recete_no = ?').get(no);
  assert.equal(k.kagit, '{}');
  assert.equal(k.recete_nedenleri, '[]');
  db.prepare("DELETE FROM ayarlar WHERE anahtar = 'recete_kontrol_ayar'").run();
});

test('göreve yalnız bakılması gerekenler yazılır, "bakılmadı" bilgisi yazılmaz', async () => {
  const id = (await gonder({ imza: 'yok' })).data.id;
  const g = await eczaci.post(`/api/recete-kontrol/${id}/gorev`, {});
  assert.equal(g.status, 201, JSON.stringify(g.data));
  assert.match(g.data.aciklama, /imzası yok/);
  assert.doesNotMatch(g.data.aciklama, /bakılmadı/);
});

test('yedekle, geri yükle: kâğıt işaretleri kalır; alanı olmayan eski yedekte bölüm boştur', async () => {
  const id = (await gonder({ kase: 'yok', etiket_tarihi: '2026-12-01' })).data.id;
  const once = satir(id).kagit;
  const yedek = yedekVerisi();
  db.prepare("UPDATE recete_kontrolleri SET kagit = '{}'").run();
  geriYukle(yedek.tablolar, yedek.ayarlar);
  assert.equal(satir(id).kagit, once);
  const eski = structuredClone(yedek);
  for (const r of eski.tablolar.recete_kontrolleri) delete r.kagit;
  geriYukle(eski.tablolar, eski.ayarlar);
  assert.equal(satir(id).kagit, '{}');
});

test('sürüm 41 veritabanına kâğıt sütunu eklenir; eski kayıt kalır, ikinci açılış bir şey değiştirmez', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-kagit-sema-');
  const ac = () => {
    const c = spawnSync(process.execPath, ['--no-warnings', '-e', "const { SEMA_SURUMU, db } = require('./server/db'); if (db.prepare('PRAGMA user_version').get().user_version !== SEMA_SURUMU) process.exit(3); db.close();"], { cwd: join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu }, encoding: 'utf8' });
    assert.equal(c.status, 0, c.stderr);
  };
  const oku = () => {
    const vt = new DatabaseSync(dbYolu);
    try {
      return { sema: vt.prepare('SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name').all().map((r) => ({ ...r })), kayit: vt.prepare('SELECT recete_no, sonuc, kagit FROM recete_kontrolleri').all().map((r) => ({ ...r })) };
    } finally {
      vt.close();
    }
  };
  try {
    ac();
    const tam = oku();
    const vt = new DatabaseSync(dbYolu);
    vt.exec("ALTER TABLE recete_kontrolleri DROP COLUMN kagit; PRAGMA user_version = 41");
    vt.prepare("INSERT INTO recete_kontrolleri (sube_id, recete_no, sonuc) VALUES ((SELECT id FROM subeler LIMIT 1), 'ESKI41', 'incele')").run();
    vt.close();
    for (let i = 0; i < 2; i++) {
      ac();
      assert.deepEqual(oku(), { sema: tam.sema, kayit: [{ recete_no: 'ESKI41', sonuc: 'incele', kagit: '{}' }] });
    }
  } finally {
    temizle();
  }
});

test('protokol ve profilaksi satırlarında "bakılmadı" ile "hayır" ayrı durur', async () => {
  const bakilmadi = (r) => r.data.recete_nedenleri.find((n) => n.seviye === 'bilgi').metin;
  let r = await gonder({ kase: 'var' });
  assert.deepEqual([r.data.kagit.protokol_hasta_no, r.data.kagit.profilaksi_notu], [null, null]);
  assert.match(bakilmadi(r), /hasta numarasıyla.*profilaksi notu/);
  r = await gonder({ protokol_hasta_no: false, profilaksi_notu: false });
  assert.deepEqual([r.data.kagit.kullanildi, r.data.kagit.protokol_hasta_no, r.data.kagit.profilaksi_notu], [true, false, false]);
  assert.doesNotMatch(bakilmadi(r), /hasta numarasıyla|profilaksi notu/);
});

test('kayıt numarası yalnız rakamdır: düzenleme ve silme başka yazımı kabul etmez', async () => {
  const id = (await gonder({ imza: 'yok' })).data.id;
  const yollar = ['/api/recete-kontrol', '/api/recete-kontrol/kurallar', '/api/recete-kontrol/basvuru', '/api/recete-kontrol/tani-sozlugu', '/api/recete-kontrol/dikkat-kurallari'];
  const govde = { recete_tarihi: yerelGun(), kalemler: kalem };
  const ilkler = [id];
  ilkler.push((await eczaci.post(yollar[1], { ad: 'Numara denemesi', anahtar: 'denemol' })).data.id);
  ilkler.push((await eczaci.post(yollar[2], { tur: 'medula_uyari', baslik: 'Numara denemesi' })).data.id);
  ilkler.push((await eczaci.post(yollar[3], { kisaltma: 'NUM', icd: 'I10' })).data.id);
  ilkler.push((await eczaci.post(yollar[4], { ad: 'Numara denemesi', anahtar: 'denemol', soru: 'Soruldu mu?', seviye: 'bilgi' })).data.id);
  for (const [i, yol] of yollar.entries()) {
    assert.ok(ilkler[i] > 0, yol);
    for (const bozuk of [`${ilkler[i]}.0`, `0x${ilkler[i].toString(16)}`, `${ilkler[i]}e0`, `%20${ilkler[i]}`, `+${ilkler[i]}`]) {
      assert.equal((await eczaci.put(`${yol}/${bozuk}`, govde)).status, 404, `PUT ${yol}/${bozuk}`);
      assert.equal((await eczaci.del(`${yol}/${bozuk}`)).status, 404, `DELETE ${yol}/${bozuk}`);
    }
    assert.equal((await eczaci.del(`${yol}/${ilkler[i]}`)).status, 204, yol);
  }
});
