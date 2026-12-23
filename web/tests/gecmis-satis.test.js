// Eski programdan alınan satış geçmişi: yalnız görüntülenir, hiçbir hesaba girmez.
require('./ozelGecici');
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { ortamKur, csv } = require('./gecmisSatisOrtam');
const { yerelGun } = require('../server/zaman');

const VT = '/api/veri-tasima';
const TC = '10000000146'; // sağlaması tutan, kimseye ait olmayan örnek numara
let o, admin, eczaci, kasiyer;
before(async () => {
  o = await ortamKur();
  admin = o.admin;
  eczaci = await o.girisli('eczaci');
  kasiyer = await o.girisli('kasiyer');
});
beforeEach(async () => {
  o.app.locals.apiSinirlayici.sifirla();
  o.vt.exec("DELETE FROM gecmis_satis_aktarimlari; DELETE FROM veri_aktarimlari");
});
after(() => o.kapat());

const iyi = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.data)}`); return r.data; };
let no = 0;
const dosyaAdi = () => `satis-${++no}.csv`;
const PAROL = '8699504010012';

test('satış geçmişi stok, kasa, cari, ciro, KDV, SGK, kontrollü ilaç, e-Arşiv ve kâr rakamlarının hiçbirini değiştirmez', async () => {
  const bugun = yerelGun();
  // Karşılaştırılacak rakamlar boş olmasın: gerçek satış, veresiye satış ve gider
  iyi(await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }] }));
  iyi(await admin.post('/api/satislar', { kalemler: [{ ilac_id: 2, adet: 1 }], odeme_tipi: 'veresiye', musteri_id: 1 }));
  const aralik = 'bas=2019-01-01&bit=' + bugun + '&baslangic=2019-01-01&bitis=' + bugun;
  const yollar = [
    ...['satis', 'satis-ozeti', 'en-cok-satan', 'kar-zarar', 'recete-sgk', 'kontrollu-ilac', 'recete-defteri', 'stok-degeri', 'urun-kar', 'depo-kar', 'abc', 'olu-stok', 'personel-performans', 'yogunluk', 'stok-yaslandirma'].map((x) => `/api/raporlar/${x}?${aralik}`),
    `/api/raporlar/envanter?tarih=${bugun}`, '/api/kasa-kapanislari/ozet', '/api/kasa-kapanislari/hareketler', '/api/kasa-kapanislari/x-raporu', '/api/gun-sonu/onizleme', '/api/sgk-alacak/ozet',
    '/api/musteriler/1', '/api/musteriler/1/satislar', '/api/ilaclar/1/analiz', '/api/siparisler/oneriler', '/api/stok-analizi', '/api/veresiye'
  ];
  const zamansiz = (v) => JSON.parse(JSON.stringify(v, (k, x) => (/^(?:zaman|olusturma|uretim|saat|sure|ms|hesaplama).*/i.test(k) ? undefined : x)));
  // Aktarımın kendi kaydı dışındaki bütün tablolar satır satır aynı kalmalı
  const disinda = /^(?:gecmis_satis|veri_aktarim|sqlite_|oturumlar|islem_kayitlari|ayarlar|hata_kayitlari)/;
  const tabloOzetleri = () => Object.fromEntries(o.vt.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map((t) => t.name).filter((t) => !disinda.test(t)).map((t) => {
    const h = createHash('sha256');
    for (const s of o.vt.prepare(`SELECT * FROM "${t}"`).iterate()) h.update(JSON.stringify(s, (_, x) => (typeof x === 'bigint' ? String(x) : x)));
    return [t, h.digest('hex')];
  }));
  const oku = async () => {
    const r = {};
    for (const y of yollar) {
      const c = await admin.get(y);
      r[y] = [c.status, zamansiz(c.data)];
    }
    return r;
  };
  await oku(); // tembel kurulan ilk kayıtlar oluşsun
  const once = { rakam: await oku(), tablo: tabloOzetleri() };
  assert.ok(Object.values(once.rakam).every(([s]) => s === 200), JSON.stringify(Object.entries(once.rakam).filter(([, [s]]) => s !== 200).map(([y, [s]]) => [y, s])));

  const v = await o.yukle(dosyaAdi(), csv([
    `${bugun.split('-').reverse().join('.')};A1;${PAROL};Parol;7;700,00;Nakit;Ahmet Yılmaz;05551112233`,
    '05.03.2020;A2;8699504010029;Aspirin;3;90,00;Veresiye;Ahmet Yılmaz;05551112233',
    '06.03.2020;A2;;Eski Ürün;-1;-30,00;Kredi Kartı;;'
  ]));
  const r = await o.aktar(o.islem(v));
  assert.equal(r.durum, 'tamamlandi');
  assert.equal(r.sonuclar[0].eklendi, 3);
  assert.equal(o.satirlar().length, 3);
  assert.deepEqual(tabloOzetleri(), once.tablo);
  assert.deepEqual(await oku(), once.rakam);
});

test('hiçbir satış, rapor ya da stok kodu geçmiş satış tablosunu okumaz', () => {
  const izinli = new Set(['db.js', 'yedek.js', 'gecmisSatis.js', 'veriTasima.js', 'kvkk.js', 'ornekKaldir.js']);
  const kok = path.join(__dirname, '..', 'server');
  const bakan = fs.readdirSync(kok, { recursive: true }).filter((f) => f.endsWith('.js') && !izinli.has(path.basename(f)) && /gecmis_satis(?:lar|_aktarimlari)\b/.test(fs.readFileSync(path.join(kok, f), 'utf8')));
  // Yolun kendisi (routes/veriTasima.js) aynı adı taşıdığı için izinli listesinden geçer; tablo adı kullanmaz
  assert.ok(!/gecmis_satis(?:lar|_aktarimlari)\b/.test(fs.readFileSync(path.join(kok, 'routes', 'veriTasima.js'), 'utf8')));
  assert.deepEqual(bakan, []);
});

test('sayı ve tarih mevcut aktarımla aynı okunur; okunamayan satır nedeniyle bildirilir, yazılmaz', async () => {
  const yarin = yerelGun(1).split('-').reverse().join('.');
  const v = await o.yukle(dosyaAdi(), csv([
    `05.03.2020;1;${PAROL};Parol;1;1.234,50;Nakit;;`,
    `2020-03-06 14:05:00;2;${PAROL};Parol;2;10,25;;;`,
    `43900;3;${PAROL};Parol;1;₺5,00;;;`,
    `31.02.2020;4;${PAROL};Parol;1;5,00;;;`,
    `${yarin};5;${PAROL};Parol;1;5,00;;;`,
    `;6;${PAROL};Parol;1;5,00;;;`,
    `07.03.2020;7;${PAROL};Parol;1,5;5,00;;;`,
    `07.03.2020;8;${PAROL};Parol;1;bedava;;;`,
    `07.03.2020;9;${PAROL};Parol;-1;5,00;;;`,
    '07.03.2020;10;;;1;5,00;;;',
    '07.03.2020;11;8,69950E+12;Bozuk Barkodlu;1;5,00;;;',
    `07.03.2020;12;${PAROL};Parol;1;;;;`
  ]));
  assert.equal(v.tablolar[0].gecmis_onerisi, true);
  assert.notEqual(v.otomatik[0]?.tur, 'gecmis_satis', 'tür kendiliğinden seçilmez');
  const deneme = iyi(await admin.post(VT + '/kuru-calistir', o.islem(v)));
  assert.equal(o.satirlar().length, 0, 'deneme hiçbir şey yazmaz');
  assert.equal(o.vt.prepare('SELECT COUNT(*) AS n FROM veri_aktarimlari').get().n, 0);
  const { sonuclar: [s] } = await o.aktar(o.islem(v));
  assert.deepEqual([deneme.tablolar[0].eklendi, deneme.tablolar[0].hatali], [s.eklendi, s.hatali]);
  assert.deepEqual([s.eklendi, s.hatali], [5, 7]);
  assert.deepEqual(o.satirlar().map((x) => [x.tarih, x.adet, x.tutar_kurus, x.fis_no, x.barkod]), [
    ['2020-03-05', 1, 123450, '1', PAROL], ['2020-03-06', 2, 1025, '2', PAROL], ['2020-03-10', 1, 500, '3', PAROL],
    ['2020-03-07', 1, 500, '11', null], ['2020-03-07', 1, null, '12', PAROL]
  ]);
  assert.deepEqual(deneme.tablolar[0].hatali_satirlar.map((h) => [h.satir, h.alan]), [[5, 'tarih'], [6, 'tarih'], [7, 'tarih'], [8, 'adet'], [9, 'tutar'], [10, 'tutar'], [11, 'barkod']]);
  assert.equal(deneme.karsilastirma, null);
});

test('birim fiyattan satır tutarı hesaplanır; zorunlu sütun eksikse aktarılmaz', async () => {
  const v = await o.yukle(dosyaAdi(), csv(['05.03.2020;Parol;3;12,35'], 'Tarih;Ürün Adı;Adet;Birim Fiyat'));
  const es = v.tablolar[0].oneriler.gecmis_satis;
  assert.deepEqual(es, { 0: 'tarih', 1: 'ad', 2: 'adet', 3: 'birim_fiyat' });
  for (const sutun of ['0', '1', '2', '3']) {
    const eksik = { ...es };
    delete eksik[sutun];
    assert.equal((await admin.post(VT + '/onizle', { token: v.token, id: 0, tur: 'gecmis_satis', eslestirme: eksik })).status, 400);
  }
  await o.aktar(o.islem(v));
  assert.equal(o.satirlar()[0].tutar_kurus, 3705);
});

test('aynı dosya ikinci kez satır eklemez; bir günde iki kez yapılan aynı satışın ikisi de kalır', async () => {
  const ikiz = `05.03.2020;F1;${PAROL};Parol;1;50,00;Nakit;;`;
  const govde = csv([ikiz, ikiz, `06.03.2020;F2;${PAROL};Parol;1;50,00;Nakit;;`]);
  const ilk = await o.yukle(dosyaAdi(), govde);
  assert.equal((await o.aktar(o.islem(ilk))).sonuclar[0].eklendi, 3);
  assert.deepEqual(o.satirlar().map((x) => x.sira), [1, 2, 1]);

  const tekrar = await o.yukle('baska-ad.csv', govde);
  const red = await o.baslat(o.islem(tekrar));
  assert.deepEqual([red.status, red.data.kod], [409, 'cift_aktarim']);
  const r = await o.aktar(o.islem(tekrar, { yine_de_aktar: true }));
  assert.equal(r.durum, 'tamamlandi');
  assert.deepEqual([r.sonuclar[0].eklendi, r.sonuclar[0].atlandi], [0, 3]);

  // Dönemi örtüşen daha uzun liste: yalnız yeni satır eklenir; üçüncü gerçek ikiz de kaybolmaz
  const uzun = await o.yukle(dosyaAdi(), csv([ikiz, ikiz, ikiz, `06.03.2020;F2;${PAROL};Parol;1;50,00;Nakit;;`, `07.03.2020;F3;${PAROL};Parol;1;50,00;Nakit;;`]));
  const u = await o.aktar(o.islem(uzun));
  assert.deepEqual([u.sonuclar[0].eklendi, u.sonuclar[0].atlandi], [2, 3]);
  assert.equal(o.satirlar().length, 5);
});

test('aynı tablo başka eşleştirmeyle ikinci kez alınamaz; geri alınca alınabilir', async () => {
  const govde = csv([`05.03.2020;${PAROL};Parol;2;50,00;100,00`], 'Tarih;Barkod;Ürün Adı;Adet;Birim Fiyat;Tutar');
  const v = await o.yukle(dosyaAdi(), govde);
  const r = await o.aktar(o.islem(v));
  const baska = { token: v.token, yine_de_aktar: true, islemler: [{ id: 0, tur: 'gecmis_satis', eslestirme: { 0: 'tarih', 2: 'ad', 3: 'adet', 5: 'tutar' } }] };
  const red = await o.baslat(baska);
  assert.deepEqual([red.status, red.data.kod], [409, 'gecmis_farkli_eslestirme']);
  assert.equal(o.satirlar().length, 1);
  iyi(await admin.post(`${VT}/aktarimlar/${r.aktarim_id}/geri-al`));
  assert.equal((await o.aktar(baska)).sonuclar[0].eklendi, 1);
});

test('ürün yalnız barkodla bağlanır, ada bakılarak tahmin edilmez; eşleşmeyenler listelenir ve ürün sonradan eklenince görünür', async () => {
  const yeniBarkod = '8690000777001';
  const v = await o.yukle(dosyaAdi(), csv([
    `05.03.2020;1;${PAROL};Bambaşka Ad;4;40,00;;;`,
    '05.04.2020;2;;Parol 500mg 20 Tablet;2;20,00;;;',
    `05.04.2020;3;${yeniBarkod};Sonradan Gelen;6;60,00;;;`
  ]));
  const r = await o.aktar(o.islem(v));
  const g = r.sonuclar[0].gecmis;
  assert.deepEqual([g.eslesen, g.eslesmeyen, g.eslesmeyen_urun_sayisi], [1, 2, 2]);
  assert.deepEqual(o.satirlar().map((x) => [x.ilac_id, x.urun_adi]), [[1, 'Bambaşka Ad'], [null, 'Parol 500mg 20 Tablet'], [null, 'Sonradan Gelen']]);
  assert.deepEqual(iyi(await admin.get('/api/ilaclar/1/gecmis-satis')).aylar, [{ ay: '2020-03', adet: 4 }]);
  const liste = async () => iyi(await admin.get(VT + '/gecmis-satis/eslesmeyen')).urunler.map((u) => [u.barkod, u.urun_adi, u.adet]).sort();
  assert.deepEqual(await liste(), [[null, 'Parol 500mg 20 Tablet', 2], [yeniBarkod, 'Sonradan Gelen', 6]].sort());

  const id = iyi(await admin.post('/api/ilaclar', { ad: 'Sonradan Gelen', barkod: yeniBarkod, satis_fiyati: 10 })).id;
  assert.deepEqual(iyi(await admin.get(`/api/ilaclar/${id}/gecmis-satis`)).aylar, [{ ay: '2020-04', adet: 6 }]);
  assert.deepEqual(await liste(), [[null, 'Parol 500mg 20 Tablet', 2]]);
  // Ürün silinirse geçmiş satır kendi adı ve barkoduyla kalır
  assert.equal((await admin.del('/api/ilaclar/' + id)).status, 204);
  assert.equal(o.satirlar().length, 3);
});

test('müşteri yalnız telefon ve ad birlikte tutunca bağlanır; bağlanmayanın adı ve telefonu saklanmaz', async () => {
  o.vt.exec("INSERT INTO musteriler (id, ad_soyad, telefon) VALUES (901, 'Deneme İkiz', '0532 000 00 01'), (902, 'Deneme İkiz', '05320000001')");
  const satir = (n, ad, tel) => `05.03.2020;${n};${PAROL};Parol;1;10,00;;${ad};${tel}`;
  const v = await o.yukle(dosyaAdi(), csv([
    satir(1, 'AHMET YILMAZ', '+90 555 111 22 33'), satir(2, 'Mehmet Yılmaz', '05551112233'), satir(3, 'Ahmet Yılmaz', ''),
    satir(4, 'Deneme İkiz', '05320000001'), satir(5, 'Kayıtsız Kişi', '05329998877')
  ]));
  await o.aktar(o.islem(v));
  assert.deepEqual(o.satirlar().map((x) => x.musteri_id), [1, null, null, null, null]);
  const ham = JSON.stringify(o.satirlar());
  for (const iz of ['Mehmet', 'YILMAZ', 'Kayıtsız', '05329998877', '5551112233']) assert.ok(!ham.includes(iz), iz);
});

test('TC kimlik no, tanı ve reçete sütunu sunulmaz; elle gönderilse de reddedilir, hücrede geçen TC alınmaz', async () => {
  const baslik = 'Tarih;Barkod;Ürün Adı;Adet;Tutar;TC Kimlik No;Tanı;ICD Kodu;Reçete No;Belge No;Açıklama';
  const v = await o.yukle(dosyaAdi(), csv([
    `05.03.2020;${PAROL};Parol ${TC};1;10,00;${TC};J45;J45.0;ABC123;${TC};${TC}`,
    `06.03.2020;${PAROL};Parol;1;10,00;${TC};J45;J45.0;ABC124;B-2;${TC}`,
    `07.03.2020;${PAROL};Parol;1;10,00;${TC};J45;J45.0;ABC124;B-3;${TC}`
  ], baslik));
  const t = v.tablolar[0];
  assert.deepEqual(t.gecmis_yasak, [5, 6, 7, 8, 10], 'başlığı masum olan TC sütunu da değerinden tanınır');
  const es = t.oneriler.gecmis_satis;
  assert.ok(t.gecmis_yasak.every((i) => !es[i]));
  for (const i of t.gecmis_yasak) {
    const c = await admin.post(VT + '/onizle', { token: v.token, id: 0, tur: 'gecmis_satis', eslestirme: { 0: 'tarih', 1: 'barkod', 3: 'adet', 4: 'tutar', [i]: 'fis_no' } });
    assert.equal(c.status, 400);
    assert.match(c.data.error, /alınmaz/);
  }
  const r = await o.aktar(o.islem(v));
  assert.equal(r.sonuclar[0].eklendi, 3);
  const ham = JSON.stringify(o.satirlar());
  for (const iz of [TC, 'J45', 'ABC12']) assert.ok(!ham.includes(iz), iz);
  assert.deepEqual(o.satirlar().map((x) => x.fis_no), [null, 'B-2', 'B-3']);
});

test('aktarım tek parça geri alınır; önce ne kalkacağı gösterilir ve başka aktarıma dokunulmaz', async () => {
  const v1 = await o.yukle(dosyaAdi(), csv([`05.03.2020;1;${PAROL};Parol;2;20,00;;Ahmet Yılmaz;05551112233`, '09.05.2020;2;;Eski Ürün;3;;;;']));
  const r1 = await o.aktar(o.islem(v1));
  const v2 = await o.yukle(dosyaAdi(), csv([`05.03.2020;1;${PAROL};Parol;2;20,00;;;`, `10.06.2020;3;${PAROL};Parol;1;10,00;;;`]));
  const r2 = await o.aktar(o.islem(v2));
  assert.deepEqual([r2.sonuclar[0].eklendi, r2.sonuclar[0].atlandi], [1, 1]);

  const yol = `${VT}/aktarimlar/${r1.aktarim_id}`;
  for (const c of [eczaci, kasiyer]) assert.equal((await c.get(yol + '/geri-al-onizleme')).status, 403);
  assert.deepEqual(iyi(await admin.get(yol + '/geri-al-onizleme')).gecmis_satis, {
    satir: 2, ilk_tarih: '2020-03-05', son_tarih: '2020-05-09', adet: 5, tutar_kurus: 2000, urun: 2, musteri: 1, sonraki_atlanan: 1
  });
  assert.equal(o.satirlar().length, 3, 'önizleme bir şey silmez');
  const sonuc = iyi(await admin.post(yol + '/geri-al'));
  assert.deepEqual([sonuc.durum, sonuc.gecmis_satis], ['geri_alindi', 2]);
  // Satırlar arkada silinir ama yanıt döndüğü anda görünmez
  assert.deepEqual(iyi(await admin.get('/api/ilaclar/1/gecmis-satis')).aylar, [{ ay: '2020-06', adet: 1 }]);
  assert.equal(iyi(await admin.get('/api/musteriler/1/gecmis-satis')).toplam, 0);
  await o.temizlensin();
  assert.deepEqual(o.satirlar().map((x) => x.fis_no), ['3']);
  assert.equal((await admin.post(yol + '/geri-al')).status, 409);
  assert.equal((await o.aktar(o.islem(v1))).sonuclar[0].eklendi, 2, 'geri alınan dosya yeniden alınabilir');
});

test('ürün listesiyle birlikte alınan geçmiş aynı anda eşleşir ve birlikte geri alınır; 90 günden sonra yalnız geçmiş kalkar', async () => {
  const barkod = '8690000777118';
  const urun = await o.yukle(dosyaAdi(), 'Barkod;Ürün Adı;Stok\n' + barkod + ';Birlikte Gelen;5');
  const satis = await o.yukle(dosyaAdi(), csv([`05.03.2020;1;${barkod};Birlikte Gelen;2;20,00;;;`]), urun.token);
  const satisTablosu = satis.tablolar[0];
  const govde = { token: urun.token, islemler: [
    { id: satisTablosu.id, tur: 'gecmis_satis', eslestirme: satisTablosu.oneriler.gecmis_satis },
    { id: 0, tur: 'urun', eslestirme: urun.tablolar[0].eslestirme }
  ] };
  const say = () => o.vt.prepare('SELECT COUNT(*) AS n FROM ilaclar WHERE barkod = ?').get(barkod).n;
  let r = await o.aktar(govde);
  assert.ok(o.satirlar()[0].ilac_id);
  assert.equal(iyi(await admin.get(`${VT}/aktarimlar/${r.aktarim_id}/geri-al-onizleme`)).eklenen.ilaclar, 1);
  assert.equal(iyi(await admin.post(`${VT}/aktarimlar/${r.aktarim_id}/geri-al`)).durum, 'geri_alindi');
  await o.temizlensin();
  assert.deepEqual([say(), o.satirlar().length], [0, 0]);

  r = await o.aktar(govde);
  o.vt.prepare("UPDATE veri_aktarimlari SET zaman = datetime('now', '-120 days') WHERE id = ?").run(r.aktarim_id);
  assert.equal(iyi(await admin.get(VT + '/aktarimlar')).aktarimlar[0].geri_alinabilir, true);
  const eski = iyi(await admin.post(`${VT}/aktarimlar/${r.aktarim_id}/geri-al`));
  assert.deepEqual([eski.durum, eski.suresi_dolan], ['kismi_geri_alindi', true]);
  await o.temizlensin();
  assert.deepEqual([say(), o.satirlar().length], [1, 0]);
});

const cokSatir = (n, ek = '') => {
  const s = [];
  for (let i = 0; i < n; i++) s.push(`${String(i % 28 + 1).padStart(2, '0')}.${String(i % 12 + 1).padStart(2, '0')}.2020;${ek}${i};${PAROL};Parol;1;10,00;;;`);
  return csv(s);
};

test('iptal edilen aktarımdan hiçbir satır kalmaz; sonra yeniden alınabilir', async () => {
  const v = await o.yukle(dosyaAdi(), cokSatir(30000, 'I'));
  assert.equal(v.tablolar[0].gecmis_satiri, 30000);
  const b = await o.baslat(o.islem(v));
  assert.equal(b.status, 202, JSON.stringify(b.data));
  await o.bitmesini(b.id, (r) => r.durum !== 'suruyor' || r.islenen >= 2000);
  assert.ok(o.satirlar().length > 0, 'iptal anında yazılmış satır var');
  assert.deepEqual(iyi(await admin.get('/api/ilaclar/1/gecmis-satis')).aylar, [], 'yarım aktarım görünmez');
  assert.equal((await kasiyer.post(`${VT}/aktarim/${b.id}/iptal`)).status, 403);
  iyi(await admin.post(`${VT}/aktarim/${b.id}/iptal`));
  const r = await o.bitmesini(b.id);
  assert.match(r.sonuclar[0].hata, /iptal edildi/);
  assert.equal(r.iptal_edilebilir, false);
  assert.deepEqual([o.satirlar().length, o.vt.prepare('SELECT COUNT(*) AS n FROM gecmis_satis_aktarimlari').get().n], [0, 0]);
  const [kayit] = iyi(await admin.get(VT + '/aktarimlar')).aktarimlar;
  assert.deepEqual([kayit.iptal_edildi, kayit.geri_alinabilir], [true, false]);
  assert.equal((await admin.post(`${VT}/aktarim/${b.id}/iptal`)).status, 409);
  assert.equal((await o.aktar(o.islem(v))).sonuclar[0].eklendi, 30000);
});

test('işçi yarıda düşerse yazılan satırlar görünmez ve silinir', async () => {
  const v = await o.yukle(dosyaAdi(), cokSatir(6000, 'C'));
  o.vt.exec("CREATE TRIGGER gecmis_hata BEFORE INSERT ON gecmis_satislar WHEN NEW.fis_no = 'C4500' BEGIN SELECT RAISE(ABORT, 'deneme'); END");
  try {
    const r = await o.aktar(o.islem(v));
    assert.match(r.sonuclar[0].hata, /hiçbir kaydı değiştirilmedi/);
    assert.equal(o.satirlar().length, 0);
  } finally {
    o.vt.exec('DROP TRIGGER gecmis_hata');
  }
  // Elektrik kesintisi: satırlar "yaziliyor" durumunda kalmıştır
  const a = o.vt.prepare("INSERT INTO veri_aktarimlari (sube_id, dosya_adi, dosya_ozeti, durum) VALUES (1, 'yarim', 'x', 'hatali')").run().lastInsertRowid;
  const g = o.vt.prepare("INSERT INTO gecmis_satis_aktarimlari (aktarim_id, sube_id, kaynak, tablo_ozeti, eslestirme_ozeti) VALUES (?, 1, 'yarim', 'x', 'x')").run(a).lastInsertRowid;
  o.vt.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1200)
    INSERT INTO gecmis_satislar (gecmis_aktarim_id, sube_id, tarih, ilac_id, urun_adi, adet, musteri_id, ozet) SELECT ?, 1, '2020-01-01', 1, 'Yarım', 1, 1, 'y' || i FROM n`).run(g);
  assert.equal(iyi(await admin.get('/api/ilaclar/1/gecmis-satis')).toplam_adet, 0);
  assert.equal(iyi(await admin.get('/api/musteriler/1/gecmis-satis')).toplam, 0);
  assert.equal(o.icinde(() => require('../server/yedek').yedekVerisi()).tablolar.gecmis_satislar.length, 0, 'yedeğe girmez');
  o.icinde(() => require('../server/gecmisSatis').arkadaTemizle()); // açılıştaki temizlik
  await o.temizlensin();
  assert.equal(o.satirlar().length, 0);
});

