// Paket 11: geçmiş gerçekleşmiş maliyet ve eşdeğer depo kıyası. Bütün veriler sentetiktir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { fiyatGecmisi, depoKiyasi, zamUyarisi, alisSatirlari } = require('../server/alisGecmisi');

let sayac = 0;
function urun(ad, barkod) {
  return Number(db.prepare('INSERT INTO ilaclar (ad, barkod) VALUES (?, ?)').run(ad, barkod).lastInsertRowid);
}
function tedarikci(ad, vkn) {
  return Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(ad, vkn).lastInsertRowid);
}
// Satır: [ilac_id, miktar, birim_fiyat, { mf, kdv, barkod, birim }]
function fatura({ sube = 1, tarih, depo, vkn, durum = 'onaylandi', tip = 'alis', para = 'TRY', satirlar }) {
  sayac += 1;
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, fatura_no, tarih, tedarikci_ad, tedarikci_vkn, durum, belge_tipi, para_birimi)
    VALUES (?, 'elle', ?, ?, ?, ?, ?, ?, ?)`).run(sube, 'Deneme ' + sayac, tarih, depo, vkn, durum, tip, para).lastInsertRowid);
  const yaz = db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const kalemler = satirlar.map(([ilac, miktar, fiyat, ek = {}], i) => {
    const kdv = ek.kdv ?? 10;
    const net = Math.round(miktar * fiyat * 100) / 100;
    return Number(yaz.run(id, i + 1, 'Deneme Urun', ek.barkod ?? null, miktar, ek.mf ?? 0, ek.birim ?? 'Adet', fiyat, kdv,
      Math.round(net * kdv) / 100, net, ilac).lastInsertRowid);
  });
  return { id, kalemler };
}
function malKabul({ sube = 1, tarih, ted, faturaId = null, ilac, adet, mf = 0, fiyat }) {
  const id = Number(db.prepare(`INSERT INTO mal_kabulleri (sube_id, tedarikci_id, fatura_no, fatura_tarihi, toplam_tutar, fatura_id)
    VALUES (?, ?, ?, ?, ?, ?)`).run(sube, ted, 'Deneme Kabul ' + (++sayac), tarih, adet * fiyat, faturaId).lastInsertRowid);
  db.prepare(`INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(id, ilac, adet, mf, fiyat, Math.round((fiyat * adet / (adet + mf)) * 100) / 100);
  return id;
}

async function istemci(t) {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  return girisliIstemci(s.base, 'eczaci');
}

