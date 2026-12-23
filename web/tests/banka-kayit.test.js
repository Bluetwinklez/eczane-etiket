// Banka hareketinden kayıt: gider ya da tedarikçi ödemesi kendi ekranındaki etkiyle açılır ve aynı işlemde eşleşir;
// benzer kayıt sorulur, geri almada kayıt sessizce silinmez, kasadaki nakit değişmez.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const app = require('../server/app');
const { yerelGun } = require('../server/zaman');
const { kilitAyarla } = require('../server/donemKilidi');
const { tedarikciAra, sabitYazi } = require('../server/bankaKayit');

let sunucu;
let admin;
let eczaci;
let kasiyer;
let sube;
let hesap;
let no = 0;
const gun = yerelGun();
const iyi = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const red = (r, status, kod) => { assert.deepEqual([r.status, r.data.kod], [status, kod], JSON.stringify(r.data)); return r.data; };
// Her hareketin tutarı ayrıdır: testler birbirinin benzer kaydı olmaz
const yeniTutar = () => 3000 + ++no + 0.35;
const hareket = (tutar = -yeniTutar(), aciklama = `Deneme çıkışı ${no}`, tarih = gun) => Number(db.prepare(
  'INSERT INTO banka_hareketleri (sube_id, hesap_id, tarih, aciklama, tutar, referans, anahtar) VALUES (?, ?, ?, ?, ?, ?, ?)'
).run(sube, hesap, tarih, aciklama, tutar, `DK${no}`, `k${++no}`).lastInsertRowid);
const satir = (id) => db.prepare('SELECT * FROM banka_hareketleri WHERE id = ?').get(id);
const yol = (id) => `/api/banka/hareketler/${id}/kayit`;
const olustur = (id, govde, istemci = eczaci, basliklar) => istemci.post(yol(id), govde, basliklar);
const kira = { tur: 'gider', kategori: 'kira', alt_kategori: 'kira', gider_tipi: 'sabit', aciklama: 'Aralık kirası' };
const giderler = () => db.prepare('SELECT COUNT(*) AS n FROM giderler').get().n;
const odemeler = () => db.prepare('SELECT COUNT(*) AS n FROM tedarikci_hareketleri').get().n;
async function depo(borc = 0, ad = `Deneme Depo ${++no}`) {
  const { id } = iyi(await admin.post('/api/tedarikciler', { firma_adi: ad }));
  if (borc) iyi(await admin.post(`/api/tedarikciler/${id}/hareketler`, { tip: 'fatura', tutar: borc, belge_no: `F${++no}` }));
  return id;
}
const cari = async (id) => iyi(await admin.get(`/api/tedarikciler/${id}/cari`));
const kasa = async () => [
  iyi(await admin.get(`/api/kasa-kapanislari/ozet?tarih=${gun}`)),
  iyi(await admin.get(`/api/muhasebe/kasa?baslangic=${gun}&bitis=${gun}`)),
  iyi(await admin.get('/api/kasa-kapanislari/x-raporu')).nakit
];
const isletmeGideri = async () => iyi(await admin.get(`/api/muhasebe/ozet?baslangic=${gun}&bitis=${gun}`)).isletme_giderleri;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  hesap = iyi(await admin.post('/api/banka/hesaplar', { ad: 'Deneme hesabı' })).id;
});
beforeEach(() => app.locals.apiSinirlayici.sifirla());
after(() => sunucu.kapat());