test('yazan süreç yarıda öldürülürse hiçbir satır görünmez; aynı dosya sonradan eksiksiz alınır', async () => {
  const dbYolu = path.join(o.dizin, 'cokme.db');
  const ortam = { cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu } };
  const betik = (mola) => `
    const { db } = require('./server/db');
    const G = require('./server/gecmisSatis');
    const satirlar = Array.from({ length: 20000 }, (_, i) => ['05.03.2020', '${PAROL}', 'Parol', '1', '10,00', String(i)]);
    const id = Number(db.prepare("INSERT INTO veri_aktarimlari (sube_id, dosya_adi, dosya_ozeti) VALUES (1, 'c', 'c')").run().lastInsertRowid);
    const s = require('./server/veriTasimaIsi').tablolariAktar([{ tur: 'gecmis_satis', t: { kaynak: 'c.csv', basliklar: ['Tarih','Barkod','Ad','Adet','Tutar','Fis No'], satirlar }, eslestirme: { 0: 'tarih', 1: 'barkod', 2: 'ad', 3: 'adet', 4: 'tutar', 5: 'fis_no' } }],
      { subeId: 1, kullaniciId: 1, aktarimId: id, mola: ${mola} });
    console.log(JSON.stringify([s[0].eklendi, G.urunAylari(1, 1).toplam_adet]));`;
  const cocuk = spawn(process.execPath, ['--no-warnings', '-e', betik(200)], { ...ortam, stdio: 'ignore' });
  const bitti = new Promise((r) => cocuk.once('exit', r));
  let vt;
  const say = () => {
    try {
      vt ??= new DatabaseSync(dbYolu, { readOnly: true });
      return vt.prepare('SELECT COUNT(*) AS n FROM gecmis_satislar').get().n;
    } catch {
      return 0; // dosya ya da tablo henüz kurulmadı
    }
  };
  for (let i = 0; i < 1200 && say() < 2000; i++) await new Promise((r) => setTimeout(r, 25));
  cocuk.kill('SIGKILL');
  await bitti;
  const kalan = say();
  vt?.close();
  assert.ok(kalan >= 2000 && kalan < 20000, `yarıda kesildi: ${kalan}`);
  const oku = (kod) => JSON.parse(execFileSync(process.execPath, ['--no-warnings', '-e', kod], ortam).toString().trim());
  assert.equal(oku("console.log(require('./server/gecmisSatis').urunAylari(1, 1).toplam_adet)"), 0);
  assert.deepEqual(oku(betik(0)), [20000, 20000]);
});

