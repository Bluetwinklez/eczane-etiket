// Faturasız girişi faturaya bağlama, kısa miat uyarısı ve koli -> kutu çevirme. Yalnızca sentetik veri.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, ayarYaz } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { ayEkle, sktDurumu } = require('../server/sktUyari');
const { koliTuru } = require('../server/koliCarpani');

let s, e, sayac = 0;
test.before(async () => { s = await sunucuBaslat(); e = await girisliIstemci(s.base, 'eczaci'); });
test.after(() => s.kapat());

const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const bir = (sql, ...p) => { const r = db.prepare(sql).get(...p); return r && { ...r }; };
const urun = (alis = 5) => ekle('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, 200)', `SENTETİK EK ${++sayac}`, `99${String(sayac).padStart(11, '0')}`, alis);
const depo = () => { const n = ++sayac; return { vkn: String(7100000000 + n), ad: `Sentetik Ek Depo ${n}`, id: ekle('INSERT INTO tedarikciler (firma_adi, vergi_no, vade_gun) VALUES (?, ?, 30)', `Sentetik Ek Depo ${n}`, String(7100000000 + n)) }; };
function fatura(ted, kalemler, ek = {}) {
  const net = kalemler.reduce((t, k) => t + k.miktar * k.fiyat, 0);
  const iskonto = ek.iskonto || 0;
  const matrah = net - iskonto;
  const kdv = matrah / 10;
  const f = { fatura_no: `EK-${++sayac}`, tarih: yerelGun(-2), vade_tarihi: yerelGun(40), odeme_sekli: 'vadeli', durum: 'onaylandi', para_birimi: 'TRY', ...ek };
  const id = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, vade_tarihi, odeme_sekli, para_birimi, kdv_haric, iskonto, kdv, toplam)
    VALUES (1, 'elle', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, f.durum, ted.ad, ted.vkn, f.fatura_no, f.tarih, f.vade_tarihi, f.odeme_sekli, f.para_birimi, matrah, iskonto || null, kdv, matrah + kdv);
  const ids = kalemler.map((k, i) => ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari, ilac_id, parti_no, skt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 10, ?, ?, ?, ?)`, id, i + 1, `Satır ${i + 1}`, k.miktar, k.mf || 0, k.birim ?? 'KUTU', k.fiyat, k.miktar * k.fiyat, k.miktar * k.fiyat / 10, k.ilac, k.parti_no || null, k.skt || null));
  return { id, ids, no: f.fatura_no, toplam: matrah + kdv };
}
async function giris(ted, kalemler, ek = {}) {
  const r = await e.post('/api/mal-kabul', { tedarikci_id: ted?.id ?? null, kalemler, ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}
const bagla = (kabul, f, ek = {}, kim = e) => kim.post(`/api/mal-kabul/${kabul.id}/faturaya-bagla`, { fatura_id: f.id, ...ek });
const stok = (id) => bir('SELECT COALESCE(SUM(stok), 0) AS n FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1', id).n;
const parti = (id) => bir('SELECT COALESCE(SUM(miktar), 0) AS n FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1', id).n;
const alis = (id) => bir('SELECT alis_fiyati AS n FROM ilaclar WHERE id = ?', id).n;
const bakiye = (ted) => bir(`SELECT COALESCE(SUM(CAST(round((CASE WHEN tip = 'fatura' THEN tutar ELSE -tutar END) * 100) AS INTEGER)), 0) AS n
  FROM tedarikci_hareketleri WHERE sube_id = 1 AND tedarikci_id = ?`, ted.id).n;
// Geri almada birebir dönmesi gereken durum
const goruntu = (kabul, f, ilaclar, ted) => ({
  kabul: bir('SELECT * FROM mal_kabulleri WHERE id = ?', kabul.id),
  kalemler: db.prepare('SELECT * FROM mal_kabul_kalemleri WHERE mal_kabul_id = ? ORDER BY id').all(kabul.id).map((k) => ({ ...k })),
  fatura: bir('SELECT mal_kabul_id, siparis_id, tedarikci_hareket_id, ters_islem_hareket_id, vade_tarihi, vade_hesaplanan, durum, toplam FROM faturalar WHERE id = ?', f.id),
  stok: ilaclar.map(stok), parti: ilaclar.map(parti), alis: ilaclar.map(alis), bakiye: bakiye(ted)
});
const acikBorclar = (kabul) => db.prepare(`SELECT h.tutar, h.vade_tarihi, h.belge_no FROM tedarikci_hareketleri h WHERE h.mal_kabul_id = ? AND h.ters_hareket_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri r WHERE r.ters_hareket_id = h.id)`).all(kabul.id).map((h) => ({ ...h }));

test('bağlama: stok artmaz, belge iskontosu ve MF maliyete girer, borç faturanın tutarı olur, geri alma her şeyi eski hâline getirir', async () => {
  const [a, b, ted] = [urun(5), urun(7), depo()];
  // 10+2 gelen mal 12 ücretli kutu olarak, tahmini fiyatla ve borç yazılarak girilmiş
  const kabul = await giris(ted, [{ ilac_id: a, adet: 12, alis_fiyati: 9, parti_no: 'L1', skt: '2032-01-31' }, { ilac_id: b, adet: 5, alis_fiyati: 8 }]);
  const f = fatura(ted, [{ ilac: a, miktar: 10, mf: 2, fiyat: 12 }, { ilac: b, miktar: 5, fiyat: 16 }], { iskonto: 20 });
  const once = goruntu(kabul, f, [a, b], ted);
  assert.equal(once.bakiye, 14800);

  const liste = await e.get(`/api/mal-kabul/faturasiz-adaylar?fatura_id=${f.id}`);
  assert.equal(liste.status, 200, JSON.stringify(liste.data));
  assert.deepEqual(liste.data.adaylar.map((x) => [x.id, x.tam, x.yazili_borc]), [[kabul.id, true, 148]]);

  const r = await bagla(kabul, f, { revizyon: liste.data.revizyon });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([stok(a), stok(b), parti(a), parti(b)], [...once.stok, ...once.parti]);
  assert.equal(bakiye(ted), 19800, 'KDV dahil ödenecek: (200 - 20) x 1,10');
  assert.deepEqual(acikBorclar(kabul), [{ tutar: 198, vade_tarihi: yerelGun(40), belge_no: f.no }]);
  const satirlar = db.prepare('SELECT ilac_id, adet, mf, birim_maliyet, fatura_kalem_id FROM mal_kabul_kalemleri WHERE mal_kabul_id = ? ORDER BY id').all(kabul.id).map((k) => ({ ...k }));
  // a: 120 - 12 = 108 x 1,1 = 118,80 / 12 = 9,90; b: 80 - 8 = 72 x 1,1 = 79,20 / 5 = 15,84
  assert.deepEqual(satirlar, [{ ilac_id: a, adet: 10, mf: 2, birim_maliyet: 9.9, fatura_kalem_id: f.ids[0] }, { ilac_id: b, adet: 5, mf: 0, birim_maliyet: 15.84, fatura_kalem_id: f.ids[1] }]);
  assert.deepEqual([alis(a), alis(b)], [9.9, 15.84]);
  const detay = (await e.get(`/api/faturalar/${f.id}`)).data;
  assert.equal(detay.mal_kabul_id, kabul.id);
  assert.deepEqual([detay.cari.tutar, detay.cari.kalan], [198, 198], 'terslenen eski borç faturanın cari özetine karışmaz');

  // Çift tıklama / ikinci sekme: ikinci borç yazılmaz
  const iki = await bagla(kabul, f, { revizyon: liste.data.revizyon });
  assert.deepEqual([iki.status, iki.data.tekrar], [200, true]);
  assert.equal(bakiye(ted), 19800);

  const g = await e.post(`/api/faturalar/${f.id}/stok-girisini-geri-al`, { gerekce: 'Yanlış giriş seçildi' });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.equal(g.data.baglanti_kaldirildi, true);
  assert.equal(g.data.geri_alinan_adet, 0);
  assert.deepEqual(goruntu(kabul, f, [a, b], ted), once);
  assert.deepEqual(acikBorclar(kabul), [{ tutar: 148, vade_tarihi: ayFarki(), belge_no: null }]);
  // Geçmiş silinmez: eski borç + tersi + fatura borcu + tersi + geri yazılan borç
  assert.equal(bir('SELECT COUNT(*) AS n FROM tedarikci_hareketleri WHERE tedarikci_id = ?', ted.id).n, 5);

  // Yeniden bağlanabilir; bağlantısı kalkan giriş de olağan yolla geri alınabilir
  assert.equal((await bagla(kabul, f)).status, 200);
  assert.equal(bakiye(ted), 19800);
  assert.equal((await e.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'Bağlantı kalksın' })).data.baglanti_kaldirildi, true);
  const tam = await e.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'Mal da çıksın' });
  assert.equal(tam.status, 200, JSON.stringify(tam.data));
  assert.deepEqual([stok(a), stok(b), bakiye(ted), alis(a), alis(b)], [0, 0, 0, 5, 7]);
});
const ayFarki = () => yerelGun(30);

test('borç yazılmamış (tedarikçisiz) giriş peşin faturaya bağlanır: borç ve ödeme birlikte yazılır, geri almada ikisi de kapanır', async () => {
  const [a, ted] = [urun(), depo()];
  const kabul = await giris(null, [{ ilac_id: a, adet: 4, alis_fiyati: 10 }], { alis_fiyati_guncelle: false });
  const f = fatura(ted, [{ ilac: a, miktar: 4, fiyat: 10 }], { odeme_sekli: 'pesin' });
  const once = goruntu(kabul, f, [a], ted);
  assert.equal((await bagla(kabul, f)).status, 200);
  const h = db.prepare('SELECT tip, tutar FROM tedarikci_hareketleri WHERE tedarikci_id = ? ORDER BY id').all(ted.id).map((x) => [x.tip, x.tutar]);
  assert.deepEqual(h, [['fatura', 44], ['odeme', 44]]);
  assert.equal(bir('SELECT tedarikci_id FROM mal_kabulleri WHERE id = ?', kabul.id).tedarikci_id, ted.id);
  assert.equal(alis(a), 11);
  assert.equal((await e.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'Bağlantı kalksın' })).status, 200);
  assert.deepEqual(goruntu(kabul, f, [a], ted), once);
});

test('eksik ve fazla: eksik kutu parçalı teslimde kalır, sonradan gelince borç tam fatura tutarı olur; fazla kutu onay ister', async () => {
  const [a, b, ted] = [urun(), urun(), depo()];
  const kabul = await giris(ted, [{ ilac_id: a, adet: 6, alis_fiyati: 10 }, { ilac_id: b, adet: 3, alis_fiyati: 10 }]);
  const f = fatura(ted, [{ ilac: a, miktar: 10, fiyat: 10 }]);
  const once = goruntu(kabul, f, [a, b], ted);
  const u = (await e.get(`/api/mal-kabul/faturasiz-adaylar?fatura_id=${f.id}`)).data.adaylar[0].urunler;
  assert.deepEqual(u.map((x) => [x.ilac_id, x.girilen, x.faturada, x.eksik, x.fazla]), [[a, 6, 10, 4, 0], [b, 3, 0, 0, 3]]);
  const red = await bagla(kabul, f);
  assert.deepEqual([red.status, red.data.kod], [409, 'fazla_teslim']);
  assert.deepEqual(goruntu(kabul, f, [a, b], ted), once, 'red hiçbir şeyi değiştirmez');
  const r = await bagla(kabul, f, { fazla_onay: true });
  assert.deepEqual([r.status, r.data.tam], [200, false]);
  assert.equal(bakiye(ted), 6600, 'teslim edilen 6/10 pay');
  assert.equal(bir('SELECT mal_kabul_id AS n FROM faturalar WHERE id = ?', f.id).n, null);
  const uclu = (await e.get(`/api/mal-kabul/uclu?fatura_id=${f.id}`)).data.kalemler;
  assert.deepEqual(uclu.map((k) => [k.fatura_teslim.adet, k.fatura_eksik.adet]), [[6, 4]]);
  // Kalan 4 kutu olağan yoldan gelir
  const kalan = await giris(ted, [{ ilac_id: a, adet: 4, alis_fiyati: 11, fatura_kalem_id: f.ids[0] }], { fatura_id: f.id });
  assert.equal(bakiye(ted), 11000);
  assert.equal(bir('SELECT mal_kabul_id AS n FROM faturalar WHERE id = ?', f.id).n, kalan.id);
  assert.equal(stok(a), 10);
  // Hepsini geri al: yeni teslim stoktan düşer, eski giriş kalır
  const g = await e.post(`/api/faturalar/${f.id}/stok-girisini-geri-al`, { gerekce: 'Hepsini geri al' });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.equal(g.data.geri_alinan_adet, 4);
  assert.deepEqual(goruntu(kabul, f, [a, b], ted), once);
});

test('bir giriş satırı iki fatura satırına bölünür, aynı parti önce eşleşir, geri almada eklenen satır silinir', async () => {
  const [a, ted] = [urun(), depo()];
  const kabul = await giris(ted, [{ ilac_id: a, adet: 8, alis_fiyati: 1, parti_no: 'P2', skt: '2032-05-31' }], { alis_dususu_onay: true });
  const f = fatura(ted, [{ ilac: a, miktar: 5, fiyat: 10, parti_no: 'P1' }, { ilac: a, miktar: 5, fiyat: 20, parti_no: 'P2' }]);
  const once = goruntu(kabul, f, [a], ted);
  assert.equal((await bagla(kabul, f)).status, 200);
  assert.deepEqual(db.prepare('SELECT adet, birim_maliyet, fatura_kalem_id FROM mal_kabul_kalemleri WHERE mal_kabul_id = ? ORDER BY id').all(kabul.id).map((k) => ({ ...k })),
    [{ adet: 5, birim_maliyet: 22, fatura_kalem_id: f.ids[1] }, { adet: 3, birim_maliyet: 11, fatura_kalem_id: f.ids[0] }]);
  assert.equal(bakiye(ted), 14300, '110 + 55 x 3/5');
  assert.equal((await e.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'Bağlantı kalksın' })).status, 200);
  assert.deepEqual(goruntu(kabul, f, [a], ted), once);
});

test('arada satılan ve depoya iade edilen mal bağlamayı da geri almayı da bozmaz; stok eksiye inmez', async () => {
  const [a, ted] = [urun(), depo()];
  const kabul = await giris(ted, [{ ilac_id: a, adet: 5, alis_fiyati: 10, parti_no: 'S1', skt: '2032-02-28' }]);
  const p = bir('SELECT id FROM ilac_partileri WHERE ilac_id = ?', a).id;
  const iade = await e.post('/api/depo-iade', { tedarikci_id: ted.id, belge_no: `IA-${sayac}`, kalemler: [{ parti_id: p, adet: 1 }] });
  assert.equal(iade.status, 201, JSON.stringify(iade.data));
  assert.equal(bakiye(ted), 4000);
  db.prepare('UPDATE ilac_stok SET stok = 0 WHERE ilac_id = ?').run(a); // kalan 4 kutu satıldı
  db.prepare('UPDATE ilac_partileri SET miktar = 0 WHERE ilac_id = ?').run(a);
  const f = fatura(ted, [{ ilac: a, miktar: 5, fiyat: 20 }]);
  const once = goruntu(kabul, f, [a], ted);
  assert.equal((await bagla(kabul, f)).status, 200);
  assert.equal(stok(a), 0);
  assert.equal(bakiye(ted), 10000, 'fatura 110 TL borç, 10 TL iade alacağı ayrı durur');
  const g = await e.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'Bağlantı kalksın' });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.deepEqual(goruntu(kabul, f, [a], ted), once);
});

test('daha yeni bir alış fiyatı varsa katalog fiyatı ezilmez; geri alma zinciri bozmaz', async () => {
  const [a, ted] = [urun(5), depo()];
  const eski = await giris(ted, [{ ilac_id: a, adet: 2, alis_fiyati: 10 }]);
  const yeni = await giris(ted, [{ ilac_id: a, adet: 3, alis_fiyati: 30 }]);
  const f = fatura(ted, [{ ilac: a, miktar: 2, fiyat: 20 }]);
  const once = goruntu(yeni, f, [a], ted);
  const r = await bagla(eski, f);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(alis(a), 30);
  assert.equal(r.data.uyarilar.length, 1);
  assert.equal(bir('SELECT onceki_alis_fiyati AS n FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?', yeni.id).n, 22, 'yeni giriş geri alınırsa fatura fiyatına inilir');
  assert.equal((await e.post(`/api/mal-kabul/${eski.id}/geri-al`, { neden: 'Bağlantı kalksın' })).status, 200);
  assert.deepEqual(goruntu(yeni, f, [a], ted), once);
});

test('bağlama redleri: başka tedarikçi, bağlı giriş, eski giriş, onaysız fatura, eski revizyon, kilitli dönem, rol ve şube', async () => {
  const [a, ted, ted2] = [urun(), depo(), depo()];
  const kabul = await giris(ted, [{ ilac_id: a, adet: 2, alis_fiyati: 10 }]);
  const red = async (f, durum, kod, ek, kim, k = kabul) => {
    const r = await bagla(k, f, ek, kim);
    assert.deepEqual([r.status, r.data.kod], [durum, kod], JSON.stringify(r.data));
  };
  const kalem = [{ ilac: a, miktar: 2, fiyat: 10 }];
  await red(fatura(ted2, kalem), 409, 'farkli_tedarikci');
  assert.deepEqual((await e.get(`/api/mal-kabul/faturasiz-adaylar?fatura_id=${fatura(ted2, kalem).id}`)).data.adaylar, []);
  await red(fatura(ted, kalem, { durum: 'okundu' }), 409, 'fatura_onaysiz');
  await red(fatura(ted, kalem, { para_birimi: 'USD' }), 409, 'fatura_doviz');
  await red(fatura(ted, [{ ilac: urun(), miktar: 2, fiyat: 10 }]), 409, 'ortak_urun_yok');
  const f = fatura(ted, kalem);
  await red(f, 409, 'revizyon_cakismasi', { revizyon: 99 });
  await red({ id: 999999 }, 404, undefined);
  await red(f, 403, undefined, {}, await girisliIstemci(s.base, 'kasiyer'));
  const sube2 = ekle("INSERT INTO subeler (ad) VALUES ('Sentetik Ek Şube')");
  await red(f, 404, undefined, {}, e, { id: ekle('INSERT INTO mal_kabulleri (sube_id, tedarikci_id) VALUES (?, ?)', sube2, ted.id) });
  const tarih = bir('SELECT tarih FROM mal_kabulleri WHERE id = ?', kabul.id).tarih;
  db.prepare("UPDATE mal_kabulleri SET tarih = datetime('now', '-70 days') WHERE id = ?").run(kabul.id);
  await red(f, 409, 'cok_eski');
  db.prepare('UPDATE mal_kabulleri SET tarih = ? WHERE id = ?').run(tarih, kabul.id);
  const kilitle = (gun) => ayarYaz('donem_kilidi', gun);
  try {
    kilitle(yerelGun(-1));
    await red(f, 409, 'donem_kilitli');
    kilitle('');
    assert.equal((await bagla(kabul, f)).status, 200);
    kilitle(yerelGun(-1));
    const g = await e.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'Kilitliyken' });
    assert.deepEqual([g.status, g.data.kod], [409, 'donem_kilitli']);
  } finally { kilitle(''); }
  assert.equal(bakiye(ted), 2200);
  // Bağlı giriş başka faturaya, stoktaki fatura başka girişe bağlanmaz
  await red(fatura(ted, kalem), 409, 'zaten_bagli');
  await red(f, 409, 'zaten_stokta', {}, e, await giris(ted, [{ ilac_id: a, adet: 2, alis_fiyati: 10 }]));
});

test('eski borca bağlı ödeme varsa bağlama durur, hiçbir şey yazılmaz', async () => {
  const [a, ted] = [urun(), depo()];
  const kabul = await giris(ted, [{ ilac_id: a, adet: 2, alis_fiyati: 10 }]);
  const h = bir('SELECT id FROM tedarikci_hareketleri WHERE mal_kabul_id = ?', kabul.id).id;
  ekle(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_tarihi, odeme_sekli, tahsis_verisi) VALUES (?, 1, 'odeme', 20, ?, 'havale', ?)`,
    ted.id, yerelGun(), JSON.stringify([{ fatura_hareket_id: h, tutar_kurus: 2000 }]));
  const f = fatura(ted, [{ ilac: a, miktar: 2, fiyat: 20 }]);
  const once = goruntu(kabul, f, [a], ted);
  const r = await bagla(kabul, f);
  assert.deepEqual([r.status, r.data.kod], [409, 'kapanmis_cari_kayit']);
  assert.deepEqual(goruntu(kabul, f, [a], ted), once);
});