test('gider: tutar ve tarih hareketten gelir, gider toplamı artar, kasa değişmez, hareket eşleşir', async () => {
  const [tutar, once, nakit] = [yeniTutar(), await isletmeGideri(), await kasa()];
  const h = hareket(-tutar, 'KİRA ÖDEMESİ');
  const o = iyi(await eczaci.get(yol(h)));
  assert.deepEqual([o.tur, o.gider.alt_kategori, o.gider.kaynak, o.hareket.tutar, o.benzerler, o.kilit], ['gider', 'kira', 'anahtar', tutar, [], null]);
  const r = iyi(await olustur(h, { ...kira, tutar: 1, tarih: '2020-01-01' }));
  const g = db.prepare('SELECT * FROM giderler WHERE id = ?').get(r.kayit.id);
  assert.deepEqual([g.tutar, g.tarih, g.kategori, g.alt_kategori, g.gider_tipi, g.aciklama, g.sube_id], [tutar, gun, 'kira', 'kira', 'sabit', 'Aralık kirası', sube]);
  assert.deepEqual([r.hareket.durum, r.hareket.eslesme_tip, r.hareket.eslesme_ref], ['eslesti', 'gider', String(g.id)]);
  assert.equal(Math.round((await isletmeGideri() - once) * 100), Math.round(tutar * 100));
  assert.deepEqual(await kasa(), nakit);
  // Kendi ekranından girilen giderle aynı satır: yalnız kimliği, kaydedildiği an ve kaynak bilgisi farklı
  const elle = iyi(await eczaci.post('/api/giderler', { ...kira, tur: undefined, tutar, tarih: gun }));
  const sade = (x) => ({ ...x, id: 0, kaynak_ref: null, olusturma_tarihi: null });
  assert.deepEqual(sade({ ...g }), sade({ ...db.prepare('SELECT * FROM giderler WHERE id = ?').get(elle.id) }));
  // Banka ekranı açılınca eşleşme bozulmaz
  iyi(await eczaci.get('/api/banka/hesaplar'));
  assert.equal(satir(h).durum, 'eslesti');
});

test('tedarikçi ödemesi: havale yazılır, borç ve açık fatura cari ekranındaki gibi kapanır, kasa ve kapanış değişmez', async () => {
  const [a, b] = [await depo(5000), await depo(5000)];
  const tutar = yeniTutar();
  const nakit = await kasa();
  const h = hareket(-tutar);
  const r = iyi(await olustur(h, { tur: 'tedarikci_odeme', tedarikci_id: a, aciklama: 'Havale' }));
  const s = db.prepare('SELECT * FROM tedarikci_hareketleri WHERE id = ?').get(r.kayit.id);
  assert.deepEqual([s.tip, s.tutar, s.belge_tarihi, s.odeme_sekli, s.belge_no, s.sube_id], ['odeme', tutar, gun, 'havale', satir(h).referans, sube]);
  assert.deepEqual([satir(h).durum, satir(h).eslesme_tip, satir(h).eslesme_ref], ['eslesti', 'tedarikci_odeme', String(s.id)]);
  assert.deepEqual(await kasa(), nakit);
  iyi(await admin.post(`/api/tedarikciler/${b}/hareketler`, { tip: 'odeme', tutar, odeme_sekli: 'havale', belge_tarihi: gun, tahsisler: [], otomatik_dagit: true, istek_anahtari: 'elle-1' }));
  const ozet = ({ bakiye, acik_faturalar, tahsis_bakiyeleri }) => [bakiye, acik_faturalar.map((f) => [f.kalan, f.odeme_durumu]), tahsis_bakiyeleri];
  assert.deepEqual(ozet(await cari(a)), ozet(await cari(b)));
  assert.equal(Math.round((await cari(a)).bakiye * 100), 500000 - Math.round(tutar * 100));
  // Kasa kapanışı: sayılan nakit beklenen kadarsa fark sıfır
  const beklenen = (await kasa())[0].nakit;
  const k = iyi(await admin.post('/api/kasa-kapanislari', { nakit_sayilan: Math.max(0, beklenen) }));
  assert.deepEqual([k.nakit_sistem, k.fark], [beklenen, Math.max(0, beklenen) - beklenen]);
});

test('açık borcu aşan ödeme onaysız yazılmaz; onayla avans olur', async () => {
  const t = await depo(100);
  const h = hareket();
  const once = odemeler();
  const e = red(await olustur(h, { tur: 'tedarikci_odeme', tedarikci_id: t }), 409, 'avans');
  assert.equal(e.acik_borc, 100);
  assert.deepEqual([odemeler(), satir(h).durum], [once, 'bekliyor']);
  iyi(await olustur(h, { tur: 'tedarikci_odeme', tedarikci_id: t, avans_onay: true }));
  assert.ok((await cari(t)).bakiye < 0);
});

