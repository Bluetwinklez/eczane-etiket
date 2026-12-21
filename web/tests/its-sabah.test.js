const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, dbContext } = require('../server/db');
const sabah = require('../server/itsSabah');
const { olasiNedenler } = require('../server/itsSabahKiyas');
const agir = require('../server/agirIs');
let server, admin, eczaci, kasiyer, subeId, digerSube, ilac, ikinci;
const tarih = (gun, saat = 8, dakika = 0) => new Date(2026, 11, gun, saat, dakika);
const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE sube_id = ? AND ilac_id = ?').get(subeId, ilac.id).stok;
const liste = (adet) => new Map([[ilac.barkod.replace(/^0+/, ''), adet]]);
const kosu = (id) => db.prepare('SELECT * FROM its_sabah_kosular WHERE sube_id = ? AND id = ?').get(subeId, id);
const farklar = (id) => db.prepare('SELECT * FROM its_sabah_farklar WHERE sube_id = ? AND kosu_id = ?').all(subeId, id);

before(async () => {
  server = await sunucuBaslat();
  admin = await girisliIstemci(server.base, 'admin');
  eczaci = await girisliIstemci(server.base, 'eczaci');
  kasiyer = await girisliIstemci(server.base, 'kasiyer');
  subeId = (await admin.get('/api/auth/me')).data.user.sube_id;
  digerSube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Sentetik kontrol şubesi')").run().lastInsertRowid);
  // Yalnız bu testin sentetik kayıtları kullanılır, fiyat bilgisi gerekmez.
  ilac = { id: Number(db.prepare("INSERT INTO ilaclar (ad, barkod, recete_turu) VALUES ('Sentetik kontrol ürünü', '9900000000011', 'kirmizi')").run().lastInsertRowid), barkod: '9900000000011' };
  ikinci = Number(db.prepare("INSERT INTO ilaclar (ad, barkod) VALUES ('Sentetik ikinci ürün', '9900000000028')").run().lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 4)').run(ilac.id, subeId);
});
beforeEach(() => {
  db.exec('DELETE FROM its_sabah_farklar; DELETE FROM its_sabah_kosular; DELETE FROM its_sabah_ayar;');
});
after(async () => { sabah.zamanlayiciDurdur(); await agir.kapat(); await server.kapat(); });

test('varsayılan kapalı ve 07:30; yalnız yönetici değiştirir, bütün yollar rol denetler', async () => {
  const v = (await admin.get('/api/its/sabah')).data;
  assert.equal(v.ayar.acik, false);
  assert.equal(v.ayar.saat, '07:30');
  assert.equal(await sabah.subeKontrol(subeId, tarih(1)), null);
  for (const yol of ['/api/its/sabah', '/api/its/sabah/1']) assert.equal((await kasiyer.get(yol)).status, 403);
  assert.equal((await kasiyer.post('/api/its/sabah/liste', { metin: '' })).status, 403);
  assert.equal((await kasiyer.put('/api/its/sabah/ayar', { acik: true, saat: '07:30' })).status, 403);
  assert.equal((await eczaci.get('/api/its/sabah')).status, 200);
  assert.equal((await eczaci.put('/api/its/sabah/ayar', { acik: true, saat: '07:30' })).status, 403);
  assert.equal((await eczaci.post('/api/its/sabah/liste', { metin: '' })).status, 403);
  assert.equal((await admin.put('/api/its/sabah/ayar', { acik: true, saat: '07:30' })).status, 200);
});