test('aynı anda iki sekmeden iki girişe bağlama: yalnız biri olur', async () => {
  const [a, ted] = [urun(), depo()];
  const k1 = await giris(ted, [{ ilac_id: a, adet: 2, alis_fiyati: 10 }]);
  const k2 = await giris(ted, [{ ilac_id: a, adet: 2, alis_fiyati: 10 }]);
  const f = fatura(ted, [{ ilac: a, miktar: 2, fiyat: 10 }]);
  const r = await Promise.all([bagla(k1, f, { revizyon: 1 }), bagla(k2, f, { revizyon: 1 })]);
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 409]);
  assert.equal(bakiye(ted), 2000 + 2200);
});

test('otomatik stok girişi kendiliğinden bağlamaz: eczacıyı bekler', async () => {
  const { otomatikStogaAl } = require('../server/faturaOtomatikStok');
  const [a, ted] = [urun(), depo()];
  const kabul = await giris(ted, [{ ilac_id: a, adet: 2, alis_fiyati: 10 }]);
  const f = fatura(ted, [{ ilac: a, miktar: 2, fiyat: 10 }]);
  const kullanici = bir("SELECT id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").id;
  db.exec('BEGIN IMMEDIATE');
  const r = otomatikStogaAl(f.id, 1, kullanici, true);
  db.exec('COMMIT');
  assert.match(r.stok_bekleme_nedeni, new RegExp(`mal kabul #${kabul.id} `));
  assert.equal(bir('SELECT fatura_id AS n FROM mal_kabulleri WHERE id = ?', kabul.id).n, null);
  assert.equal(stok(a), 2);
});

