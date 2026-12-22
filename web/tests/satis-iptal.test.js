// Satis iptali: ayni gun, kasa kapanmadan, iadesiz satis butun etkileriyle geri alinir; raporlar satis hic yapilmamis gibi olur.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const satisOzeti = require('../server/satisOzeti');

let s, admin, eczaci, kasiyer, ilac, musteri;
const gun = yerelGun();
const tek = (sql, ...p) => db.prepare(sql).get(...p);
const haric = (o, ...alanlar) => Object.fromEntries(Object.entries(o).filter(([a]) => !alanlar.includes(a)));
const tamam = (r, kod = 200) => (assert.equal(r.status, kod, JSON.stringify(r.data)), r.data);

before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  eczaci = await girisliIstemci(s.base, 'eczaci');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
  ilac = tamam(await admin.post('/api/ilaclar', { ad: 'Iptal Deneme', barkod: '8690000000019', satis_fiyati: 33.35, alis_fiyati: 20 }), 201).id;
  await admin.post(`/api/ilaclar/${ilac}/stok`, { tip: 'giris', adet: 3, parti_no: 'A', skt: '2031-01-01' });
  await admin.post(`/api/ilaclar/${ilac}/stok`, { tip: 'giris', adet: 60, parti_no: 'B', skt: '2032-01-01' });
  musteri = tamam(await admin.post('/api/musteriler', { ad_soyad: 'Deneme Müşteri' }), 201).id;
  tamam(await admin.put('/api/ayarlar/doviz-kurlari', { kurlar: { EUR: 40 } }));
});
after(() => s.kapat());

// Satisin dokundugu her tutar. Iptal bilgisi ve "son satislar" listesi disinda satis oncesiyle ayni olmali.
async function durum() {
  const aralik = `baslangic=${gun}&bitis=${gun}`;
  const oku = async (url) => tamam(await admin.get(url));
  const kasa = haric(await oku('/api/kasa-kapanislari/ozet'), 'iptal_adedi', 'iptal_tutari');
  const x = haric(await oku('/api/kasa-kapanislari/x-raporu'), 'olusturma', 'iptal_adedi', 'iptal_tutari');
  const panel = haric(await oku('/api/satislar/panel-ozet'), 'son_satislar');
  const mobil = await oku('/api/mobil/ozet?donem=gun');
  const raporlar = {};
  for (const r of ['satis', 'en-cok-satan', 'kar-zarar', 'urun-kar', 'depo-kar', 'personel-performans', 'urun-tipi', 'kampanya-performansi']) raporlar[r] = await oku(`/api/raporlar/${r}?${aralik}`);
  return {
    kasa, x, panel, mobil, raporlar,
    ozet: await oku(`/api/muhasebe/ozet?${aralik}`), gunluk: await oku(`/api/muhasebe/gunluk?${aralik}`), kasaRaporu: await oku(`/api/muhasebe/kasa?${aralik}`),
    stok: tek('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1', ilac).stok,
    partiler: db.prepare('SELECT id, parti_no, miktar FROM ilac_partileri WHERE ilac_id = ? ORDER BY id').all(ilac).map((r) => ({ ...r })),
    borc: (await oku(`/api/veresiye/${musteri}`)).bakiye,
    puan: (await oku(`/api/musteriler/${musteri}/puan`)).bakiye,
    cekler: db.prepare('SELECT id, bakiye FROM hediye_cekleri ORDER BY id').all().map((r) => ({ ...r })),
    sigorta: await oku('/api/ozel-sigorta/kurumlar'),
    kampanyalar: (await oku('/api/kampanyalar')).map((k) => [k.id, k.kullanim_sayisi, k.toplam_indirim])
  };
}

async function satVeIptal(ad, govde, kontrol = () => {}) {
  const once = await durum();
  const satis = tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 5 }], ...govde }), 201);
  const arada = await durum();
  assert.notDeepEqual(arada.kasa, once.kasa, `${ad}: satış kasa özetini değiştirmeli`);
  assert.equal(arada.stok, once.stok - 5);
  const pencere = tamam(await admin.get(`/api/iadeler/iptal/${satis.id}`));
  assert.equal(pencere.engel, null);
  const r = tamam(await eczaci.post(`/api/iadeler/iptal/${satis.id}`, { neden: `Deneme ${ad}` }), 201);
  assert.deepEqual(r.geri, pencere.geri);
  assert.deepEqual(await durum(), once, `${ad}: iptalden sonra her tutar satış öncesiyle aynı olmalı`);
  const iade = tek('SELECT * FROM iadeler WHERE id = ?', r.iade_id);
  assert.equal(iade.satis_iptali, 1);
  assert.equal(iade.toplam_tutar, satis.toplam_tutar);
  assert.equal(satisOzeti.denetle(db).fark_sayisi, 0, `${ad}: gölge özet ham defterle aynı`);
  kontrol(satis, r, arada, once);
  return satis;
}