test('105/98/112 TL depo kıyasında 100 adetlik fark 700 TL; farklı para birimi ve ambalaj kıyasa girmez', async (t) => {
  const e = await istemci(t);
  const a = urun('Deneme Urun A', '8690000000011');
  fatura({ tarih: '2026-03-02', depo: 'Deneme Depo 1', vkn: '1111111111', satirlar: [[a, 10, 105]] });
  fatura({ tarih: '2026-03-03', depo: 'Deneme Depo 2', vkn: '2222222222', satirlar: [[a, 10, 98]] });
  fatura({ tarih: '2026-03-04', depo: 'Deneme Depo 3', vkn: '3333333333', satirlar: [[a, 10, 112]] });
  // Kıyas dışı: döviz, farklı ambalaj barkodu, koli birimi, onaysız ve iade belgeleri
  fatura({ tarih: '2026-03-05', depo: 'Deneme Depo 4', vkn: '4444444444', para: 'EUR', satirlar: [[a, 10, 3]] });
  fatura({ tarih: '2026-03-05', depo: 'Deneme Depo 5', vkn: '5555555555', satirlar: [[a, 10, 50, { barkod: '8690000000028' }]] });
  fatura({ tarih: '2026-03-05', depo: 'Deneme Depo 6', vkn: '6666666666', satirlar: [[a, 1, 900, { birim: 'Koli' }]] });
  fatura({ tarih: '2026-03-05', depo: 'Deneme Depo 7', vkn: '7777777777', durum: 'okundu', satirlar: [[a, 10, 1]] });
  fatura({ tarih: '2026-03-05', depo: 'Deneme Depo 8', vkn: '8888888888', tip: 'iade', satirlar: [[a, 10, 1]] });

  const r = await e.get(`/api/faturalar/alis-gecmisi/depo-kiyasi?bas=2026-03-01&bit=2026-03-31&vergi=haric&ilac_id=${a}`);
  assert.equal(r.status, 200);
  const try_ = r.data.urunler.filter((u) => u.para_birimi === 'TRY' && u.ambalaj === '8690000000011' && u.birim === 'adet');
  assert.equal(try_.length, 1);
  const g = try_[0];
  assert.deepEqual(g.depolar.map((d) => [d.depo, d.ortalama]), [['Deneme Depo 2', 98], ['Deneme Depo 1', 105], ['Deneme Depo 3', 112]]);
  assert.equal(g.en_dusuk_ortalama, 98);
  assert.equal(g.depolar.find((d) => d.depo === 'Deneme Depo 1').en_ucuza_gore_fark, 700);
  assert.equal(g.miktar_farki, 1400);
  assert.equal(g.olasi_tasarruf, 210);
  assert.equal(g.vergi_bazi, 'kdv_haric');
  assert.equal(g.depolar[0].son_baglanti.tur, 'fatura');
  assert.match(g.depolar[0].son_baglanti.api, /^\/api\/faturalar\/\d+$/);
  // Döviz, ambalaj ve birim ayrı gruplarda kalır; onaysız ve iade hiç görünmez
  const diger = r.data.urunler.filter((u) => u !== g && u.anahtar !== g.anahtar);
  assert.deepEqual(diger.map((u) => [u.para_birimi, u.ambalaj, u.birim, u.depo_sayisi]).sort(), [
    ['EUR', '8690000000011', 'adet', 1], ['TRY', '8690000000011', 'koli', 1], ['TRY', '8690000000028', 'adet', 1]
  ].sort());
  const depolar = r.data.urunler.flatMap((u) => u.depolar.map((d) => d.depo));
  assert.ok(!depolar.includes('Deneme Depo 7') && !depolar.includes('Deneme Depo 8'));
  assert.deepEqual(r.data.toplam_tasarruf, [{ para_birimi: 'TRY', tutar: 210 }]);
  assert.match(r.data.uyari, /güncel depo teklifi değildir/);
  assert.equal(r.data.listeler.en_cok_tasarruf[0].olasi_tasarruf, 210);
  assert.deepEqual(r.data.listeler.aylik_tasarruf, [{ ay: '2026-03', para_birimi: 'TRY', tasarruf: 210, urun: 1 }]);
  assert.equal(r.data.listeler.en_pahali_alimlar[0].depo, 'Deneme Depo 3');

  // KDV dahil bazda aynı oranla 770 TL; rapor çıktısı da aynı hesabı kullanır
  const dahil = depoKiyasi(db, 1, { bas: '2026-03-01', bit: '2026-03-31', ilac_id: String(a) });
  assert.equal(dahil.urunler.find((u) => u.depo_sayisi === 3).depolar[1].en_ucuza_gore_fark, 770);
  const rapor = await e.get(`/api/raporlar/depo-maliyet-kiyasi?bas=2026-03-01&bit=2026-03-31&vergi=haric&format=csv&ilac_id=${a}`);
  assert.equal(rapor.status, 200);
  assert.match(rapor.data, /Deneme Depo 1/);
});