test('SKT: geçmiş onay ister, yakın yalnız uyarır; süre şube ayarıdır ve onay listesinde bilgi olarak görünür', async () => {
  assert.equal(ayEkle('2026-08-31', 6), '2027-02-28');
  assert.deepEqual(['2026-12-21', '2026-12-22', '2027-06-21', '2027-06-22', 'bozuk', null].map((x) => sktDurumu(x, 6, '2026-12-22')), ['gecmis', 'yakin', 'yakin', null, null, null]);
  assert.equal(sktDurumu('2026-12-23', 0, '2026-12-22'), null);
  const [a, ted] = [urun(), depo()];
  const govde = (skt, ek) => ({ tedarikci_id: ted.id, kalemler: [{ ilac_id: a, adet: 1, alis_fiyati: 10, skt }], ...ek });
  const red = await e.post('/api/mal-kabul', govde(yerelGun(-1)));
  assert.deepEqual([red.status, red.data.kod, stok(a)], [409, 'skt_gecmis', 0]);
  assert.equal((await e.post('/api/mal-kabul', govde(yerelGun(-1), { skt_gecmis_onay: true }))).status, 201);
  const yakin = await e.post('/api/mal-kabul', govde(yerelGun(100)));
  assert.equal(yakin.status, 201);
  assert.deepEqual(yakin.data.skt_uyarilari.map((x) => x.ilac_id), [a]);
  const f = fatura(ted, [{ ilac: a, miktar: 1, fiyat: 10, skt: yerelGun(100) }], { durum: 'okundu' });
  const madde = async () => (await e.get(`/api/faturalar/${f.id}/kontrol`)).data.maddeler.find((m) => m.kod === 'skt_yakin');
  assert.equal((await madde()).sorun, false, 'onayı engellemez');
  assert.deepEqual((await e.get('/api/mal-kabul/skt-uyari')).data, { ay: 6, varsayilan: 6 });
  for (const ay of [-1, 1.5, 61, '', null, 'x']) assert.equal((await e.put('/api/mal-kabul/skt-uyari', { ay })).status, 400);
  assert.equal((await e.put('/api/mal-kabul/skt-uyari', { ay: 2 })).data.ay, 2);
  assert.equal(await madde(), undefined);
  assert.deepEqual((await e.post('/api/mal-kabul', govde(yerelGun(100)))).data.skt_uyarilari, []);
  await e.put('/api/mal-kabul/skt-uyari', { ay: 6 });
});

