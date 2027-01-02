const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { otomatikStogaAl } = require('../server/faturaOtomatikStok');
const { kurus } = require('../server/faturaMaliyet');

let sunucu, eczaci, sira = 0;
test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
});
test.after(() => sunucu?.kapat());

// Yalnızca bu testte üretilen sentetik kayıtlar, bellek içi veritabanı.
function fatura({ adet = 1, mf = 0, toplam = 110, net = 100, vkn = true } = {}) {
  const no = ++sira;
  const vergiNo = String(7000000000 + no);
  const ted = Number(db.prepare('INSERT INTO tedarikciler(firma_adi, vergi_no) VALUES (?, ?)')
    .run(`Sentetik Cari Deposu ${no}`, vergiNo).lastInsertRowid);
  const ilac = Number(db.prepare('INSERT INTO ilaclar(ad, alis_fiyati, satis_fiyati) VALUES (?, 0, 200)')
    .run(`Sentetik Cari Ürünü ${no}`).lastInsertRowid);
  const id = Number(db.prepare(`INSERT INTO faturalar(sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn,
    fatura_no, tarih, kdv_haric, kdv, toplam, para_birimi)
    VALUES (1, 'elle', 'onaylandi', ?, ?, ?, '2026-01-10', ?, 10, ?, 'TRY')`)
    .run(`Sentetik Cari Deposu ${no}`, vkn ? vergiNo : null, `SENTETIK-CARI-${no}`, net, toplam).lastInsertRowid);
  const kalemId = Number(db.prepare(`INSERT INTO fatura_kalemleri(fatura_id, sira, urun_adi, ilac_id,
    miktar, mf, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, ?, ?, ?, ?, 'KUTU', ?, 100, 10, 10)`)
    .run(id, `Sentetik Cari Ürünü ${no}`, ilac, adet, mf, 100 / adet).lastInsertRowid);
  return { id, ted, ilac, kalemId, adet, mf };
}

function govde(f, fiyat = 100, ek = {}) {
  return { fatura_id: f.id, tedarikci_id: f.ted, ...ek,
    kalemler: [{ fatura_kalem_id: f.kalemId, ilac_id: f.ilac, adet: f.adet, mf: f.mf, alis_fiyati: fiyat }] };
}
const borclar = (f) => db.prepare(`SELECT h.* FROM tedarikci_hareketleri h
  JOIN mal_kabulleri mk ON mk.id = h.mal_kabul_id WHERE mk.fatura_id = ? AND h.tip = 'fatura' ORDER BY h.id`).all(f.id);

function otomatik(f, subeId = 1) {
  const user = db.prepare("SELECT id FROM kullanicilar WHERE rol = 'eczaci' AND sube_id = 1").get();
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = otomatikStogaAl(f.id, subeId, user.id, true);
    db.exec('COMMIT');
    return sonuc;
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}

test('onaylı faturanın otomatik kabulü VKN ile tedarikçiyi bulur ve tekrarda tek borç kalır', () => {
  const f = fatura();
  const sonuc = otomatik(f);
  assert.ok(sonuc.mal_kabul_id, JSON.stringify(sonuc));
  const hareketler = borclar(f);
  assert.equal(hareketler.length, 1);
  assert.deepEqual([hareketler[0].tedarikci_id, hareketler[0].sube_id, hareketler[0].tutar], [f.ted, 1, 110]);
  assert.equal(db.prepare('SELECT tedarikci_hareket_id FROM faturalar WHERE id = ?').get(f.id).tedarikci_hareket_id, hareketler[0].id);
  assert.equal(db.prepare('SELECT tedarikci_id FROM mal_kabulleri WHERE id = ?').get(sonuc.mal_kabul_id).tedarikci_id, f.ted);
  assert.ok(otomatik(f).stok_bekleme_nedeni);
  assert.equal(borclar(f).length, 1);
  assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(f.ilac).stok, 1);
});

const cariHareketleri = (f) => db.prepare('SELECT * FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND sube_id = 1 ORDER BY id').all(f.ted);
const bakiye = (f) => cariHareketleri(f).reduce((t, h) => t + (h.tip === 'fatura' ? kurus(h.tutar) : -kurus(h.tutar)), 0n);

