// Hediye ceki: satis kasaya para sokar ama ciro degildir; kasada kullanilinca satis cirosu degismez,
// kasaya giren nakit/kart cekle odenen kadar az beklenir; iadede cek payi ceke geri yuklenir; iptal.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const y2 = (n) => Math.round(n * 100) / 100;

test('hediye ceki satisi, kasada kullanim, iade ve kasa/muhasebe tutarlari', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const ozet = async () => (await admin.get('/api/kasa-kapanislari/ozet')).data;
    const once = await ozet();

    // Gecersiz satislar
    assert.equal((await kasiyer.post('/api/hediye-cekleri', { tutar: 0 })).status, 400);
    assert.equal((await kasiyer.post('/api/hediye-cekleri', { tutar: 100, odeme_tipi: 'veresiye' })).status, 400);
    // Cek satisi: 100 TL nakit -> kasada +100 nakit, ciro degismez
    const cek = (await kasiyer.post('/api/hediye-cekleri', { tutar: 100, odeme_tipi: 'nakit', alici_adi: 'Deneme' })).data;
    assert.match(cek.kod, /^HC-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    assert.equal(cek.bakiye, 100);
    let o = await ozet();
    assert.equal(y2(o.nakit - once.nakit), 100);
    assert.equal(o.toplam, once.toplam);
    assert.equal(o.cek_satis_nakit, 100);

    // Kasada sorgu (kasiyer); kucuk harfle de bulunur
    const sorgu = (await kasiyer.get(`/api/hediye-cekleri/kod/${cek.kod.toLowerCase()}`)).data;
    assert.equal(sorgu.bakiye, 100);
    assert.equal((await kasiyer.get('/api/hediye-cekleri/kod/HC-YOKK-YOKK')).status, 404);

    // Satis: tutarin bir kismi cekle, kalani nakit
    const satis = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }], odeme_tipi: 'nakit', hediye_ceki_kodu: cek.kod, hediye_ceki_tutari: 30 })).data;
    assert.ok(satis.id, JSON.stringify(satis));
    assert.equal(satis.hediye_ceki_tutari, 30);
    const toplam = satis.toplam_tutar;
    o = await ozet();
    assert.equal(y2(o.toplam - once.toplam), toplam, 'ciro satisin tamami');
    assert.equal(y2(o.nakit - once.nakit), y2(100 + toplam - 30), 'kasaya giren nakit cekle odenen kadar az');
    assert.equal(o.hediye_ceki, 30);
    assert.equal(db.prepare('SELECT bakiye FROM hediye_cekleri WHERE id = ?').get(cek.id).bakiye, 70);

    // Bakiyeden fazla, satistan fazla, veresiye ve sgk ile kullanilamaz
    assert.equal((await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], hediye_ceki_kodu: cek.kod, hediye_ceki_tutari: 9999 })).status, 400);
    assert.equal((await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'sgk', hediye_ceki_kodu: cek.kod })).status, 400);

    // Bolunmus odeme: cek + nakit + kart; parcalar cekten kalani tutmali
    const fiyat = (await admin.post('/api/satislar/onizleme', { kalemler: [{ ilac_id: 1, adet: 3 }] })).data.toplam_tutar;
    const kalan = y2(fiyat - 20);
    assert.equal((await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 3 }], odeme_tipi: 'karma', hediye_ceki_kodu: cek.kod, hediye_ceki_tutari: 20,
      odemeler: [{ odeme_tipi: 'nakit', tutar: 1 }, { odeme_tipi: 'kredi_karti', tutar: fiyat - 1 }] })).status, 400);
    const karma = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 3 }], odeme_tipi: 'karma', hediye_ceki_kodu: cek.kod, hediye_ceki_tutari: 20,
      odemeler: [{ odeme_tipi: 'nakit', tutar: 5 }, { odeme_tipi: 'kredi_karti', tutar: y2(kalan - 5) }] })).data;
    assert.ok(karma.id, JSON.stringify(karma));
    assert.equal(db.prepare('SELECT bakiye FROM hediye_cekleri WHERE id = ?').get(cek.id).bakiye, 50);
    o = await ozet();
    assert.equal(o.hediye_ceki, 50);
    assert.equal(y2(o.toplam - once.toplam), y2(toplam + fiyat));

    // Iade: ilk satisin tamami -> 30 TL ceke doner, kalani nakit iade
    const satisDetay = (await admin.get(`/api/iadeler/satis/${satis.id}`)).data;
    const iade = (await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: satisDetay.kalemler.map((k) => ({ satis_kalem_id: k.id, adet: k.adet })), stoga_al: true })).data;
    assert.ok(iade.id, JSON.stringify(iade));
    assert.equal(iade.hediye_ceki_tutari, 30);
    assert.equal(db.prepare('SELECT bakiye FROM hediye_cekleri WHERE id = ?').get(cek.id).bakiye, 80);
    o = await ozet();
    assert.equal(o.hediye_ceki, 20, 'iade edilen cek payi dusulur');
    assert.equal(y2(o.toplam - once.toplam), fiyat);
    assert.equal(y2(o.nakit - once.nakit), y2(100 + 5), 'iadede yalniz nakit payi kasadan cikar');

    // Muhasebe kasa raporu ayni sonucu verir
    const gun = yerelGun();
    const kasa = (await admin.get(`/api/muhasebe/kasa?baslangic=${gun}&bitis=${gun}`)).data.find((r) => r.tarih === gun);
    assert.equal(kasa.hediye_ceki, 20);
    assert.equal(kasa.cek_satis, 100);
    assert.equal(y2(kasa.nakit), y2(o.nakit - o.kasa_giris + o.kasa_cikis));
    assert.equal(kasa.ciro, o.toplam);

    // Iptal: kullanilmis cek iptal edilemez; yeni ve kullanilmamis cek iptal edilir, para kasadan cikar
    assert.equal((await admin.post(`/api/hediye-cekleri/${cek.id}/iptal`)).status, 409);
    const ikinci = (await kasiyer.post('/api/hediye-cekleri', { tutar: 40, odeme_tipi: 'kredi_karti' })).data;
    assert.equal((await kasiyer.post(`/api/hediye-cekleri/${ikinci.id}/iptal`)).status, 403);
    const kartOnce = (await ozet()).kart;
    assert.equal((await admin.post(`/api/hediye-cekleri/${ikinci.id}/iptal`)).status, 200);
    assert.equal(y2((await ozet()).kart - kartOnce), -40);
    assert.equal((await kasiyer.get(`/api/hediye-cekleri/kod/${ikinci.kod}`)).status, 409);

    // Liste: acik bakiye
    const liste = (await admin.get('/api/hediye-cekleri')).data;
    assert.equal(liste.acik_bakiye, 80);
    assert.equal((await kasiyer.get('/api/hediye-cekleri')).status, 403);
    const detay = (await admin.get(`/api/hediye-cekleri/${cek.id}`)).data;
    assert.deepEqual(detay.hareketler.map((h) => h.tutar), [100, -30, -20, 30]);
  } finally {
    await s.kapat();
  }
});

test('suresi dolmus cek kullanilamaz; tum tutar cekle odenirse kasaya nakit girmez', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const cek = (await admin.post('/api/hediye-cekleri', { tutar: 500, odeme_tipi: 'nakit', son_kullanma: yerelGun() })).data;
    db.prepare("UPDATE hediye_cekleri SET son_kullanma = '2020-01-01' WHERE id = ?").run(cek.id);
    assert.equal((await admin.get(`/api/hediye-cekleri/kod/${cek.kod}`)).status, 409);
    db.prepare('UPDATE hediye_cekleri SET son_kullanma = NULL WHERE id = ?').run(cek.id);
    const once = (await admin.get('/api/kasa-kapanislari/ozet')).data;
    const satis = (await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'nakit', hediye_ceki_kodu: cek.kod })).data;
    assert.equal(satis.hediye_ceki_tutari, satis.toplam_tutar, 'tutar verilmezse en fazlasi kullanilir');
    const o = (await admin.get('/api/kasa-kapanislari/ozet')).data;
    assert.equal(o.nakit, once.nakit);
    assert.equal(y2(o.toplam - once.toplam), satis.toplam_tutar);
  } finally {
    await s.kapat();
  }
});
