const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync, mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { runInNewContext } = require('node:vm');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db, ayarOku, ayarYaz, hashPassword } = require('../server/db');
const { kaydiOlustur, etiketKuyrugu } = require('../server/asistan/aracKaydi');
const { aracAkisiOlustur } = require('../server/asistan/aracAkisi');
const { yerelGun } = require('../server/zaman');

function kullanici(rol) {
  return db.prepare('SELECT id, rol, sube_id, yetki_surumu FROM kullanicilar WHERE rol = ? ORDER BY id LIMIT 1').get(rol);
}

test('sistem sağlığı aracı ölçüm rotasıyla aynı sürümü ve veritabanı boyutunu verir', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const olcum = await admin.get('/api/sistem/olcum');
  const arac = await admin.post('/api/asistan/calistir', { ad: 'sistem.saglik', girdi: {} });
  assert.equal(olcum.status, 200);
  assert.equal(arac.status, 200);
  const { sonuc } = arac.data;
  assert.equal(sonuc.surum, olcum.data.surum);
  assert.equal(sonuc.veritabani_boyutu_bayt, olcum.data.veritabaniBoyutu);
  assert.ok(Number.isInteger(sonuc.calisma_suresi_sn) && sonuc.calisma_suresi_sn >= 0);
});

test('palet araçları Türkçe aranır ve mevcut role göre süzülür', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  const { status, data } = await kasiyer.get('/api/asistan/araclar?q=ilac');
  assert.equal(status, 200);
  assert.ok(data.araclar.some((a) => a.ad === 'sayfa.ilaclar' && a.baslik === 'Stok ve Miat'));
  assert.ok(data.araclar.some((a) => a.ad === 'stok.ara'));
  assert.ok((await kasiyer.get('/api/asistan/araclar?q=stok')).data.araclar.some((a) => a.ad === 'stok.kritik'));
  assert.equal((await kasiyer.get('/api/asistan/araclar')).data.araclar.some((a) => a.ad === 'gider.ekle' || a.ad === 'sayfa.sistem'), false);
  assert.equal((await kasiyer.post('/api/asistan/calistir', { ad: 'gider.ekle', girdi: {} })).status, 403);
});

test('gider ancak aynı kullanıcı onayladığında yazılır ve işlem kaydına girer', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const say = () => db.prepare('SELECT COUNT(*) AS adet FROM giderler').get().adet;
  const once = say();
  const { sonId } = db.prepare('SELECT MAX(id) AS sonId FROM islem_kayitlari').get();
  const ad = 'gider.ekle';
  for (const girdi of [{ kategori: 'kira', tutar: '12' }, { kategori: 'kira', tutar: 12, sube_id: 1 }, []]) {
    assert.equal((await admin.post('/api/asistan/calistir', { ad, girdi })).status, 400);
  }
  const { status, data } = await admin.post('/api/asistan/calistir', { ad, girdi: { kategori: 'kira', tutar: 12 } });
  assert.equal(status, 200);
  assert.equal(data.onayGerekli, true);
  assert.equal(data.once, null);
  assert.equal(data.sonra.tutar, 12);
  assert.equal(say(), once);
  const girdi = { onayKimligi: data.onayKimligi };
  assert.equal((await eczaci.onay('/api/asistan/onayla', girdi)).status, 404);
  assert.equal(say(), once);
  const paralel = await Promise.all([admin.onay('/api/asistan/onayla', girdi), admin.onay('/api/asistan/onayla', girdi)]);
  assert.deepEqual(paralel.map((r) => r.status).sort(), [200, 404]);
  assert.equal(say(), once + 1);
  const kayitlar = db.prepare(`
    SELECT yol, durum_kodu, detay FROM islem_kayitlari
    WHERE id > ? AND yol IN ('/api/asistan/calistir', '/api/asistan/onayla')
  `).all(sonId);
  const onaylananlar = kayitlar.filter((kayit) => kayit.yol === '/api/asistan/onayla' && kayit.detay);
  assert.equal(onaylananlar.length, 1);
  const detay = JSON.parse(onaylananlar[0].detay);
  assert.equal(detay.arac, ad);
  assert.equal(detay.islem, 'asistan yaptı, admin onayladı');
  assert.ok(detay.fark.some((f) => f.alan === 'Tutar' && /12/.test(f.sonra)), JSON.stringify(detay));
  assert.deepEqual(Object.keys(detay).sort(), ['arac', 'fark', 'hedef', 'islem']);
  const digerleri = kayitlar.filter((kayit) => !onaylananlar.includes(kayit));
  assert.equal(digerleri.length, 7);
  assert.ok(digerleri.every((kayit) => kayit.detay === null));
});