test('100.000 satırı aşan satış dökümü bütünüyle alınır; öbür türlerde sınır değişmez', async () => {
  const v = await o.yukle(dosyaAdi(), cokSatir(100500, 'B'));
  const t = v.tablolar[0];
  assert.deepEqual([t.satir_sayisi, t.gecmis_satiri, t.kesildi], [100000, 100500, true]);
  const r = await o.aktar(o.islem(v));
  assert.equal(r.sonuclar[0].eklendi, 100500);
  assert.equal(r.sonuclar[0].kesildi, undefined);
  assert.equal(r.toplam, 100500);
  assert.equal(iyi(await admin.get('/api/ilaclar/1/gecmis-satis')).toplam_adet, 100500);
});

test('fiş başlığı ve fiş satırı ayrı tablolardaysa birleştirilip bütün satırlarıyla alınır', async () => {
  const n = 25000;
  const satirlar = ['SATISID;URUNID;ADET;TUTAR'];
  const fisler = ['ID;TARIH;TOPLAM'];
  for (let i = 1; i <= n; i++) {
    satirlar.push(`${i};${i % 2 + 1};1;10,00`);
    fisler.push(`${i};0${i % 9 + 1}.03.2020;10,00`);
  }
  const v = await o.yukle('satirlar.csv', satirlar.join('\n'));
  await o.yukle('fisler.csv', fisler.join('\n'), v.token);
  await o.yukle('urunler.csv', `ID;BARKOD;URUNADI\n1;${PAROL};Parol\n2;;Barkodsuz`, v.token);
  const b = iyi(await admin.post(VT + '/birlestir', { token: v.token, id: 0, tur: 'gecmis_satis', ekler: [{ id: 1, sutun: 0, ek_sutun: 0 }, { id: 2, sutun: 1, ek_sutun: 0 }] })).tablo;
  assert.equal(b.gecmis_satiri, n);
  assert.deepEqual(b.basliklar, ['SATISID', 'URUNID', 'ADET', 'TUTAR', 'TARIH', 'TOPLAM', 'BARKOD', 'URUNADI']);
  const r = await o.aktar({ token: v.token, islemler: [{ id: 0, tur: 'gecmis_satis', eslestirme: { 0: 'fis_no', 2: 'adet', 3: 'tutar', 4: 'tarih', 6: 'barkod', 7: 'ad' } }] });
  assert.equal(r.sonuclar[0].eklendi, n);
  assert.deepEqual([r.sonuclar[0].gecmis.eslesen, r.sonuclar[0].gecmis.eslesmeyen], [n / 2, n / 2]);
});