test('koli birimi tanıma: adet, kutu ve boş birim değişmez', () => {
  for (const b of ['Koli', 'KOLİ', 'KOLI', 'CT', 'CS', 'XCT']) assert.equal(koliTuru(b), 'koli', b);
  for (const b of ['Paket', 'PK', 'PA', 'pkt.']) assert.equal(koliTuru(b), 'paket', b);
  for (const b of ['KOLİ(12)', 'Koli (24 adet)', 'KOLI 12', 'KOLİ/12', "12'li koli", "KOLİ 12'Lİ"]) assert.equal(koliTuru(b), 'koli', b);
  assert.equal(koliTuru('PAKET-6'), 'paket');
  for (const b of ['ADET', 'KUTU', 'KUTU (12)', 'ADET 12', 'C62', 'NIU', 'BX', 'KG', '', null, undefined]) assert.equal(koliTuru(b), null, String(b));
});

test('bir gün ileri tarihli fatura onaylanınca stoğa girer; onaysız ya da daha ileri tarihli bekler', () => {
  const { otomatikStogaAl } = require('../server/faturaOtomatikStok');
  const kullanici = bir("SELECT id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").id;
  const dene = (gun, onayli) => {
    const f = fatura(depo(), [{ ilac: urun(), miktar: 2, fiyat: 100, birim: 'KUTU' }]);
    db.prepare('UPDATE faturalar SET tarih = ? WHERE id = ?').run(yerelGun(gun), f.id);
    db.exec('BEGIN IMMEDIATE');
    const r = otomatikStogaAl(f.id, 1, kullanici, onayli);
    db.exec('COMMIT');
    return JSON.stringify(r);
  };
  assert.match(dene(1, false), /ileri bir gün|onaylayın/);
  assert.doesNotMatch(dene(1, true), /ileri bir gün/);
  assert.match(dene(2, true), /ileri bir gün/);
});