test('bir günden eski listenin yaşı sayfaya ve bildirimlere şubeye göre taşınır', async () => {
  const simdi = Date.parse('2026-12-21T12:00:00Z');
  assert.equal(sabah.listeBilgisi(null, simdi).liste_uyarisi, '');
  assert.equal(sabah.listeBilgisi('2026-12-20T12:00:00Z', simdi).liste_uyarisi, '');
  assert.match(sabah.listeBilgisi('2026-12-20T11:59:59Z', simdi).liste_uyarisi, /1 gün/);
  assert.equal(sabah.listeBilgisi('2026-12-18T12:00:00Z', simdi).liste_yasi_gun, 3);
  const eski = new Date(Date.now() - 3 * 86400000);
  sabah.listeKaydet(subeId, liste(stok() + 1), eski);
  sabah.ayarKaydet(subeId, { acik: true, saat: '00:00' }, eski);
  const id = await sabah.subeKontrol(subeId);
  const ayar = (await admin.get('/api/its/sabah')).data.ayar;
  assert.equal(ayar.liste_yasi_gun, 3);
  assert.match(ayar.liste_uyarisi, /3 gün/);
  assert.match((await admin.get('/api/its/sabah/' + id)).data.kosu.liste_uyarisi, /3 gün/);
  const { bildirimOgeleri } = require('../server/routes/bildirimMerkezi');
  const bildirimler = bildirimOgeleri({ rol: 'admin', sube_id: subeId }).ogeler;
  assert.match(bildirimler.find((b) => b.kod === `its_sabah_${id}`).aciklama, /3 gün/);
  assert.match(bildirimler.find((b) => b.kod === 'its_sabah_eski_liste').aciklama, /3 gün/);
  assert.ok(!bildirimOgeleri({ rol: 'admin', sube_id: digerSube }).ogeler.some((b) => b.kod === 'its_sabah_eski_liste'));
});

test('saat ve liste denetlenir; geçersiz satır sessizce sonuç üretmez', async () => {
  for (const saat of ['24:00', '7:30', '12:60', '', null]) {
    assert.equal((await admin.put('/api/its/sabah/ayar', { acik: true, saat })).status, 400);
  }
  assert.equal((await admin.put('/api/its/sabah/ayar', { acik: 'true', saat: '07:30' })).status, 400);
  for (const metin of ['', 'GTIN;Adet\n9900000000011;1\nbozuk;2', '9900000000011;1,5', '9900000000011;-1', 'a'.repeat(2_000_001)]) {
    const r = await admin.post('/api/its/sabah/liste', { metin });
    assert.ok([400, 413].includes(r.status), `Geçersiz liste kabul edildi: ${metin.slice(0, 70)} (${r.status})`);
  }
  assert.equal(sabah.ayarOku(subeId).liste_tarihi, null);
  assert.equal((await admin.post('/api/its/sabah/liste', { metin: 'GTIN;Adet\n9900000000011;0' })).status, 200);
});

test('sunucu yerel saati, saat sınırı, önceki gün telafisi ve yaz saati takvim hesabı', () => {
  const a = { acik: true, saat: '07:30', baslangic_gun: '2026-12-01' };
  assert.equal(sabah.vadesiGelenGun(a, tarih(1, 7, 29)), null);
  assert.equal(sabah.vadesiGelenGun(a, tarih(1, 7, 30)), '2026-12-01');
  assert.equal(sabah.vadesiGelenGun(a, tarih(5, 6)), '2026-12-04');
  assert.equal(sabah.vadesiGelenGun(a, tarih(5, 9)), '2026-12-05');
  assert.equal(sabah.vadesiGelenGun({ ...a, acik: false }, tarih(5)), null);
  assert.equal(sabah.vadesiGelenGun({ ...a, baslangic_gun: '2026-01-01' }, new Date(2026, 2, 9, 6)), '2026-03-08');
});