test('geçici dosya analizle birlikte silinir', async () => {
  const tmp = () => fs.readdirSync(require('node:os').tmpdir()).filter((x) => x.startsWith('eczam-sqlyukleme-')).length;
  for (let i = 0; i < 4; i++) await o.yukle(dosyaAdi(), cokSatir(21000, 'T' + i));
  const n = tmp();
  for (let i = 0; i < 3; i++) await o.yukle(dosyaAdi(), 'Barkod;Ürün Adı\n8690000777200;Küçük');
  assert.equal(tmp(), n - 3, 'kullanıcı başına üç analiz tutulur; düşen analizin dosyası da gider');
});

test('görme yetkisi: ürün adedi herkese, müşterinin geçmişi yönetici ve eczacıya; şube dışı görünmez', async () => {
  const v = await o.yukle(dosyaAdi(), csv([`05.03.2020;1;${PAROL};Parol;2;20,00;Nakit;Ahmet Yılmaz;05551112233`]));
  await o.aktar(o.islem(v, { sube_id: 2 }));
  assert.equal((await kasiyer.get('/api/musteriler/1/gecmis-satis')).status, 403);
  const sube = o.vt.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().sube_id;
  assert.equal(sube, 1);
  assert.equal(iyi(await eczaci.get('/api/musteriler/1/gecmis-satis')).toplam, 0);
  assert.equal(iyi(await admin.get('/api/musteriler/1/gecmis-satis')).toplam, 1);
  assert.equal(iyi(await eczaci.get('/api/ilaclar/1/gecmis-satis?sube_id=2')).toplam_adet, 0);
  assert.equal(iyi(await admin.get('/api/ilaclar/1/gecmis-satis?sube_id=2')).toplam_adet, 2);
  o.vt.exec("UPDATE gecmis_satislar SET sube_id = 1; UPDATE gecmis_satis_aktarimlari SET sube_id = 1");
  const u = iyi(await kasiyer.get('/api/ilaclar/1/gecmis-satis'));
  assert.equal(u.toplam_adet, 2);
  assert.ok(!/tutar|musteri|fis/.test(JSON.stringify(u)), 'kasiyere yalnız adet gider');
  for (const c of [eczaci, kasiyer]) assert.equal((await c.get(VT + '/gecmis-satis/eslesmeyen')).status, 403);
  assert.equal((await admin.get('/api/musteriler/999999/gecmis-satis')).status, 404);
});

