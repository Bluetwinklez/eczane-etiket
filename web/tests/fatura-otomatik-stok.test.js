const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-stok-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
test.after(() => fs.rmSync(GECICI, { recursive: true, force: true }));

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const barkod = '8691234567890';
function belge(i, satir = '1 DENEME KREM ' + barkod + ' 10+2 KUTU 50,00 %0 %10 50,00 500,00 LOT: TEST-1 SKT: 2029-06-30') {
  const jpg = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(300, i), Buffer.from([255, 217])]);
  return { otomatik_stok: true, sayfalar: ['data:image/jpeg;base64,' + jpg.toString('base64')], okuma: 'yerel',
    ocr_metin: `DENEME ECZA DEPOSU
VKN: 1234567890
Fatura No: TST202600000000${i}
Fatura Tarihi: ${String(i).padStart(2, '0')}.12.2026
${satir}
Ara Toplam: 500,00 TL
Hesaplanan KDV: 50,00 TL
Genel Toplam: 550,00 TL` };
}

const yol = '/api/faturalar';
let s, a, id;
const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id=? AND sube_id=1').get(id)?.stok || 0;
test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
  const ekle = db.prepare('INSERT INTO ilaclar(ad,barkod,alis_fiyati,satis_fiyati) VALUES (?,?,0,90)');
  id = Number(ekle.run('DENEME KREM', barkod).lastInsertRowid);
  ekle.run('DENEME JEL', '8691234567883');
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('DENEME ECZA DEPOSU', '1234567890')").run();
});
test.after(() => s.kapat());