test('nakit, kart ve karma satışın iptali her tutarı geri alır', async () => {
  await satVeIptal('nakit', { odeme_tipi: 'nakit', indirim_yuzdesi: 7 }, (sa, r) => assert.equal(r.geri.nakit, sa.toplam_tutar));
  await satVeIptal('kart', { odeme_tipi: 'kredi_karti' }, (sa, r) => assert.equal(r.geri.kart, sa.toplam_tutar));
  await satVeIptal('karma', { odeme_tipi: 'karma', odemeler: [{ odeme_tipi: 'nakit', tutar: 66.74 }, { odeme_tipi: 'kredi_karti', tutar: 100.01 }] },
    (sa, r) => assert.deepEqual([r.geri.nakit, r.geri.kart], [66.74, 100.01]));
});

test('veresiye satışın iptali borcu, puan ve kampanya etkisini geri alır', async () => {
  // Once puan kazandiran ve borc acan bir satis kalsin
  tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 6 }], odeme_tipi: 'veresiye', musteri_id: musteri }), 201);
  const kampanya = await admin.post('/api/kampanyalar', { ad: 'Deneme Kampanya', tip: 'yuzde', hedef_tip: 'urun', hedef_deger: ilac, indirim_yuzdesi: 10 });
  tamam(kampanya, 201);
  await satVeIptal('veresiye', { odeme_tipi: 'veresiye', musteri_id: musteri }, (sa, r, arada, once) => {
    assert.ok(sa.kampanya_indirimi > 0 && sa.kazanilan_puan > 0);
    assert.equal(r.geri.veresiye, sa.toplam_tutar);
    assert.equal(Math.round((arada.borc - once.borc) * 100), Math.round(sa.toplam_tutar * 100));
    assert.notDeepEqual(arada.kampanyalar, once.kampanyalar);
  });
  await satVeIptal('puanlı', { odeme_tipi: 'nakit', musteri_id: musteri, puan_kullan: 100 }, (sa) => assert.equal(sa.kullanilan_puan, 100));
  await admin.del(`/api/kampanyalar/${kampanya.data.id}`);
});

test('hediye çeki, özel sigorta ve döviz iptalde geri döner', async () => {
  const cek = tamam(await admin.post('/api/hediye-cekleri', { tutar: 100, odeme_tipi: 'nakit' }), 201);
  await satVeIptal('hediye çeki', { odeme_tipi: 'nakit', hediye_ceki_kodu: cek.kod, hediye_ceki_tutari: 33.33 }, (sa, r, arada) => {
    assert.equal(arada.cekler.find((c) => c.id === cek.id).bakiye, 66.67);
    assert.equal(r.geri.hediye_ceki, 33.33);
    assert.equal(r.geri.nakit, Math.round((sa.toplam_tutar - 33.33) * 100) / 100);
  });
  const kurum = tamam(await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Deneme Kurum' }), 201);
  await satVeIptal('özel sigorta', { odeme_tipi: 'kredi_karti', sigorta_kurum_id: kurum.id, sigorta_tutari: 50.05 }, (sa, r) => assert.equal(r.geri.ozel_sigorta, 50.05));
  await satVeIptal('döviz', { odeme_tipi: 'nakit', doviz: { cins: 'EUR', tutar: 5 } }, (sa, r, arada) => {
    assert.equal(arada.kasa.doviz[0].tutar, 5);
    assert.deepEqual(r.geri.doviz, { cins: 'EUR', tutar: 5, para_ustu: sa.doviz_para_ustu });
    assert.equal(r.geri.nakit, 0);
  });
});

test('karekodlu kutu iptalden sonra yeniden satılabilir', async () => {
  const kod = '010869000000001921IPTALSERI1\x1d1731010110A';
  const satis = tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], karekodlar: [kod] }), 201);
  assert.equal((await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], karekodlar: [kod] })).status, 409);
  assert.equal(tamam(await admin.get(`/api/iadeler/iptal/${satis.id}`)).karekod_adet, 1);
  const r = tamam(await admin.post(`/api/iadeler/iptal/${satis.id}`, { neden: 'Yanlış kutu' }), 201);
  assert.equal(tek("SELECT COUNT(*) AS n FROM karekod_hareketleri WHERE iade_id = ? AND tip = 'iade'", r.iade_id).n, 1);
  const tekrar = tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], karekodlar: [kod] }), 201);
  tamam(await admin.post(`/api/iadeler/iptal/${tekrar.id}`, { neden: 'Deneme' }), 201);
});

const satisYap = async (ek = {}) => tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], ...ek }), 201);
async function engelli(id, kod, metin) {
  const satir = () => JSON.stringify([tek('SELECT * FROM satislar WHERE id = ?', id), tek('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1', ilac), tek('SELECT COUNT(*) AS n FROM iadeler')]);
  const once = satir();
  assert.equal(tamam(await admin.get(`/api/iadeler/iptal/${id}`)).engel.kod, kod);
  const r = await admin.post(`/api/iadeler/iptal/${id}`, { neden: 'Deneme' });
  assert.equal(r.status, 409);
  assert.equal(r.data.engel, kod);
  assert.match(r.data.error, metin);
  assert.equal(satir(), once, 'reddedilen iptal hiçbir şeyi değiştirmez');
}