test('anonimleştirme geçmiş satışın kişiyle bağını ve fiş numarasını kaldırır; veri kopyasında yer alır, yeniden aktarım bağı geri getirmez', async () => {
  o.vt.exec("INSERT INTO musteriler (id, ad_soyad, telefon) VALUES (950, 'Silinecek Deneme', '05320009500')");
  const v = await o.yukle(dosyaAdi(), csv([`05.03.2020;KISI-77;${PAROL};Parol;2;20,00;Nakit;Silinecek Deneme;05320009500`]));
  await o.aktar(o.islem(v));
  o.icinde(() => {
    const { musteriVerisi, anonimlestir } = require('../server/kvkk');
    const kopya = musteriVerisi(o.vt.prepare('SELECT * FROM musteriler WHERE id = 950').get()).gecmis_satislar;
    assert.deepEqual(kopya.map((x) => [x.tarih, x.fis_no, x.adet]), [['2020-03-05', 'KISI-77', 2]]);
    assert.equal(anonimlestir([950]), 1);
  });
  const [s] = o.satirlar();
  assert.deepEqual([s.musteri_id, s.fis_no, s.adet, s.tutar_kurus], [null, null, 2, 2000]);
  const r = await o.aktar(o.islem(v, { yine_de_aktar: true }));
  assert.equal(r.sonuclar[0].eklendi, 0);
  assert.equal(o.satirlar()[0].fis_no, null);
});