test('liste yoksa sade hata; aynı gün tekrar ve örtüşme yok; sonraki gün kilit serbest', async () => {
  sabah.ayarKaydet(subeId, { acik: true, saat: '07:30' }, tarih(1));
  const id = await sabah.subeKontrol(subeId, tarih(1));
  assert.equal(kosu(id).durum, 'hata');
  assert.match(kosu(id).neden, /Kaydedilmiş İTS stok listesi yok/);
  assert.deepEqual(farklar(id), []);
  assert.equal(await sabah.subeKontrol(subeId, tarih(1)), null);
  sabah.listeKaydet(subeId, liste(stok()));
  let bitir;
  const bekle = new Promise((resolve) => { bitir = resolve; });
  const is = sabah.subeKontrol(subeId, tarih(2), () => bekle);
  assert.equal(await sabah.subeKontrol(subeId, tarih(3)), null);
  bitir({ satirlar: [], toplam: 1, liste_tarihi: new Date().toISOString() });
  await is;
  assert.equal(await sabah.subeKontrol(subeId, tarih(2)), null);
  assert.ok(await sabah.subeKontrol(subeId, tarih(3)));
});

test('yeni, devam, kapanan ve yeniden açılan farklar; yaş, kontrollü grup ve tek bildirim', async () => {
  sabah.ayarKaydet(subeId, { acik: true, saat: '07:30' }, tarih(1));
  sabah.listeKaydet(subeId, liste(stok() + 2));
  const onceStok = stok();
  const bildirimSayisi = db.prepare('SELECT COUNT(*) AS n FROM its_bildirimleri WHERE sube_id = ?').get(subeId).n;
  const id1 = await sabah.subeKontrol(subeId, tarih(1));
  const s1 = farklar(id1).find((s) => s.gtin === ilac.barkod);
  assert.equal(s1.durum, 'yeni'); assert.equal(s1.yas, 0); assert.equal(s1.kontrollu, 1);
  assert.equal(s1.neden, 'Neden bulunamadı');
  const id2 = await sabah.subeKontrol(subeId, tarih(3));
  const s2 = farklar(id2).find((s) => s.gtin === ilac.barkod);
  assert.equal(s2.durum, 'devam'); assert.equal(s2.yas, 2);
  sabah.listeKaydet(subeId, liste(stok()));
  const id3 = await sabah.subeKontrol(subeId, tarih(4));
  const s3 = farklar(id3).find((s) => s.gtin === ilac.barkod);
  assert.equal(s3.durum, 'kapandi'); assert.equal(s3.fark, 0); assert.equal(s3.yas, 3);
  const { bildirimOgeleri } = require('../server/routes/bildirimMerkezi');
  const user = { rol: 'admin', sube_id: subeId };
  const bildirimler = () => bildirimOgeleri(user).ogeler.filter((s) => s.kod.startsWith('its_sabah_'));
  assert.equal(bildirimler().filter((s) => s.kod === `its_sabah_${id1}`).length, 1);
  assert.equal(bildirimler().some((s) => s.kod === `its_sabah_${id2}`), false);
  assert.equal(bildirimler().some((s) => s.kod === `its_sabah_${id3}`), false);
  sabah.listeKaydet(subeId, liste(stok() + 1));
  const id4 = await sabah.subeKontrol(subeId, tarih(5));
  const s4 = farklar(id4).find((s) => s.gtin === ilac.barkod);
  assert.equal(s4.durum, 'yeni'); assert.equal(s4.yas, 0);
  assert.equal(stok(), onceStok);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM its_bildirimleri WHERE sube_id = ?').get(subeId).n, bildirimSayisi);
});

test('şube sınırı yönetici için de geçerli; başka şube koşusu ve bildirimleri sızmaz', async () => {
  sabah.ayarKaydet(digerSube, { acik: true, saat: '07:30' }, tarih(1));
  sabah.listeKaydet(digerSube, liste(11));
  const id = await sabah.subeKontrol(digerSube, tarih(1));
  assert.equal((await admin.get(`/api/its/sabah/${id}?sube_id=${digerSube}`)).status, 404);
  assert.equal((await admin.get(`/api/its/sabah?sube_id=${digerSube}`)).data.kosular.length, 0);
  await admin.put('/api/its/sabah/ayar', { acik: true, saat: '09:00', sube_id: digerSube });
  assert.equal(sabah.ayarOku(digerSube).saat, '07:30');
  const merkez = (await admin.get('/api/bildirim-merkezi?taze=1')).data;
  assert.equal(merkez.ogeler.some((s) => s.kod === `its_sabah_${id}`), false);
});

