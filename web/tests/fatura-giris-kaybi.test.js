// Yazılan, yüklenen ya da dışa aktarılan fatura bilgisi sessizce kaybolmaz: adsız dolu satır, "TL" yazılı para birimi, yarım inmiş XML.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-kayip-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { normalize } = require('../server/faturaOku');

let s;
let a;
test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
});
test.after(async () => {
  await s.kapat();
  fs.rmSync(GECICI, { recursive: true, force: true });
});
const yeni = async () => (await a.post('/api/faturalar/elle', { tedarikci_ad: 'Kayıp Deneme' })).data.id;

test('adı boş ama tutarı yazılmış satır sessizce silinmez, hangi satır olduğu söylenir; tamamen boş satır engel olmaz', async () => {
  const id = await yeni();
  const dolu = { urun_adi: 'Sentetik', miktar: 1, birim_fiyat: 10, tutar: 10 };
  const r = await a.put(`/api/faturalar/${id}`, { kalemler: [dolu, { urun_adi: ' ', miktar: 5, birim_fiyat: 100, tutar: 500 }] });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /2\. satır: ürün adı boş/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_kalemleri WHERE fatura_id = ?').get(id).n, 0);
  const bos = await a.put(`/api/faturalar/${id}`, { kalemler: [dolu, { urun_adi: '', miktar: '', tutar: '' }] });
  assert.equal(bos.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_kalemleri WHERE fatura_id = ?').get(id).n, 1);
});

test('"TL" ya da ₺ yazılan fatura TRY sayılır ve stoğa girebilir; anlaşılmayan para birimi söylenir', async () => {
  const id = await yeni();
  const para = () => db.prepare('SELECT para_birimi FROM faturalar WHERE id = ?').get(id).para_birimi;
  for (const [yazi, kod] of [['TL', 'TRY'], ['₺', 'TRY'], ['tl', 'TRY'], ['Türk Lirası', 'TRY'], ['usd', 'USD'], ['Euro', 'EUR'], ['€', 'EUR'], ['TRY', 'TRY']]) {
    assert.equal((await a.put(`/api/faturalar/${id}`, { para_birimi: yazi })).status, 200, yazi);
    assert.equal(para(), kod, yazi);
  }
  const r = await a.put(`/api/faturalar/${id}`, { para_birimi: 'para' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /Para birimi/);
  assert.equal(para(), 'TRY');
  assert.equal(normalize({ para_birimi: 'TL', kalemler: [] }).baslik.para_birimi, 'TRY');
});

test('yarım inmiş e-Fatura XML dosyası eksik satırla kaydedilmez', async () => {
  const xml = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
  const once = db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;
  const yukle = (govde) => fetch(`${s.base}/api/faturalar/xml`, { method: 'POST', headers: { 'Content-Type': 'application/xml', Cookie: a.cerez() }, body: govde });
  const sonSatir = xml.lastIndexOf('<cac:InvoiceLine>');
  for (const yarim of [xml.slice(0, sonSatir), xml.slice(0, sonSatir + 120)]) {
    const r = await yukle(yarim);
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /eksik ya da bozuk/);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n, once);
});

test('CSV: kuruşlu tutar Türkçe Excel için virgüllü yazılır, para birimi ve belge tipi yanındadır', async () => {
  const id = await yeni();
  await a.put(`/api/faturalar/${id}`, {
    tarih: '2033-05-04', fatura_no: 'CSV-1', belge_turu: 'iade', para_birimi: 'USD',
    kalemler: [{ urun_adi: 'Virgül', miktar: 1.5, birim_fiyat: 10.25, kdv_orani: 10, kdv_tutari: 1.54, tutar: 15.38 }]
  });
  const csv = (await a.get('/api/faturalar/csv?bas=2033-05-04&bit=2033-05-04')).data;
  const [baslik, satir] = csv.trim().split(/\r?\n/).map((x) => x.split(';'));
  const al = (ad) => satir[baslik.indexOf(ad)];
  assert.equal(al('Miktar'), '1,5');
  assert.equal(al('Birim Fiyat'), '10,25');
  assert.equal(al('Tutar (KDV Hariç)'), '15,38');
  assert.equal(al('Tutar (KDV Dahil)'), '16,92');
  assert.equal(al('Para Birimi'), 'USD');
  assert.equal(al('Belge Tipi'), 'İade');
});

test('kayıtlı tedarikçinin belgede başka unvanla yazılan faturası da sayılır ve süzgeçte görünür', async () => {
  const id = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Kısa Ad Deposu', '4561237890')").run().lastInsertRowid);
  const fatura = async (ad, vkn) => {
    const no = await yeni();
    await a.put(`/api/faturalar/${no}`, { tedarikci_ad: ad, tedarikci_vkn: vkn, tarih: '2033-06-01', kdv_haric: 100, kdv: 10, toplam: 110, kalemler: [] });
    return no;
  };
  const f1 = await fatura('KISA AD ECZA DEPOSU TİCARET A.Ş.', '4561237890');
  const f2 = await fatura('Kısa Ad Deposu', null);
  await fatura('Başka Depo', '1234567890');
  const liste = (await a.get('/api/faturalar?tedarikci=' + encodeURIComponent('Kısa Ad Deposu'))).data;
  assert.deepEqual(liste.map((f) => f.id).sort((x, y) => x - y), [f1, f2]);
  const ozet = (await a.get('/api/faturalar/ozet?kayitli=1')).data.kayitli_tedarikciler.find((t) => t.id === id);
  assert.deepEqual({ ...ozet }, { id, adet: 2, toplam: 220 });
});

test('bütün açık borçlar: vadesi 30 günden uzak borç da listelenir', async () => {
  const id = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Uzak Vade')").run().lastInsertRowid);
  const uzak = new Date(Date.now() + 70 * 86400000).toISOString().slice(0, 10);
  const r = await a.post(`/api/tedarikciler/${id}/hareketler`, { tip: 'fatura', tutar: 150, belge_no: 'UZK-1', vade_tarihi: uzak });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const bul = async (aralik) => (await a.get('/api/tedarikciler/vadeler/liste?aralik=' + aralik)).data.liste.filter((f) => f.belge_no === 'UZK-1').length;
  assert.equal(await bul('30'), 0);
  assert.equal(await bul('tumu'), 1);
});