test('birleştirilen müşterinin geçmişi asıl karta geçer', async () => {
  o.vt.exec("INSERT INTO musteriler (id, ad_soyad, telefon) VALUES (960, 'Birleşen Deneme', '05320009600'), (961, 'Asıl Deneme', '05320009610')");
  const v = await o.yukle(dosyaAdi(), csv([`05.03.2020;1;${PAROL};Parol;2;20,00;;Birleşen Deneme;05320009600`]));
  await o.aktar(o.islem(v));
  const bag = o.vt.prepare("SELECT \"from\" AS alan FROM pragma_foreign_key_list('gecmis_satislar') WHERE \"table\" = 'musteriler'").get();
  assert.equal(bag.alan, 'musteri_id');
  const r = await admin.post('/api/musteriler/961/birlestir', { kaynak_id: 960, diger_id: 960, silinecek_id: 960 });
  if (r.status === 200) assert.equal(o.satirlar()[0].musteri_id, 961);
  else assert.fail(JSON.stringify(r.data));
});

test('yedek geçmiş satışları taşır; geçmişi olmayan eski yedek geri yüklenince tablolar boşalır', async () => {
  const v = await o.yukle(dosyaAdi(), csv([`05.03.2020;1;${PAROL};Parol;2;20,00;Nakit;Ahmet Yılmaz;05551112233`, '05.04.2020;2;;Eski Ürün;1;;;;']));
  await o.aktar(o.islem(v));
  const once = o.satirlar();
  o.icinde(() => {
    const Y = require('../server/yedek');
    const { SEMA_SURUMU } = require('../server/db');
    const tam = JSON.parse(JSON.stringify(Y.yedekVerisi()));
    assert.equal(tam.sema_surumu, SEMA_SURUMU);
    for (const t of ['gecmis_satis_aktarimlari', 'gecmis_satislar']) assert.ok(Y.TABLO_SIRASI.includes(t));
    o.vt.exec('DELETE FROM gecmis_satislar');
    Y.geriYukle(tam.tablolar, tam.ayarlar);
    assert.deepEqual(o.satirlar(), once);
    const eski = JSON.parse(JSON.stringify(tam.tablolar));
    delete eski.gecmis_satislar;
    delete eski.gecmis_satis_aktarimlari;
    const r = Y.geriYukle(eski, tam.ayarlar);
    assert.deepEqual(r.eksik_tablolar.filter((t) => t.startsWith('gecmis')), ['gecmis_satis_aktarimlari', 'gecmis_satislar']);
    assert.equal(o.satirlar().length, 0);
    assert.equal(o.vt.prepare('SELECT COUNT(*) AS n FROM gecmis_satis_aktarimlari').get().n, 0);
  });
});

