// Genel tarama 2: yıl adıyla asistan sorusu, yılbaşı haftası, dışa/içe aktarma, ad+telefon araması, veresiye etiketi.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { okumaAnla } = require('../server/asistan/okumaAnla');
const gunSonu = require('../server/gunSonuOzeti');

let s, admin;
const tamam = (r, kod = 200) => (assert.equal(r.status, kod, JSON.stringify(r.data)), r.data);
before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
});
after(() => s.kapat());

test('yıl adıyla satış sorusu yılın her gününde yıl başından bugüne okunur', () => {
  const user = { id: 1, rol: 'admin', sube_id: 1 };
  mock.timers.enable({ apis: ['Date'] });
  try {
    for (const bugun of ['2027-01-02', '2027-02-15', '2027-03-31', '2027-04-02', '2026-12-29']) {
      mock.timers.setTime(Date.parse(`${bugun}T09:00:00Z`));
      const yil = bugun.slice(0, 4);
      for (const cumle of ['bu yıl ciro ne kadar', 'bu sene kaç satış yaptık', `${yil} ciro`]) {
        const o = okumaAnla(user, cumle);
        assert.equal(o?.ad, 'satis.uzun-donem', `${bugun} ${cumle}`);
        assert.deepEqual(o.girdi, { baslangic: `${yil}-01-01`, bitis: bugun }, `${bugun} ${cumle}`);
      }
      assert.notEqual(okumaAnla(user, 'bu ay ciro ne kadar')?.ad, 'satis.uzun-donem', bugun);
    }
  } finally {
    mock.timers.reset();
  }
});

test('haftalık satış raporu yılbaşı haftasını tek satırda pazartesi – pazar diye gösterir', async () => {
  const ekle = db.prepare("INSERT INTO satislar (sube_id, kullanici_id, toplam_tutar, odeme_tipi, tarih) VALUES (1, 1, ?, 'nakit', ?)");
  // Pazar 27.12, perşembe 31.12, cuma 01.01, pazar 03.01, pazartesi 04.01 (yerel öğlen)
  for (const [tutar, gun] of [[1, '2026-12-27'], [100, '2026-12-31'], [20, '2027-01-01'], [3, '2027-01-03'], [5, '2027-01-04']]) ekle.run(tutar, `${gun} 09:00:00`);
  const yol = '/api/raporlar/satis?periyot=haftalik&baslangic=2026-12-21&bitis=2027-01-10';
  const rapor = tamam(await admin.get(yol));
  assert.deepEqual(rapor.map((r) => [r.donem, r.satis_adedi, r.toplam_ciro]), [
    ['2027-01-04 – 2027-01-10', 1, 5],
    ['2026-12-28 – 2027-01-03', 3, 123],
    ['2026-12-21 – 2026-12-27', 1, 1]
  ]);
  assert.match(tamam(await admin.get(`${yol}&format=csv`)), /2026-12-28 – 2027-01-03;3;123,00/);
});

test('dışa aktarılan ürün dosyası değiştirilmeden geri yüklenince hiçbir ürün değişmez', async () => {
  db.exec('DELETE FROM ilaclar WHERE id NOT IN (SELECT ilac_id FROM satis_kalemleri)');
  const adlar = ['İthal Şurup "Çocuk"; 100 ml', '=HYPERLINK("http://x")', '+Vitamin', '-5 Derece Jel', '@Krem', "'=Tırnaklı", '"=1+1"'];
  for (const [i, ad] of adlar.entries()) {
    tamam(await admin.post('/api/ilaclar', { ad, kategori: '-Diğer; "özel"', uretici: '=Firma', alis_fiyati: 8.333, satis_fiyati: i ? 2.125 : 1.005 }), 201);
  }
  const oku = () => db.prepare('SELECT ad, kategori, uretici, alis_fiyati, satis_fiyati FROM ilaclar ORDER BY id').all();
  const once = oku();
  const csv = tamam(await admin.get('/api/ilaclar/disa-aktar'));
  // Formül koruması dosyada duruyor
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /;'=Firma;/);
  const onizleme = tamam(await admin.post('/api/ilaclar/ice-aktar', { csv, onizleme: true }));
  assert.deepEqual(onizleme.ozet, { yeni: 0, guncelle: 0, ayni: once.length, hata: 0 }, JSON.stringify(onizleme.satirlar));
  tamam(await admin.post('/api/ilaclar/ice-aktar', { csv }));
  assert.deepEqual(oku(), once);
});

test('elle yazılan dosyada formül olmayan kesme işareti korunur, gerçek fiyat farkı güncellenir', async () => {
  const csv = "Ad;Satis Fiyati\n'Özel' Krem;12,50\n";
  const r = tamam(await admin.post('/api/ilaclar/ice-aktar', { csv }));
  assert.equal(r.ozet.yeni, 1);
  assert.ok(db.prepare('SELECT 1 FROM ilaclar WHERE ad = ?').get("'Özel' Krem"));
  const fark = tamam(await admin.post('/api/ilaclar/ice-aktar', { csv: csv.replace('12,50', '12,51'), onizleme: true }));
  assert.deepEqual(fark.satirlar[0].degisen, ['satis_fiyati']);
});

test('müşteri araması ad ile telefonu birlikte de bulur', async () => {
  const id = tamam(await admin.post('/api/musteriler', { ad_soyad: 'Şükrü Deneme', telefon: '0532 111 22 33' }), 201).id;
  const bul = async (q) => tamam(await admin.get(`/api/musteriler?q=${encodeURIComponent(q)}`)).some((m) => m.id === id);
  for (const q of ['şükrü 0532', 'sukru 532', '0532 111 şükrü', 'deneme +90 532 111 22 33', 'şükrü 05321112233']) assert.equal(await bul(q), true, q);
  for (const q of ['şükrü 0533', 'ahmet 0532']) assert.equal(await bul(q), false, q);
});

test('nakit geri verilen veresiye iadesinde gün sonu veresiyesi etiketli, toplam tutarlı', async () => {
  const ilac = tamam(await admin.post('/api/ilaclar', { ad: 'Etiket Deneme', satis_fiyati: 10 }), 201).id;
  tamam(await admin.post(`/api/ilaclar/${ilac}/stok`, { tip: 'giris', adet: 5 }));
  const musteri = tamam(await admin.post('/api/musteriler', { ad_soyad: 'Etiket Müşteri' }), 201).id;
  const satis = tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], odeme_tipi: 'veresiye', musteri_id: musteri }), 201);
  const { yerelGun } = require('../server/zaman');
  const metin = () => gunSonu.epostaIcerigi(gunSonu.ozetOlustur(1, yerelGun()));
  assert.doesNotMatch(metin().metin, /iadede verilen nakit/);
  tamam(await admin.post(`/api/veresiye/${musteri}/tahsilat`, { tutar: 10, odeme_tipi: 'nakit' }), 201);
  tamam(await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet: 1 }] }), 201);
  assert.match(metin().metin, /veresiye 10,00 TL \(iadede verilen nakit dahil\)/);
  assert.match(metin().html, /Veresiye 10,00 TL \(iadede verilen nakit dahil\)/);
});
