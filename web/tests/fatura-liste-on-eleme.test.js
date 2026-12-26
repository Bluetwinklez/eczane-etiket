// Fatura listesindeki "stoğa alınmadı" nedeni ön elemeyle hesaplanır; sonuç bütün faturaları tarayan ayrıntı yoluyla aynı olmalı.
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers');
const { db } = require('../server/db');
const { stokBeklemesi, stokBeklemeleri } = require('../server/faturaOtomatikStok');
const { belgeAdaylari, tekrarOnElemesi } = require('../server/faturaKimligi');
const { kontrolListesi } = require('../server/faturaKontrol');

const ekle = (o) => {
  const f = { sube_id: 1, tedarikci_ad: 'Ön Eleme Depo', tedarikci_vkn: '7600000019', tarih: '2026-03-02', toplam: 110, kdv_haric: 100, kdv: 10, durum: 'okundu', kaynak: 'foto', ...o };
  const alanlar = Object.keys(f);
  const id = Number(db.prepare(`INSERT INTO faturalar (${alanlar.join(',')}) VALUES (${alanlar.map(() => '?').join(',')})`).run(...Object.values(f)).lastInsertRowid);
  db.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim, birim_fiyat, kdv_orani, tutar) VALUES (?, 1, 'Ön Eleme Ürün', '8690000000019', 10, 0, 'KUTU', 10, 10, 100)").run(id);
  return id;
};

test('ön eleme hiçbir mükerrer adayını kaçırmaz ve liste nedeni ayrıntıyla aynıdır', async () => {
  const ciftler = [
    [{ fatura_no: 'ABC2026000000101' }, { fatura_no: 'ABC2026000000101' }], // aynı belge
    [{ fatura_no: 'ABO2026000000102', toplam: 111 }, { fatura_no: ' a802026000000102 ', toplam: 111 }], // OCR benzeri harfler
    [{ fatura_no: 'ABC2026000000103', toplam: 112 }, { fatura_no: 'ABC2026000000103', toplam: 112, tedarikci_vkn: null, tarih: null }], // eksik kimlik
    [{ fatura_no: 'ABC2026000000104', toplam: 113 }, { fatura_no: null, toplam: 113 }], // yalnız tarih, tutar ve ürün satırı
    [{ fatura_no: 'ABC2026000000105', toplam: 114, ettn: 'belge-O1' }, { fatura_no: 'XYZ2026000000105', toplam: 115, tarih: '2026-03-04', ettn: 'belge-01' }], // yalnız ETTN
    [{ fatura_no: 'ABC2026000000106', toplam: 116 }, { fatura_no: 'ABC2026000000106', toplam: 117 }] // aynı numara, başka tutar
  ].map((c) => c.map(ekle));
  const tek = ekle({ fatura_no: 'ABC2026000000199', toplam: 999, tarih: '2026-03-09' });
  const idler = [...ciftler.flat(), tek];
  const kayitlar = idler.map((id) => db.prepare('SELECT * FROM faturalar WHERE id = ?').get(id));
  const liste = await stokBeklemeleri(1, idler);
  const ortaklar = await tekrarOnElemesi(1);
  for (const f of kayitlar) {
    const kalemler = db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ?').all(f.id);
    const secenek = { haricId: f.id, kalemler };
    const tam = belgeAdaylari(1, f, secenek);
    const yalniz = ortaklar(f);
    assert.equal(yalniz === false, f.id === tek, `#${f.id} ${f.fatura_no}`);
    if (f.id === tek) assert.deepEqual([tam.kesin, tam.olasi, tam.uyarilar], [[], [], []]);
    else {
      assert.deepEqual(belgeAdaylari(1, f, { ...secenek, yalniz }), tam);
      assert.ok(tam.kesin.length + tam.olasi.length > 0, `#${f.id} için mükerrer adayı bulunmalı`);
    }
    assert.deepEqual(kontrolListesi(f, kalemler, { ortaklar: yalniz }), kontrolListesi(f, kalemler));
    assert.deepEqual(liste.get(f.id), stokBeklemesi(f, kalemler));
  }
});

test('liste nedenleri hesaplanırken başka işler araya girebilir', async () => {
  const kayitlar = db.prepare("SELECT * FROM faturalar WHERE tedarikci_ad = 'Ön Eleme Depo'").all();
  assert.ok(kayitlar.length > 5);
  let ara = 0;
  let surer = true;
  const say = () => { ara++; if (surer) setImmediate(say); };
  setImmediate(say);
  await stokBeklemeleri(1, kayitlar.map((f) => f.id));
  surer = false;
  assert.ok(ara >= kayitlar.length - 2, `${kayitlar.length} faturada yalnız ${ara} kez ara verildi`);
});

test('binlerce fatura taranırken ön eleme tek parça beklemez', async () => {
  const yaz = db.prepare("INSERT INTO faturalar (sube_id, tedarikci_ad, fatura_no, tarih, toplam, durum, kaynak) VALUES (1, 'Ön Eleme Çok', ?, '2026-03-05', ?, 'okundu', 'foto')");
  const idler = Array.from({ length: 1200 }, (_, i) => Number(yaz.run(`COK2026${String(i).padStart(9, '0')}`, 5000 + i).lastInsertRowid));
  let ara = 0;
  let surer = true;
  const say = () => { ara++; if (surer) setImmediate(say); };
  setImmediate(say);
  const ortaklar = await tekrarOnElemesi(1);
  surer = false;
  assert.ok(ara >= 4, `1200 faturada yalnız ${ara} kez ara verildi`);
  // Parça sınırındaki fatura da elemeye girer
  const cift = Number(yaz.run('COK2026000000250', 1).lastInsertRowid);
  const yeni = await tekrarOnElemesi(1);
  assert.deepEqual(yeni(db.prepare('SELECT * FROM faturalar WHERE id = ?').get(cift)), [idler[250]]);
  assert.equal(ortaklar(db.prepare('SELECT * FROM faturalar WHERE id = ?').get(idler[1199])), false);
});