test('sürüm 37 veritabanı veri kaybetmeden yükselir; kayıtlı eşleştirme profili korunur ve yeni tür kaydedilebilir', () => {
  const dbYolu = path.join(o.dizin, 'eski.db');
  const ac = () => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', "require('./server/db').baseDb.close()"],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu } });
  ac();
  let vt = new DatabaseSync(dbYolu);
  vt.exec(`DROP TABLE gecmis_satislar; DROP TABLE gecmis_satis_aktarimlari; DROP TABLE veri_tasima_profilleri;
    CREATE TABLE veri_tasima_profilleri (
    kullanici_id INTEGER NOT NULL REFERENCES kullanicilar(id) ON DELETE CASCADE,
    baslik_imzasi TEXT NOT NULL,
    ad TEXT NOT NULL,
    tur TEXT NOT NULL CHECK (tur IN ('urun', 'musteri', 'tedarikci')),
    eslestirme TEXT NOT NULL,
    PRIMARY KEY (kullanici_id, baslik_imzasi)
  );
    INSERT INTO veri_tasima_profilleri VALUES (1, 'imza', 'Eski profil', 'urun', '{"0":"barkod"}');
    INSERT INTO ilaclar (id, ad) VALUES (9001, 'Eski Ürün');
    PRAGMA user_version = 37`);
  vt.close();
  ac();
  vt = new DatabaseSync(dbYolu);
  try {
    assert.equal(vt.prepare('PRAGMA user_version').get().user_version, require('../server/db').SEMA_SURUMU);
    assert.equal(vt.prepare('SELECT ad FROM ilaclar WHERE id = 9001').get().ad, 'Eski Ürün');
    assert.deepEqual({ ...vt.prepare('SELECT * FROM veri_tasima_profilleri').get() }, { kullanici_id: 1, baslik_imzasi: 'imza', ad: 'Eski profil', tur: 'urun', eslestirme: '{"0":"barkod"}' });
    vt.exec("INSERT INTO veri_tasima_profilleri VALUES (1, 'imza2', 'Satış', 'gecmis_satis', '{}')");
    assert.throws(() => vt.exec("INSERT INTO veri_tasima_profilleri VALUES (1, 'imza3', 'x', 'baska', '{}')"));
    for (const t of ['gecmis_satis_aktarimlari', 'gecmis_satislar']) assert.equal(vt.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0);
    // Yükselen ve sıfırdan kurulan şema aynıdır
    const sema = (d) => d.prepare("SELECT name, sql FROM sqlite_schema WHERE name LIKE '%gecmis_satis%' OR name = 'veri_tasima_profilleri' ORDER BY name").all().map((x) => [x.name, x.sql?.replace(/\s+|"/g, '')]);
    assert.deepEqual(sema(vt), sema(o.vt));
  } finally {
    vt.close();
  }
});

test('eşleştirme profili bu tür için de saklanır', async () => {
  const baslik = 'Gün;Mal;Kutu;Para';
  const v = await o.yukle(dosyaAdi(), csv(['05.03.2020;Parol;1;10,00'], baslik));
  const eslestirme = { 0: 'tarih', 1: 'ad', 2: 'adet', 3: 'tutar' };
  iyi(await admin.post(VT + '/profil', { token: v.token, id: 0, ad: 'Eski satışlar', tur: 'gecmis_satis', eslestirme }));
  const t = (await o.yukle(dosyaAdi(), csv(['06.03.2020;Parol;1;10,00'], baslik))).tablolar[0];
  assert.deepEqual([t.profil_adi, t.tur, t.eslestirme], ['Eski satışlar', 'gecmis_satis', eslestirme]);
});

test('şube başkasınınken ve kimlik uydurmayken geri alma ile önizleme reddedilir', async () => {
  const v = await o.yukle(dosyaAdi(), csv([`05.03.2020;1;${PAROL};Parol;2;20,00;;;`]));
  const r = await o.aktar(o.islem(v));
  assert.equal((await admin.get(`${VT}/aktarimlar/${r.aktarim_id}/geri-al-onizleme?sube_id=2`)).status, 409);
  assert.equal((await admin.get(`${VT}/aktarimlar/999999/geri-al-onizleme`)).status, 404);
  assert.equal((await admin.post(`${VT}/aktarim/${randomBytes(18).toString('hex')}/iptal`)).status, 404);
});
