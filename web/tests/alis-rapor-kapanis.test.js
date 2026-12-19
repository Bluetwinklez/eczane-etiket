// Fatura paketi 14: Ay Sonu Alış Özeti, İstanbul dönem sınırı ve değişmez arşiv sürümleri (şartname 22, 23, 35, 36).
// Yalnız sentetik veri kullanılır.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const AR = require('../server/alisRaporu');
const { raporVerisi } = require('../server/aylikRapor');

const ay = (a) => {
  const [y, m] = a.split('-').map(Number);
  return { bas: `${a}-01`, bit: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), ay: a, suzgec: 'ay' };
};
const rapor = (sube, a) => AR.alisRaporu(sube, { ...ay(a), bugun: ay(a).bit });
const yeniSube = (ad) => Number(db.prepare('INSERT INTO subeler (ad) VALUES (?)').run(ad).lastInsertRowid);

function fatura({ sube, no, tarih, vkn = null, ad = 'Deneme Depo A', durum = 'onaylandi', tip = 'alis', matrah = null, kdv = null,
  toplam, kalemler = [], olusturma = '2025-08-10 09:00:00', gecmis = '[]' }) {
  const id = Number(db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, fatura_no, tarih, tedarikci_vkn, tedarikci_ad, durum, belge_tipi, para_birimi,
     kdv_haric, kdv, toplam, olusturma, degisiklik_gecmisi)
    VALUES (?, 'elle', ?, ?, ?, ?, ?, ?, 'TRY', ?, ?, ?, ?, ?)`)
    .run(sube, no, tarih, vkn, ad, durum, tip, matrah, kdv, toplam, olusturma, gecmis).lastInsertRowid);
  const yaz = db.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, miktar, kdv_orani, tutar, kdv_tutari) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  for (const [i, [oran, net, vergi]] of kalemler.entries()) yaz.run(id, i + 1, `Deneme Urun ${no} ${i + 1}`, 1, oran, net, vergi);
  return id;
}

function tedarikci(ad, vkn) {
  return Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(ad, vkn).lastInsertRowid);
}

function hareket(sube, ted, tip, tutar, gun, sekil = null) {
  db.prepare(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_tarihi, odeme_sekli, tarih)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(ted, sube, tip, tutar, gun, sekil, gun + ' 09:00:00');
}

test('TEST 6: A–D bölümleri kesinleşmiş alış, KDV, ödeme ve borcu kuruşuna kadar ortak sözleşmeden verir', () => {
  const s = yeniSube('Deneme Şube Test 6');
  const a = tedarikci('Deneme Depo A', '1000000001');
  const b = tedarikci('Deneme Depo B', '1000000002');
  fatura({ sube: s, no: 'D-A1', tarih: '2025-08-05', vkn: '1000000001', matrah: 11000, kdv: 1100, toplam: 12100, kalemler: [[10, 11000, 1100]] });
  fatura({ sube: s, no: 'D-B1', tarih: '2025-08-05', vkn: '1000000002', ad: 'Deneme Depo B', matrah: 5000, kdv: 1000, toplam: 6000, kalemler: [[20, 5000, 1000]] });
  fatura({ sube: s, no: 'D-İ1', tarih: '2025-08-07', vkn: '1000000001', tip: 'iade', matrah: 300, kdv: 60, toplam: 360, kalemler: [[20, 300, 60]] });
  fatura({ sube: s, no: 'D-F1', tarih: '2025-08-06', vkn: '1000000001', tip: 'fiyat_farki', matrah: 100, kdv: 10, toplam: 110, kalemler: [[10, 100, 10]] });
  const taslak = fatura({ sube: s, no: 'D-T1', tarih: '2025-08-08', vkn: '1000000002', ad: 'Deneme Depo B', durum: 'okundu', matrah: 900, kdv: 0, toplam: 900 });
  hareket(s, a, 'fatura', 2000, '2025-07-31');
  hareket(s, a, 'fatura', 12100, '2025-08-05');
  hareket(s, a, 'fatura', 110, '2025-08-06');
  hareket(s, a, 'odeme', 360, '2025-08-07', 'iade');
  hareket(s, a, 'odeme', 9000, '2025-08-20', 'nakit');
  hareket(s, b, 'fatura', 6000, '2025-08-05');

  const r = rapor(s, '2025-08');
  const [g] = r.a_genel;
  assert.deepEqual({ ...g }, {
    para_birimi: 'TRY', fatura_adedi: 2, belge_adedi: 4,
    // Satırlarda liste fiyatı yok: brüt ve iskonto bilinmez, sıfır sayılmaz.
    brut_alis: null, iskonto: null,
    kdv_haric: 15800, kdv: 2050, toplam: 17850, iade: 360, fiyat_farki: 110, ek_masraf: null, genel_gider: 0,
    odeme: 9000, cari_iade: 360, donem_basi_borc: 2000, donem_sonu_borc: 10850, donem_basi_bakiye: 2000, donem_sonu_bakiye: 10850,
    vadesi_gecmis_borc: 10850, yaklasan_odeme: 0
  });
  assert.deepEqual(r.d_kdv[0].gruplar, [{ oran: 10, matrah: 11100, kdv: 1110 }, { oran: 20, matrah: 4700, kdv: 940 }]);
  assert.equal(r.d_kdv[0].iade_kdv_etkisi, -60);
  assert.equal(r.d_kdv[0].fiyat_farki_kdv_etkisi, 10);
  assert.equal(r.durum, 'kontrol_bekliyor');
  assert.deepEqual(r.haric_belgeler.map(({ id, neden, toplam }) => ({ id, neden, toplam })), [{ id: taslak, neden: 'onaysiz', toplam: 900 }]);
  assert.equal(r.f_kontrol.find((x) => x.kod === 'onay_bekleyen').adet, 1);
  assert.equal(r.belge_kimlikleri.length, 4);
  assert.ok(r.belge_kimlikleri.every((x) => x.kaynak === 'fatura' && x.id !== taslak));

  const depoA = r.c_tedarikci.find((t) => t.tedarikci === 'Deneme Depo A');
  const depoB = r.c_tedarikci.find((t) => t.tedarikci === 'Deneme Depo B');
  assert.deepEqual([depoA.belge_adedi, depoA.toplam, depoA.iade, depoA.fiyat_farki, depoA.odeme, depoA.kalan_borc], [3, 11850, 360, 110, 9000, 4850]);
  assert.deepEqual([depoB.belge_adedi, depoB.toplam, depoB.odeme, depoB.kalan_borc], [1, 6000, 0, 6000]);
  assert.equal(r.b_urun.farkli_urun, 2);
  assert.equal(r.b_urun.toplam_ucretli_adet, 2);
  assert.equal(r.b_urun.toplam_iade_adet, 1);

  // Ortak sözleşme: aylık PDF verisi, harcama değişimi ve yönetici özeti aynı kuruş değerini kullanır.
  assert.equal(raporVerisi(s, '2025-08').ozet.kesinlesmis_alis.para_birimleri[0].toplam, g.toplam);
  assert.equal(r.degisim.para_birimleri[0].guncel_toplam, g.toplam);
  const metin = r.yonetici_ozeti.maddeler.join(' ');
  assert.match(metin, /17\.850,00 TL/);
  assert.match(metin, /9\.000,00 TL ödeme/);
  assert.match(metin, /10\.850,00 TL/);
  assert.equal(r.yonetici_ozeti.oncelikler[0].onem, 'yuksek');
  assert.doesNotMatch(JSON.stringify(r.yonetici_ozeti), /419\.750|842 farklı/);
});

test('Aralık belgesi Ocakta yüklenirse alış dönemi Aralık, işlem dönemi Ocak olur (İstanbul saati)', () => {
  const s = yeniSube('Deneme Şube Dönem');
  const onay = JSON.stringify([{ id: 1, islem_turu: 'onay', olusturma: '2026-01-05 09:05:00' }]);
  const gec = fatura({ sube: s, no: 'D-GEC', tarih: '2025-12-20', matrah: 100, kdv: 10, toplam: 110, kalemler: [[10, 100, 10]],
    olusturma: '2026-01-05 09:00:00', gecmis: onay });
  // 31 Aralık 22:30 UTC, İstanbul'da 1 Ocak 01:30'dur: yükleme Ocak işlemidir.
  const sinir = fatura({ sube: s, no: 'D-SINIR', tarih: '2025-12-31', matrah: 50, kdv: 5, toplam: 55, kalemler: [[10, 50, 5]],
    olusturma: '2025-12-31 22:30:00' });
  const aralik = rapor(s, '2025-12');
  const ocak = rapor(s, '2026-01');
  assert.deepEqual(aralik.belge_kimlikleri.map((b) => b.id).sort(), [gec, sinir].sort());
  assert.equal(aralik.a_genel[0].toplam, 165);
  assert.equal(aralik.e_islemler.yuklenen_belge, 0);
  assert.equal(aralik.e_islemler.onaylanan_fatura, 0);
  assert.deepEqual(ocak.belge_kimlikleri, []);
  assert.deepEqual(ocak.a_genel, []);
  assert.deepEqual(ocak.e_islemler.yuklenen_belgeler.map((b) => b.id).sort(), [gec, sinir].sort());
  assert.equal(ocak.e_islemler.onaylanan_fatura, 1);
  assert.equal(aralik.belge_kimlikleri.find((b) => b.id === gec).yukleme_gunu, '2026-01-05');
  assert.equal(aralik.belge_kimlikleri.find((b) => b.id === sinir).yukleme_gunu, '2026-01-01');
});

test('kapanış: eski sürüm aynı kalır, güncelleme yeni sürüm olur, tamamlanmış ay iki kez bildirilmez', async () => {
  const s = yeniSube('Deneme Şube Arşiv');
  const ted = tedarikci('Deneme Depo Arşiv', '1000000009');
  fatura({ sube: s, no: 'D-K1', tarih: '2025-11-10', vkn: '1000000009', ad: 'Deneme Depo Arşiv', matrah: 1000, kdv: 100, toplam: 1100,
    kalemler: [[10, 1000, 100]], olusturma: '2025-11-10 09:00:00' });
  const aralik = fatura({ sube: s, no: 'D-K2', tarih: '2025-12-10', vkn: '1000000009', ad: 'Deneme Depo Arşiv', matrah: 1000, kdv: 100, toplam: 1100,
    kalemler: [[10, 1000, 100]], olusturma: '2025-12-10 09:00:00' });
  hareket(s, ted, 'fatura', 1100, '2025-11-10');
  hareket(s, ted, 'fatura', 1100, '2025-12-10');
  const sec = { simdiAy: '2026-01', subeId: s };

  const ilk = await AR.kapanisKuyrugunuIsle(sec);
  assert.deepEqual(ilk.map(({ ay: a, surum, neden }) => ({ ay: a, surum, neden })), [
    { ay: '2025-11', surum: 1, neden: 'ilk_kapanis' }, { ay: '2025-12', surum: 1, neden: 'ilk_kapanis' }
  ]);
  // Aynı ay ikinci kez, eşzamanlı çağrıda da bildirilmez.
  assert.deepEqual(await AR.kapanisKuyrugunuIsle(sec), []);
  const [x, y] = await Promise.all([AR.kapanisKuyrugunuIsle(sec), AR.kapanisKuyrugunuIsle(sec)]);
  assert.deepEqual([...x, ...y], []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alis_rapor_surumleri WHERE sube_id = ?').get(s).n, 2);

  const v1 = AR.surumGetir(s, '2025-12', 1);
  assert.equal(v1.veri.a_genel[0].toplam, 1100);
  assert.throws(() => db.prepare("UPDATE alis_rapor_surumleri SET veri = '{}' WHERE sube_id = ?").run(s), /değiştirilemez/);

  // Aralık tarihli belge Ocakta yüklenir: Aralık yeni sürüm alır, ilk sürüm olduğu gibi kalır.
  const sonradan = fatura({ sube: s, no: 'D-K3', tarih: '2025-12-28', vkn: '1000000009', ad: 'Deneme Depo Arşiv', matrah: 500, kdv: 50,
    toplam: 550, kalemler: [[10, 500, 50]], olusturma: '2026-01-03 10:00:00' });
  assert.equal(AR.kuyruktaMi(s, '2025-12'), true);
  const ikinci = await AR.kapanisKuyrugunuIsle(sec);
  assert.deepEqual(ikinci.map(({ ay: a, surum, neden }) => ({ ay: a, surum, neden })), [{ ay: '2025-12', surum: 2, neden: 'sonradan_eklenen_belge' }]);
  assert.deepEqual(AR.surumGetir(s, '2025-12', 1), v1);
  const v2 = AR.surumGetir(s, '2025-12', 2);
  assert.equal(v2.veri.a_genel[0].toplam, 1650);
  assert.deepEqual(v2.meta.fark.eklenen_belgeler.map((b) => [b.id, b.yukleme_gunu]), [[sonradan, '2026-01-03']]);
  assert.deepEqual(v2.meta.fark.degisen_tutarlar.find((d) => d.alan === 'toplam'),
    { para_birimi: 'TRY', alan: 'toplam', ad: 'KDV dahil net alış', onceki: 1100, yeni: 1650, fark: 550 });
  assert.match(v2.meta.aciklama, /1 belge sonradan eklendi/);
  assert.equal(AR.sonSurum(s, '2025-12').meta.surum, 2);

  // Raporu değiştirmeyen yazım (not) kuyruğa düşer ama yeni sürüm ve bildirim üretmez.
  db.prepare("UPDATE faturalar SET notlar = 'Deneme not' WHERE id = ?").run(aralik);
  assert.deepEqual(await AR.kapanisKuyrugunuIsle(sec), []);
  assert.equal(AR.kuyruktaMi(s, '2025-12'), false);
  assert.equal((await AR.elleYenidenHesapla(s, '2025-12', { kullaniciId: null, aciklama: 'Deneme kontrol' })).durum, 'ayni');

  // Geriye tarihli ödeme Kasımı düzeltir; Aralığın dönem başı borcu da değiştiği için Aralık yeni sürüm alır.
  hareket(s, ted, 'odeme', 400, '2025-11-20', 'nakit');
  const kasim = await AR.kapanisKuyrugunuIsle(sec);
  assert.deepEqual(kasim.map((o) => [o.ay, o.surum, o.neden]), [['2025-11', 2, 'tutar_degisti']]);
  const aralikZinciri = await AR.kapanisKuyrugunuIsle(sec);
  assert.deepEqual(aralikZinciri.map((o) => [o.ay, o.surum]), [['2025-12', 3]]);
  const v3 = AR.surumGetir(s, '2025-12', 3);
  assert.deepEqual(v3.meta.fark.degisen_tutarlar.find((d) => d.alan === 'donem_basi_borc'),
    { para_birimi: 'TRY', alan: 'donem_basi_borc', ad: 'Dönem başı borcu', onceki: 1100, yeni: 700, fark: -400 });
  assert.deepEqual(AR.surumGetir(s, '2025-12', 2), v2);
});

test('hesap sürerken veri değişirse sonuç yazılmaz, sonraki turda güncel veriyle kapanır', async () => {
  const s = yeniSube('Deneme Şube Yarış');
  fatura({ sube: s, no: 'D-Y1', tarih: '2025-10-03', matrah: 100, kdv: 10, toplam: 110, kalemler: [[10, 100, 10]], olusturma: '2025-10-03 09:00:00' });
  const sec = { simdiAy: '2025-11', subeId: s };
  const yarisan = await AR.kapanisKuyrugunuIsle({ ...sec, hesapla: async (sube, a) => {
    const r = rapor(sube, a);
    fatura({ sube, no: 'D-Y2', tarih: '2025-10-30', matrah: 200, kdv: 20, toplam: 220, kalemler: [[10, 200, 20]], olusturma: '2025-10-31 09:00:00' });
    return r;
  } });
  assert.deepEqual(yarisan, []);
  assert.equal(AR.sonSurum(s, '2025-10'), null);
  assert.equal(AR.kuyruktaMi(s, '2025-10'), true);
  const sonra = await AR.kapanisKuyrugunuIsle(sec);
  assert.deepEqual(sonra.map((o) => [o.ay, o.surum]), [['2025-10', 1]]);
  assert.equal(AR.sonSurum(s, '2025-10').veri.a_genel[0].toplam, 330);
});

test('eksik tutar sıfır sayılmaz; rapor Kontrol bekliyor olur ve özet hesaplanamadığını söyler', () => {
  const s = yeniSube('Deneme Şube Eksik');
  fatura({ sube: s, no: 'D-E1', tarih: '2025-09-04', matrah: 100, kdv: 10, toplam: 110, kalemler: [[10, 100, 10]] });
  fatura({ sube: s, no: 'D-E2', tarih: '2025-09-05', toplam: null });
  const r = rapor(s, '2025-09');
  assert.equal(r.a_genel[0].toplam, null);
  assert.equal(r.durum, 'kontrol_bekliyor');
  assert.equal(r.f_kontrol.find((x) => x.kod === 'eksik_tutar').adet, 1);
  assert.match(r.yonetici_ozeti.maddeler.join(' '), /hesaplanamadı/);
});

test('tarih süzgeçleri Pazartesi haftası ve ay sınırlarıyla çözülür, geçersiz aralık reddedilir', () => {
  const b = '2026-12-16';
  assert.deepEqual(AR.donemCoz({ suzgec: 'bu_hafta' }, b), { suzgec: 'bu_hafta', ay: null, bas: '2026-12-14', bit: '2026-12-20' });
  assert.deepEqual(AR.donemCoz({ suzgec: 'gecen_ay' }, b), { suzgec: 'gecen_ay', bas: '2026-11-01', bit: '2026-11-30', ay: '2026-11' });
  assert.deepEqual(AR.donemCoz({}, b), { suzgec: 'bu_ay', bas: '2026-12-01', bit: '2026-12-31', ay: '2026-12' });
  assert.deepEqual(AR.donemCoz({ bas: '2026-02-01', bit: '2026-02-28' }, b), { suzgec: 'ozel', bas: '2026-02-01', bit: '2026-02-28', ay: '2026-02' });
  assert.ok(AR.donemCoz({ bas: '2024-01-01', bit: '2026-01-01' }, b).hata);
  assert.ok(AR.donemCoz({ ay: '2026-13' }, b).hata);
  assert.ok(AR.donemCoz({ suzgec: 'yarin' }, b).hata);
});

test('API: yalnız yönetici, yalnız kendi şubesi; arşiv ve canlı hesap aynı veriyi verir', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  const sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  fatura({ sube, no: 'D-API1', tarih: '2025-05-12', matrah: 300, kdv: 30, toplam: 330, kalemler: [[10, 300, 30]], olusturma: '2025-05-12 09:00:00' });
  await AR.kapanisKuyrugunuIsle({ simdiAy: '2025-06', subeId: sube });

  assert.equal((await kasiyer.get('/api/aylik-rapor/alis?ay=2025-05')).status, 403);
  assert.equal((await eczaci.get('/api/aylik-rapor/alis/arsiv')).status, 403);
  assert.equal((await kasiyer.post('/api/aylik-rapor/alis/arsiv/2025-05/yeniden-hesapla', { aciklama: 'Deneme' })).status, 403);
  assert.equal((await admin.get('/api/aylik-rapor/alis?ay=2025-14')).status, 400);

  const arsiv = await admin.get('/api/aylik-rapor/alis?ay=2025-05');
  assert.equal(arsiv.status, 200);
  assert.equal(arsiv.data.kaynak, 'arsiv');
  assert.equal(arsiv.data.surum.surum, 1);
  assert.equal(arsiv.data.rapor.a_genel[0].toplam, 330);
  const canli = await admin.get('/api/aylik-rapor/alis?ay=2025-05&canli=1');
  assert.equal(canli.data.kaynak, 'canli');
  assert.deepEqual(canli.data.rapor, arsiv.data.rapor);
  assert.deepEqual(canli.data.arsivle_fark.eklenen_belgeler, []);
  const liste = await admin.get('/api/aylik-rapor/alis/arsiv');
  assert.ok(liste.data.aylar.some((a) => a.ay === '2025-05' && a.surum === 1 && a.surum_sayisi === 1));
  assert.equal((await admin.get('/api/aylik-rapor/alis/arsiv/2025-05/1')).data.rapor.a_genel[0].toplam, 330);
  assert.equal((await admin.post('/api/aylik-rapor/alis/arsiv/2025-05/yeniden-hesapla', { aciklama: 'x' })).status, 400);
  assert.equal((await admin.post(`/api/aylik-rapor/alis/arsiv/${AR.oAy()}/yeniden-hesapla`, { aciklama: 'Deneme düzeltme' })).status, 400);
  const elle = await admin.post('/api/aylik-rapor/alis/arsiv/2025-05/yeniden-hesapla', { aciklama: 'Deneme düzeltme' });
  assert.equal(elle.status, 200);
  assert.equal(elle.data.yeni_surum, false);
  const bugun = await admin.get('/api/aylik-rapor/alis?suzgec=bu_ay');
  assert.equal(bugun.data.kaynak, 'canli');

  const diger = yeniSube('Deneme Şube Yetki');
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(diger);
  try {
    assert.equal((await admin.get('/api/aylik-rapor/alis/arsiv/2025-05')).status, 404);
    assert.equal((await admin.get('/api/aylik-rapor/alis/arsiv/2025-05/1')).status, 404);
    const baska = await admin.get('/api/aylik-rapor/alis?ay=2025-05');
    assert.equal(baska.data.kaynak, 'canli');
    assert.deepEqual(baska.data.rapor.belge_kimlikleri, []);
    assert.deepEqual((await admin.get('/api/aylik-rapor/alis/arsiv')).data.aylar, []);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(sube);
  }
});

test('yedekten geri yükleme arşiv sürümlerini korur ve kuyruk tetikleyicileriyle çakışmaz', async () => {
  const { yedekVerisi, geriYukle } = require('../server/yedek');
  const s = yeniSube('Deneme Şube Yedek');
  fatura({ sube: s, no: 'D-YD1', tarih: '2025-04-02', matrah: 10, kdv: 1, toplam: 11, kalemler: [[10, 10, 1]], olusturma: '2025-04-02 09:00:00' });
  await AR.kapanisKuyrugunuIsle({ simdiAy: '2025-05', subeId: s });
  fatura({ sube: s, no: 'D-YD2', tarih: '2025-04-03', matrah: 10, kdv: 1, toplam: 11, kalemler: [[10, 10, 1]], olusturma: '2025-05-02 09:00:00' });
  const once = db.prepare('SELECT id, ozet FROM alis_rapor_surumleri ORDER BY id').all();
  const yedek = yedekVerisi();
  geriYukle(yedek.tablolar, yedek.ayarlar);
  assert.deepEqual(db.prepare('SELECT id, ozet FROM alis_rapor_surumleri ORDER BY id').all(), once);
  assert.equal(AR.kuyruktaMi(s, '2025-04'), true);
  assert.throws(() => db.prepare("UPDATE alis_rapor_surumleri SET durum = 'kesin'").run(), /değiştirilemez/);
});
