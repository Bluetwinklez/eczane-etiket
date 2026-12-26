const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const V = require('../server/veriTasima');
const { db } = require('../server/db');

test('Stock başlıkları stok olur; kimlik ve kod sütunları stok ya da ad soyad sayılmaz', () => {
  for (const b of ['Stock', 'STOCK', 'StockQty', 'Stock_Quantity', 'Stock Qty', 'Current Stock']) {
    assert.deepEqual(V.eslestir('urun', [b]), { 0: 'stok' }, b);
  }
  for (const b of ['StockID', 'StockCode', 'Stock_ID', 'Stock Code', 'Stock No', 'STOKID', 'STOK_ID', 'Stock Name', 'Stock Value']) {
    assert.ok(!Object.values(V.eslestir('urun', [b])).includes('stok'), b);
  }
  assert.ok(!Object.values(V.eslestir('urun', ['Min Stock'])).includes('stok'));
  for (const b of ['HASTAID', 'HASTA_ID', 'Hasta Id']) {
    assert.ok(!Object.values(V.eslestir('musteri', [b])).includes('ad_soyad'), b);
  }
});

test('üç stok seçeneği: önizleme sayıları yazılanla aynı, tekrar aktarımda da', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const basliklar = 'Barkod;Ürün Adı;Stok;Parti No;Satış Fiyatı';
    const eslestirme = { 0: 'barkod', 1: 'ad', 2: 'stok', 3: 'parti_no', 4: 'satis_fiyati' };
    const durumu = (barkod) => {
      const u = db.prepare('SELECT id, satis_fiyati FROM ilaclar WHERE barkod = ?').get(barkod);
      return {
        fiyat: u.satis_fiyati,
        stok: db.prepare('SELECT COALESCE(SUM(stok), 0) AS n FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(u.id).n,
        partiler: db.prepare('SELECT parti_no, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1 AND miktar > 0 ORDER BY id').all(u.id).map((p) => [p.parti_no, p.miktar]),
        hareket: db.prepare('SELECT COUNT(*) AS n FROM stok_hareketleri WHERE ilac_id = ?').get(u.id).n
      };
    };
    const secenekler = {
      uzerine: { stok_uzerine_yaz: true },
      ekle: { stok_uzerine_yaz: false },
      kalsin: { stok_uzerine_yaz: true, mevcut_stok_kalsin: true }
    };
    // [birinci aktarımdan sonra mevcut ürünün stoğu, ikinci aktarımdan sonra mevcut ve yeni ürünün stoğu]
    const beklenen = { uzerine: [20, 20, 4], ekle: [27, 47, 8], kalsin: [7, 7, 4] };
    let sira = 0;
    for (const [kip, secenek] of Object.entries(secenekler)) {
      sira++;
      const mevcut = `999990000100${sira}`;
      const yeni = `999990000200${sira}`;
      V.aktar('urun', { satirlar: [[`Mevcut ${kip}`, mevcut, 7, 'P1', 10]] }, { 0: 'ad', 1: 'barkod', 2: 'stok', 3: 'parti_no', 4: 'satis_fiyati' },
        { subeId: 1, kullaniciId: 1, stokUzerineYaz: true });
      const csv = [basliklar, `${mevcut};Mevcut ${kip};20;P2;25`, `${yeni};Yeni ${kip};4;P3;15`].join('\n');
      for (const tur of [1, 2]) {
        const cevap = await fetch(`${s.base}/api/veri-tasima/analiz?ad=${kip}.csv`, {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: csv
        });
        const veri = await cevap.json();
        const govde = { token: veri.token, islemler: [{ id: 0, tur: 'urun', eslestirme }], ...secenek };
        const oncesi = durumu(mevcut);
        const kuru = await admin.post('/api/veri-tasima/kuru-calistir', govde);
        assert.equal(kuru.status, 200);
        assert.deepEqual(durumu(mevcut), oncesi, 'kuru çalıştırma yazmaz');
        const sonuc = await admin.post('/api/veri-tasima/aktar', { ...govde, yine_de_aktar: true });
        assert.equal(sonuc.status, 200, JSON.stringify(sonuc.data));
        const r = sonuc.data.sonuclar[0];
        assert.equal(r.stok_girisi, kuru.data.tablolar[0].stok_girisi, `${kip} ${tur}: stok girişi`);
        assert.equal(sonuc.data.karsilastirma.yazilan.toplam_stok, kuru.data.karsilastirma.yazilan.toplam_stok, `${kip} ${tur}: yazılan`);
        const beklenenGiris = { uzerine: [17, 0], ekle: [24, 24], kalsin: [4, 0] }[kip][tur - 1];
        assert.equal(r.stok_girisi, beklenenGiris, `${kip} ${tur}`);
        assert.equal(durumu(mevcut).stok, beklenen[kip][tur - 1], `${kip} ${tur}: mevcut ürün`);
        assert.equal(durumu(mevcut).fiyat, 25, 'diğer alanlar güncellenir');
      }
      assert.equal(durumu(yeni).stok, beklenen[kip][2], `${kip}: yeni ürün`);
      if (kip === 'kalsin') {
        assert.deepEqual(durumu(mevcut).partiler, [['P1', 7]]);
        assert.equal(durumu(mevcut).hareket, 1);
        assert.deepEqual(durumu(yeni).partiler, [['P3', 4]]);
      }
    }
  } finally {
    await s.kapat();
  }
});

test('ekran: stok listesinde üçüncü seçenek API alanıyla gönderilir', () => {
  const kaynak = require('node:fs').readFileSync(require.resolve('../public/js/views/veriTasima.js'), 'utf8');
  assert.match(kaynak, /<option value="kalsin"[^>]*>Eczam'daki stok kalsın<\/option>/);
  assert.match(kaynak, /mevcut_stok_kalsin: \(c\.querySelector\('#vt-stok'\) \|\| \{\}\)\.value === 'kalsin'/);
});