test('kısmi yazma geri alınır; teknik hata gizlenir; önceki başarılı koşu değişmez', async () => {
  sabah.ayarKaydet(subeId, { acik: true, saat: '07:30' }, tarih(1));
  sabah.listeKaydet(subeId, liste(stok() + 1));
  const ilk = await sabah.subeKontrol(subeId, tarih(1));
  const s = farklar(ilk)[0];
  const id = await sabah.subeKontrol(subeId, tarih(2), async () => ({ satirlar: [s, s], toplam: 1, liste_tarihi: '2026-12-01' }));
  assert.equal(kosu(id).durum, 'hata'); assert.deepEqual(farklar(id), []);
  assert.equal(kosu(id).yeni, 0); assert.equal(kosu(id).liste_tarihi, null);
  assert.equal(kosu(ilk).durum, 'tamam');
  const hata = await sabah.subeKontrol(subeId, tarih(3), async () => { throw new Error('Sentetik teknik ayrıntı'); });
  assert.doesNotMatch(kosu(hata).neden, /Sentetik teknik ayrıntı/);
  assert.ok(await sabah.subeKontrol(subeId, tarih(4)));
});

test('olasılık yalnız yerel kayıtla oluşur; satışın başarılı/deneme bildirimi ayrılır', () => {
  const satis = Number(db.prepare('INSERT INTO satislar (sube_id) VALUES (?)').run(subeId).lastInsertRowid);
  db.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, 'Sentetik ürün', 1, 0, 0)").run(satis, ikinci);
  assert.match(olasiNedenler(db, subeId).get(ikinci).neden, /Satış var/);
  assert.equal(olasiNedenler(db, digerSube).has(ikinci), false);
  const id = db.prepare("INSERT INTO its_bildirimleri (sube_id, tip, gtin, seri_no, satis_id, durum, deneme_kaydi) VALUES (?, 'satis', '09900000000028', 'SENTETIK', ?, 'gonderildi', 1)").run(subeId, satis).lastInsertRowid;
  assert.match(olasiNedenler(db, subeId).get(ikinci).neden, /Satış var/);
  db.prepare('UPDATE its_bildirimleri SET deneme_kaydi = 0 WHERE sube_id = ? AND id = ?').run(subeId, id);
  assert.equal(olasiNedenler(db, subeId).has(ikinci), false);
  db.prepare('DELETE FROM its_bildirimleri WHERE sube_id = ? AND id = ?').run(subeId, id);
  db.prepare('DELETE FROM satis_kalemleri WHERE satis_id = ?').run(satis);
  db.prepare('DELETE FROM satislar WHERE sube_id = ? AND id = ?').run(subeId, satis);
});

