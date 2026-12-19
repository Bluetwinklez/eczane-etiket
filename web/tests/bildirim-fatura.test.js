// Bildirim merkezi: okunamayan, onay bekleyen ve 2 gunden uzun sure onayli ama stoga alinmamis alis faturalari
// yonetici ve eczaciya gosterilir (Alis Faturalari sayfasina gider); kasiyere gosterilmez, iade faturasi sayilmaz.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('bildirim merkezi: alis faturasi uyarilari', async () => {
  const s = await sunucuBaslat();
  try {
    const ekle = (durum, ek = {}) => db.prepare(
      `INSERT INTO faturalar (sube_id, kaynak, durum, belge_tipi, guncelleme) VALUES (1, 'elle', ?, ?, COALESCE(?, datetime('now')))`
    ).run(durum, ek.tip || 'alis', ek.guncelleme || null);
    ekle('hata');
    ekle('okundu');
    ekle('kontrol');
    ekle('onaylandi', { guncelleme: "2026-01-01 10:00:00" });
    ekle('onaylandi'); // bugun onaylandi: henuz uyari yok
    ekle('onaylandi', { tip: 'iade', guncelleme: '2026-01-01 10:00:00' }); // iade stoga alinmaz, sayilmaz

    const ogeler = async (rol) => (await (await girisliIstemci(s.base, rol)).get('/api/bildirim-merkezi')).data.ogeler;
    for (const rol of ['admin', 'eczaci']) {
      const liste = await ogeler(rol);
      const bul = (kod) => liste.find((o) => o.kod === kod);
      assert.equal(bul('fatura_okunamadi')?.sayi, 1, rol);
      assert.equal(bul('fatura_okunamadi').seviye, 'danger');
      assert.equal(bul('fatura_onay_bekliyor')?.sayi, 2, rol);
      assert.equal(bul('fatura_stoga_alinmadi')?.sayi, 1, rol);
      // Bildirim, o durumdaki faturalari tarih sinirsiz listeleyen adrese gider
      assert.equal(bul('fatura_okunamadi').link, '#faturalar?durum=hata');
      assert.equal(bul('fatura_onay_bekliyor').link, '#faturalar?durum=onay_bekleyen');
      assert.equal(bul('fatura_stoga_alinmadi').link, '#faturalar?durum=onaylandi');
    }
    const kasiyer = await ogeler('kasiyer');
    assert.equal(kasiyer.some((o) => o.kod.startsWith('fatura_')), false, 'kasiyer fatura uyarisi gormez');
  } finally {
    await s.kapat();
  }
});

test('bildirim merkezi: fatura uyarilarinin telefon cevirisi var', () => {
  const fs = require('node:fs');
  const dil = fs.readFileSync(require('node:path').join(__dirname, '..', 'public', 'mobil', 'mobil-dil.js'), 'utf8');
  for (const metin of ['Okunamayan alış faturası', 'Onay bekleyen alış faturası', 'Stoğa alınmamış fatura',
    'Fotoğraf ya da dosya okunamadı; yeniden okutun ya da elle girin', 'Okunan ya da girilen, henüz kontrol edilip onaylanmamış faturalar',
    '2 günden uzun süredir onaylı ama stoğa alınmamış alış faturaları']) assert.ok(dil.includes(`'${metin}':`), metin);
});

test('fatura listesi: onay_bekleyen suzgeci yalnizca stoga alinmamis okundu/kontrol/bekliyor faturalari verir', async () => {
  const s = await sunucuBaslat();
  try {
    db.prepare('DELETE FROM faturalar').run();
    const ekle = (durum, no) => db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih) VALUES (1, 'elle', ?, ?, '2025-01-15')").run(durum, no);
    ekle('okundu', 'A1');
    ekle('kontrol', 'A2');
    ekle('bekliyor', 'A3');
    ekle('hata', 'H1');
    ekle('onaylandi', 'O1');
    const admin = await girisliIstemci(s.base, 'admin');
    const liste = (await admin.get('/api/faturalar?durum=onay_bekleyen&sirala=tarih&yon=artan')).data;
    assert.deepEqual(liste.map((f) => f.fatura_no).sort(), ['A1', 'A2', 'A3']);
    assert.equal((await admin.get('/api/faturalar/ozet?durum=onay_bekleyen')).data.adet, 3);
  } finally {
    await s.kapat();
  }
});