test('engelli hasta aracı listelenmez, çalıştırılmaz ve sonradan onaylanmaz', () => {
  let calisti = false;
  const kayitli = {
    ad: 'deneme.engelli', baslik: 'Deneme', aciklama: '',
    hastaVerisi: false, roller: ['admin'], tur: 'yazma',
    girdi: { type: 'object', properties: {}, required: [], additionalProperties: false },
    onizle: () => ({ once: null, sonra: 1 }),
    calistir: () => { calisti = true; }
  };
  const akis = aracAkisiOlustur({ kayit: kaydiOlustur([kayitli]) });
  const baglam = { user: { id: 1, rol: 'admin', sube_id: 1 }, alan: '' };
  const { onayKimligi } = akis.calistir(baglam, kayitli.ad, {});
  kayitli.hastaVerisi = true;
  assert.deepEqual(akis.listele(baglam.user), []);
  assert.throws(() => akis.calistir(baglam, kayitli.ad, {}), { status: 403 });
  assert.throws(() => akis.onayla(baglam, onayKimligi), { status: 403 });
  assert.equal(calisti, false);
});

test('onay 5 dakika geçerli, girdiye ve şubeye bağlı, rol değişiminde reddedilir', () => {
  let zaman = 0;
  const akis = aracAkisiOlustur({ saat: () => zaman });
  const user = kullanici('admin');
  const baglam = { user, alan: 'deneme' };
  const girdi = { kategori: 'diger', tutar: 15, tarih: yerelGun(), aciklama: 'Bağlı girdi' };
  const onizle = () => akis.calistir(baglam, 'gider.ekle', girdi).onayKimligi;
  const kimlik = onizle();
  const suresiDolacak = onizle();
  girdi.tutar = 97;
  assert.throws(() => akis.onayla({ user, alan: 'baska' }, kimlik), { status: 404 });
  assert.throws(() => akis.onayla({ ...baglam, user: { ...user, sube_id: user.sube_id + 1 } }, kimlik), { status: 404 });
  assert.throws(() => akis.onayla({ ...baglam, user: { ...user, rol: 'kasiyer' } }, kimlik), { status: 403 });
  zaman = 299_999;
  assert.equal(akis.onayla(baglam, kimlik).sonuc.tutar, 15);
  zaman++;
  assert.throws(() => akis.onayla(baglam, suresiDolacak), { status: 404 });
  const yazilan = db.prepare("SELECT tutar FROM giderler WHERE aciklama = 'Bağlı girdi'").all();
  assert.deepEqual(yazilan.map((s) => s.tutar), [15]);
});

test('dakikada 30 sınırı kullanıcıya özeldir ve kayan pencereyle uygulanır', () => {
  let zaman = 45_000;
  const akis = aracAkisiOlustur({ saat: () => zaman });
  const baglam = { user: kullanici('admin'), alan: '' };
  for (let i = 0; i < 30; i++) assert.equal(akis.sinirla(baglam), 0);
  assert.equal(akis.sinirla(baglam), 60);
  zaman += 15_000;
  assert.equal(akis.sinirla(baglam), 45);
  assert.equal(akis.sinirla({ ...baglam, user: kullanici('eczaci') }), 0);
  zaman += 45_000;
  assert.equal(akis.sinirla(baglam), 0);
});

test('HTTP kotası üç uçta ortak, kullanıcıya özel ve Retry-After döndürür', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const sifre = 'YerelTest123';
  const { hash, salt } = hashPassword(sifre);
  db.prepare(`INSERT INTO kullanicilar(kullanici_adi, sifre_hash, sifre_salt, ad_soyad, rol, sube_id, sifre_degistirilmeli)
    VALUES ('sinirtest', ?, ?, 'Kota test kullanıcısı', 'kasiyer', ?, 0)`).run(hash, salt, kullanici('kasiyer').sube_id);
  const kasiyer = istemci(sunucu.base);
  assert.equal((await kasiyer.girisYap('sinirtest', sifre)).status, 200);
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  for (let i = 0; i < 30; i++) {
    assert.equal((await kasiyer.get('/api/asistan/araclar')).status, 200);
  }
  const sinir = await kasiyer.post('/api/asistan/calistir', { ad: 'stok.kritik', girdi: {} });
  assert.equal(sinir.status, 429);
  assert.ok(Number(sinir.headers.get('retry-after')) > 0);
  assert.equal((await kasiyer.post('/api/asistan/onayla', {})).status, 429);
  assert.equal((await eczaci.get('/api/asistan/araclar')).status, 200);
});

