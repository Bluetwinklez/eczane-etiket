// Stoğa alınmış faturanın stok girişini geri alma (mal kabul iptali) — yalnızca sentetik veri
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const stok = (ilac) => db.prepare('SELECT COALESCE(SUM(stok), 0) AS s FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(ilac).s;
const partiToplam = (ilac) => db.prepare('SELECT COALESCE(SUM(miktar), 0) AS s FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1').get(ilac).s;
// Tedarikçinin bu faturaya ait cari bakiyesi kuruş olarak (borç + ters kayıtlar)
const cariKurus = (faturaNo) => db.prepare(`SELECT COALESCE(SUM(CAST(round(tutar * 100) AS INTEGER)), 0) AS k
  FROM tedarikci_hareketleri WHERE sube_id = 1 AND tip = 'fatura' AND belge_no = ?`).get(faturaNo).k;

let sayac = 0;
function faturaKur(kalemler, { toplam } = {}) {
  sayac += 1;
  const no = `GA-${process.pid}-${sayac}`;
  const t = toplam ?? kalemler.reduce((a, k) => a + k.miktar * k.fiyat, 0);
  const id = Number(db.prepare(
    "INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, belge_tipi, belge_turu, para_birimi) VALUES (1, 'elle', 'onaylandi', 'Sentetik Depo', ?, '2026-11-02', ?, 'alis', 'alis', 'TRY')"
  ).run(no, t).lastInsertRowid);
  const yaz = db.prepare('INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id, parti_no, skt) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)');
  const ids = kalemler.map((k, i) => Number(yaz.run(id, i + 1, 'Sentetik ' + (i + 1), k.miktar, k.mf || 0, k.fiyat, k.miktar * k.fiyat, k.ilac, k.parti_no || null, k.skt || null).lastInsertRowid));
  return { id, no, ids };
}

function ortam() {
  const ilaclar = db.prepare('SELECT id FROM ilaclar ORDER BY id LIMIT 2').all().map((r) => r.id);
  const ted = db.prepare('SELECT id FROM tedarikciler ORDER BY id LIMIT 1').get().id;
  return { a: ilaclar[0], b: ilaclar[1], ted };
}

async function stogaAl(e, f, ted, kalemler) {
  const r = await e.post('/api/mal-kabul', { fatura_id: f.id, tedarikci_id: ted, alis_dususu_onay: true, kalemler });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

test('tam geri alma: stok, parti ve cari eski hâline döner; fatura yeniden stoğa alınabilir', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const { a, b, ted } = ortam();
    const once = { a: stok(a), b: stok(b), pa: partiToplam(a), pb: partiToplam(b) };
    const f = faturaKur([{ ilac: a, miktar: 4, mf: 1, fiyat: 12.5, parti_no: 'GAP1', skt: '2028-01-31' }, { ilac: b, miktar: 2, fiyat: 7.25 }]);
    const kalemler = [
      { ilac_id: a, adet: 4, mf: 1, alis_fiyati: 12.5, parti_no: 'GAP1', skt: '2028-01-31', fatura_kalem_id: f.ids[0] },
      { ilac_id: b, adet: 2, alis_fiyati: 7.25, fatura_kalem_id: f.ids[1] }
    ];
    const kabul = await stogaAl(e, f, ted, kalemler);
    assert.equal(stok(a), once.a + 5);
    assert.equal(stok(b), once.b + 2);
    assert.equal(cariKurus(f.no), 6450);
    const fs1 = db.prepare('SELECT mal_kabul_id, tedarikci_hareket_id FROM faturalar WHERE id = ?').get(f.id);
    assert.equal(fs1.mal_kabul_id, kabul.id);
    assert.ok(fs1.tedarikci_hareket_id, 'mal kabul cari hareketi faturaya yazılır');

    // Stoğa alınmış fatura iptal edilemez; hata doğru yolu söyler
    const iptalRed = await e.post(`/api/faturalar/${f.id}/iptal`, { gerekce: 'deneme iptal' });
    assert.equal(iptalRed.status, 409);
    assert.match(iptalRed.data.error, /Stok girişini geri al/);

    const nedensiz = await e.post(`/api/faturalar/${f.id}/stok-girisini-geri-al`, {});
    assert.equal(nedensiz.status, 400);

    const g = await e.post(`/api/faturalar/${f.id}/stok-girisini-geri-al`, { gerekce: 'Yanlış faturayla stoğa alındı' });
    assert.equal(g.status, 200, JSON.stringify(g.data));
    assert.deepEqual(g.data.mal_kabul_ids, [kabul.id]);
    assert.equal(g.data.geri_alinan_adet, 7);
    assert.equal(stok(a), once.a);
    assert.equal(stok(b), once.b);
    assert.equal(partiToplam(a), once.pa);
    assert.equal(partiToplam(b), once.pb);
    assert.equal(cariKurus(f.no), 0, 'borç ters kayıtla sıfırlanır');
    const mk = db.prepare('SELECT geri_alma_tarihi, geri_alma_nedeni, geri_alan_kullanici_id FROM mal_kabulleri WHERE id = ?').get(kabul.id);
    assert.ok(mk.geri_alma_tarihi);
    assert.equal(mk.geri_alma_nedeni, 'Yanlış faturayla stoğa alındı');
    assert.ok(mk.geri_alan_kullanici_id);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?').get(kabul.id).n, 2, 'kalemler iz olarak kalır');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM stok_hareketleri WHERE tip = 'cikis' AND aciklama LIKE ?").get(`Mal kabul #${kabul.id} geri alındı%`).n, 2);
    const fs2 = db.prepare('SELECT durum, mal_kabul_id, tedarikci_hareket_id, ters_islem_hareket_id FROM faturalar WHERE id = ?').get(f.id);
    assert.deepEqual({ ...fs2 }, { durum: 'onaylandi', mal_kabul_id: null, tedarikci_hareket_id: null, ters_islem_hareket_id: null });
    const gecmis = await e.get(`/api/faturalar/${f.id}/gecmis`);
    assert.equal(gecmis.status, 200);
    assert.ok(JSON.stringify(gecmis.data).includes('stok_geri_al'));

    // İki kez geri alınamaz (fatura ve mal kabul yolu)
    const iki = await e.post(`/api/faturalar/${f.id}/stok-girisini-geri-al`, { gerekce: 'ikinci deneme' });
    assert.equal(iki.status, 409);
    assert.equal(iki.data.kod, 'zaten_geri_alindi');
    const ikiMk = await e.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'ikinci deneme' });
    assert.equal(ikiMk.status, 409);
    assert.equal(ikiMk.data.kod, 'zaten_geri_alindi');
    assert.equal(stok(a), once.a);

    // Önizleme yeniden stoğa alınabilir der; fatura düzenlenebilir
    const oniz = await e.get(`/api/faturalar/${f.id}/mal-kabul-onizleme`);
    assert.equal(oniz.status, 200);
    assert.equal(oniz.data.stoga_aktarilabilir, true);
    const detay = await e.get(`/api/faturalar/${f.id}`);
    assert.equal(detay.data.bagli_mal_kabul_id, null);
    assert.equal(detay.data.bagli_gecmis, true);

    // Yeniden stoğa alma
    const yeni = await stogaAl(e, f, ted, kalemler);
    assert.notEqual(yeni.id, kabul.id);
    assert.equal(stok(a), once.a + 5);
    assert.equal(cariKurus(f.no), 6450);
    const fs3 = db.prepare('SELECT mal_kabul_id, tedarikci_hareket_id FROM faturalar WHERE id = ?').get(f.id);
    assert.equal(fs3.mal_kabul_id, yeni.id);
    assert.equal(db.prepare('SELECT mal_kabul_id FROM tedarikci_hareketleri WHERE id = ?').get(fs3.tedarikci_hareket_id).mal_kabul_id, yeni.id);
    const tekrarIptal = await e.post(`/api/faturalar/${f.id}/iptal`, { gerekce: 'deneme iptal' });
    assert.equal(tekrarIptal.status, 409);
  } finally {
    await s.kapat();
  }
});

