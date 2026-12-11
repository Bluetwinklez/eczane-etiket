const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const { aracAkisiOlustur } = require('../server/asistan/aracAkisi');

const admin = () => db.prepare("SELECT * FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
const onayla = (c, onayKimligi, ek) => c.post('/api/asistan/onayla', { onayKimligi, ...ek });
const sohbet = (c, onayBaglami) => c.post('/api/asistan', {
  pencere: true, mesajlar: [{ rol: 'kullanici', metin: 'Deneme isteği' }], onayBaglami
});
const tamam = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Onaylandı. Yapıldı.' }] };

async function sahteSunucu(t, runner) {
  app.locals.apiSinirlayici.sifirla();
  const onceki = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'deneme-anahtari';
  app.locals.asistanIstemcisi = { beta: { messages: { toolRunner: runner } } };
  const sunucu = await sunucuBaslat();
  t.after(async () => {
    delete app.locals.asistanIstemcisi;
    if (onceki === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = onceki;
    await sunucu.kapat();
  });
  return sunucu.base;
}

function urunEkle(ad = 'Deneme Urun 1') {
  return db.prepare('INSERT INTO ilaclar(ad, satis_fiyati, kritik_stok) VALUES (?, 45, 10)').run(ad).lastInsertRowid;
}

function faturaEkle() {
  return db.prepare(`INSERT INTO faturalar(sube_id, kaynak, fatura_no, tarih, vade_tarihi, durum)
    VALUES (?, 'elle', 'DENEME-ONAY', '2027-01-01', '2027-01-10', 'kontrol')`).run(admin().sube_id).lastInsertRowid;
}

test('sahte modelden gelen araç isteği yalnızca kart oluşturur, kimlik onayı saklanan girdiyi uygular', async (t) => {
  const id = faturaEkle();
  const oku = () => db.prepare('SELECT * FROM faturalar WHERE id = ?').get(id);
  const once = oku();
  const istemler = [];
  const base = await sahteSunucu(t, async ({ tools, system }) => {
    assert.match(system[0].text, /çağırmadan önce ne yapacağını bir cümleyle/);
    istemler.push(system[0].text);
    if (istemler.length > 1) return tamam;
    const arac = tools.find((arac) => arac.name === 'fatura_vade_degistir');
    assert.deepEqual(JSON.parse(await arac.run({ fatura_id: id, vade_tarihi: '2027-02-30' })), { durum: 'reddedildi' });
    const girdi = { fatura_id: id, vade_tarihi: '2027-01-15' };
    assert.deepEqual(JSON.parse(await arac.run(girdi)), { durum: 'onay bekliyor' });
    girdi.vade_tarihi = '2027-01-20';
    return tamam;
  });
  const c = await girisliIstemci(base, 'admin');
  const baska = await girisliIstemci(base, 'eczaci');
  const kayitSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM islem_kayitlari').get().n;
  const kayitlar = kayitSayisi();
  const cevap = await sohbet(c);
  assert.equal(cevap.status, 200);
  assert.deepEqual(oku(), once);
  assert.equal(kayitSayisi(), kayitlar);
  assert.match(cevap.data.yanit, /Onaylarsanız yapacağım/);
  assert.equal(cevap.data.onaylar.length, 1);
  const { onayKimligi, fark } = cevap.data.onaylar[0];
  assert.deepEqual(fark, [{ alan: 'Vade', once: '10.01.2027', sonra: '15.01.2027' }]);
  assert.equal((await onayla(baska, onayKimligi)).status, 404);
  assert.equal((await onayla(c, onayKimligi, { girdi: { vade_tarihi: '2029-01-01' } })).status, 400);
  assert.deepEqual(oku(), once);
  const cevaplar = await Promise.all([onayla(c, onayKimligi), onayla(c, onayKimligi)]);
  assert.deepEqual(cevaplar.map((r) => r.status).sort(), [200, 404]);
  assert.equal(oku().vade_tarihi, '2027-01-15');
  const log = db.prepare("SELECT kayit_id, detay FROM islem_kayitlari WHERE yol = '/api/asistan/onayla' AND detay IS NOT NULL ORDER BY id DESC LIMIT 1").get();
  assert.equal(Number(log.kayit_id), id);
  assert.deepEqual(JSON.parse(log.detay), { arac: 'fatura.vade-degistir', islem: 'asistan yaptı, admin onayladı' });
  assert.equal((await sohbet(baska, cevap.data.grupKimligi)).status, 200);
  assert.doesNotMatch(istemler[1], /Son onay kartının/);
  assert.equal((await sohbet(c, cevap.data.grupKimligi)).status, 200);
  assert.match(istemler[2], /"durum":"onaylandı","sonuc":"Fatura vadesini değiştir"/);
  assert.doesNotMatch(istemler[2], /DENEME-ONAY|15.01.2027/);
});

test('yazma çağrısı olmadan model metni onay veya veritabanı yazısı üretmez', async (t) => {
  const id = faturaEkle();
  const base = await sahteSunucu(t, () => tamam);
  const c = await girisliIstemci(base, 'admin');
  const cevap = await sohbet(c);
  assert.equal(cevap.status, 200);
  assert.equal(Object.hasOwn(cevap.data, 'onaylar'), false);
  assert.equal(db.prepare('SELECT vade_tarihi FROM faturalar WHERE id = ?').get(id).vade_tarihi, '2027-01-10');
});

test('eski kayıt sürümü, süresi dolmuş işlem ve kullanıcı başına 21. onay reddedilir', () => {
  let simdi = 0;
  const akis = aracAkisiOlustur({ saat: () => simdi });
  const b = { user: admin() };
  const ilac_id = urunEkle();
  const onizle = () => akis.calistir(b, 'urun.fiyat-degistir', { ilac_id, satis_fiyati: 60 });
  const id = onizle().onayKimligi;
  db.prepare("UPDATE ilaclar SET raf_konumu = 'Deneme Raf' WHERE id = ?").run(ilac_id);
  assert.throws(() => akis.onayla(b, id), { status: 409, message: 'Kayıt değişti, yeniden deneyin.' });
  assert.throws(() => akis.onayla(b, id), { status: 404 });
  const kalan = Array.from({ length: 20 }, onizle);
  assert.throws(onizle, { status: 409 });
  simdi += 300_000;
  assert.throws(() => akis.onayla(b, kalan[0].onayKimligi), { status: 404, message: 'Onayın süresi doldu.' });
  assert.ok(onizle().onayKimligi);
  assert.equal(db.prepare('SELECT satis_fiyati FROM ilaclar WHERE id = ?').get(ilac_id).satis_fiyati, 45);
});

test('kasiyer fiyat aracını görmez, çağırmaz ve rol değişince eski onay uygulanmaz', async (t) => {
  const ilac_id = urunEkle();
  const base = await sahteSunucu(t, ({ tools }) => {
    const adlar = tools.map(({ name }) => name);
    assert.ok(adlar.includes('gorev_ekle') && !adlar.includes('urun_fiyat_degistir'));
    assert.doesNotMatch(adlar.join(' '), /hasta|musteri|recete|veresiye|yedek/);
    return tamam;
  });
  const c = await girisliIstemci(base, 'kasiyer');
  const a = await girisliIstemci(base, 'admin');
  const veri = { ad: 'urun.fiyat-degistir', girdi: { ilac_id, satis_fiyati: 60 } };
  assert.equal((await sohbet(c)).status, 200);
  assert.equal((await c.post('/api/asistan/calistir', veri)).status, 403);
  for (const ad of ['hasta.ara', 'musteri.ara', 'recete.ara', 'veresiye.toplam']) {
    assert.equal((await a.post('/api/asistan/calistir', { ad, girdi: {} })).status, 404);
  }
  const { data } = await a.post('/api/asistan/calistir', veri);
  db.prepare("UPDATE kullanicilar SET rol = 'kasiyer' WHERE kullanici_adi = 'admin'").run();
  try {
    assert.equal((await onayla(a, data.onayKimligi)).status, 403);
  } finally {
    db.prepare("UPDATE kullanicilar SET rol = 'admin' WHERE kullanici_adi = 'admin'").run();
  }
  assert.equal(db.prepare('SELECT satis_fiyati FROM ilaclar WHERE id = ?').get(ilac_id).satis_fiyati, 45);
});

test('tek karttaki kalan işlemler birlikte uygulanır ve çıkarılan satır yazılmaz', async (t) => {
  const ilac_id = urunEkle();
  const base = await sahteSunucu(t, async ({ tools }) => {
    for (const [ad, girdi] of [
      ['urun_raf_degistir', { ilac_id, raf_konumu: 'A-3' }],
      ['urun_kritik_stok_degistir', { ilac_id, kritik_stok: 0 }],
      ['urun_fiyat_degistir', { ilac_id, satis_fiyati: 65 }]
    ]) {
      assert.deepEqual(JSON.parse(await tools.find(({ name }) => name === ad).run(girdi)), { durum: 'onay bekliyor' });
    }
    return tamam;
  });
  const c = await girisliIstemci(base, 'admin');
  const { data } = await sohbet(c);
  assert.equal(data.onaylar.length, 3);
  const { onayKimligi } = data.onaylar[2];
  assert.equal((await c.post('/api/asistan/vazgec', { onayKimligi })).status, 200);
  const cevap = await onayla(c, data.grupKimligi);
  assert.equal(cevap.status, 200);
  assert.equal(cevap.data.islemler.length, 2);
  assert.equal((await onayla(c, data.grupKimligi)).status, 404);
  assert.deepEqual({ ...db.prepare('SELECT raf_konumu, kritik_stok, satis_fiyati FROM ilaclar WHERE id = ?').get(ilac_id) },
    { raf_konumu: 'A-3', kritik_stok: 0, satis_fiyati: 45 });
});

test('sipariş oluşturma, kalem ekleme ve çıkarma yalnızca onayla işler', () => {
  const akis = aracAkisiOlustur();
  const baglam = { user: admin() };
  const a = urunEkle();
  const b = urunEkle('Deneme Urun 2');
  const tedarikci_id = db.prepare("INSERT INTO tedarikciler(firma_adi) VALUES ('Deneme Depo 1')").run().lastInsertRowid;
  const hazirla = (ad, girdi) => akis.calistir(baglam, ad, girdi);
  const uygula = ({ onayKimligi }) => akis.onayla(baglam, onayKimligi).sonuc;
  const olustur = hazirla('siparis.taslak-olustur', { tedarikci_id,
    kalemler: [{ ilac_id: a, istenen_adet: 1 }, { ilac_id: b, istenen_adet: 2 }] });
  assert.equal(db.prepare('SELECT id FROM siparisler WHERE tedarikci_id = ?').get(tedarikci_id), undefined);
  const { id: siparis_id } = uygula(olustur);
  const oku = () => db.prepare('SELECT istenen_adet FROM siparis_kalemleri WHERE siparis_id = ? ORDER BY id').all(siparis_id).map((r) => r.istenen_adet);
  const ekle = hazirla('siparis.urun-ekle', { siparis_id, ilac_id: a, istenen_adet: 3 });
  assert.deepEqual(oku(), [1, 2]);
  uygula(ekle);
  const cikar = hazirla('siparis.kalem-cikar', { siparis_id, ilac_id: b });
  assert.deepEqual(oku(), [4, 2]);
  uygula(cikar);
  assert.deepEqual(oku(), [4]);
  assert.throws(() => hazirla('siparis.kalem-cikar', { siparis_id, ilac_id: a }), { status: 400 });
});

test('fatura belge tipi ve not düzenlemesi ile durum onayı mevcut fatura kurallarını kullanır', () => {
  const akis = aracAkisiOlustur();
  const baglam = { user: admin() };
  const fatura_id = faturaEkle();
  const ilac_id = urunEkle();
  db.prepare("UPDATE faturalar SET fatura_no = 'DENEME-KONTROL', toplam = 20, notlar = 'Deneme ilk not' WHERE id = ?").run(fatura_id);
  const hazirla = (ad, girdi = {}) => akis.calistir(baglam, 'fatura.' + ad, { fatura_id, ...girdi });
  const uygula = ({ onayKimligi }) => akis.onayla(baglam, onayKimligi);
  const oku = () => db.prepare('SELECT belge_tipi, notlar, durum, onay_kontrol FROM faturalar WHERE id = ?').get(fatura_id);

  assert.throws(() => hazirla('onaylandi-yap'), { status: 409 });
  assert.throws(() => hazirla('onaylandi-yap', { kontrol_onay: ['toplam'] }), { status: 400 });
  const tip = hazirla('belge-tipi-degistir', { belge_tipi: 'fiyat_farki' });
  assert.deepEqual(tip.fark[0], { alan: 'Belge tipi', once: 'Alış', sonra: 'Fiyat farkı' });
  assert.equal(oku().belge_tipi, 'alis');
  uygula(tip);
  const not = hazirla('not-ekle', { notlar: 'Deneme ek not' });
  assert.equal(not.fark[0].sonra, 'Deneme ilk not\nDeneme ek not');
  uygula(not);
  assert.equal(oku().notlar, 'Deneme ilk not\nDeneme ek not');
  db.prepare(`INSERT INTO fatura_kalemleri(fatura_id, sira, urun_adi, ilac_id, miktar, kdv_orani, kdv_tutari, tutar)
    VALUES (?, 1, 'Deneme Urun 1', ?, 1, 0, 0, 20)`).run(fatura_id, ilac_id);
  const onay = hazirla('onaylandi-yap');
  assert.deepEqual(onay.fark[0], { alan: 'Durum', once: 'Kontrol gerekli', sonra: 'Onaylandı' });
  assert.equal(oku().onay_kontrol, null);
  uygula(onay);
  assert.equal(oku().durum, 'onaylandi');
  assert.deepEqual(JSON.parse(oku().onay_kontrol).isaretlenen, []);
});

test('görev aracında hasta bilgisi reddedilir, kasiyerin eczane içi görevi onayla eklenir', () => {
  const akis = aracAkisiOlustur();
  const user = db.prepare("SELECT * FROM kullanicilar WHERE rol = 'kasiyer' LIMIT 1").get();
  db.prepare("INSERT INTO musteriler(ad_soyad) VALUES ('Deneme Kişi')").run();
  const hazirla = (girdi) => akis.calistir({ user }, 'gorev.ekle', girdi);
  assert.throws(() => hazirla({ baslik: 'Deneme Kişi ile görüş' }), { status: 400 });
  assert.throws(() => hazirla({ baslik: 'Hastanın reçetesini hazırla' }), { status: 400 });
  assert.throws(() => hazirla({ baslik: 'Deneme Görev', hasta_id: 1 }), { status: 400 });
  const gorev = hazirla({ baslik: 'Deneme Görev 1', aciklama: 'Deneme raflarını düzenle' });
  const oku = () => db.prepare("SELECT * FROM gorevler WHERE baslik = 'Deneme Görev 1'").get();
  assert.equal(oku(), undefined);
  akis.onayla({ user }, gorev.onayKimligi);
  assert.equal(oku().olusturan_kullanici_id, user.id);
  assert.equal(oku().aciklama, 'Deneme raflarını düzenle');
});
