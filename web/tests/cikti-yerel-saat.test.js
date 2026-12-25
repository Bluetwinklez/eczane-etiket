// CSV ve PDF çıktılarında tarih ekrandakiyle aynı (Türkiye saati) yazılır; veritabanı UTC tutar.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelDamga } = require('../server/zaman');

let s, admin;
const tamam = (r, kod = 200) => (assert.equal(r.status, kod, JSON.stringify(r.data)), r.data);
before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
});
after(() => s.kapat());

test('ayın son gecesi 00.30 satışı dosyada yeni ayın gününde görünür', async () => {
  const { id } = tamam(await admin.post('/api/ilaclar', { ad: 'Gece Deneme', satis_fiyati: 20, recete_turu: 'yesil' }), 201);
  tamam(await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 5 }));
  const satis = tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: id, adet: 2 }], recete_turu: 'yesil', recete_no: 'G1', doktor_adi: 'Dr. Gece', hasta_tc: '10000000146' }), 201);
  const iade = tamam(await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet: 1 }] }), 201);
  const utc = '2026-03-31 21:30:00'; // Türkiye'de 1 Nisan 00.30
  db.prepare('UPDATE satislar SET tarih = ? WHERE id = ?').run(utc, satis.id);
  db.prepare('UPDATE iadeler SET tarih = ? WHERE id = ?').run(utc, iade.id);
  db.prepare('UPDATE stok_hareketleri SET tarih = ? WHERE ilac_id = ?').run(utc, id);
  db.prepare('UPDATE ilac_partileri SET giris_tarihi = ? WHERE ilac_id = ?').run(utc, id);
  const q = 'baslangic=2026-04-01&bitis=2026-04-30';
  for (const rapor of ['recete-sgk', 'recete-defteri', 'kontrollu-ilac', 'doktor-bazinda', 'iadeler']) {
    const json = tamam(await admin.get(`/api/raporlar/${rapor}?${q}`));
    assert.ok(json.some((r) => (r.tarih || r.son_recete) === utc), `${rapor}: ekrana giden veri UTC kalır`);
    const csv = tamam(await admin.get(`/api/raporlar/${rapor}?${q}&format=csv`));
    assert.match(csv, /2026-04-01 00:30:00/, rapor);
    assert.doesNotMatch(csv, /2026-03-31/, rapor);
  }
  const yas = tamam(await admin.get('/api/raporlar/stok-yaslandirma')).find((r) => r.ad === 'Gece Deneme');
  assert.equal(yas.giris_tarihi, '2026-04-01');
});

test('karekod defteri ve işlem kaydı dosyaları da yerel saati yazar', async () => {
  db.prepare(`INSERT INTO karekod_hareketleri (sube_id, tip, gtin, seri_no, tarih) VALUES (1, 'giris', '08690000000001', 'GECE1', '2026-03-31 21:30:00')`).run();
  const its = tamam(await admin.get('/api/its/hareketler?baslangic=2026-04-01&bitis=2026-04-30&format=csv'));
  assert.match(its, /2026-04-01 00:30;.*GECE1/);
  db.prepare("INSERT INTO islem_kayitlari (yontem, yol, durum_kodu, tarih) VALUES ('GECE', '/gece', 200, '2026-03-31 21:30:00')").run();
  const kayit = tamam(await admin.get('/api/islem-kayitlari?yontem=GECE&format=csv'));
  assert.match(kayit, /2026-04-01 00:30:00;.*\/gece/);
});

test('yerelDamga: yalnız saatli UTC damgasını çevirir', () => {
  assert.equal(yerelDamga('2026-12-31 21:00:00'), '2027-01-01 00:00:00');
  assert.equal(yerelDamga('2026-12-31T21:00:00Z'), '2027-01-01 00:00:00');
  for (const v of ['2026-12-31', 'Satış #5', '2026-13-45 10:00:00', '', null, 12]) assert.equal(yerelDamga(v), v);
});

test('gece yarısından sonra açılan emanet, mutabakat dosyasında kendi gününde yazar', async () => {
  const { id } = tamam(await admin.post('/api/ilaclar', { ad: 'Gece Emanet', satis_fiyati: 20 }), 201);
  tamam(await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 5 }));
  tamam(await admin.post('/api/emanetler', { yon: 'verilen', karsi_eczane: 'Gece Komşu', ilac_id: id, adet: 1 }), 201);
  db.prepare("UPDATE emanetler SET tarih = '2026-03-31 21:30:00' WHERE ilac_id = ?").run(id);
  const csv = tamam(await admin.get('/api/emanetler/mutabakat?format=csv&eczane=' + encodeURIComponent('Gece Komşu')));
  assert.match(csv, /2026-04-01;.*Gece Emanet/);
});

test('gece yarısından sonra açılan siparişin formunda kendi günü yazar', async () => {
  const { id } = tamam(await admin.post('/api/ilaclar', { ad: 'Gece Sipariş', satis_fiyati: 20 }), 201);
  const firma = tamam(await admin.post('/api/tedarikciler', { firma_adi: 'Gece Deposu' }), 201);
  const siparis = tamam(await admin.post('/api/siparisler', { tedarikci_id: firma.id, kalemler: [{ ilac_id: id, istenen_adet: 1 }] }), 201);
  db.prepare("UPDATE siparisler SET olusturma_tarihi = '2026-03-31 21:30:00' WHERE id = ?").run(siparis.id);
  const res = await fetch(`${s.base}/api/siparisler/${siparis.id}/form`, { headers: { Cookie: admin.cerez() } });
  assert.equal(res.status, 200);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const belge = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()), useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const metin = (await (await belge.getPage(1)).getTextContent()).items.map((x) => x.str).join(' ');
  await belge.destroy();
  assert.match(metin, /2026-04-01/);
});