test('85 TL → 104 TL maliyet artışı %22,35; eşik ayarlanabilir ve fatura satırında uyarı döner', async (t) => {
  const e = await istemci(t);
  const b = urun('Deneme Urun B', '8690000000035');
  fatura({ tarih: '2026-04-01', depo: 'Deneme Depo 1', vkn: '1111111111', satirlar: [[b, 10, 85, { kdv: 0 }]] });
  const yeni = fatura({ tarih: '2026-04-20', depo: 'Deneme Depo 2', vkn: '2222222222', durum: 'okundu', satirlar: [[b, 10, 104, { kdv: 0 }]] });

  assert.deepEqual(zamUyarisi(85, 104).degisim_yuzde, 22.35);
  const d = await e.get(`/api/faturalar/${yeni.id}`);
  assert.equal(d.status, 200);
  const k = d.data.kalemler[0].gecmis_maliyet;
  assert.equal(k.onceki, 85);
  assert.equal(k.yeni, 104);
  assert.equal(k.degisim_yuzde, 22.35);
  assert.equal(k.esik_asildi, true);
  assert.equal(k.depo_degisti, true);
  assert.equal(k.mesaj, 'Bu ürünün son alış maliyeti 85 TL idi. Yeni faturada 104 TL olarak görünüyor. Maliyet artışı %22,35.');
  assert.equal(k.onceki_baglanti.tur, 'fatura');

  assert.equal((await e.put('/api/faturalar/alis-gecmisi/esik', { esik: 'abc' })).status, 400);
  const ayar = await e.put('/api/faturalar/alis-gecmisi/esik', { esik: 25 });
  assert.equal(ayar.status, 200);
  assert.equal(ayar.data.esik, 25);
  const d2 = await e.get(`/api/faturalar/${yeni.id}`);
  assert.equal(d2.data.kalemler[0].gecmis_maliyet.esik_asildi, false);
  assert.equal(d2.data.kalemler[0].gecmis_maliyet.esik, 25);

  // Onaylandıktan sonra ürün geçmişinde son değişim aynı yüzdeyi verir
  db.prepare("UPDATE faturalar SET durum = 'onaylandi' WHERE id = ?").run(yeni.id);
  const g = await e.get(`/api/faturalar/alis-gecmisi/urun/${b}?esik=20`);
  assert.equal(g.status, 200);
  assert.equal(g.data.gruplar.length, 1);
  assert.equal(g.data.gruplar[0].son_degisim.degisim_yuzde, 22.35);
  assert.equal(g.data.gruplar[0].son_degisim.esik_asildi, true);
  assert.equal(g.data.gruplar[0].noktalar.length, 2);
  assert.equal((await e.get('/api/faturalar/alis-gecmisi/urun/999999')).status, 404);
});