test('fatura listesi: ?limit= ile kisa liste; iade ve hafizadan baglanan kalem sayisi doner', async () => {
  const s = await sunucuBaslat();
  try {
    db.prepare('DELETE FROM faturalar').run();
    for (let i = 0; i < 15; i++) db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih) VALUES (1, 'elle', 'okundu', ?, '2025-02-01')").run('L' + i);
    const iade = Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, belge_tipi) VALUES (1, 'xml', 'okundu', 'IADE-1', '2025-03-01', 'iade')").run().lastInsertRowid);
    const kalem = db.prepare('INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, ilac_kaynak) VALUES (?, ?, ?, 1, ?)');
    kalem.run(iade, 1, 'A', 'hafiza');
    kalem.run(iade, 2, 'B', 'hafiza');
    kalem.run(iade, 3, 'C', 'barkod');
    const admin = await girisliIstemci(s.base, 'admin');
    const kisa = (await admin.get('/api/faturalar?limit=10')).data;
    assert.equal(kisa.length, 10);
    assert.equal(kisa[0].fatura_no, 'IADE-1');
    assert.equal(kisa[0].belge_tipi, 'iade');
    assert.equal(kisa[0].hafiza_kalem, 2);
    for (const kotu of ['0', '-3', 'abc', '9999', '1.5']) assert.equal((await admin.get('/api/faturalar?limit=' + kotu)).data.length, 16, kotu);
  } finally {
    await s.kapat();
  }
});