test('ürün satılmışsa geri alma reddedilir ve hiçbir şey değişmez', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const { a, ted } = ortam();
    const f = faturaKur([{ ilac: a, miktar: 3, fiyat: 10 }]);
    const kabul = await stogaAl(e, f, ted, [{ ilac_id: a, adet: 3, alis_fiyati: 10, fatura_kalem_id: f.ids[0] }]);
    // Satış benzetimi: stok, bu teslimden gelen adedin altına iner
    const mevcut = stok(a);
    db.prepare('UPDATE ilac_stok SET stok = 1 WHERE ilac_id = ? AND sube_id = 1').run(a);
    const r = await e.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'Yanlış teslim' });
    assert.equal(r.status, 409);
    assert.equal(r.data.kod, 'stok_yetersiz');
    assert.equal(r.data.eksikler[0].ilac_id, a);
    assert.match(r.data.error, /stokta 1, geri alınacak 3/);
    assert.equal(stok(a), 1);
    assert.equal(cariKurus(f.no), 3000);
    assert.equal(db.prepare('SELECT geri_alma_tarihi FROM mal_kabulleri WHERE id = ?').get(kabul.id).geri_alma_tarihi, null);
    db.prepare('UPDATE ilac_stok SET stok = ? WHERE ilac_id = ? AND sube_id = 1').run(mevcut, a);
  } finally {
    await s.kapat();
  }
});