test('Okuma 10+2 kutuyu doğru şubeye bir kez alır, partiyi ve maliyeti kaydeder', async () => {
  const headers = { 'Idempotency-Key': 'stok-test-1' };
  const once = stok();
  const r = await a.post(yol, belge(1), headers);
  assert.equal(r.status, 201);
  assert.equal(r.data.stok_adedi, 12);
  assert.equal(r.data.durum, 'onaylandi');
  const k = db.prepare('SELECT * FROM mal_kabul_kalemleri WHERE mal_kabul_id=?').get(r.data.mal_kabul_id);
  assert.deepEqual([k.ilac_id, k.adet, k.mf, k.parti_no, k.skt, k.alis_fiyati], [id, 10, 2, 'TEST-1', '2029-06-30', 55]);
  assert.ok(k.parti_id && k.fatura_kalem_id);
  assert.equal(db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id=?').get(id).alis_fiyati, 0);
  // Tedarikçinin kartı var: stokla birlikte borç da bir kez yazılır
  assert.deepEqual(db.prepare('SELECT tip, tutar FROM tedarikci_hareketleri WHERE mal_kabul_id=?').all(r.data.mal_kabul_id).map((h) => ({ ...h })), [{ tip: 'fatura', tutar: 550 }]);
  assert.deepEqual((await a.post(yol, belge(1), headers)).data, r.data);
  assert.equal((await a.post(yol, { ...belge(1), otomatik_stok: false }, headers)).status, 409);
  assert.equal((await a.post(yol, belge(1))).status, 409);
  assert.equal((await a.post(yol + '/' + r.data.id + '/yerel-oku', { metin: belge(1).ocr_metin, revizyon: r.data.revizyon, otomatik_stok: true })).status, 409);
  assert.equal((await a.post('/api/mal-kabul', { fatura_id: r.data.id, kalemler: [{ ilac_id: id, adet: 10, mf: 2, alis_fiyati: 55 }] })).status, 409);
  assert.equal(stok(), once + 12);
  const hareketler = db.prepare('SELECT sube_id, tip, adet FROM stok_hareketleri WHERE ilac_id=?').all(id);
  assert.deepEqual(hareketler.map((h) => [h.sube_id, h.tip, h.adet]), [[1, 'giris', 12]]);
});

const iki = `1 DENEME KREM ${barkod} 5 KUTU 50,00 %0 %10 25,00 250,00
2 DENEME JEL 8691234567883 5 KUTU 50,00 %0 %10 25,00 250,00`;

test('Eşleşmeyen satır, iade, fiyat farkı, tutarsız toplam veya geçmiş SKT stoğa alınmaz', async () => {
  const once = stok();
  const belgeler = [belge(2, iki.replace('8691234567883', '8699999999999')), belge(3), belge(4), belge(5), belge(6)];
  belgeler[1].ocr_metin += '\nİADE FATURASI';
  belgeler[2].ocr_metin += '\nFİYAT FARKI FATURASI';
  belgeler[3].ocr_metin = belgeler[3].ocr_metin.replace('550,00', '700,00');
  belgeler[4].ocr_metin = belgeler[4].ocr_metin.replace('2029-06-30', '2020-06-30');
  for (const b of belgeler) {
    const r = await a.post(yol, b);
    assert.equal(r.status, 201);
    assert.ok(r.data.stok_bekleme_nedeni, JSON.stringify(r.data));
    assert.equal(stok(), once);
  }
});

test('İkinci satırda yazma hatası ilk satırı da geri alır ve faturayı incelemeye bırakır', async () => {
  const once = stok();
  db.exec(`CREATE TEMP TRIGGER stok_hatasi BEFORE INSERT ON mal_kabul_kalemleri
    WHEN NEW.ilac_id <> ${id} BEGIN SELECT RAISE(ABORT, 'test'); END`);
  const r = await a.post(yol, belge(7, iki));
  db.exec('DROP TRIGGER stok_hatasi');
  assert.equal(r.status, 201);
  assert.equal(r.data.stok_bekleme_nedeni, 'Mal kabul kaydedilemedi');
  assert.equal(r.data.durum, 'okundu');
  assert.equal(stok(), once);
  assert.equal(db.prepare('SELECT id FROM mal_kabulleri WHERE fatura_id=?').get(r.data.id), undefined);
  const sonuc = await a.put(yol + '/' + r.data.id, { onayla: true, otomatik_stok: true, revizyon: r.data.revizyon });
  assert.equal(sonuc.data.stok_adedi, 10, JSON.stringify(sonuc.data));
  assert.equal(stok(), once + 5);
});

test('Seçenek kapalıysa stok değişmez, sonraki yerel okuma isteğiyle aktarılır', async () => {
  const a = await girisliIstemci(s.base, 'admin');
  const once = stok();
  const r = await a.post(yol, { ...belge(8), otomatik_stok: false });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(stok(), once);
  const ikinci = await a.post(yol + '/' + r.data.id + '/yerel-oku', { otomatik_stok: true, metin: belge(8).ocr_metin, revizyon: r.data.revizyon });
  assert.equal(ikinci.data.stok_adedi, 12, JSON.stringify(ikinci.data));
  assert.equal(stok(), once + 12);
});

test('UBL XML alışında ürün ve bedelsiz kutu bir kez girer', async () => {
  const admin = await girisliIstemci(s.base, 'admin');
  const xml = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), 'utf8')
    .split('<cbc:ID>3</cbc:ID>')[0].replace(/<cac:InvoiceLine>\s*$/, '</Invoice>')
    .replaceAll('8699504010012', barkod).replaceAll('PAROL 500 MG 20 TABLET', 'DENEME KREM')
    .replace('47.40', '15.00').replace('474.00', '150.00').replace('521.40', '165.00');
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik XML Deposu', '4560012345')").run();
  const once = stok();
  const yanit = await fetch(s.base + yol + '/xml', { method: 'POST',
    headers: { Cookie: admin.cerez(), 'Content-Type': 'application/octet-stream', 'X-Eczam-Otomatik-Stok': '1' }, body: xml });
  const veri = await yanit.json();
  assert.equal(veri.stok_adedi, 11, JSON.stringify(veri));
  assert.equal(stok(), once + 11);
});

test('OCR 10+2 yerine 1042 okuduğunda tutarsız miktar kontrol onayıyla bile otomatik girmez', async () => {
  const admin = await girisliIstemci(s.base, 'admin');
  const b = belge(9);
  b.ocr_metin = b.ocr_metin.replace('10+2', '1042');
  const once = stok();
  const r = await admin.post(yol, b);
  assert.equal(r.data.durum, 'kontrol');
  const yanit = await admin.put(yol + '/' + r.data.id, {
    revizyon: r.data.revizyon, onayla: true, otomatik_stok: true, kontrol_onay: ['toplam', 'kdv', 'fiyat']
  });
  assert.equal(yanit.status, 200, JSON.stringify(yanit.data));
  assert.ok(yanit.data.stok_bekleme_nedeni);
  assert.equal(stok(), once);
});