test('benzer kayıt gösterilir; onaysız oluşmaz, sonradan eklenen benzer yeniden sorulur, var olanla eşleşebilir', async () => {
  const [t, tutar] = [await depo(20000), yeniTutar()];
  const gider = iyi(await admin.post('/api/giderler', { kategori: 'vergi', tutar, tarih: yerelGun(-3) }));
  const uzak = iyi(await admin.post('/api/giderler', { kategori: 'vergi', tutar, tarih: yerelGun(-9) }));
  const eft = iyi(await admin.post(`/api/tedarikciler/${t}/hareketler`, { tip: 'odeme', tutar, odeme_sekli: 'eft', belge_tarihi: gun })).hareket;
  const nakit = iyi(await admin.post(`/api/tedarikciler/${t}/hareketler`, { tip: 'odeme', tutar, odeme_sekli: 'nakit', belge_tarihi: gun })).hareket;
  const h = hareket(-tutar);
  const b = iyi(await eczaci.get(yol(h))).benzerler;
  const anahtarlar = b.map((a) => `${a.tip}:${a.ref}`);
  assert.deepEqual([...anahtarlar].sort(), [`gider:${gider.id}`, `tedarikci_odeme:${eft.id}`, `tedarikci_odeme:${nakit.id}`].sort());
  assert.ok(!anahtarlar.includes(`gider:${uzak.id}`));
  assert.equal(b.find((a) => a.ref === String(nakit.id) && a.tip === 'tedarikci_odeme').eslesebilir, false);
  const once = giderler();
  assert.equal(red(await olustur(h, kira), 409, 'benzer_kayit').benzerler.length, 3);
  red(await olustur(h, { ...kira, onaylanan_benzerler: anahtarlar.slice(1) }), 409, 'benzer_kayit');
  assert.deepEqual([giderler(), satir(h).durum], [once, 'bekliyor']);
  iyi(await olustur(h, { ...kira, onaylanan_benzerler: anahtarlar }));
  assert.equal(giderler(), once + 1);
  // Başka hareketle eşleşmiş kayıt benzer sayılmaz; kalan EFT ödemesi doğrudan eşleşir
  const h2 = hareket(-tutar);
  assert.deepEqual(iyi(await eczaci.get(yol(h2))).benzerler.length, 3);
  iyi(await eczaci.post(`/api/banka/hareketler/${h2}/eslestir`, { tip: 'tedarikci_odeme', ref: String(eft.id) }));
  assert.equal(giderler(), once + 1);
});

test('verilen çek benzer kayıtta çıkar; giren para, SGK ve POS için bu yol kapalıdır', async () => {
  const tutar = yeniTutar();
  const c = iyi(await admin.post('/api/cek-senet', { tur: 'cek', yon: 'verilen', taraf: 'Deneme', tutar, vade_tarihi: gun }));
  assert.deepEqual(iyi(await eczaci.get(yol(hareket(-tutar)))).benzerler.map((a) => [a.tip, a.ref, a.eslesebilir]), [['cek_senet', String(c.id), true]]);
  const giris = hareket(yeniTutar());
  red(await eczaci.get(yol(giris)), 400);
  red(await olustur(giris, kira), 400);
});

test('geri alma: varsayılan yalnız eşleşmeyi çözer; gider ancak istenirse silinir', async () => {
  const h = hareket();
  const g = iyi(await olustur(h, kira)).kayit.id;
  const geri = `/api/banka/hareketler/${h}/geri-al`;
  const bilgi = iyi(await eczaci.get(geri)).olusturulan;
  assert.deepEqual([bilgi.tip, bilgi.id, bilgi.kaldirilabilir, bilgi.neden], ['gider', g, true, null]);
  assert.equal(iyi(await eczaci.post(geri, {})).durum, 'bekliyor');
  assert.ok(db.prepare('SELECT 1 FROM giderler WHERE id = ?').get(g), 'gider durur');
  // Kayıt dururken aynı hareketten ikincisi açılmaz; eşleştirilebilir
  red(await olustur(h, { ...kira, onaylanan_benzerler: [`gider:${g}`] }), 409, 'kayit_var');
  iyi(await eczaci.post(`/api/banka/hareketler/${h}/eslestir`, { tip: 'gider', ref: String(g) }));
  red(await eczaci.post(geri, { kaydi_kaldir: true, kayit: 'gider:999999' }), 409);
  assert.equal(satir(h).durum, 'eslesti');
  const s = iyi(await eczaci.post(geri, { kaydi_kaldir: true, kayit: `gider:${g}` }));
  assert.deepEqual([s.durum, s.eslesme_notu, db.prepare('SELECT 1 FROM giderler WHERE id = ?').get(g)], ['bekliyor', null, undefined]);
  // İkinci pencere aynı geri almayı isterse yazmaz; hareketten yeniden kayıt açılabilir
  red(await eczaci.post(geri, { kaydi_kaldir: true, kayit: `gider:${g}` }), 409);
  iyi(await olustur(h, kira));
});