test('diskte ağır okuma salt okunur işçiye gider ve günlük sonuç kalıcıdır', async () => {
  const dizin = mkdtempSync(join(tmpdir(), 'eczam-its-sabah-'));
  const dosya = join(dizin, 'sentetik.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const disk = new DatabaseSync(dosya);
  try {
    await dbContext.run(disk, async () => {
      sabah.ayarKaydet(subeId, { acik: true, saat: '07:30' }, tarih(1));
      sabah.listeKaydet(subeId, liste(3));
      const once = agir.durum().isciIsi;
      const id = await sabah.subeKontrol(subeId, tarih(1));
      assert.equal(kosu(id).durum, 'tamam');
      assert.ok(agir.durum().isciIsi > once);
      assert.ok(farklar(id).length);
    });
    disk.close();
    const tekrar = new DatabaseSync(dosya);
    try {
      await dbContext.run(tekrar, async () => assert.equal(await sabah.subeKontrol(subeId, tarih(1)), null));
    } finally { tekrar.close(); }
  } finally {
    if (disk.isOpen) disk.close();
    // Sabit, yalnız bu test için üretilen geçici dizin.
    rmSync(dizin, { recursive: true, force: true });
  }
});

test('mal kabul, emanet, transfer ve iade nedenleri yalnız kendi şubesindeki kayda dayanır', () => {
  db.exec('SAVEPOINT neden_testi');
  try {
    const neden = () => olasiNedenler(db, subeId).get(ikinci);
    const kabul = Number(db.prepare('INSERT INTO mal_kabulleri (sube_id) VALUES (?)').run(subeId).lastInsertRowid);
    db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, alis_fiyati, birim_maliyet) VALUES (?, ?, 1, 0, 0)').run(kabul, ikinci);
    assert.equal(neden().neden, 'Mal kabul var ama alım bildirimi yok');
    assert.equal(neden().link, '#mal-kabul');
    db.prepare("UPDATE mal_kabulleri SET geri_alma_tarihi = '2026-12-01' WHERE sube_id = ? AND id = ?").run(subeId, kabul);
    const emanet = db.prepare("INSERT INTO emanetler (sube_id, yon, karsi_eczane, ilac_id, adet) VALUES (?, 'alinan', 'Sentetik kayıt', ?, 1)").run(subeId, ikinci).lastInsertRowid;
    assert.equal(neden().neden, 'Emanet kaydı var');
    assert.equal(olasiNedenler(db, digerSube).has(ikinci), false);
    db.prepare('DELETE FROM emanetler WHERE sube_id = ? AND id = ?').run(subeId, emanet);
    const transfer = db.prepare("INSERT INTO transferler (kaynak_sube_id, hedef_sube_id) VALUES (?, ?)").run(subeId, digerSube).lastInsertRowid;
    db.prepare('INSERT INTO transfer_kalemleri (transfer_id, ilac_id, adet) VALUES (?, ?, 1)').run(transfer, ikinci);
    assert.equal(neden().neden, 'Transfer kaydı var');
    db.prepare("UPDATE transferler SET durum = 'iptal' WHERE kaynak_sube_id = ? AND id = ?").run(subeId, transfer);
    const satis = db.prepare('INSERT INTO satislar (sube_id, sgk_recete) VALUES (?, 1)').run(subeId).lastInsertRowid;
    const kalem = db.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, 'Sentetik ürün', 1, 0, 0)").run(satis, ikinci).lastInsertRowid;
    assert.equal(neden(), undefined, 'Medula satışını eksik satış bildirimi sayma');
    const iade = db.prepare("INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi) VALUES (?, ?, 0, 'nakit')").run(satis, subeId).lastInsertRowid;
    db.prepare("INSERT INTO iade_kalemleri (iade_id, satis_kalem_id, ilac_id, ilac_adi, adet, tutar) VALUES (?, ?, ?, 'Sentetik ürün', 1, 0)").run(iade, kalem, ikinci);
    assert.equal(neden().neden, 'İade kaydı var');
    assert.equal(olasiNedenler(db, digerSube).has(ikinci), false);
  } finally { db.exec('ROLLBACK TO neden_testi; RELEASE neden_testi'); }
});

test('yeniden açılış yarım koşuyu sonuç üretmeden hata olarak kapatır', () => {
  const id = db.prepare("INSERT INTO its_sabah_kosular (sube_id, gun, baslama, durum) VALUES (?, '2026-12-01', '2026-12-01T07:30:00Z', 'suruyor')").run(subeId).lastInsertRowid;
  sabah.zamanlayiciBaslat();
  sabah.zamanlayiciDurdur();
  assert.equal(kosu(id).durum, 'hata');
  assert.equal(kosu(id).neden, 'Sunucu kontrol bitmeden kapandı.');
  assert.deepEqual(farklar(id), []);
});