test('peşin otomatik kabul VKN ile tam borç ve tahsisli ödemeyi tek kez yazar; stokla ikisi de geri alınır', async () => {
  const f = fatura();
  db.prepare("UPDATE faturalar SET odeme_sekli = 'pesin' WHERE id = ?").run(f.id);
  const sonuc = otomatik(f);
  assert.ok(sonuc.mal_kabul_id, JSON.stringify(sonuc));
  assert.ok(otomatik(f).stok_bekleme_nedeni);
  const h = cariHareketleri(f);
  assert.deepEqual(h.map((k) => [k.tip, k.tutar]), [['fatura', 110], ['odeme', 110]]);
  assert.deepEqual(JSON.parse(h[1].tahsis_verisi), [{ fatura_hareket_id: h[0].id, tutar_kurus: 11000 }]);
  assert.equal(bakiye(f), 0n);
  assert.equal((await eczaci.post(`/api/mal-kabul/${sonuc.mal_kabul_id}/geri-al`, { gerekce: 'Sentetik peşin geri alma' })).status, 200);
  const ters = cariHareketleri(f);
  assert.equal(ters.length, 4);
  assert.ok(ters.some((k) => k.ters_hareket_id === h[0].id && k.tutar === -110));
  assert.ok(ters.some((k) => k.ters_odeme_id === h[1].id && k.tutar === -110));
  assert.equal(bakiye(f), 0n);
  assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(f.ilac).stok, 0);
});

test('peşin kısmi teslimde KDV hariç maliyetten bağımsız tam borç bir kez yazılır; geri alınan borç yeniden yazılabilir', async () => {
  const f = fatura({ adet: 3, toplam: 110.01, net: 100.01 });
  db.prepare("UPDATE faturalar SET odeme_sekli = 'pesin' WHERE id = ?").run(f.id);
  const parca = (adet, anahtar) => ({ ...govde(f, '33.33333333'), tedarikci_id: null,
    teslim_istek_anahtari: anahtar.repeat(32),
    kalemler: [{ fatura_kalem_id: f.kalemId, ilac_id: f.ilac, adet, alis_fiyati: '33.33333333' }] });
  const ilk = await eczaci.post('/api/mal-kabul', parca(1, 'd'));
  assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
  assert.equal(ilk.data.kalemler[0].birim_maliyet, 33.33);
  assert.equal(ilk.data.toplam_tutar, 110.01);
  assert.equal((await eczaci.post('/api/mal-kabul', parca(1, 'd'))).status, 200);
  const son = await eczaci.post('/api/mal-kabul', parca(2, 'e'));
  assert.equal(son.status, 201, JSON.stringify(son.data));
  assert.equal(son.data.toplam_tutar, 0);
  const h = cariHareketleri(f);
  assert.deepEqual(h.map((k) => [k.tip, k.tutar]), [['fatura', 110.01], ['odeme', 110.01]]);
  assert.equal(bakiye(f), 0n);
  assert.equal((await eczaci.post(`/api/mal-kabul/${ilk.data.id}/geri-al`, { gerekce: 'Sentetik kısmi geri alma' })).status, 200);
  assert.equal(cariHareketleri(f).length, 4);
  assert.equal(bakiye(f), 0n);
  const yeniden = await eczaci.post('/api/mal-kabul', parca(1, 'f'));
  assert.equal(yeniden.status, 201, JSON.stringify(yeniden.data));
  assert.equal(yeniden.data.toplam_tutar, 110.01);
  assert.equal((await eczaci.post('/api/mal-kabul', parca(1, 'f'))).status, 200);
  const guncel = cariHareketleri(f);
  assert.deepEqual(guncel.slice(4).map((k) => [k.tip, k.tutar]), [['fatura', 110.01], ['odeme', 110.01]]);
  assert.deepEqual(JSON.parse(guncel[5].tahsis_verisi), [{ fatura_hareket_id: guncel[4].id, tutar_kurus: 11001 }]);
  assert.equal(bakiye(f), 0n);
  assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(f.ilac).stok, 3);
});

test('VKN yoksa aynı adlı tek kart kendiliğinden seçilir; aynı adda iki kart varsa tedarikçi istenir; diğer şube faturaya erişemez', () => {
  const f = fatura({ vkn: false });
  assert.ok(otomatik(f, 2).stok_bekleme_nedeni);
  assert.equal(borclar(f).length, 0);
  const ad = db.prepare('SELECT firma_adi FROM tedarikciler WHERE id = ?').get(f.ted).firma_adi;
  const ikinci = Number(db.prepare('INSERT INTO tedarikciler (firma_adi) VALUES (?)').run(ad).lastInsertRowid);
  const r = otomatik(f);
  assert.equal(r.stok_bekleme_kodu, 'tedarikci_secin');
  assert.equal(r.mal_kabul_id, undefined);
  assert.equal(borclar(f).length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mal_kabulleri WHERE fatura_id = ?').get(f.id).n, 0);
  db.prepare('DELETE FROM tedarikciler WHERE id = ?').run(ikinci);
  assert.ok(otomatik(f).mal_kabul_id);
  assert.equal(borclar(f).length, 1);
});

test('otomatik kabulde cari yazımı başarısızsa stok geri alınır; yeniden denemede tek borç yazılır', () => {
  const f = fatura();
  db.exec(`CREATE TEMP TRIGGER sentetik_cari_hatasi BEFORE INSERT ON tedarikci_hareketleri
    WHEN NEW.tedarikci_id = ${f.ted} BEGIN SELECT RAISE(ABORT, 'sentetik'); END`);
  try {
    assert.ok(otomatik(f).stok_bekleme_nedeni);
    assert.equal(db.prepare('SELECT id FROM mal_kabulleri WHERE fatura_id = ?').get(f.id), undefined);
    assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(f.ilac), undefined);
    assert.equal(borclar(f).length, 0);
  } finally {
    db.exec('DROP TRIGGER sentetik_cari_hatasi');
  }
  assert.ok(otomatik(f).mal_kabul_id);
  assert.ok(otomatik(f).stok_bekleme_nedeni);
  assert.equal(borclar(f).length, 1);
});