test('geri alma: ekranından girilmiş kayıtta ve faturaya bağlanan giderde kaldırma önerilmez', async () => {
  const tutar = yeniTutar();
  const elle = iyi(await admin.post('/api/giderler', { kategori: 'diger', tutar, tarih: gun }));
  const h = hareket(-tutar);
  iyi(await eczaci.post(`/api/banka/hareketler/${h}/eslestir`, { tip: 'gider', ref: String(elle.id) }));
  const geri = `/api/banka/hareketler/${h}/geri-al`;
  assert.deepEqual(iyi(await eczaci.get(geri)), { olusturulan: null });
  red(await eczaci.post(geri, { kaydi_kaldir: true, kayit: `gider:${elle.id}` }), 409);
  assert.ok(db.prepare('SELECT 1 FROM giderler WHERE id = ?').get(elle.id));
  const h2 = hareket();
  const g = iyi(await olustur(h2, kira)).kayit.id;
  const f = Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, fatura_no) VALUES (?, 'elle', 'DENEME-1')").run(sube).lastInsertRowid);
  db.prepare('UPDATE giderler SET kaynak_fatura_id = ? WHERE id = ?').run(f, g);
  assert.equal(iyi(await eczaci.get(`/api/banka/hareketler/${h2}/geri-al`)).olusturulan.kaldirilabilir, false);
  red(await eczaci.post(`/api/banka/hareketler/${h2}/geri-al`, { kaydi_kaldir: true, kayit: `gider:${g}` }), 409);
  assert.ok(db.prepare('SELECT 1 FROM giderler WHERE id = ?').get(g));
});

test('geri alma: tedarikçi ödemesini yalnız yönetici kaldırır; ters kayıt yazılır, borç açılır, yeniden oluşturulabilir', async () => {
  const t = await depo(9000);
  const h = hareket();
  const id = iyi(await olustur(h, { tur: 'tedarikci_odeme', tedarikci_id: t })).kayit.id;
  const geri = `/api/banka/hareketler/${h}/geri-al`;
  const istek = { kaydi_kaldir: true, kayit: `tedarikci_odeme:${id}` };
  assert.equal(iyi(await eczaci.get(geri)).olusturulan.kaldirilabilir, false);
  red(await eczaci.post(geri, istek), 403);
  assert.equal(satir(h).durum, 'eslesti');
  const nakit = await kasa();
  assert.equal(iyi(await admin.post(geri, istek)).durum, 'bekliyor');
  assert.deepEqual([(await cari(t)).bakiye, await kasa()], [9000, nakit]);
  assert.ok(db.prepare('SELECT 1 FROM tedarikci_hareketleri WHERE ters_odeme_id = ?').get(id), 'ters kayıt görünür');
  const yeni = iyi(await olustur(h, { tur: 'tedarikci_odeme', tedarikci_id: t })).kayit.id;
  assert.notEqual(yeni, id);
  // Ödeme cari ekranından geri alınırsa hareket bekleyene döner
  assert.equal((await admin.del(`/api/tedarikciler/hareketler/${yeni}`)).status, 204);
  assert.equal(satir(h).durum, 'bekliyor');
});