test('ürün geçmişi: ilk/son/düşük/yüksek, ağırlıklı ortalama, dönem pencereleri ve aynı gün sırası', () => {
  const c = urun('Deneme Urun C', '8690000000042');
  fatura({ tarih: '2025-12-01', depo: 'Deneme Depo 1', vkn: '1111111111', satirlar: [[c, 10, 100, { kdv: 0 }]] });
  fatura({ tarih: '2026-05-10', depo: 'Deneme Depo 2', vkn: '2222222222', satirlar: [[c, 30, 120, { kdv: 0 }]] });
  const ayniGunIlk = fatura({ tarih: '2026-06-20', depo: 'Deneme Depo 1', vkn: '1111111111', satirlar: [[c, 10, 90, { kdv: 0, mf: 0 }]] });
  const ayniGunSon = fatura({ tarih: '2026-06-20', depo: 'Deneme Depo 1', vkn: '1111111111', satirlar: [[c, 10, 110, { kdv: 0, mf: 2 }]] });

  const v = fiyatGecmisi(db, 1, c, { bugun: '2026-06-30' });
  assert.equal(v.gruplar.length, 1);
  const g = v.gruplar[0];
  assert.equal(g.ilk.birim_maliyet, 100);
  assert.equal(g.son.baglanti.fatura_id, ayniGunSon.id);
  assert.equal(g.son.birim_maliyet, 91.66666667); // 1.100 TL / 12 gelen (MF dahil)
  assert.equal(g.en_dusuk.birim_maliyet, 90);
  assert.equal(g.en_dusuk.baglanti.fatura_id, ayniGunIlk.id);
  assert.equal(g.en_yuksek.birim_maliyet, 120);
  // (1.000 + 3.600 + 900 + 1.100) / (10 + 30 + 10 + 12)
  assert.equal(g.agirlikli_ortalama, 106.4516129);
  assert.equal(g.ortalama, 100.42);
  assert.equal(g.veri_tarihi, '2026-06-20');
  // 30 gün: başlangıçtan önceki son alış 120, son 91,67 → %−23,61
  assert.equal(g.pencereler.son_30_gun.referans, 120);
  assert.equal(g.pencereler.son_30_gun.degisim_yuzde, -23.61);
  // 6 ay (2025-12-30 sonrası): önceki 100 → son 91,67
  assert.equal(g.pencereler.son_6_ay.referans, 100);
  assert.equal(g.pencereler.son_6_ay.degisim_yuzde, -8.33);
  // 12 ay: pencerede ilk alış referanstır
  assert.equal(g.pencereler.son_12_ay.referans, 100);
  assert.equal(g.pencereler.son_12_ay.alim, 4);
  assert.equal(g.son_degisim.degisim_yuzde, 1.85);
  assert.equal(g.son_degisim.esik_asildi, false);
  assert.ok(g.satin_alma_notu === null || g.satin_alma_notu.depo === 'Deneme Depo 2');
  assert.equal(v.uyari, 'Geçmiş gerçekleşmiş alış maliyetidir; güncel depo teklifi değildir.');

  // Yeterli veri yoksa pencere değişimi üretilmez
  const d = urun('Deneme Urun D', '8690000000059');
  fatura({ tarih: '2026-06-01', depo: 'Deneme Depo 1', vkn: '1111111111', satirlar: [[d, 5, 40]] });
  const tek = fiyatGecmisi(db, 1, d, { bugun: '2026-06-30' }).gruplar[0];
  assert.equal(tek.pencereler.son_30_gun.degisim_yuzde, null);
  assert.equal(tek.pencereler.son_30_gun.neden, 'yetersiz_veri');
  assert.equal(tek.son_degisim.degisim_yuzde, null);
  assert.equal(tek.son_degisim.neden, 'yetersiz_veri');
});

test('bölünmüş teslimat faturadan bir kez sayılır; eski mal kabul kendi vergi grubunda, başka şube ve eksik veri dışarıda', () => {
  const e = urun('Deneme Urun E', '8690000000066');
  const ted = tedarikci('Deneme Depo 1', '1111111111');
  const f = fatura({ tarih: '2026-07-01', depo: 'Deneme Depo 1', vkn: '1111111111', satirlar: [[e, 10, 50]] });
  malKabul({ tarih: '2026-07-02', ted, faturaId: f.id, ilac: e, adet: 6, fiyat: 55 });
  malKabul({ tarih: '2026-07-05', ted, faturaId: f.id, ilac: e, adet: 4, fiyat: 55 });
  malKabul({ tarih: '2026-07-03', ted, ilac: e, adet: 8, mf: 2, fiyat: 60 });
  const sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube 2')").run().lastInsertRowid);
  fatura({ sube: sube2, tarih: '2026-07-01', depo: 'Deneme Depo 9', vkn: '9999999999', satirlar: [[e, 10, 1]] });
  fatura({ tarih: null, depo: 'Deneme Depo 1', vkn: '1111111111', satirlar: [[e, 10, 70]] });
  const eksik = fatura({ tarih: '2026-07-04', depo: 'Deneme Depo 1', vkn: '1111111111', satirlar: [[e, 10, 70]] });
  db.prepare('UPDATE fatura_kalemleri SET birim_fiyat = NULL, tutar = NULL, kdv_tutari = NULL WHERE fatura_id = ?').run(eksik.id);

  const { satirlar, kapsam_disi } = alisSatirlari(db, 1, { ilacIdler: [e], vergi: 'dahil' });
  assert.deepEqual(satirlar.map((s) => [s.kaynak, s.vergi_bazi, s.birim_maliyet]), [
    ['fatura', 'kdv_dahil', 55],
    ['mal_kabul', 'eski_kayit', 48]
  ]);
  assert.equal(kapsam_disi.tarihsiz, 1);
  assert.equal(kapsam_disi.eksik_maliyet, 1);
  const v = fiyatGecmisi(db, 1, e, { bugun: '2026-07-31' });
  assert.equal(v.gruplar.length, 2);
  assert.ok(v.gruplar.every((g) => g.alim_sayisi === 1));
});

