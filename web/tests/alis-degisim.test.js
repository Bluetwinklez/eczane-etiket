const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { harcamaDegisimi, ayDegisimi } = require('../server/alisDegisim');
const { alisDonemi } = require('../server/alisDonem');

const TEMMUZ = { bas: '2026-07-01', bit: '2026-07-31' };
const AGUSTOS = { bas: '2026-08-01', bit: '2026-08-31' };
const VKN_A = '1111111111';
const VKN_B = '2222222222';
const kr = (n) => Math.round(n * 100);

let barkodSayaci = 8690000000000;
function sube() {
  return Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube')").run().lastInsertRowid);
}
function urun(ad) {
  barkodSayaci += 1;
  return Number(db.prepare('INSERT INTO ilaclar (ad, barkod) VALUES (?, ?)').run(ad, String(barkodSayaci)).lastInsertRowid);
}

// kalemler: { ilac, miktar, mf, fiyat, tutar, oran, kdv }
function fatura(subeId, { no, tarih, vkn = VKN_A, durum = 'onaylandi', tip = 'alis', tur = null, matrah, kdv, toplam, kalemler = [] }) {
  const id = Number(db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, fatura_no, tarih, tedarikci_vkn, tedarikci_ad, durum, belge_tipi, belge_turu, para_birimi, kdv_haric, kdv, toplam)
    VALUES (?, 'elle', ?, ?, ?, ?, ?, ?, ?, 'TRY', ?, ?, ?)`)
    .run(subeId, no, tarih, vkn, 'Deneme Depo ' + vkn.slice(0, 1), durum, tip, tur, matrah, kdv, toplam).lastInsertRowid);
  const yaz = db.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  kalemler.forEach((k, i) => yaz.run(id, i + 1, 'Deneme Satır ' + (i + 1), k.miktar ?? null, k.mf ?? 0, k.fiyat ?? null,
    k.oran ?? null, k.kdv ?? null, k.tutar ?? null, k.ilac ?? null));
  return id;
}

const bilesen = (sonuc, kod) => sonuc.bilesenler.find((b) => b.kod === kod).tutar;
function kurusToplami(s) {
  return s.bilesenler.reduce((t, b) => t + kr(b.tutar), 0) + kr(s.aciklanamayan.tutar);
}

// TEST 8 verisi: Ağustos TEST 6 belgeleridir (17.850,00 TL). Temmuz 17.478,50 TL.
function test8(subeId) {
  const [u1, u2, u3] = [urun('Deneme Urun 1'), urun('Deneme Urun 2'), urun('Deneme Urun 3')];
  fatura(subeId, { no: 'Deneme T1', tarih: '2026-07-10', matrah: 10435, kdv: 1043.5, toplam: 11478.5, kalemler: [
    { ilac: u1, miktar: 100, fiyat: 100, tutar: 10000, oran: 10, kdv: 1000 },
    { ilac: u2, miktar: 6, fiyat: 72.5, tutar: 435, oran: 10, kdv: 43.5 }] });
  fatura(subeId, { no: 'Deneme T2', tarih: '2026-07-12', vkn: VKN_B, matrah: 5000, kdv: 1000, toplam: 6000, kalemler: [
    { ilac: u3, miktar: 50, fiyat: 100, tutar: 5000, oran: 20, kdv: 1000 }] });
  fatura(subeId, { no: 'Deneme A', tarih: '2026-08-05', matrah: 11000, kdv: 1100, toplam: 12100, kalemler: [
    { ilac: u1, miktar: 104, fiyat: 100, tutar: 10400, oran: 10, kdv: 1040 },
    { ilac: u2, miktar: 6, fiyat: 100, tutar: 600, oran: 10, kdv: 60 }] });
  fatura(subeId, { no: 'Deneme B', tarih: '2026-08-06', vkn: VKN_B, matrah: 5000, kdv: 1000, toplam: 6000, kalemler: [
    { ilac: u3, miktar: 50, fiyat: 100, tutar: 5000, oran: 20, kdv: 1000 }] });
  fatura(subeId, { no: 'Deneme İade', tarih: '2026-08-07', tip: 'iade', matrah: 300, kdv: 60, toplam: 360 });
  fatura(subeId, { no: 'Deneme Fark', tarih: '2026-08-08', tip: 'fiyat_farki', matrah: 100, kdv: 10, toplam: 110 });
  fatura(subeId, { no: 'Deneme Taslak', tarih: '2026-08-09', durum: 'okundu', matrah: 900, kdv: 0, toplam: 900 });
}

test('TEST 8: 17.478,50 → 17.850,00 farkı +400 +165 −300 +100 +6,50 = +371,50 TL', () => {
  const s = sube();
  test8(s);
  const r = harcamaDegisimi(s, { onceki: TEMMUZ, guncel: AGUSTOS });
  assert.equal(r.para_birimleri.length, 1);
  const t = r.para_birimleri[0];
  assert.equal(t.onceki_toplam, 17478.5);
  assert.equal(t.guncel_toplam, 17850);
  // Resmî kesinleşmiş alış ile aynı belge kümesi.
  assert.equal(t.guncel_toplam, alisDonemi(s, AGUSTOS).para_birimleri[0].toplam);
  assert.equal(t.toplam_fark, 371.5);
  assert.equal(t.yon, 'artirdi');
  assert.deepEqual(Object.fromEntries(t.bilesenler.map((b) => [b.kod, b.tutar])), {
    miktar: 400, birim_maliyet: 165, yeni_urun: 0, cikan_urun: 0, urune_baglanmamis: 0,
    iade: -300, fiyat_farki: 100, gider_belgesi: 0, kdv: 6.5, eski_mal_kabul: 0
  });
  assert.deepEqual(t.aciklanamayan, { tutar: 0, yon: 'etkisiz', nedenler: [] });
  assert.equal(kurusToplami(t), kr(371.5));
  assert.equal(t.degisim_yuzde, 2.13);
  assert.equal(t.bilesenler.find((b) => b.kod === 'iade').yon, 'azaltti');
  assert.match(t.bilesenler.find((b) => b.kod === 'miktar').metin, /^Miktar etkisi alışı 400,00 TRY artırdı\.$/);
  // Onaysız 900 TL hesaba girmez, ayrıca bildirilir.
  assert.equal(r.guncel_donem.onaysiz_belge, 1);
  assert.equal(r.guncel_donem.kontrol_bekliyor, true);
  assert.deepEqual(t.urun_sayilari, { ortak: 3, yeni: 0, cikan: 0 });
  const u2 = t.urunler.find((u) => u.ad === 'Deneme Urun 2');
  assert.deepEqual([u2.q1, u2.p1, u2.q2, u2.p2, u2.miktar_etkisi, u2.birim_maliyet_etkisi], [6, 72.5, 6, 100, 0, 165]);
});

test('sentetik q/p satırları: bileşenler, alt kırılım ve açıklanamayan kuruşu kuruşuna toplanır', () => {
  const s = sube();
  const [x, y, z, w] = [urun('Deneme Urun X'), urun('Deneme Urun Y'), urun('Deneme Urun Z'), urun('Deneme Urun W')];
  // X: 10+1 MF, 120 TL, 100 TL iskonto → p1 = 100. Sonra 10+0, 130 TL, %10 iskonto → p2 = 117.
  // Y: q1 = 3, 100 TL → p1 = 33,333…; q2 = 7, 250 TL. Yuvarlama artığı birim maliyet etkisinde kalır.
  fatura(s, { no: 'Deneme Önceki 1', tarih: '2026-07-03', matrah: 1600, kdv: 160, toplam: 1760, kalemler: [
    { ilac: x, miktar: 10, mf: 1, fiyat: 120, tutar: 1100, oran: 10, kdv: 110 },
    { ilac: y, miktar: 3, fiyat: 100 / 3, tutar: 100, oran: 10, kdv: 10 },
    { ilac: w, miktar: 4, fiyat: 100, tutar: 400, oran: 10, kdv: 40 }] });
  // Başlıkta satırlarda olmayan 5 TL var: açıklanamayan farka gider.
  fatura(s, { no: 'Deneme Güncel 1', tarih: '2026-08-03', vkn: VKN_B, matrah: 1875, kdv: 187.5, toplam: 2062.5, kalemler: [
    { ilac: x, miktar: 10, fiyat: 130, tutar: 1170, oran: 10, kdv: 117 },
    { ilac: y, miktar: 7, fiyat: 250 / 7, tutar: 250, oran: 10, kdv: 25 },
    { ilac: z, miktar: 2, fiyat: 200, tutar: 400, oran: 10, kdv: 40 },
    { miktar: 1, fiyat: 50, tutar: 50, oran: 10, kdv: 5 }] });
  fatura(s, { no: 'Deneme Gider', tarih: '2026-08-04', tur: 'genel_gider', matrah: 200, kdv: 40, toplam: 240 });
  // KDV hariç tutarı kayıtlı olmayan belge: tutarı biliniyor ama ayrıştırılamıyor.
  fatura(s, { no: 'Deneme Eksik', tarih: '2026-08-05', matrah: null, kdv: null, toplam: 30 });

  const t = harcamaDegisimi(s, { onceki: TEMMUZ, guncel: AGUSTOS }).para_birimleri[0];
  assert.equal(t.onceki_toplam, 1760);
  assert.equal(t.guncel_toplam, 2332.5);
  assert.equal(t.toplam_fark, 572.5);
  assert.equal(bilesen(t, 'miktar'), 33.33);
  assert.equal(bilesen(t, 'birim_maliyet'), 186.67);
  assert.equal(bilesen(t, 'yeni_urun'), 400);
  assert.equal(bilesen(t, 'cikan_urun'), -400);
  assert.equal(bilesen(t, 'urune_baglanmamis'), 50);
  assert.equal(bilesen(t, 'gider_belgesi'), 200);
  assert.equal(bilesen(t, 'kdv'), 67.5);
  assert.equal(t.aciklanamayan.tutar, 35);
  assert.deepEqual(t.aciklanamayan.nedenler.map((n) => [n.kod, n.tutar]), [['baslik_satir_farki', 5], ['dogrulanamayan_belge', 30]]);
  assert.equal(kurusToplami(t), kr(t.toplam_fark));

  // İskonto, MF ve tedarikçi kırılımı birim maliyet etkisinin içindedir; toplama ikinci kez girmez.
  const alt = t.alt_kirilim.birim_maliyet;
  // X: 83,33 + (−19,70) + 106,37; Y yalnızca liste fiyatı: 16,67.
  assert.deepEqual([alt.liste_fiyati, alt.iskonto, alt.mal_fazlasi], [100, -19.7, 106.37]);
  assert.equal(kr(alt.liste_fiyati) + kr(alt.iskonto) + kr(alt.mal_fazlasi) + kr(alt.belirlenemeyen), kr(bilesen(t, 'birim_maliyet')));
  assert.equal(alt.belirlenemeyen, 0);
  assert.equal(t.alt_kirilim.tedarikci_degisen_urunler.urun_sayisi, 2);
  assert.equal(t.alt_kirilim.tedarikci_degisen_urunler.tutar, bilesen(t, 'birim_maliyet'));
  const ux = t.urunler.find((u) => u.ad === 'Deneme Urun X');
  assert.deepEqual([ux.q1, ux.p1, ux.q2, ux.p2, ux.miktar_etkisi, ux.birim_maliyet_etkisi], [11, 100, 10, 117, -100, 170]);
  assert.deepEqual(t.urun_sayilari, { ortak: 2, yeni: 1, cikan: 1 });
});

test('MF kırılımı tek üründe liste fiyatı, iskonto ve mal fazlası parçalarına ayrılır', () => {
  const s = sube();
  const x = urun('Deneme Urun MF');
  fatura(s, { no: 'Deneme MF 1', tarih: '2026-07-03', matrah: 1100, kdv: 110, toplam: 1210, kalemler: [
    { ilac: x, miktar: 10, mf: 1, fiyat: 120, tutar: 1100, oran: 10, kdv: 110 }] });
  fatura(s, { no: 'Deneme MF 2', tarih: '2026-08-03', matrah: 1170, kdv: 117, toplam: 1287, kalemler: [
    { ilac: x, miktar: 10, fiyat: 130, tutar: 1170, oran: 10, kdv: 117 }] });
  const t = harcamaDegisimi(s, { onceki: TEMMUZ, guncel: AGUSTOS }).para_birimleri[0];
  assert.equal(bilesen(t, 'miktar'), -100);
  assert.equal(bilesen(t, 'birim_maliyet'), 170);
  assert.deepEqual(t.alt_kirilim.birim_maliyet, { liste_fiyati: 83.33, iskonto: -19.7, mal_fazlasi: 106.37, belirlenemeyen: 0 });
  assert.deepEqual(t.alt_kirilim.tedarikci_degisen_urunler, { tutar: 0, urun_sayisi: 0 });
  assert.equal(kurusToplami(t), kr(77));
});

test('sıfır tabanda yüzde boş, eksik tutar sıfır sayılmaz', () => {
  const s = sube();
  const x = urun('Deneme Urun Yeni');
  fatura(s, { no: 'Deneme Yeni', tarih: '2026-08-03', matrah: 500, kdv: 50, toplam: 550, kalemler: [
    { ilac: x, miktar: 5, fiyat: 100, tutar: 500, oran: 10, kdv: 50 }] });
  const r = harcamaDegisimi(s, { onceki: TEMMUZ, guncel: AGUSTOS });
  const t = r.para_birimleri[0];
  assert.equal(r.onceki_donem.bos, true);
  assert.equal(t.onceki_toplam, 0);
  assert.equal(t.toplam_fark, 550);
  assert.equal(t.degisim_yuzde, null);
  assert.equal(bilesen(t, 'yeni_urun'), 500);
  assert.equal(bilesen(t, 'kdv'), 50);
  assert.equal(r.toplam_harcama.degisim_yuzde, null);

  // Önceki dönemde tutarı eksik onaylı belge: fark üretilmez.
  fatura(s, { no: 'Deneme Tutarsız', tarih: '2026-07-05', matrah: null, kdv: null, toplam: null });
  const eksik = harcamaDegisimi(s, { onceki: TEMMUZ, guncel: AGUSTOS }).para_birimleri[0];
  assert.equal(eksik.hesaplanabilir, false);
  assert.equal(eksik.onceki_toplam, null);
  assert.equal(eksik.toplam_fark, null);
  assert.equal(eksik.degisim_yuzde, null);
  assert.equal(eksik.bilesenler, undefined);
});

test('gider kayıtları ayrı gösterilir, alışa bağlı gider ikinci kez sayılmaz; dönem sınırı denetlenir', () => {
  const s = sube();
  const gf = fatura(s, { no: 'Deneme Kira', tarih: '2026-08-02', tur: 'genel_gider', matrah: 1000, kdv: 200, toplam: 1200 });
  const gider = db.prepare(`INSERT INTO giderler (sube_id, kategori, tutar, tarih, kaynak_fatura_id) VALUES (?, ?, ?, ?, ?)`);
  gider.run(s, 'kira', 1200, '2026-08-02', gf);
  gider.run(s, 'fatura', 300, '2026-07-10', null);
  gider.run(s, 'fatura', 450.25, '2026-08-10', null);
  const r = harcamaDegisimi(s, { onceki: TEMMUZ, guncel: AGUSTOS });
  assert.equal(r.giderler.toplam_fark, 150.25);
  assert.equal(r.giderler.alista_sayilan.guncel, 1200);
  assert.equal(bilesen(r.para_birimleri[0], 'gider_belgesi'), 1000);
  assert.equal(r.toplam_harcama.onceki, 300);
  assert.equal(r.toplam_harcama.guncel, 1650.25);
  assert.equal(r.toplam_harcama.fark, 1350.25);

  assert.match(harcamaDegisimi(s, { onceki: AGUSTOS, guncel: TEMMUZ }).hata, /önce bitmeli/);
  assert.match(harcamaDegisimi(s, { onceki: { bas: '2026-01-01', bit: '2026-06-30' }, guncel: AGUSTOS }).hata, /en çok 92 gün/);
  assert.match(harcamaDegisimi(s, { onceki: { bas: '2026-07-40', bit: '2026-07-31' }, guncel: AGUSTOS }).hata, /kontrol edin/);
});

test('API: yönetici aylık harcama değişimini alır, yetkisiz ve hatalı istek reddedilir', async (t) => {
  const srv = await sunucuBaslat();
  t.after(srv.kapat);
  const admin = await girisliIstemci(srv.base, 'admin');
  const eczaci = await girisliIstemci(srv.base, 'eczaci');
  const subeId = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  const x = urun('Deneme Urun API');
  fatura(subeId, { no: 'Deneme API 1', tarih: '2021-02-10', matrah: 100, kdv: 10, toplam: 110, kalemler: [
    { ilac: x, miktar: 1, fiyat: 100, tutar: 100, oran: 10, kdv: 10 }] });
  fatura(subeId, { no: 'Deneme API 2', tarih: '2021-03-10', matrah: 300, kdv: 30, toplam: 330, kalemler: [
    { ilac: x, miktar: 2, fiyat: 150, tutar: 300, oran: 10, kdv: 30 }] });

  const res = await admin.get('/api/aylik-rapor/harcama-degisimi?ay=2021-03');
  assert.equal(res.status, 200);
  assert.equal(res.data.onceki_ay, '2021-02');
  assert.equal(res.data.ay_tamamlanmadi, false);
  assert.deepEqual(res.data.para_birimleri, ayDegisimi(subeId, '2021-03').para_birimleri);
  const tr = res.data.para_birimleri[0];
  assert.equal(tr.toplam_fark, 220);
  assert.equal(bilesen(tr, 'miktar'), 100);
  assert.equal(bilesen(tr, 'birim_maliyet'), 100);
  assert.equal(bilesen(tr, 'kdv'), 20);
  assert.equal(tr.degisim_yuzde, 200);

  const iki = await admin.get('/api/aylik-rapor/harcama-degisimi?ay=2021-03&onceki=2021-01');
  assert.equal(iki.data.para_birimleri[0].toplam_fark, 330);

  assert.equal((await eczaci.get('/api/aylik-rapor/harcama-degisimi?ay=2021-03')).status, 403);
  for (const sorgu of ['ay=2021-13', 'ay=2999-01', 'ay=2021-03&onceki=2021-03', 'ay=2021-03&onceki=abc']) {
    assert.equal((await admin.get('/api/aylik-rapor/harcama-degisimi?' + sorgu)).status, 400, sorgu);
  }
});