test('kilitli dönem: kayıt açılmaz ve kaldırılmaz, yalnız eşleşme çözülür', async () => {
  const [eski, t] = [yerelGun(-10), await depo(9000)];
  const [h, h2, h3] = [hareket(-yeniTutar(), 'Eski gider', eski), hareket(-yeniTutar(), 'Eski gider 2', eski), hareket(-yeniTutar(), 'Eski ödeme', eski)];
  const g = iyi(await olustur(h2, kira)).kayit.id;
  const o = iyi(await olustur(h3, { tur: 'tedarikci_odeme', tedarikci_id: t })).kayit.id;
  kilitAyarla(yerelGun(-5));
  try {
    assert.match(iyi(await eczaci.get(yol(h))).kilit, /kilitli/);
    const once = [giderler(), odemeler()];
    for (const govde of [kira, { tur: 'tedarikci_odeme', tedarikci_id: t }]) assert.equal(red(await olustur(h, govde), 409).donem_kilidi, yerelGun(-5));
    for (const [x, kayit] of [[h2, `gider:${g}`], [h3, `tedarikci_odeme:${o}`]]) {
      assert.equal(iyi(await admin.get(`/api/banka/hareketler/${x}/geri-al`)).olusturulan.kaldirilabilir, false);
      red(await admin.post(`/api/banka/hareketler/${x}/geri-al`, { kaydi_kaldir: true, kayit }), 409);
      assert.equal(satir(x).durum, 'eslesti');
    }
    assert.deepEqual([giderler(), odemeler(), satir(h).durum], [...once, 'bekliyor']);
    assert.equal(iyi(await admin.post(`/api/banka/hareketler/${h2}/geri-al`, {})).durum, 'bekliyor');
  } finally {
    kilitAyarla(null);
  }
});

test('şube ve rol: başka şubenin hareketi bulunamaz, benzer kaydı görünmez, kasiyer giremez', async () => {
  const tutar = yeniTutar();
  const h = hareket(-tutar);
  for (const r of [await kasiyer.get(yol(h)), await olustur(h, kira, kasiyer)]) assert.equal(r.status, 403);
  const diger = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Diğer şube')").run().lastInsertRowid);
  db.prepare("INSERT INTO giderler (sube_id, kategori, tutar, tarih) VALUES (?, 'kira', ?, ?)").run(diger, tutar, gun);
  assert.deepEqual(iyi(await eczaci.get(yol(h))).benzerler, []);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(diger);
  try {
    const once = giderler();
    red(await eczaci.get(yol(h)), 404);
    red(await olustur(h, kira), 404);
    assert.equal((await eczaci.get(`/api/banka/hareketler/${h}/geri-al`)).status, 404);
    assert.deepEqual([giderler(), satir(h).durum], [once, 'bekliyor']);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(sube);
  }
});

test('ikinci pencere ve kapatılmış hareket 409 alır, bir şey yazılmaz; aynı kimlik tek kayıttır', async () => {
  const h = hareket();
  const once = giderler();
  const iki = await Promise.all([olustur(h, kira), olustur(h, kira, admin)]);
  assert.deepEqual(iki.map((r) => r.status).sort(), [201, 409]);
  assert.equal(giderler(), once + 1);
  const h2 = hareket();
  iyi(await eczaci.post(`/api/banka/hareketler/${h2}/acikla`, { not: 'Masraf' }));
  red(await olustur(h2, kira), 409);
  const h3 = hareket();
  const kimlik = { 'Idempotency-Key': 'banka-kayit-1' };
  const [a, b] = [await olustur(h3, kira, eczaci, kimlik), await olustur(h3, kira, eczaci, kimlik)];
  assert.deepEqual([a.status, a.data, giderler()], [201, b.data, once + 2]);
});

test('eşleştirme yazılamazsa gider ve ödeme de yazılmaz', async () => {
  const t = await depo(9000);
  const h = hareket();
  const once = [giderler(), odemeler()];
  db.exec("CREATE TEMP TRIGGER deneme_hata BEFORE UPDATE ON main.banka_hareketleri BEGIN SELECT RAISE(ABORT, 'deneme hatasi'); END");
  try {
    for (const govde of [kira, { tur: 'tedarikci_odeme', tedarikci_id: t }]) assert.ok((await olustur(h, govde)).status >= 400);
  } finally {
    db.exec('DROP TRIGGER deneme_hata');
  }
  assert.equal(db.isTransaction, false);
  assert.deepEqual([giderler(), odemeler(), satir(h).durum], [...once, 'bekliyor']);
  iyi(await olustur(h, kira));
});

