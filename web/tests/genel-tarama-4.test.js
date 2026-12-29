// Kart birleştirmede ödeme planı, kısmi iadede puan, kurum ödemesi fazlası, içe aktarmada 0 fiyat uyarısı
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let s;
let admin;
before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
});
after(() => s.kapat());

const kurus = (n) => Math.round(n * 100);
const hesap = async (id) => (await admin.get(`/api/veresiye/${id}`)).data;
const tahsil = (id, tutar) => admin.post(`/api/veresiye/${id}/tahsilat`, { tutar, odeme_tipi: 'nakit' });
const planYap = (id, taksit_sayisi = 2) => admin.post(`/api/veresiye/${id}/plan`, { taksit_sayisi, ilk_vade: yerelGun() });

async function musteri(ad, borc = 0) {
  const id = (await admin.post('/api/musteriler', { ad_soyad: ad })).data.id;
  if (borc) db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, 1, 'borc', ?, 'Deneme borcu')").run(id, borc);
  return id;
}

test('iki kartta da bitmemiş plan varsa birleştirme reddedilir; biri iptal edilince birleşir', async () => {
  const a = await musteri('Birleşen Ali', 438);
  const b = await musteri('Birleşen Veli', 290);
  assert.equal((await planYap(a)).status, 201);
  const planB = (await planYap(b)).data;
  const red = await admin.post(`/api/musteriler/${a}/birlestir`, { kaynak_id: b });
  assert.equal(red.status, 409);
  assert.match(red.data.error, /Birleşen Ali.*Birleşen Veli.*Planı İptal Et/);
  assert.equal((await hesap(b)).bakiye, 290, 'hiçbir kayıt taşınmaz');

  assert.equal((await admin.del(`/api/veresiye/plan/${planB.id}`)).status, 200);
  assert.equal((await admin.post(`/api/musteriler/${a}/birlestir`, { kaynak_id: b })).status, 200);
  const v = await hesap(a);
  assert.equal(v.bakiye, 728);
  assert.deepEqual(v.planlar.map((p) => p.kalan), [438]);
});

test('birleştirmede öbür kartın eski ödemesi plana sayılmaz', async () => {
  const a = await musteri('Planlı Ayşe', 300);
  const b = await musteri('Ödemeli Fatma', 200);
  await planYap(a, 3);
  assert.equal((await tahsil(a, 150)).status, 201);
  assert.equal((await tahsil(b, 80)).status, 201);
  assert.equal((await admin.post(`/api/musteriler/${a}/birlestir`, { kaynak_id: b })).status, 200);
  let v = await hesap(a);
  assert.equal(v.bakiye, 270);
  assert.equal(v.plan.kalan, 150, 'yalnız kendi ödemesi düşer');
  assert.deepEqual(v.plan.taksitler.map((t) => t.kalan), [0, 50, 100], 'ödenmiş taksit planda kalır');
  await tahsil(a, 60);
  v = await hesap(a);
  assert.equal(v.plan.kalan, 90);
  assert.equal(v.plan.taksitler[0].durum, 'odendi');
});