test('yetki, neden ve satır kaydı: kasiyer iptal edemez, neden zorunlu, satış listede İptal olarak kalır', async () => {
  const satis = await satisYap();
  assert.equal((await kasiyer.post(`/api/iadeler/iptal/${satis.id}`, { neden: 'Deneme' })).status, 403);
  for (const neden of [undefined, '', '  ', 5, 'x'.repeat(501)]) assert.equal((await admin.post(`/api/iadeler/iptal/${satis.id}`, { neden })).status, 400);
  assert.equal((await admin.post('/api/iadeler/iptal/999999', { neden: 'Deneme' })).status, 404);
  const once = tamam(await admin.get('/api/kasa-kapanislari/ozet'));
  tamam(await eczaci.post(`/api/iadeler/iptal/${satis.id}`, { neden: 'Yanlış ürün okutuldu' }), 201);
  const satir = tamam(await admin.get('/api/satislar')).find((x) => x.id === satis.id);
  assert.equal(satir.iptal_nedeni, 'Yanlış ürün okutuldu');
  assert.ok(satir.iptal_tarihi && satir.iptal_eden);
  const kasa = tamam(await admin.get('/api/kasa-kapanislari/ozet'));
  assert.equal(kasa.iptal_adedi, once.iptal_adedi + 1);
  assert.equal(Math.round((kasa.iptal_tutari - once.iptal_tutari) * 100), Math.round(satis.toplam_tutar * 100));
  assert.ok(tamam(await admin.get('/api/raporlar/iadeler')).some((r) => r.satis_id === satis.id && r.tur === 'Satış iptali'));
  // Iptalden sonra iade, ikinci iptal ve yazarkasaya gonderim kapali
  const okc = await admin.post(`/api/okc/satis/${satis.id}/gonder`);
  assert.equal(okc.status, 409);
  assert.match(okc.data.error, /İptal edilmiş/);
  await engelli(satis.id, 'iptal_edilmis', /zaten iptal/);
  assert.equal((await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet: 1 }] })).status, 409);
});

test('başka şubenin eczacısı satışı göremez', async () => {
  const satis = await satisYap();
  const sube = tek('SELECT id FROM subeler WHERE id <> 1 LIMIT 1')?.id ?? tamam(await admin.post('/api/subeler', { ad: 'Deneme Şube' }), 201).id;
  db.prepare('UPDATE satislar SET sube_id = ? WHERE id = ?').run(sube, satis.id);
  try {
    assert.equal((await eczaci.get(`/api/iadeler/iptal/${satis.id}`)).status, 404);
    assert.equal((await eczaci.post(`/api/iadeler/iptal/${satis.id}`, { neden: 'Deneme' })).status, 404);
  } finally {
    db.prepare('UPDATE satislar SET sube_id = 1 WHERE id = ?').run(satis.id);
  }
});

test('koşul dışı satışta neden söylenir ve iade ekranı gösterilir', async () => {
  const eski = await satisYap();
  db.prepare("UPDATE satislar SET tarih = datetime('now', '-1 day') WHERE id = ?").run(eski.id);
  await engelli(eski.id, 'gun', /Satış İadeleri/);

  const iadeli = await satisYap({ kalemler: [{ ilac_id: ilac, adet: 2 }] });
  tamam(await admin.post('/api/iadeler', { satis_id: iadeli.id, kalemler: [{ satis_kalem_id: iadeli.kalemler[0].id, adet: 1 }] }), 201);
  await engelli(iadeli.id, 'iade', /iade alınmış/);

  const faturali = await satisYap();
  db.prepare("INSERT INTO e_arsiv_faturalari (satis_id, sube_id, fatura_no, ettn, tarih, xml) VALUES (?, 1, 'DNM2026000000001', 'deneme', ?, '<x/>')").run(faturali.id, gun);
  await engelli(faturali.id, 'e_arsiv', /e-Arşiv/);

  const sgk = await satisYap({ odeme_tipi: 'sgk', sgk_recete: true });
  await engelli(sgk.id, 'sgk', /Medula/);
  const receteli = await satisYap({ recete_no: 'DNM123' });
  db.prepare("INSERT INTO medula_receteler (sube_id, recete_no) VALUES (1, 'DNM123')").run();
  await engelli(receteli.id, 'sgk', /Medula/);

  const okc = await satisYap();
  db.prepare("INSERT INTO okc_islemleri (sube_id, satis_id, anahtar, terminal, servis, toplam_kurus, durum) VALUES (1, ?, 'deneme-anahtar', 'T', 'S', 1, 'belirsiz')").run(okc.id);
  await engelli(okc.id, 'okc', /yazarkasa sonucu/);

  // En son: kasa kapaninca ayni gunun satisi da iptal edilemez
  const kapali = await satisYap();
  tamam(await admin.post('/api/kasa-kapanislari', { nakit_sayilan: 0 }), 201);
  await engelli(kapali.id, 'kasa', /kasası kapatılmış/);
});