test('tedarikçi fiyat uygunluğu yeterli kıyas yoksa değerlendirme üretmez', async (t) => {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const e = await girisliIstemci(s.base, 'eczaci');
  const ted = tedarikci('Deneme Depo Uygunluk', '1212121212');
  const f = urun('Deneme Urun F', '8690000000073');
  fatura({ tarih: '2026-08-01', depo: 'Deneme Depo Uygunluk', vkn: '1212121212', satirlar: [[f, 10, 20]] });
  fatura({ tarih: '2026-08-02', depo: 'Deneme Depo Diger', vkn: '3434343434', satirlar: [[f, 10, 22]] });
  const r = await e.get(`/api/tedarikciler/${ted}/fiyat-uygunlugu?bas=2026-08-01&bit=2026-08-31`);
  assert.equal(r.status, 200);
  assert.equal(r.data.kiyasli_urun, 1);
  assert.equal(r.data.yeterli_veri, false);
  assert.equal(r.data.en_ucuz_orani, null);
  assert.equal(r.data.ortalama_fark_yuzde, null);

  for (const [i, ad] of ['G', 'H'].entries()) {
    const u = urun('Deneme Urun ' + ad, '86900000001' + i + '0');
    fatura({ tarih: '2026-08-03', depo: 'Deneme Depo Uygunluk', vkn: '1212121212', satirlar: [[u, 10, 30]] });
    fatura({ tarih: '2026-08-04', depo: 'Deneme Depo Diger', vkn: '3434343434', satirlar: [[u, 10, 33]] });
  }
  const r2 = await e.get(`/api/tedarikciler/${ted}/fiyat-uygunlugu?bas=2026-08-01&bit=2026-08-31`);
  assert.equal(r2.data.yeterli_veri, true);
  assert.equal(r2.data.en_ucuz_orani, 100);
  assert.equal(r2.data.ortalama_fark_yuzde, 0);

  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await kasiyer.get(`/api/tedarikciler/${ted}/fiyat-uygunlugu`)).status, 403);
  assert.equal((await kasiyer.get('/api/faturalar/alis-gecmisi/depo-kiyasi')).status, 403);

  const deg = await e.get('/api/faturalar/alis-gecmisi/donem?bas=2026-08-02&bit=2026-08-31');
  assert.equal(deg.status, 200);
  assert.ok(Array.isArray(deg.data.ilk_kez_alinan));
  assert.equal((await e.get('/api/faturalar/alis-gecmisi/donem?bas=2026-09-01&bit=2026-08-01')).status, 400);
});

test('ürün bazlı geçmiş sorguları dizin kullanır (büyük tablolarda tarama yok)', () => {
  alisSatirlari(db, 1, { ilacIdler: [1] });
  const plan = (sql) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all(1, 1).map((r) => r.detail).join(' | ');
  assert.match(plan('SELECT 1 FROM faturalar f JOIN fatura_kalemleri k ON k.fatura_id = f.id WHERE f.sube_id = ? AND k.ilac_id IN (?)'), /INDEX idx_fatura_kalemleri_ilac/);
  assert.match(plan(`SELECT (SELECT x.para_birimi FROM faturalar x WHERE x.sube_id = mk.sube_id
    AND x.durum IN ('bekliyor', 'okunuyor', 'okundu', 'kontrol', 'hata', 'onaylandi') AND x.mal_kabul_id = mk.id LIMIT 1)
    FROM mal_kabulleri mk WHERE mk.sube_id = ? AND mk.id = ?`), /SEARCH x USING INDEX idx_bm_fatura/);
});