test('koli: çarpan bilinmeden stoğa girmez; girilince adet, MF ve maliyet kutuya çevrilir, tutar değişmez ve hatırlanır', async () => {
  const { otomatikStogaAl } = require('../server/faturaOtomatikStok');
  const kullanici = bir("SELECT id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").id;
  const otomatik = (id) => { db.exec('BEGIN IMMEDIATE'); const r = otomatikStogaAl(id, 1, kullanici, true); db.exec('COMMIT'); return r; };
  const [a, ted] = [urun(), depo()];
  const f = fatura(ted, [{ ilac: a, miktar: 3, mf: 1, fiyat: 100, birim: 'KOLİ' }]);
  const oniz = async (id) => (await e.get(`/api/faturalar/${id}/mal-kabul-onizleme`)).data.satirlar[0];
  assert.equal((await oniz(f.id)).koli.kutu_adedi, null);
  assert.match(otomatik(f.id).stok_bekleme_nedeni, /1 koli içinde kaç kutu/);
  const red = await e.post('/api/mal-kabul', { fatura_id: f.id, kalemler: [{ ilac_id: a, adet: 3, mf: 1, alis_fiyati: 110 }] });
  assert.deepEqual([red.status, red.data.kod, stok(a)], [409, 'koli_carpani_gerekli', 0]);

  const yaz = (kutu_adedi, ek) => e.put('/api/mal-kabul/koli-carpani', { ilac_id: a, fatura_id: f.id, fatura_kalem_id: f.ids[0], kutu_adedi, ...ek });
  for (const n of [0, -1, 1.5, 10001, 'x', undefined]) assert.equal((await yaz(n)).status, 400);
  assert.equal((await yaz(12, { fatura_kalem_id: 1e6 })).status, 404);
  assert.equal((await yaz(12)).status, 200);
  const o = await oniz(f.id);
  assert.deepEqual([o.adet, o.mf, o.birim_fiyat_kdv_dahil], [36, 12, 9.16666667]);
  const degisti = await e.post('/api/mal-kabul', { fatura_id: f.id, kalemler: [{ ilac_id: a, fatura_kalem_id: f.ids[0], koli_carpani: 10, adet: 30, mf: 10, alis_fiyati: 11 }] });
  assert.equal(degisti.data.kod, 'koli_carpani_degisti');
  const k = await giris(null, [{ ilac_id: a, fatura_kalem_id: f.ids[0], koli_carpani: 12, adet: o.adet, mf: o.mf, alis_fiyati: o.birim_fiyat_kdv_dahil }], { fatura_id: f.id });
  assert.equal(stok(a), 48);
  assert.equal(k.kalemler[0].birim_maliyet, 6.88, '330 / 48');
  assert.equal(bakiye(ted), 33000);
  assert.equal(bir('SELECT mal_kabul_id AS n FROM faturalar WHERE id = ?', f.id).n, k.id);

  // Çarpan sonradan değişse de stoğa alınmış fatura eksik görünmez
  await yaz(24);
  assert.equal((await e.get(`/api/mal-kabul/uclu?fatura_id=${f.id}`)).data.kalemler[0].kalan, 0);
  await yaz(12);

  // Hatırlanan çarpanla otomatik giriş; başka depoda ve paket biriminde geçerli değildir
  const f2 = fatura(ted, [{ ilac: a, miktar: 1, fiyat: 100, birim: 'CT' }]);
  assert.equal(otomatik(f2.id).stok_adedi, 12);
  assert.equal(stok(a), 60);
  assert.equal(bakiye(ted), 44000);
  assert.equal((await oniz(fatura(depo(), [{ ilac: a, miktar: 1, fiyat: 100, birim: 'KOLİ' }]).id)).koli.kutu_adedi, null);
  assert.equal((await oniz(fatura(ted, [{ ilac: a, miktar: 1, fiyat: 100, birim: 'PAKET' }]).id)).koli.kutu_adedi, null);
  assert.equal((await oniz(fatura(ted, [{ ilac: a, miktar: 1, fiyat: 100, birim: '' }]).id)).koli, undefined);
});

