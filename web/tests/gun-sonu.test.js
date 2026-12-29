const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const G = require('../server/gunSonuOzeti');
const { yerelSimdi } = require('../server/zaman');

let sunucu;
before(async () => {
  sunucu = await sunucuBaslat();
});
after(async () => {
  await sunucu.kapat();
});

test('gün sonu özeti: önizleme, ayarlar ve saatinde bir kez gönderim', async () => {
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  const ilac = (await kasiyer.get('/api/ilaclar')).data.find((i) => /Parol/.test(i.ad));
  await kasiyer.post('/api/satislar', { odeme_tipi: 'nakit', kalemler: [{ ilac_id: ilac.id, adet: 3 }] });
  await kasiyer.post('/api/satislar', { odeme_tipi: 'kredi_karti', kalemler: [{ ilac_id: ilac.id, adet: 1 }] });

  assert.equal((await kasiyer.get('/api/gun-sonu/onizleme')).status, 403);
  const o = (await admin.get('/api/gun-sonu/onizleme')).data;
  assert.equal(o.ozet.satis_adedi, 2);
  assert.equal(o.ozet.brut_hasilat, Math.round(ilac.satis_fiyati * 4 * 100) / 100);
  assert.equal(o.ozet.kasa.nakit, Math.round(ilac.satis_fiyati * 3 * 100) / 100);
  assert.equal(o.ozet.en_cok_satanlar[0].ad, ilac.ad);
  assert.match(o.konu, /Eczam gün sonu/);
  assert.match(o.metin, /En çok satanlar:\n {2}1\. Parol/);
  assert.match(o.html, /<h2/);

  // Ayarlar
  assert.equal((await kasiyer.put('/api/gun-sonu/ayar', { aktif: true })).status, 403);
  assert.equal((await admin.put('/api/gun-sonu/ayar', { adres: 'yanlis' })).status, 400);
  assert.equal((await admin.put('/api/gun-sonu/ayar', { saat: '25:00' })).status, 400);
  const a = (await admin.put('/api/gun-sonu/ayar', { aktif: true, adres: 'sahip@ornek.com', saat: '20:30' })).data;
  assert.equal(a.aktif, true);
  assert.equal(a.smtp, false);

  // SMTP yokken elle gonderim simule edilir
  assert.equal((await admin.post('/api/gun-sonu/gonder', {})).data.durum, 'simule');

  // Zamanlayici: saat gelmeden gondermez, gelince bir kez gonderir
  const giden = [];
  const sahte = { sendMail: async (m) => giden.push(m) };
  const gun = yerelSimdi().toISOString().slice(0, 10);
  assert.equal(await G.zamaniGeldiyseGonder(new Date(`${gun}T19:00:00Z`), sahte), null);
  const r = await G.zamaniGeldiyseGonder(new Date(`${gun}T21:05:00Z`), sahte);
  assert.equal(r[0].durum, 'gonderildi');
  assert.equal(giden[0].to, 'sahip@ornek.com');
  assert.match(giden[0].subject, /hasılat/);
  assert.equal(await G.zamaniGeldiyseGonder(new Date(`${gun}T22:00:00Z`), sahte), null, 'aynı gün ikinci kez gönderilmez');
  assert.equal(G.ayarlariOku().son_durum, 'gonderildi');
});

test('en çok satanların tutarı sepet indirimi düşülmüş, tahsil edilen tutardır', async () => {
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const { id } = (await admin.post('/api/ilaclar', { ad: 'İndirimli Deneme', satis_fiyati: 10 })).data;
  await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 20 });
  const satis = await admin.post('/api/satislar', { odeme_tipi: 'nakit', indirim_yuzdesi: 50, kalemler: [{ ilac_id: id, adet: 20 }] });
  assert.equal(satis.status, 201, JSON.stringify(satis.data));
  assert.equal(satis.data.toplam_tutar, 100);
  const { ozet } = (await admin.get('/api/gun-sonu/onizleme')).data;
  assert.equal(ozet.en_cok_satanlar.find((u) => u.ad === 'İndirimli Deneme').tutar, 100);
});

test('gün sonu e-postası çekmecede beklenen nakdi kasa kapanış ekranıyla aynı yazar', async () => {
  const { db } = require('../server/db');
  const { yerelGun } = require('../server/zaman');
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const { id } = (await admin.post('/api/ilaclar', { ad: 'Çekmece Deneme', satis_fiyati: 50 })).data;
  await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 20 });
  // Dün kapatıldı; kapanıştan sonra 50 TL nakit satış yapıldı: bugüne devreder
  assert.equal((await admin.post('/api/kasa-kapanislari', { tarih: yerelGun(-1), nakit_sayilan: 0 })).status, 201);
  const gec = (await admin.post('/api/satislar', { odeme_tipi: 'nakit', kalemler: [{ ilac_id: id, adet: 1 }] })).data;
  db.prepare('UPDATE satislar SET tarih = ? WHERE id = ?').run(`${yerelGun(-1)} 18:00:00`, gec.id);
  await admin.post('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: 200, aciklama: 'Bozuk para' });
  await admin.post('/api/kasa-kapanislari/hareketler', { tip: 'cikis', tutar: 30.25, aciklama: 'Kargo' });
  // Hediye çeki satışı ve dövizli nakit satış da iki yerde aynı sayılmalı
  assert.equal((await admin.post('/api/hediye-cekleri', { tutar: 100, odeme_tipi: 'nakit' })).status, 201);
  assert.equal((await admin.put('/api/ayarlar/doviz-kurlari', { kurlar: { EUR: 40 } })).status, 200);
  const dovizli = await admin.post('/api/satislar', { odeme_tipi: 'nakit', doviz: { cins: 'EUR', tutar: 5 }, kalemler: [{ ilac_id: id, adet: 1 }] });
  assert.equal(dovizli.status, 201, JSON.stringify(dovizli.data));
  // Kör kapanış yalnız kasiyerden saklar; e-posta yöneticiye gider
  assert.equal((await admin.put('/api/ayarlar', { kor_kapanis: true })).status, 200);
  const kasa = (await admin.get('/api/kasa-kapanislari/ozet')).data;
  const o = (await admin.get('/api/gun-sonu/onizleme')).data;
  assert.equal(kasa.devir_nakit, 50);
  assert.equal(o.ozet.kasa.beklenen_nakit, kasa.beklenen_nakit);
  assert.notEqual(o.ozet.kasa.nakit, kasa.beklenen_nakit);
  const metin = `Çekmecede beklenen nakit: ${kasa.beklenen_nakit.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
  assert.ok(o.metin.includes(metin), o.metin);
  assert.match(o.html, /Çekmecede beklenen nakit/);
});