test('yazan uçlar yabancı kaynak ve JSON olmayan istekleri kabul etmez', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const url = sunucu.base + '/api/asistan/calistir';
  const body = JSON.stringify({ ad: 'gider.ekle', girdi: { kategori: 'vergi', tutar: 12 } });
  const istek = (headers) => fetch(url, { method: 'POST', headers: { Cookie: admin.cerez(), ...headers }, body });
  assert.equal((await istek({ 'Content-Type': 'application/json', Origin: 'https://ornek.invalid' })).status, 403);
  assert.equal((await istek({ 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-site' })).status, 403);
  assert.equal((await istek({ 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await istek({ 'Content-Type': 'application/json', Origin: sunucu.base })).status, 200);
});

test('her menü sayfasının aracı, etiketi ve rol görünürlüğü menüyle aynı', () => {
  const js = readFileSync(join(__dirname, '../public/js/app.js'), 'utf8');
  const nav = runInNewContext(js.slice(0, js.indexOf('const TITLES')) + '\nNAV;', { WebDil: { t: (v) => v } });
  const akis = aracAkisiOlustur();
  // Okuma araçları aynıdır; yazma araçları program sahibinin isteğiyle 13'ten 43'e çıktı.
  const turler = Object.groupBy(kaydiOlustur().listele(kullanici('admin')), (a) => a.tur);
  assert.equal(turler.okuma.length, 16);
  assert.equal(turler.yazma.length, 43);
  for (const rol of ['admin', 'eczaci', 'kasiyer']) {
    const user = kullanici(rol);
    const beklenen = Array.from(nav).filter((n) => !n.roles || n.roles.includes(rol));
    const sayfalar = akis.listele(user).filter((a) => a.tur === 'gezinme');
    assert.deepEqual(sayfalar.map((a) => [a.ad, a.baslik]), beklenen.map((n) => ['sayfa.' + n.key, n.label]));
    for (const { ad } of sayfalar) assert.deepEqual(akis.calistir({ user }, ad, {}).sonuc, { sayfa: ad.slice(6) });
  }
});

test('okuma araçları örnek şube verisinden sonuç üretir ve yalnızca izinli alanları döndürür', (t) => {
  const user = kullanici('admin');
  const sube = user.sube_id;
  const digerSube = db.prepare("INSERT INTO subeler(ad) VALUES ('Palet test şubesi')").run().lastInsertRowid;
  const urunAd = 'Palet Örnek İlaç';
  const ilac = db.prepare('INSERT INTO ilaclar(ad, satis_fiyati, alis_fiyati) VALUES (?, 45, 12)').run(urunAd).lastInsertRowid;
  const stok = db.prepare('INSERT INTO ilac_stok(ilac_id, sube_id, stok) VALUES (?, ?, ?)');
  stok.run(ilac, sube, 3);
  stok.run(ilac, digerSube, 97);
  db.prepare('INSERT INTO fiyat_gecmisi(ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, 40, 45)').run(ilac);
  const parti = db.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, ?, ?, ?, 2, 2)');
  parti.run(ilac, sube, 'YAKIN', yerelGun(2));
  parti.run(ilac, sube, 'GECMIS', yerelGun(-1));
  parti.run(ilac, digerSube, 'BASKA', yerelGun(2));
  const tedarikci = db.prepare("INSERT INTO tedarikciler(firma_adi, telefon) VALUES ('Palet Deposu', 'Özel Alan')").run().lastInsertRowid;
  const taslak = db.prepare('INSERT INTO siparisler(tedarikci_id, sube_id, notlar) VALUES (?, ?, ?)').run(tedarikci, sube, 'Özel Alan').lastInsertRowid;
  db.prepare("INSERT INTO siparisler(tedarikci_id, sube_id, durum) VALUES (?, ?, 'iptal')").run(tedarikci, sube);
  const fatura = db.prepare("INSERT INTO faturalar(sube_id, kaynak, fatura_no, toplam, notlar) VALUES (?, 'elle', ?, 192, 'Özel Alan')");
  const faturaId = fatura.run(sube, 'PALET-001').lastInsertRowid;
  fatura.run(digerSube, 'PALET-002');
  const musteri = db.prepare("INSERT INTO musteriler(ad_soyad) VALUES ('Sentetik Kişi Bilgisi')").run().lastInsertRowid;
  const satis = db.prepare('INSERT INTO satislar(sube_id, musteri_id, toplam_tutar, tarih) VALUES (?, ?, ?, ?)');
  const satisId = satis.run(sube, null, 450, yerelGun() + ' 08:00:00').lastInsertRowid;
  satis.run(sube, musteri, 900, yerelGun(-1) + ' 08:00:00');
  db.prepare("INSERT INTO satislar(sube_id, odeme_tipi, toplam_tutar, tarih) VALUES (?, 'veresiye', 987654, ?)").run(sube, yerelGun() + ' 08:00:00');
  db.prepare('INSERT INTO satis_kalemleri(satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, ?, 10, 45, 12, 450)').run(satisId, ilac, urunAd);
  const kuyrukAkisi = aracAkisiOlustur();
  const oku = (ad, girdi = {}, rol = 'admin') => kuyrukAkisi.calistir({ user: { ...user, rol } }, ad, girdi).sonuc;
  const dizin = mkdtempSync(join(tmpdir(), 'eczam-palet-test-'));
  const oncekiDizin = process.env.ECZANEM_YEDEK_DIZINI;
  process.env.ECZANEM_YEDEK_DIZINI = dizin;
  t.after(() => {
    if (oncekiDizin === undefined) delete process.env.ECZANEM_YEDEK_DIZINI;
    else process.env.ECZANEM_YEDEK_DIZINI = oncekiDizin;
    rmSync(dizin, { recursive: true, force: true });
  });
  writeFileSync(join(dizin, 'eczanem-otomatik-2026-12-11-100000.eczam'), 'Geçici deneme');
  ayarYaz('son_yedek_dogrulama', JSON.stringify({ zaman: '2026-12-11T10:00:00.000Z', basarili: true, dosya: 'gizli/yol' }));
  t.after(() => ayarYaz('son_yedek_dogrulama', 'null'));

  assert.equal(oku('stok.ara', { sorgu: 'PALET ÖRNEK' }, 'kasiyer')[0].id, ilac);
  const sonuc = oku('stok.urun', { ilac_id: ilac }, 'kasiyer');
  assert.equal(sonuc.stok, 3);
  assert.equal(sonuc.alis_fiyati, undefined);
  assert.deepEqual(oku('stok.fiyat', { ilac_id: ilac }), { ad: urunAd, satis_fiyati: 45 });
  assert.ok(oku('stok.kritik').every((u) => u.stok <= u.kritik_stok));
  assert.deepEqual(oku('stok.miad').filter((p) => p.ilac_id === ilac).map((p) => p.parti_no), ['YAKIN']);
  assert.ok(oku('stok.ozet').skt_yaklasan >= 2);
  assert.ok(oku('stok.fiyat-degisen').some((u) => u.id === ilac));
  const bugun = oku('satis.bugun', {}, 'kasiyer');
  assert.equal(bugun.tarih, yerelGun());
  assert.ok(bugun.ciro >= 450);
  assert.ok(bugun.ciro < 987654);
  assert.ok(bugun.odeme_dagilimi.every((o) => o.odeme_tipi !== 'veresiye'));
  assert.equal(bugun.tahmini_kar, undefined);
  assert.doesNotMatch(JSON.stringify(bugun), /musteri|Sentetik/);
  assert.ok(oku('satis.en-cok', { gun: 1 }).some((s) => s.ad === urunAd && s.adet === 10));
  assert.deepEqual(oku('tedarikci.ara', { sorgu: 'Palet Deposu' }), [{ id: tedarikci, firma_adi: 'Palet Deposu' }]);
  assert.ok(oku('siparis.acik').some((s) => s.id === taslak));
  assert.ok(oku('siparis.acik').every((s) => s.durum !== 'iptal' && !Object.hasOwn(s, 'notlar')));
  assert.ok(oku('siparis.taslaklar').some((s) => s.id === taslak && s.durum === 'beklemede'));
  assert.deepEqual(oku('fatura.ara', { sorgu: 'PALET-' }).map((f) => f.id), [faturaId]);
  assert.throws(() => oku('veresiye.toplam'), { status: 404 });
  assert.equal(oku('yedek.durum').yedek_sayisi, 1);
  assert.deepEqual(oku('yedek.dogrulama'), { zaman: '2026-12-11T10:00:00.000Z', basarili: true });
  assert.ok(oku('sistem.saglik').veritabani_boyutu_bayt > 0);
});

test('sipariş taslağına ürün ekleme önizlenir, şubeye uyar ve eskimiş onayı uygulamaz', () => {
  const user = kullanici('admin');
  const baglam = { user, alan: '' };
  const akis = aracAkisiOlustur();
  const ilac_id = db.prepare('SELECT id FROM ilaclar LIMIT 1').get().id;
  const tedarikci = db.prepare('SELECT id FROM tedarikciler LIMIT 1').get().id;
  const siparis_id = db.prepare('INSERT INTO siparisler(tedarikci_id, sube_id) VALUES (?, ?)').run(tedarikci, user.sube_id).lastInsertRowid;
  const girdi = { siparis_id, ilac_id, istenen_adet: 4 };
  const onizle = () => akis.calistir(baglam, 'siparis.urun-ekle', girdi);
  const satir = () => db.prepare('SELECT istenen_adet FROM siparis_kalemleri WHERE siparis_id = ? AND ilac_id = ?').get(siparis_id, ilac_id);
  const ilk = onizle();
  const eski = onizle();
  assert.equal(ilk.once.adet, 0);
  assert.equal(ilk.sonra.adet, 4);
  assert.equal(satir(), undefined);
  assert.throws(() => akis.calistir({ user: { ...user, sube_id: user.sube_id + 1 } }, 'siparis.urun-ekle', girdi), { status: 404 });
  akis.onayla(baglam, ilk.onayKimligi);
  assert.equal(satir().istenen_adet, 4);
  assert.throws(() => akis.onayla(baglam, eski.onayKimligi), { status: 409 });
  assert.throws(() => akis.onayla(baglam, eski.onayKimligi), { status: 404 });
  const yeni = onizle();
  assert.equal(yeni.once.adet, 4);
  assert.equal(yeni.sonra.adet, 8);
  akis.onayla(baglam, yeni.onayKimligi);
  assert.equal(satir().istenen_adet, 8);
  db.prepare(`INSERT INTO siparis_kalemleri(siparis_id, ilac_id, ilac_adi, istenen_adet)
    VALUES (?, ?, 'Eski satır', 7)`).run(siparis_id, ilac_id);
  const eskiVeri = onizle();
  assert.equal(eskiVeri.once.adet, 15);
  assert.equal(eskiVeri.sonra.adet, 19);
  akis.onayla(baglam, eskiVeri.onayKimligi);
  assert.equal(db.prepare('SELECT SUM(istenen_adet) AS n FROM siparis_kalemleri WHERE siparis_id = ?').get(siparis_id).n, 19);
});

test('etiket kuyruğu ancak onayla değişir ve diğer kullanıcıya görünmez', () => {
  const user = kullanici('admin');
  const baglam = { user, alan: '' };
  const akis = aracAkisiOlustur();
  const ilac_id = db.prepare('SELECT id FROM ilaclar LIMIT 1').get().id;
  const girdi = { ilac_id, adet: 2 };
  const o = akis.calistir(baglam, 'etiket.kuyruga-ekle', girdi);
  assert.equal(o.once.adet, 0);
  assert.equal(o.sonra.adet, 2);
  assert.deepEqual(etiketKuyrugu(user), {});
  akis.onayla(baglam, o.onayKimligi);
  assert.deepEqual(etiketKuyrugu(user), { [ilac_id]: 2 });
  assert.deepEqual(etiketKuyrugu(kullanici('eczaci')), {});
  assert.throws(() => akis.calistir(baglam, 'etiket.kuyruga-ekle', { ...girdi, adet: 99 }), { status: 409 });
});

test('gideri önizlemeden sonra dönem kilitlenirse onay kayda dönüşmez', (t) => {
  const akis = aracAkisiOlustur();
  const baglam = { user: kullanici('admin'), alan: '' };
  const tarih = yerelGun(-1);
  const kilit = ayarOku('donem_kilidi');
  t.after(() => ayarYaz('donem_kilidi', kilit ?? ''));
  const say = () => db.prepare("SELECT COUNT(*) AS n FROM giderler WHERE aciklama = 'Kilit denemesi'").get().n;
  const once = say();
  const girdi = { kategori: 'vergi', tutar: 12, tarih, aciklama: 'Kilit denemesi' };
  const o = akis.calistir(baglam, 'gider.ekle', girdi);
  ayarYaz('donem_kilidi', tarih);
  assert.throws(() => akis.onayla(baglam, o.onayKimligi), { status: 409 });
  assert.throws(() => akis.calistir(baglam, 'gider.ekle', girdi), { status: 409 });
  assert.equal(say(), once);
});