test('depo geneli "paket = 1 kutu": bütün ürünlere uygulanır, ürünün çarpanı önce gelir, kaldırılır, başka depoyu ve koliyi etkilemez', async () => {
  const { otomatikStogaAl } = require('../server/faturaOtomatikStok');
  const kullanici = bir("SELECT id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").id;
  const otomatik = (id) => { db.exec('BEGIN IMMEDIATE'); const r = otomatikStogaAl(id, 1, kullanici, true); db.exec('COMMIT'); return r; };
  const [a, b, ted, ted2] = [urun(), urun(), depo(), depo()];
  const paket = (t, birim = 'PK') => fatura(t, [{ ilac: a, miktar: 3, fiyat: 10, birim }, { ilac: b, miktar: 2, fiyat: 10, birim }]);
  const carpanlar = async (f) => (await e.get(`/api/faturalar/${f.id}/mal-kabul-onizleme`)).data.satirlar.map((x) => [x.koli.kutu_adedi, x.koli.kaynak]);
  const varsayilan = (f, acik, ek) => e.put('/api/mal-kabul/paket-varsayilani', { fatura_id: f.id, acik, ...ek });
  const f = paket(ted);
  assert.match(otomatik(f.id).stok_bekleme_nedeni, /1 paket içinde kaç kutu/);
  for (const ek of [{ birim: 'KOLİ' }, { kutu_adedi: 2 }, { acik: 1 }]) assert.equal((await varsayilan(f, true, ek)).status, 400);
  assert.equal((await varsayilan({ id: 1e6 }, true)).status, 404);
  assert.throws(() => db.prepare("INSERT INTO depo_paket_varsayilanlari (sube_id, tedarikci_anahtar, birim) VALUES (1, 'v:1', 'koli')").run(), /CHECK/);
  assert.throws(() => db.prepare("INSERT INTO depo_paket_varsayilanlari (sube_id, tedarikci_anahtar, kutu_adedi) VALUES (1, 'v:1', 2)").run(), /CHECK/);
  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await kasiyer.put('/api/mal-kabul/paket-varsayilani', { fatura_id: f.id, acik: true })).status, 403);

  assert.equal((await varsayilan(f, true)).status, 200);
  assert.equal((await varsayilan(f, true)).status, 200, 'ikinci tıklama zararsız');
  assert.deepEqual(await carpanlar(f), [[1, 'depo'], [1, 'depo']]);
  assert.deepEqual(await carpanlar(paket(ted2)), [[null, null], [null, null]]);
  assert.deepEqual(await carpanlar(paket(ted, 'KOLİ')), [[null, null], [null, null]]);
  const sube2 = ekle("INSERT INTO subeler (ad) VALUES ('Sentetik Paket Şubesi')");
  assert.equal(require('../server/koliCarpani').carpanOku(sube2, { tedarikci_vkn: ted.vkn }, a, 'paket'), null);
  assert.equal(otomatik(f.id).stok_adedi, 5);
  assert.deepEqual([stok(a), stok(b), bakiye(ted)], [3, 2, 5500]);

  // Ürünün kendi çarpanı depo kaydını geçer
  const f2 = paket(ted);
  await e.put('/api/mal-kabul/koli-carpani', { ilac_id: a, fatura_id: f2.id, fatura_kalem_id: f2.ids[0], kutu_adedi: 6 });
  assert.deepEqual(await carpanlar(f2), [[6, 'urun'], [1, 'depo']]);
  assert.equal(otomatik(f2.id).stok_adedi, 20);
  assert.equal(bakiye(ted), 11000);

  // Kaldırınca yalnız kendi çarpanı olan ürün bilinir; stoğa alınmış fatura bozulmaz
  const f3 = paket(ted);
  assert.equal((await varsayilan(f3, false)).status, 200);
  assert.deepEqual(await carpanlar(f3), [[6, 'urun'], [null, null]]);
  assert.match(otomatik(f3.id).stok_bekleme_nedeni, /2\. satırın birimi/);
  assert.deepEqual((await e.get(`/api/mal-kabul/uclu?fatura_id=${f.id}`)).data.kalemler.map((k) => k.kalan), [0, 0]);
});