test('geçersiz girdi: tür, kategori ve tedarikçi seçilmeden kayıt açılmaz', async () => {
  const h = hareket();
  const once = [giderler(), odemeler()];
  for (const govde of [{}, { tur: 'maas' }, { tur: 'gider' }, { ...kira, kategori: 'yok' }, { ...kira, aciklama: 'x'.repeat(501) },
    { tur: 'tedarikci_odeme' }, { tur: 'tedarikci_odeme', tedarikci_id: 999999 }, { tur: 'tedarikci_odeme', tedarikci_id: '1' }]) red(await olustur(h, govde), 400);
  assert.deepEqual([giderler(), odemeler(), satir(h).durum], [...once, 'bekliyor']);
});

test('öneri: firma adı, aynı yazılı önceki seçim; belirsizse öneri yok', async () => {
  const liste = [{ id: 1, firma_adi: 'Örnek Çınar Ecza Deposu A.Ş.' }, { id: 2, firma_adi: 'Çınar Ecza Deposu' }, { id: 3, firma_adi: 'Ecza Deposu Ltd. Şti.' }];
  assert.equal(tedarikciAra('EFT ORNEK CINAR ECZA DEPOSU 1234', liste).id, 1);
  assert.equal(tedarikciAra('HAVALE çınar ecza', liste).id, 2);
  assert.equal(tedarikciAra('ECZA DEPOSU ODEME', liste), null);
  assert.equal(tedarikciAra('CINARLI MARKET', liste), null);
  assert.equal(tedarikciAra('EFT CINAR', [...liste, { id: 4, firma_adi: 'ÇINAR İlaç' }]), null);
  assert.equal(sabitYazi('Fiş 123 Güvenlik ŞTİ 05.12.2026'), sabitYazi('FİŞ 987 GÜVENLİK ŞTİ 05.01.2027'));

  assert.deepEqual([iyi(await eczaci.get(yol(hareket(-yeniTutar(), 'ZXQ belirsiz')))).tur, iyi(await eczaci.get(yol(hareket(-yeniTutar(), 'ZXQ belirsiz')))).gider], [null, null]);
  iyi(await olustur(hareket(-yeniTutar(), 'ZXQ GÜVENLİK 111'), { tur: 'gider', kategori: 'maas' }));
  const o = iyi(await eczaci.get(yol(hareket(-yeniTutar(), 'zxq güvenlik 222'))));
  assert.deepEqual([o.tur, o.gider.kategori, o.gider.kaynak], ['gider', 'maas', 'gecmis']);
  const t = await depo(90000, 'Zümrütova Ecza Deposu');
  const ad = iyi(await eczaci.get(yol(hareket(-yeniTutar(), 'EFT ZUMRUTOVA ECZA'))));
  assert.deepEqual([ad.tur, ad.tedarikci], ['tedarikci_odeme', { id: t, kaynak: 'ad' }]);
});

test('kategori önerisi Türkçe harfsiz banka yazısını tanır, benzeyen sözcüğe takılmaz', () => {
  const { giderOnerisi } = require('../server/routes/giderler');
  const oneri = (yazi) => giderOnerisi({ sube_id: 1, tedarikci_ad: yazi }, []).alt_kategori;
  for (const [yazi, beklenen] of [['KIRA ODEMESI', 'kira'], ['KİRA-OCAK', 'kira'], ['Dükkan kirası', 'kira'], ['ELEKTRIK FATURASI', 'elektrik'], ['DOGALGAZ', 'dogalgaz'],
    ['SURAT KARGO', 'kargo'], ['KIRAZ GIDA', 'diger'], ['GONDERILEN HAVALE', 'diger'], ['SUBAT ODEMESI', 'diger']]) {
    assert.equal(oneri(yazi), beklenen, yazi);
  }
});