test('başka şubenin mal kabulü 404, yetkisiz rol 403', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const k = await girisliIstemci(s.base, 'kasiyer');
    const { a, ted } = ortam();
    const sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Sentetik Geri Alma Şubesi')").run().lastInsertRowid);
    const kabulId = Number(db.prepare('INSERT INTO mal_kabulleri (sube_id, tedarikci_id, toplam_tutar) VALUES (?, ?, 10)').run(sube2, ted).lastInsertRowid);
    db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, ?, 1, 0, 10, 10)').run(kabulId, a);
    const baska = await e.post(`/api/mal-kabul/${kabulId}/geri-al`, { neden: 'Başka şube' });
    assert.equal(baska.status, 404);
    assert.equal(db.prepare('SELECT geri_alma_tarihi FROM mal_kabulleri WHERE id = ?').get(kabulId).geri_alma_tarihi, null);

    const f = faturaKur([{ ilac: a, miktar: 1, fiyat: 5 }]);
    const kabul = await stogaAl(e, f, ted, [{ ilac_id: a, adet: 1, alis_fiyati: 5, fatura_kalem_id: f.ids[0] }]);
    const y1 = await k.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'Yetkisiz deneme' });
    assert.equal(y1.status, 403);
    const y2 = await k.post(`/api/faturalar/${f.id}/stok-girisini-geri-al`, { gerekce: 'Yetkisiz deneme' });
    assert.equal(y2.status, 403);
    const y3 = await k.get('/api/mal-kabul');
    assert.equal(y3.status, 403);
    // Yönetici varsayılan olarak izinli kalır
    const admin = await girisliIstemci(s.base, 'admin');
    const liste = await admin.get('/api/mal-kabul');
    assert.equal(liste.status, 200);
  } finally {
    await s.kapat();
  }
});

test('geri alınan fatura iptal edilebilir, silinemez; kısmi teslimler sorunsuz sürer', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const { a, ted } = ortam();
    const f = faturaKur([{ ilac: a, miktar: 4, fiyat: 2.5 }]);
    // Kısmi iki teslim: faturaya yazılan ilk cari hareket ikinci teslimi engellemez
    const k1 = await stogaAl(e, f, ted, [{ ilac_id: a, adet: 1, alis_fiyati: 2.5, fatura_kalem_id: f.ids[0] }]);
    const k2 = await stogaAl(e, f, ted, [{ ilac_id: a, adet: 3, alis_fiyati: 2.5, fatura_kalem_id: f.ids[0] }]);
    assert.equal(db.prepare('SELECT mal_kabul_id FROM faturalar WHERE id = ?').get(f.id).mal_kabul_id, k2.id);
    const onceStok = stok(a);
    const g = await e.post(`/api/faturalar/${f.id}/stok-girisini-geri-al`, { gerekce: 'Fatura yanlış depoya ait' });
    assert.equal(g.status, 200, JSON.stringify(g.data));
    assert.deepEqual([...g.data.mal_kabul_ids].sort((x, y) => x - y), [k1.id, k2.id]);
    assert.equal(stok(a), onceStok - 4);
    assert.equal(cariKurus(f.no), 0);
    const sil = await e.del(`/api/faturalar/${f.id}`);
    assert.equal(sil.status, 409);
    const iptal = await e.post(`/api/faturalar/${f.id}/iptal`, { gerekce: 'Fatura yanlış depoya ait' });
    assert.equal(iptal.status, 200, JSON.stringify(iptal.data));
  } finally {
    await s.kapat();
  }
});

test('eski kayıt: faturaya yazılmamış mal kabul borcu için ters işlem mal kabul üzerinden bulunur', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const { a, ted } = ortam();
    const f = faturaKur([{ ilac: a, miktar: 2, fiyat: 4 }]);
    const kabul = await stogaAl(e, f, ted, [{ ilac_id: a, adet: 2, alis_fiyati: 4, fatura_kalem_id: f.ids[0] }]);
    // Eski sürüm davranışı: hareket faturaya yazılmamış
    db.prepare('UPDATE faturalar SET tedarikci_hareket_id = NULL WHERE id = ?').run(f.id);
    const t = await e.post(`/api/faturalar/${f.id}/ters-islem`, { gerekce: 'Mükerrer borç' });
    assert.equal(t.status, 201, JSON.stringify(t.data));
    assert.equal(cariKurus(f.no), 0);
    // Cari zaten terslenmişken stok geri alma yalnızca stoğu düşer, ikinci ters kayıt açmaz
    const onceStok = stok(a);
    const g = await e.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'Stok da geri alınsın' });
    assert.equal(g.status, 200, JSON.stringify(g.data));
    assert.equal(stok(a), onceStok - 2);
    assert.equal(cariKurus(f.no), 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tedarikci_hareketleri WHERE ters_hareket_id IS NOT NULL AND belge_no = ?').get(f.no).n, 1);
  } finally {
    await s.kapat();
  }
});