test('koli faturası kutuyla girilmiş mala bağlanır; yedek yeni tabloyu, ayarı ve bağlantıyı taşır', async () => {
  const [a, ted] = [urun(), depo()];
  const kabul = await giris(ted, [{ ilac_id: a, adet: 24, alis_fiyati: 10 }]);
  const f = fatura(ted, [{ ilac: a, miktar: 2, fiyat: 120, birim: 'KOLİ' }]);
  assert.match((await e.get(`/api/mal-kabul/faturasiz-adaylar?fatura_id=${f.id}`)).data.adaylar[0].koli_gerekli, /kaç kutu/);
  assert.equal((await bagla(kabul, f)).data.kod, 'koli_carpani_gerekli');
  await e.put('/api/mal-kabul/koli-carpani', { ilac_id: a, birim: 'KOLİ', tedarikci_vkn: ted.vkn, kutu_adedi: 12 });
  const once = goruntu(kabul, f, [a], ted);
  assert.equal((await bagla(kabul, f)).data.tam, true);
  assert.deepEqual([stok(a), alis(a), bakiye(ted)], [24, 11, 26400]);

  const { yedekVerisi, geriYukle } = require('../server/yedek');
  await e.put('/api/mal-kabul/skt-uyari', { ay: 9 });
  await e.put('/api/mal-kabul/paket-varsayilani', { acik: true, tedarikci_vkn: ted.vkn });
  const y = JSON.parse(JSON.stringify(await yedekVerisi()));
  db.exec('DELETE FROM urun_koli_carpanlari; DELETE FROM depo_paket_varsayilanlari');
  ayarYaz('mal_kabul_skt_ay:1', '1');
  geriYukle(y.tablolar, y.ayarlar);
  assert.equal(bir('SELECT kutu_adedi AS n FROM urun_koli_carpanlari WHERE ilac_id = ?', a).n, 12);
  assert.equal(require('../server/koliCarpani').paketVarsayilani(1, { tedarikci_vkn: ted.vkn }), true);
  assert.equal(require('../server/sktUyari').ayOku(1), 9);
  const yeni = await girisliIstemci(s.base, 'eczaci');
  assert.equal((await yeni.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'Yedekten sonra' })).status, 200);
  assert.deepEqual(goruntu(kabul, f, [a], ted), once);
});