// ---- Fatura paketi 27: olay bazlı fatura bildirimleri ----
const fb = require('../server/faturaBildirimleri');
const BUGUN = '2026-12-16';
const gun = (n) => new Date(Date.parse(BUGUN + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const faturaEkle = (durum, ek = {}) => Number(db.prepare(
  `INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tedarikci_ad, tedarikci_vkn, tarih) VALUES (?, ?, ?, ?, ?, ?, ?)`
).run(ek.sube ?? 1, ek.kaynak ?? 'foto', durum, ek.no ?? null, ek.ad ?? 'Deneme Depo A', ek.vkn ?? null, ek.tarih ?? BUGUN).lastInsertRowid);
const olaylar = (sube = 1) => db.prepare('SELECT * FROM fatura_bildirimleri WHERE sube_id = ? ORDER BY id').all(sube);
const olay = (anahtar, sube = 1) => db.prepare('SELECT * FROM fatura_bildirimleri WHERE sube_id = ? AND anahtar = ?').get(sube, anahtar);

test('fatura bildirimleri: iki denetimde aynı olay tekrarlanmaz, çözülünce güncellenir', async () => {
  const s = await sunucuBaslat();
  try {
    db.prepare('DELETE FROM fatura_bildirimleri').run();
    const hatali = faturaEkle('hata', { no: 'FB-H1' });
    const kontrol = faturaEkle('kontrol', { no: 'FB-K1' });
    faturaEkle('okundu', { no: 'FB-M1', vkn: '1234567890' });
    faturaEkle('okundu', { no: 'fb-m1', vkn: '1234567890' }); // ayni VKN + no (buyuk/kucuk harf farki) -> mukerrer
    const ilk = await fb.esitle(1, { bugun: BUGUN });
    assert.ok(ilk.yeni >= 5, JSON.stringify(ilk));
    const sayi = olaylar().length;
    const ikinci = await fb.esitle(1, { bugun: BUGUN });
    assert.equal(ikinci.yeni, 0);
    assert.equal(ikinci.yeniden, 0);
    assert.equal(olaylar().length, sayi, 'ikinci denetim yeni satir acmaz');
    assert.equal(olaylar().filter((o) => o.anahtar === `hata:${hatali}`).length, 1);
    const muk = olaylar().find((o) => o.tur === 'mukerrer');
    assert.equal(muk.kesinlik, 'kesin');
    assert.match(muk.aciklama, /Aynı vergi no ve fatura no ile ikinci belge/);
    assert.equal(olay(`kontrol:${kontrol}`).kesinlik, 'kontrol');

    // Cozum: hatali fatura okununca bildirim ayni satirda "cozuldu" olur, yenisi acilmaz
    db.prepare("UPDATE faturalar SET durum = 'onaylandi' WHERE id = ?").run(hatali);
    const ucuncu = await fb.esitle(1, { bugun: BUGUN });
    assert.ok(ucuncu.cozulen >= 1);
    const h = olay(`hata:${hatali}`);
    assert.equal(h.durum, 'cozuldu');
    assert.ok(h.cozulme);
    const admin = await girisliIstemci(s.base, 'admin');
    const liste = (await admin.get('/api/bildirim-merkezi/fatura?limit=100')).data;
    const goster = liste.olaylar.find((o) => o.id === h.id);
    assert.equal(goster.durum, 'cozuldu');
    assert.equal(goster.seviye, 'ok');
    assert.match(goster.cozum, /^Çözüldü/);
    // Ayni sorun yeniden ortaya cikarsa ayni satir yeniden acilir ve yeniden duyurulur
    db.prepare("UPDATE faturalar SET durum = 'hata' WHERE id = ?").run(hatali);
    const dorduncu = await fb.esitle(1, { bugun: BUGUN });
    assert.equal(dorduncu.yeniden, 1);
    assert.equal(olay(`hata:${hatali}`).id, h.id);
    assert.equal(olay(`hata:${hatali}`).durum, 'acik');
  } finally {
    await s.kapat();
  }
});

test('fatura bildirimleri: vade 15/7/3/1/0 eşiği, tercih ve ödemeyle çözüm', async () => {
  const s = await sunucuBaslat();
  try {
    db.prepare('DELETE FROM fatura_bildirimleri').run();
    const ted = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Deneme Vade Deposu')").run().lastInsertRowid);
    const h = Number(db.prepare(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, vade_tarihi)
      VALUES (?, 1, 'fatura', 1000, 'VD-1', ?, ?)`).run(ted, gun(-20), gun(10)).lastInsertRowid);
    const anahtar = `vade:${h}`;
    assert.deepEqual(fb.vadeAsamasi(16), null);
    assert.deepEqual([15, 8, 7, 4, 3, 2, 1, 0, -1].map((d) => fb.vadeAsamasi(d)?.esik),
      [15, 15, 7, 7, 3, 3, 1, 0, -1]);

    await fb.esitle(1, { bugun: BUGUN });
    const ilk = olay(anahtar);
    assert.equal(ilk.tur, 'vade_yaklasiyor');
    assert.equal(ilk.esik, 15);
    assert.match(ilk.aciklama, /Deneme Vade Deposu · No VD-1 · vade/);
    assert.doesNotMatch(ilk.aciklama, /1\.000|1000/, 'bildirim metninde tutar yok');

    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const gorur = async (c) => (await c.get('/api/bildirim-merkezi')).data.fatura.olaylar.some((o) => o.id === ilk.id);
    assert.equal(await gorur(eczaci), true);
    assert.equal(await gorur(kasiyer), false, 'kasiyer mali bildirimi gormez');
    // Eczaci yalniz 7 ve 3 gun once ister: 15 gun asamasindaki bildirim gorunmez
    assert.equal((await eczaci.put('/api/bildirim-merkezi/fatura/tercihler', { vade_esikleri: [7, 3] })).status, 200);
    assert.equal(await gorur(eczaci), false);
    assert.equal((await eczaci.put('/api/bildirim-merkezi/fatura/tercihler', { vade_esikleri: [99] })).status, 400);
    assert.equal((await eczaci.put('/api/bildirim-merkezi/fatura/tercihler', { turler: { ay_sonu: true } })).status, 400, 'eczaci ay sonu turunu secemez');

    // 7 gun asamasi: ayni satir guncellenir, eczaci icin okunmamis olur
    await fb.esitle(1, { bugun: gun(4) });
    const yedi = olay(anahtar);
    assert.equal(yedi.id, ilk.id);
    assert.equal(yedi.esik, 7);
    assert.equal(await gorur(eczaci), true);
    const e = (await eczaci.get('/api/bildirim-merkezi')).data.fatura;
    assert.equal(e.olaylar.find((o) => o.id === ilk.id).baslik, 'Vade yaklaşıyor (7 gün içinde)');
    assert.equal((await eczaci.post(`/api/bildirim-merkezi/fatura/${ilk.id}/okundu`)).status, 200);
    const okundu = (await eczaci.get('/api/bildirim-merkezi')).data.fatura;
    assert.equal(okundu.okunmamis, e.okunmamis - 1);
    // Ayni asamada yeniden denetim okunma bilgisini silmez
    await fb.esitle(1, { bugun: gun(5) });
    assert.equal((await eczaci.get('/api/bildirim-merkezi')).data.fatura.olaylar.find((o) => o.id === ilk.id).okundu, true);
    await fb.esitle(1, { bugun: gun(10) });
    assert.equal(olay(anahtar).esik, 0);
    await fb.esitle(1, { bugun: gun(11) });
    assert.equal(olay(anahtar).tur, 'vade_gecti');
    assert.equal(olaylar().filter((o) => o.anahtar === anahtar).length, 1);

    // Odeme kaydi borcu kapatinca bildirim cozulur
    db.prepare(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, odeme_sekli) VALUES (?, 1, 'odeme', 1000, 'havale')`).run(ted);
    await fb.esitle(1, { bugun: gun(11) });
    assert.equal(olay(anahtar).durum, 'cozuldu');
  } finally {
    await s.kapat();
  }
});

test('fatura bildirimleri: başka şube görünmez, kasiyer yalnız maliyetsiz SKT bildirimini görür', async () => {
  const s = await sunucuBaslat();
  try {
    db.prepare('DELETE FROM fatura_bildirimleri').run();
    const subeB = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Bildirim Subesi')").run().lastInsertRowid);
    faturaEkle('hata', { sube: subeB, no: 'B-H1' });
    await fb.esitle(subeB, { bugun: BUGUN });
    const bOlayi = olaylar(subeB)[0];
    assert.ok(bOlayi);
    // SKT: onayli faturayla gelen, stokta olan urun
    const ilac = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('Deneme Urun SKT', '8690000027001', 10)").run().lastInsertRowid);
    db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 5) ON CONFLICT DO UPDATE SET stok = 5').run(ilac);
    const f = faturaEkle('onaylandi', { no: 'SKT-1' });
    db.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, skt) VALUES (?, 1, 'Deneme Urun SKT', ?, 5, ?)").run(f, ilac, gun(12));
    const ted = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Deneme Sube Deposu')").run().lastInsertRowid);
    db.prepare(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, vade_tarihi) VALUES (?, 1, 'fatura', 50, 'S-1', ?)`).run(ted, gun(2));
    await fb.esitle(1, { bugun: BUGUN });
    const skt = olay(`skt:${f}`);
    assert.match(skt.aciklama, /1 ürünün SKT'si 30 gün içinde/);

    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const eListe = (await eczaci.get('/api/bildirim-merkezi/fatura?limit=100')).data.olaylar;
    assert.equal(eListe.some((o) => o.id === bOlayi.id), false, 'baska sube gorunmez');
    assert.ok(eListe.some((o) => o.kod === 'vade_yaklasiyor'));
    assert.equal((await eczaci.post(`/api/bildirim-merkezi/fatura/${bOlayi.id}/okundu`)).status, 404);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_bildirim_okunmalari WHERE bildirim_id = ?').get(bOlayi.id).n, 0);

    const kListe = (await kasiyer.get('/api/bildirim-merkezi/fatura?limit=100')).data.olaylar;
    assert.deepEqual([...new Set(kListe.map((o) => o.kod))], ['skt']);
    const vade = olaylar().find((o) => o.tur === 'vade_yaklasiyor');
    assert.equal((await kasiyer.post(`/api/bildirim-merkezi/fatura/${vade.id}/okundu`)).status, 404, 'kasiyer mali bildirime dokunamaz');
    assert.deepEqual((await kasiyer.get('/api/bildirim-merkezi/fatura/tercihler')).data.turler.map((t) => t.kod), ['skt']);
    // Tumunu okundu say yalniz kullanicinin gordugu bildirimleri isaretler
    assert.equal((await kasiyer.post('/api/bildirim-merkezi/fatura/okundu')).data.isaretlenen, 1);
    assert.equal((await kasiyer.get('/api/bildirim-merkezi')).data.fatura.okunmamis, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_bildirim_okunmalari WHERE bildirim_id = ?').get(vade.id).n, 0);
  } finally {
    await s.kapat();
  }
});

test('fatura bildirimleri: telefon izni yoksa uygulama içi bildirim kullanılır; izin varsa tek ileti gider', async () => {
  const s = await sunucuBaslat();
  const ayarlar = ['ECZAM_APNS_KEY_ID', 'ECZAM_APNS_TEAM_ID', 'ECZAM_APNS_PRIVATE_KEY'];
  const onceki = ayarlar.map((k) => process.env[k]);
  try {
    for (const k of ayarlar) delete process.env[k];
    db.prepare('DELETE FROM fatura_bildirimleri').run();
    db.prepare('DELETE FROM bildirim_cihazlari').run();
    const f1 = faturaEkle('hata', { no: 'P-1' });
    await fb.esitle(1, { bugun: BUGUN });
    assert.equal(olay(`hata:${f1}`).push_durum, 'gonderilmedi');
    const admin = await girisliIstemci(s.base, 'admin');
    const d = (await admin.get('/api/bildirim-merkezi')).data;
    assert.ok(d.fatura.okunmamis >= 1, 'izin ve anahtar olmadan da uygulama icinde gorunur');
    assert.ok(d.fatura.olaylar.some((o) => o.kod === 'hata'));

    // Anahtar ve cihaz varken: yeni olay icin kullanici basina tek ileti; ayni olay tekrar iletilmez
    const crypto = require('node:crypto');
    process.env.ECZAM_APNS_KEY_ID = 'ornek';
    process.env.ECZAM_APNS_TEAM_ID = 'takim';
    process.env.ECZAM_APNS_PRIVATE_KEY = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'pem', type: 'pkcs8' });
    assert.equal((await admin.post('/api/bildirim-cihazlari', { platform: 'ios', belirtec: 'ef'.repeat(32) })).status, 204);
    const giden = [];
    const gonderici = async (cihaz, icerik) => { giden.push(icerik); return 200; };
    faturaEkle('hata', { no: 'P-2' });
    faturaEkle('hata', { no: 'P-3' });
    const r = await fb.esitle(1, { bugun: BUGUN, gonderici });
    assert.equal(r.telefon, 1);
    assert.equal(giden.length, 1);
    assert.equal(giden[0].tur, 'fatura_bildirimi');
    assert.doesNotMatch(JSON.stringify(giden[0]), /P-2|Deneme Depo/, 'kilit ekranina belge bilgisi cikmaz');
    await fb.esitle(1, { bugun: BUGUN, gonderici });
    assert.equal(giden.length, 1);
  } finally {
    ayarlar.forEach((k, i) => (onceki[i] === undefined ? delete process.env[k] : (process.env[k] = onceki[i])));
    await s.kapat();
  }
});

test('fatura bildirimleri: ay sonu raporu yalnız yöneticiye, yeni sürüm aynı bildirimi günceller', async () => {
  db.prepare('DELETE FROM fatura_bildirimleri').run();
  const ekle = (surum, durum) => db.prepare(`INSERT INTO alis_rapor_surumleri (sube_id, ay, surum, durum, neden, ozet, veri)
    VALUES (1, '2026-11', ?, ?, 'ilk_kapanis', ?, '{}')`).run(surum, durum, 'ozet' + surum);
  ekle(1, 'kontrol_bekliyor');
  await fb.esitle(1, { bugun: BUGUN });
  const ilk = olay('ay_sonu:2026-11');
  assert.equal(ilk.kesinlik, 'kontrol');
  assert.match(ilk.aciklama, /Dönem 2026-11 · sürüm 1 · Rapor kontrol bekliyor/);
  db.prepare('INSERT INTO fatura_bildirim_okunmalari (bildirim_id, kullanici_id) SELECT ?, id FROM kullanicilar WHERE rol = ?').run(ilk.id, 'admin');
  ekle(2, 'kesin');
  const r = await fb.esitle(1, { bugun: BUGUN });
  assert.equal(r.yeniden, 1);
  const yeni = olay('ay_sonu:2026-11');
  assert.equal(yeni.id, ilk.id);
  assert.equal(yeni.kesinlik, 'kesin');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_bildirim_okunmalari WHERE bildirim_id = ?').get(ilk.id).n, 0, 'yeni surum yeniden okunmamis');
  const admin = { id: 1, rol: 'admin', sube_id: 1 };
  assert.equal(fb.gorunurMu(admin, fb.tercihOku(null, 'admin'), yeni), true);
  assert.equal(fb.gorunurMu({ ...admin, rol: 'eczaci' }, fb.tercihOku(null, 'eczaci'), yeni), false);
});

test('fatura bildirimleri: hata veren denetim bildirimleri çözülmüş saymaz', async () => {
  db.prepare('DELETE FROM fatura_bildirimleri').run();
  const f = faturaEkle('hata', { no: 'HD-1' });
  await fb.esitle(1, { bugun: BUGUN });
  // Yalniz calisan turler kapatilir: calismayan tur listesi bossa hicbir bildirim degismez
  const ozet = fb.olaylariYaz(1, [], new Set());
  assert.equal(ozet.cozulen, 0);
  assert.equal(olay(`hata:${f}`).durum, 'acik');
  // Yeni bildirim acilmayacak eski kayit (yeni=false) olay yaratmaz ama mevcut olayi korur
  const eski = fb.olaylariYaz(1, [{ anahtar: 'hata:999999', tur: 'hata', kesinlik: 'kesin', aciklama: 'x', yeni: false },
    { anahtar: `hata:${f}`, tur: 'hata', kesinlik: 'kesin', aciklama: olay(`hata:${f}`).aciklama, fatura_id: f, yeni: false }], new Set(['hata']));
  assert.equal(eski.yeni, 0);
  assert.equal(olay('hata:999999'), undefined);
  assert.equal(olay(`hata:${f}`).durum, 'acik');
});

test('fatura bildirimleri: metinlerin telefon çevirisi var, tablolar yedekte', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const kaynak = fs.readFileSync(path.join(__dirname, '..', 'public', 'mobil', 'mobil-dil.js'), 'utf8');
  const p = { navigator: { language: 'tr-TR' }, localStorage: { getItem: (k) => (k === 'eczam:web:dil' ? 'en' : null), setItem() {} },
    document: { documentElement: {}, body: null, addEventListener() {} }, location: {}, MutationObserver: class { observe() {} },
    confirm() {}, prompt() {}, alert() {} };
  p.window = p;
  vm.runInNewContext(kaynak, p);
  const { t } = p.EczamDil;
  const eksik = [...new Set(fb.SABIT_METINLER)].filter((m) => t(m) === m);
  assert.deepEqual(eksik, []);
  assert.equal(t('Deneme Depo A · No FB-1 · 3 kalem'), 'Deneme Depo A · No. FB-1 · 3 items');
  assert.equal(t('2 satırda 5 adet eksik'), '5 pcs short on 2 lines');
  assert.equal(t('Dönem 2026-11 · sürüm 2 · Rapor kesin'), 'Period 2026-11 · version 2 · Report final');
  const yedek = fs.readFileSync(path.join(__dirname, '..', 'server', 'yedek.js'), 'utf8');
  for (const tablo of ['fatura_bildirimleri', 'fatura_bildirim_okunmalari']) assert.ok(yedek.includes(`'${tablo}'`), tablo);
});

test('fatura bildirimleri: eksik teslimat, fiyat artışı ve depo ekstresi uyuşmazlığı', async () => {
  db.prepare('DELETE FROM fatura_bildirimleri').run();
  const { ayarOku } = require('../server/db');
  const ilac = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('Deneme Urun Teslim', '8690000027018', 30)").run().lastInsertRowid);
  // Eksik teslimat: 10 + 1 MF bekleniyor, 10 geldi
  const f = faturaEkle('onaylandi', { no: 'ET-1', vkn: '1111111111' });
  const kalem = Number(db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, mf, birim_fiyat, kdv_orani, tutar)
    VALUES (?, 1, 'Deneme Urun Teslim', ?, 10, 1, 10, 10, 100)`).run(f, ilac).lastInsertRowid);
  const mk = Number(db.prepare("INSERT INTO mal_kabulleri (sube_id, fatura_id, fatura_no, fatura_tarihi) VALUES (1, ?, 'ET-1', ?)").run(f, gun(-30)).lastInsertRowid);
  db.prepare('UPDATE faturalar SET tarih = ?, mal_kabul_id = ? WHERE id = ?').run(gun(-30), mk, f);
  db.prepare(`INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet, fatura_kalem_id)
    VALUES (?, ?, 10, 0, 10, 11, ?)`).run(mk, ilac, kalem);
  // Fiyat artisi: MF dahil 10 TL olan maliyet yeni faturada 16,50 TL (%65) (onaysiz -> kontrol gerekli)
  const yeni = faturaEkle('okundu', { no: 'FA-2', vkn: '1111111111' });
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, birim_fiyat, kdv_orani, tutar)
    VALUES (?, 1, 'Deneme Urun Teslim', ?, 10, 15, 10, 150)`).run(yeni, ilac);
  // Ekstre uyusmazligi (Paket 09 kayit bicimi)
  const id = 'a'.repeat(64);
  const anahtar = `depo_ekstre_uyusmazlik:${ayarOku('katalog_seri')}:1:${id}`;
  db.prepare('INSERT INTO ayarlar (anahtar, deger) VALUES (?, ?)').run(anahtar,
    JSON.stringify({ id, sube_id: 1, tedarikci: 'Deneme Depo A', kategori: 'farkli', durum: 'incelenecek', revizyon: 1 }));

  await fb.esitle(1, { bugun: BUGUN });
  const teslim = olay(`eksik_teslimat:${f}`);
  assert.ok(teslim, 'eksik teslimat bildirimi');
  assert.match(teslim.aciklama, /1 satırda 1 adet eksik/);
  const fiyat = olay(`fiyat_artisi:${yeni}`);
  assert.ok(fiyat, 'fiyat artisi bildirimi');
  assert.equal(fiyat.kesinlik, 'kontrol');
  assert.match(fiyat.aciklama, /1 üründe alış maliyeti %15 eşiğini aştı · en yüksek artış %65/);
  assert.match(olay(`ekstre:${id}`).aciklama, /Deneme Depo A · Tutar farkı · İncelenecek/);

  // Son kutu gelince ve uyusmazlik cozulunce bildirimler cozulur
  db.prepare(`INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet, fatura_kalem_id)
    VALUES (?, ?, 0, 1, 10, 0, ?)`).run(mk, ilac, kalem);
  db.prepare('UPDATE ayarlar SET deger = json_set(deger, \'$.durum\', \'cozuldu\') WHERE anahtar = ?').run(anahtar);
  await fb.esitle(1, { bugun: BUGUN });
  assert.equal(olay(`eksik_teslimat:${f}`).durum, 'cozuldu');
  assert.equal(olay(`ekstre:${id}`).durum, 'cozuldu');
  assert.equal(olay(`fiyat_artisi:${yeni}`).durum, 'acik');
});

test('fatura bildirimleri göçü: sürüm 3 ve sürüm kaydı olmayan veritabanında açılışta tablolar ve sütun oluşur', () => {
  const pathMod = require('node:path');
  const { execFileSync } = require('node:child_process');
  const { DatabaseSync } = require('node:sqlite');
  const { bosDiskDbOlustur } = require('./hiz-fiksturu');
  const { SEMA_SURUMU } = require('../server/db');
  assert.ok(SEMA_SURUMU >= 4);
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-f27-');
  const ac = () => JSON.parse(execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e',
    `const { baseDb } = require('./server/db');
     const tablo = (ad) => Boolean(baseDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(ad));
     console.log(JSON.stringify({
       v: baseDb.prepare('PRAGMA user_version').get().user_version,
       bildirim: tablo('fatura_bildirimleri'), okunma: tablo('fatura_bildirim_okunmalari'),
       dizin: Boolean(baseDb.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_fatura_bildirimleri_liste'").get()),
       sutun: baseDb.prepare('PRAGMA table_info(kullanicilar)').all().some((k) => k.name === 'fatura_bildirim_tercihleri')
     }));
     baseDb.close();`
  ], { cwd: pathMod.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZAM_VT_BAKIMI: '0' }, encoding: 'utf8' }).trim().split('\n').pop());
  const eskiye = (surum) => {
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`DROP TABLE fatura_bildirim_okunmalari; DROP TABLE fatura_bildirimleri;
        ALTER TABLE kullanicilar DROP COLUMN fatura_bildirim_tercihleri; PRAGMA user_version = ${surum};`);
      assert.equal(vt.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'fatura_bildirim%'").get().n, 0);
    } finally {
      vt.close();
    }
  };
  try {
    const ilk = ac();
    assert.deepEqual(ilk, { v: SEMA_SURUMU, bildirim: true, okunma: true, dizin: true, sutun: true });
    for (const surum of [3, 0]) {
      eskiye(surum);
      assert.deepEqual(ac(), { v: SEMA_SURUMU, bildirim: true, okunma: true, dizin: true, sutun: true }, `surum ${surum}`);
    }
  } finally {
    temizle();
  }
});