for (const [secim, fiyat] of [['hariç', 100], ['dahil', 110]]) {
  test(`KDV ${secim} birim maliyeti seçilse de borç faturanın 110 TL ödenecek tutarıdır`, async () => {
    const f = fatura();
    const kabul = await eczaci.post('/api/mal-kabul', govde(f, fiyat, { fatura_odenecek: 1 }));
    assert.equal(kabul.status, 201, JSON.stringify(kabul.data));
    assert.equal(kabul.data.kalemler[0].birim_maliyet, fiyat);
    assert.equal(db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id = ?').get(f.ilac).alis_fiyati, fiyat);
    assert.equal(borclar(f)[0].tutar, 110, 'istemcinin tutarı yerine kayıtlı fatura esas alınır');
    assert.equal(kabul.data.toplam_tutar, 110);
    assert.equal((await eczaci.post('/api/mal-kabul', govde(f, fiyat))).status, 409);
    assert.equal(borclar(f).length, 1);
  });
}

test('KDV hariç kısmi teslimlerde kuruş farkı ve son MF teslimi borcu çoğaltmaz', async () => {
  const f = fatura({ adet: 3, mf: 1, toplam: 110.01, net: 100.01 });
  const b = govde(f, '33.33333333');
  const parca = (adet, mf, anahtar) => ({ ...b, teslim_istek_anahtari: anahtar.repeat(32),
    kalemler: [{ ...b.kalemler[0], adet, mf, alis_fiyati: adet ? '33.33333333' : 0 }] });
  for (const [adet, mf, anahtar, beklenen] of [[1, 0, 'a', 36.67], [2, 0, 'b', 73.34], [0, 1, 'c', 0]]) {
    const istek = parca(adet, mf, anahtar);
    const r = await eczaci.post('/api/mal-kabul', istek);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.toplam_tutar, beklenen);
    const tekrar = await eczaci.post('/api/mal-kabul', istek);
    assert.equal(tekrar.status, 200);
    assert.equal(tekrar.data.id, r.data.id);
  }
  assert.deepEqual(borclar(f).map((h) => h.tutar), [36.67, 73.34]);
  assert.equal(borclar(f).reduce((t, h) => t + kurus(h.tutar), 0n), 11001n);
  assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(f.ilac).stok, 4);
});

test('arşive bağlı olmayan e-faturada ödenecek tutar maliyet tercihinden ayrı kaydedilir', async () => {
  const f = fatura();
  const b = { tedarikci_id: f.ted, fatura_no: 'SENTETIK-XML-CARI', fatura_tarihi: '2026-01-11',
    fatura_odenecek: 110, kalemler: [{ ilac_id: f.ilac, adet: 1, mf: 0, alis_fiyati: 100 }] };
  const r = await eczaci.post('/api/mal-kabul', b);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.kalemler[0].birim_maliyet, 100);
  assert.equal(r.data.toplam_tutar, 110);
  assert.equal(db.prepare('SELECT tutar FROM tedarikci_hareketleri WHERE mal_kabul_id = ?').get(r.data.id).tutar, 110);
});

test('geçersiz ödenecek tutarı stok ve cari kaydı oluşturmadan reddedilir', async () => {
  const f = fatura();
  for (const tutar of [-1, 'yanlış', '0x64', {}, [], true, 1e13]) {
    const b = { tedarikci_id: f.ted, fatura_odenecek: tutar,
      kalemler: [{ ilac_id: f.ilac, adet: 1, alis_fiyati: 100 }] };
    assert.equal((await eczaci.post('/api/mal-kabul', b)).status, 400, JSON.stringify(tutar));
  }
  assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ?').get(f.ilac), undefined);
});

test('sıfır bedelli faturanın kısmi tesliminde borç oluşmaz', async () => {
  const f = fatura({ adet: 2, net: 0, toplam: 0 });
  db.prepare('UPDATE faturalar SET kdv = 0 WHERE id = ?').run(f.id);
  db.prepare('UPDATE fatura_kalemleri SET birim_fiyat = 0, tutar = 0, kdv_orani = 0, kdv_tutari = 0 WHERE id = ?').run(f.kalemId);
  const b = govde(f, 0);
  b.kalemler[0].adet = 1;
  const r = await eczaci.post('/api/mal-kabul', b);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.toplam_tutar, 0);
  assert.equal(borclar(f).length, 0);
});