test('bitmiş plan, birleşince açık planı gizlemez', async () => {
  const a = await musteri('Bitmiş Plan', 100);
  const b = await musteri('Açık Plan', 200);
  await planYap(a);
  await tahsil(a, 100);
  await planYap(b);
  assert.equal((await admin.post(`/api/musteriler/${a}/birlestir`, { kaynak_id: b })).status, 200);
  assert.deepEqual((await hesap(a)).planlar.map((p) => p.kalan), [200]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM odeme_planlari WHERE musteri_id = ? AND durum = 'aktif'").get(a).n, 1);
});

test('eskiden kalan iki planın ikisi de görünür ve ödeme bir kez sayılır', async () => {
  const m = await musteri('İki Planlı', 728);
  const { son } = db.prepare('SELECT MAX(id) AS son FROM cari_hareketler WHERE musteri_id = ?').get(m);
  const planlar = [438, 290].map((toplam) => {
    const id = Number(db.prepare("INSERT INTO odeme_planlari (musteri_id, toplam, taksit_sayisi, baslangic_hareket_id, durum, olusturma) VALUES (?, ?, 2, ?, 'aktif', datetime('now', '-1 day'))").run(m, toplam, son).lastInsertRowid);
    for (const sira of [1, 2]) db.prepare('INSERT INTO odeme_plani_taksitleri (plan_id, sira, vade, tutar) VALUES (?, ?, ?, ?)').run(id, sira, yerelGun(), toplam / 2);
    return id;
  });
  assert.equal((await tahsil(m, 200)).status, 201);
  let v = await hesap(m);
  assert.deepEqual(v.planlar.map((p) => p.kalan), [238, 290]);
  assert.equal((await admin.get('/api/veresiye')).data.musteriler.find((x) => x.id === m).plan.kalan, 528);

  assert.equal((await tahsil(m, 300)).status, 201);
  v = await hesap(m);
  assert.deepEqual(v.planlar.map((p) => p.kalan), [228], 'artan 62 TL yeni plana geçer');

  assert.equal((await admin.del(`/api/veresiye/plan/${planlar[0]}`)).status, 200);
  assert.equal((await hesap(m)).plan.kalan, 228, 'eski plana sayılmış ödeme yeniden sayılmaz');
});

test('kısmi iadede yalnız puan kazandıran ürünün puanı geri alınır, toplam tam kapanır', async () => {
  const m = await musteri('Puanlı Kişi');
  const puan = async () => (await admin.get(`/api/musteriler/${m}`)).data.puan;
  // Talcid (reçetesiz) 31 TL x 3 + Augmentin (reçeteli)
  const satis = (await admin.post('/api/satislar', { musteri_id: m, kalemler: [{ ilac_id: 9, adet: 3 }, { ilac_id: 3, adet: 2 }] })).data;
  assert.equal(satis.kazanilan_puan, 93);
  const kalem = (ilac) => db.prepare('SELECT id FROM satis_kalemleri WHERE satis_id = ? AND ilac_id = ?').get(satis.id, ilac).id;
  const iade = async (ilac) => assert.equal((await admin.post('/api/iadeler', { satis_id: satis.id, neden: 'Deneme iadesi', kalemler: [{ satis_kalem_id: kalem(ilac), adet: 1 }] })).status, 201);
  const kalan = [];
  for (const ilac of [3, 9, 3, 9, 9]) {
    await iade(ilac);
    kalan.push(await puan());
  }
  assert.deepEqual(kalan, [93, 62, 62, 31, 0]);
});

test('kurum alacağından fazla ödeme istenirse sorulur, onayla yazılır', async () => {
  const k = (await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Fazla Sigorta' })).data;
  const satis = await admin.post('/api/satislar', { kalemler: [{ ilac_id: 9, adet: 1 }], odeme_tipi: 'nakit', sigorta_kurum_id: k.id, sigorta_tutari: 20 });
  assert.equal(satis.status, 201);
  const yol = `/api/ozel-sigorta/kurumlar/${k.id}/tahsilat`;
  const govde = { tarih: yerelGun(), fazla_sor: true };
  const soru = await admin.post(yol, { ...govde, tutar: 32.5 });
  assert.equal(soru.status, 409);
  assert.deepEqual([soru.data.kod, soru.data.alacak, soru.data.fazla], ['alacak_asimi', 20, 12.5]);
  const yazilan = () => db.prepare('SELECT COALESCE(SUM(tutar), 0) AS t FROM sigorta_tahsilatlari WHERE kurum_id = ?').get(k.id).t;
  assert.equal(yazilan(), 0);
  assert.equal((await admin.post(yol, { ...govde, tutar: 20 })).status, 201, 'tam alacak sorulmaz');
  assert.equal((await admin.post(yol, { ...govde, tutar: 1 })).data.fazla, 1, 'alacak kalmadıysa hepsi fazladır');
  assert.equal((await admin.post(yol, { ...govde, tutar: 1, fazla_onay: true })).status, 201);
  assert.equal(kurus(yazilan()), 2100);
});

test('ürün dosyası önizlemesi 0 satış fiyatını uyarır, satır yine aktarılabilir', async () => {
  const csv = 'Ürün Adı;Barkod;Satış Fiyatı\nSıfır Fiyatlı Krem;8690000000912;0\nFiyatlı Krem;8690000000929;10';
  const r = (await admin.post('/api/ilaclar/ice-aktar', { csv, onizleme: true })).data;
  assert.deepEqual(r.satirlar.map((x) => x.uyarilar), [['Satış fiyatı 0'], []]);
  assert.equal(r.ozet.hata, 0);

  const a = await fetch(`${s.base}/api/veri-tasima/analiz?ad=deneme-stok.csv`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: Buffer.from(csv)
  }).then((x) => x.json());
  const t = a.tablolar[0];
  const on = (await admin.post('/api/veri-tasima/onizle', { token: a.token, id: t.id, tur: 'urun', eslestirme: t.eslestirme })).data;
  assert.deepEqual(on.uyarilar.map((u) => [u.satir, u.alan]), [[2, 'satis_fiyati']]);
  assert.match(on.uyarilar[0].neden, /Satış fiyatı 0/);
  assert.equal(on.eklendi, 2);
});
