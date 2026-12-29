const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const bildirim = require('../server/bildirim');
const { ileriFiyatlariUygula } = require('../server/routes/fiyatListesi');

let sunucu;
let admin;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

const gun = (n) => require('../server/zaman').yerelGun(n);

test('recete kayit defteri sira numarali, ilaclariyla; doktor bazinda rapor ayni doktoru birlestirir', async () => {
  const satis = (doktor, no, ilac = 1) =>
    kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], recete_turu: 'beyaz', recete_no: no, doktor_adi: doktor, hasta_tc: '12345678901' });
  for (const [d, n] of [['Dr. Ali Kaya', 'R1'], ['dr.  ali kaya', 'R2'], ['Dr. Zeynep Ak', 'R3']]) {
    const r = await satis(d, n);
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  const defter = (await admin.get('/api/raporlar/recete-defteri')).data;
  const bizim = defter.filter((r) => ['R1', 'R2', 'R3'].includes(r.recete_no));
  assert.equal(bizim.length, 3);
  assert.deepEqual(bizim.map((r) => r.recete_no), ['R1', 'R2', 'R3']);
  assert.ok(bizim[0].sira < bizim[1].sira);
  assert.match(bizim[0].ilaclar, /x1/);
  const csv = await admin.get('/api/raporlar/recete-defteri?format=csv');
  assert.match(csv.data, /Sıra;Tarih;Reçete No/);

  const doktor = (await admin.get('/api/raporlar/doktor-bazinda')).data;
  const ali = doktor.find((d) => /ali kaya/i.test(d.doktor));
  assert.equal(ali.recete_sayisi, 2, 'buyuk/kucuk harf ve bosluk farki ayni doktor');
  assert.ok(doktor.find((d) => d.doktor === 'Dr. Zeynep Ak'));
  assert.equal((await kasiyer.get('/api/raporlar/doktor-bazinda')).status, 403);
});

test('cek/senet: kayit, ozet, ortalama vade, durum ve yetki', async () => {
  assert.equal((await kasiyer.get('/api/cek-senet')).status, 403);
  assert.equal((await admin.post('/api/cek-senet', { tur: 'cek', yon: 'verilen', taraf: 'X', tutar: 0, vade_tarihi: gun(5) })).status, 400);
  assert.equal((await admin.post('/api/cek-senet', { tur: 'cek', yon: 'verilen', taraf: '', tutar: 10, vade_tarihi: gun(5) })).status, 400);
  const a = (await admin.post('/api/cek-senet', { tur: 'cek', yon: 'verilen', taraf: 'Selçuk Ecza', tutar: 1000, vade_tarihi: gun(10), banka: 'Ziraat', belge_no: 'C-1' })).data;
  await admin.post('/api/cek-senet', { tur: 'senet', yon: 'verilen', taraf: 'Hedef Ecza', tutar: 3000, vade_tarihi: gun(30) });
  await admin.post('/api/cek-senet', { tur: 'cek', yon: 'verilen', taraf: 'As Ecza', tutar: 500, vade_tarihi: gun(-2) });
  const al = (await admin.post('/api/cek-senet', { tur: 'senet', yon: 'alinan', taraf: 'Hasta Bey', tutar: 200, vade_tarihi: gun(3) })).data;

  let { belgeler, ozet } = (await admin.get('/api/cek-senet?durum=acik')).data;
  assert.equal(belgeler.length, 4);
  assert.equal(belgeler[0].kalan_gun, -2, 'vadesi gecen en ustte');
  assert.equal(ozet.verilen.toplam, 4500);
  assert.equal(ozet.verilen.vadesi_gecen, 500);
  // (1000*10 + 3000*30 + 500*-2) / 4500 = 22
  assert.equal(ozet.verilen.ortalama_vade.gun, 22);
  assert.equal(ozet.alinan.yedi_gun, 200);

  assert.equal((await admin.put(`/api/cek-senet/${a.id}/durum`, { durum: 'tahsil_edildi' })).status, 400, 'verilen cek tahsil edilmez');
  assert.equal((await admin.put(`/api/cek-senet/${a.id}/durum`, { durum: 'odendi' })).data.durum, 'odendi');
  assert.equal((await admin.put(`/api/cek-senet/${al.id}/durum`, { durum: 'ciro_edildi' })).data.durum, 'ciro_edildi');
  ({ ozet } = (await admin.get('/api/cek-senet?durum=acik')).data);
  assert.equal(ozet.verilen.toplam, 3500);
  assert.equal(ozet.alinan.adet, 0);
  assert.equal((await admin.get('/api/cek-senet')).data.belgeler.length, 4, 'tumu');
  assert.equal((await admin.del(`/api/cek-senet/${a.id}`)).status, 200);
});

test('ileri tarihli fiyat: o gun gelince satis fiyati degisir, iptal edilebilir', async () => {
  const ilac = (await admin.post('/api/ilaclar', { ad: 'Zamli Urun', satis_fiyati: 100 })).data;
  assert.equal((await admin.post('/api/fiyat-listesi/ileri', { ilac_id: ilac.id, yeni_fiyat: 120, tarih: gun(0) })).status, 400, 'bugun olmaz');
  assert.equal((await kasiyer.post('/api/fiyat-listesi/ileri', { ilac_id: ilac.id, yeni_fiyat: 120, tarih: gun(3) })).status, 403);
  await admin.post('/api/fiyat-listesi/ileri', { ilac_id: ilac.id, yeni_fiyat: 110, tarih: gun(2) });
  const r = await admin.post('/api/fiyat-listesi/ileri', { ilac_id: ilac.id, yeni_fiyat: 120, tarih: gun(3) });
  assert.equal(r.status, 201);
  let liste = (await admin.get('/api/fiyat-listesi/ileri')).data.filter((f) => f.ilac_id === ilac.id);
  assert.equal(liste.length, 1, 'yeni plan eskisinin yerini alir');
  assert.equal(liste[0].fark, 20);
  assert.equal(liste[0].yuzde, 20);
  assert.equal((await admin.get(`/api/ilaclar/${ilac.id}`)).data.satis_fiyati, 100);

  assert.equal(ileriFiyatlariUygula(gun(3)) >= 1, true);
  assert.equal((await admin.get(`/api/ilaclar/${ilac.id}`)).data.satis_fiyati, 120);
  liste = (await admin.get('/api/fiyat-listesi/ileri')).data.filter((f) => f.ilac_id === ilac.id);
  assert.equal(liste.length, 0);

  const iptal = (await admin.post('/api/fiyat-listesi/ileri', { ilac_id: ilac.id, yeni_fiyat: 130, tarih: gun(5) })).data;
  assert.equal((await admin.del('/api/fiyat-listesi/ileri/' + iptal.id)).status, 200);
  ileriFiyatlariUygula(gun(6));
  assert.equal((await admin.get(`/api/ilaclar/${ilac.id}`)).data.satis_fiyati, 120);
  assert.equal((await admin.post('/api/fiyat-listesi/planla', { idler: [ilac.id], tarih: 'yarin' })).status, 400);
});

test('hasta kartlari: cift kayit bulunur, birlestirilince satis ve veresiye tasinir', async () => {
  const a = (await admin.post('/api/musteriler', { ad_soyad: 'Fatma Çelik', telefon: '0532 111 22 33' })).data;
  const b = (await admin.post('/api/musteriler', { ad_soyad: 'Fatma Celik', telefon: '+90 532 111 2233', tc_no: '10000000146', adres: 'Kadıköy' })).data;
  const s = await kasiyer.post('/api/satislar', { musteri_id: b.id, kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'veresiye' });
  assert.equal(s.status, 201, JSON.stringify(s.data));

  const gruplar = (await admin.get('/api/musteriler/cift-kayitlar')).data;
  const grup = gruplar.find((g) => g.neden === 'Aynı telefon' && g.musteriler.some((m) => m.id === a.id));
  assert.ok(grup);
  assert.deepEqual(grup.musteriler.map((m) => m.id).sort(), [a.id, b.id].sort());
  assert.equal((await kasiyer.get('/api/musteriler/cift-kayitlar')).status, 403);

  const bakiye = (await admin.get(`/api/musteriler/${b.id}`)).data.veresiye_bakiyesi;
  assert.ok(bakiye > 0);
  const r = await admin.post(`/api/musteriler/${a.id}/birlestir`, { kaynak_id: b.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.musteri.tc_no, '10000000146', 'bos alan tamamlandi');
  assert.equal(r.data.musteri.telefon, '0532 111 22 33', 'dolu alan korunur');
  assert.equal(r.data.tasinan.satislar, 1);
  assert.equal((await admin.get(`/api/musteriler/${b.id}`)).status, 404);
  assert.equal((await admin.get(`/api/musteriler/${a.id}`)).data.veresiye_bakiyesi, bakiye);
  assert.equal((await admin.get(`/api/musteriler/${a.id}/satislar`)).data.satislar?.length ?? (await admin.get(`/api/musteriler/${a.id}/satislar`)).data.length, 1);

  const c = (await admin.post('/api/musteriler', { ad_soyad: 'Fatma Çelik', tc_no: '10000000078' })).data;
  assert.equal((await admin.post(`/api/musteriler/${a.id}/birlestir`, { kaynak_id: c.id })).status, 409, 'farkli TC');
  assert.equal((await admin.post(`/api/musteriler/${a.id}/birlestir`, { kaynak_id: a.id })).status, 400);
});

test('emanet mutabakati: net bakiye ve PDF', async () => {
  await admin.post('/api/ilaclar/2/stok', { tip: 'giris', adet: 10 });
  await admin.post('/api/emanetler', { yon: 'verilen', karsi_eczane: 'Güneş Eczanesi', ilac_id: 2, adet: 3 });
  await admin.post('/api/emanetler', { yon: 'alinan', karsi_eczane: 'Güneş Eczanesi', ilac_id: 2, adet: 1 });
  const alis = (await admin.get('/api/ilaclar/2')).data.alis_fiyati;
  const csv = await admin.get('/api/emanetler/mutabakat?format=csv&eczane=' + encodeURIComponent('Güneş Eczanesi'));
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-disposition'), /mutabakat-Gunes-Eczanesi\.csv/);
  assert.match(csv.data, /NET BAKİYE/);
  assert.ok(csv.data.includes((2 * alis).toFixed(2)), 'net = 2 kutu alacak');
  const pdf = await admin.get('/api/emanetler/mutabakat?eczane=' + encodeURIComponent('Güneş Eczanesi'));
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal((await admin.get('/api/emanetler/mutabakat')).status, 400);
});

test('SMS: Netgsm ayarliysa gercekten gonderilir, hata kodu kaydedilir; telefon normallestirilir', async () => {
  assert.equal(bildirim.telefonNormallestir('0 (555) 111 22 33'), '5551112233');
  assert.equal(bildirim.telefonNormallestir('+905551112233'), '5551112233');
  assert.equal(bildirim.telefonNormallestir('0212 111 22 33'), null);
  assert.equal(bildirim.smsSaglayici(), null);
  assert.equal((await admin.post('/api/sistem/sms-test', { telefon: '05551112233' })).status, 400);

  const istekler = [];
  let cevap = '00 123456789';
  bildirim.smsAyarla({ fetch: async (url) => {
    istekler.push(new URL(url));
    return { ok: true, status: 200, text: async () => cevap };
  } });
  Object.assign(process.env, { SMS_SAGLAYICI: 'netgsm', NETGSM_KULLANICI: '8501112233', NETGSM_SIFRE: 'gizli', NETGSM_BASLIK: 'ECZANE', NETGSM_YONTEM: 'get' });
  try {
    assert.equal((await admin.get('/api/sistem/durum')).data.sms, 'netgsm');
    const ilac = (await admin.post('/api/ilaclar', { ad: 'SMS Urunu', satis_fiyati: 5 })).data;
    const ist = (await kasiyer.post('/api/istekler', { musteri_id: 1, ilac_id: ilac.id, adet: 1 })).data;
    const r = (await kasiyer.post(`/api/istekler/${ist.id}/haber-ver`, { kanal: 'sms' })).data;
    assert.equal(r.bildirim.durum, 'gonderildi');
    assert.equal(istekler[0].hostname, 'api.netgsm.com.tr');
    assert.equal(istekler[0].searchParams.get('gsmno'), '5551112233');
    assert.equal(istekler[0].searchParams.get('msgheader'), 'ECZANE');

    cevap = '30';
    const ist2 = (await kasiyer.post('/api/istekler', { musteri_id: 1, ilac_id: ilac.id, adet: 1 })).data;
    const r2 = (await kasiyer.post(`/api/istekler/${ist2.id}/haber-ver`, { kanal: 'sms' })).data;
    assert.equal(r2.bildirim.durum, 'hata');
    assert.match(r2.bildirim.hata_mesaji, /şifre hatalı/);
    assert.equal(r2.istek.durum, 'bekliyor', 'gitmeyen mesaj haber verildi sayılmaz');

    cevap = '00 1';
    assert.equal((await admin.post('/api/sistem/sms-test', { telefon: '05551112233' })).status, 200);
    assert.equal((await admin.post('/api/sistem/sms-test', { telefon: '123' })).status, 502);
    assert.equal((await kasiyer.post('/api/sistem/sms-test', { telefon: '05551112233' })).status, 403);
  } finally {
    for (const k of ['SMS_SAGLAYICI', 'NETGSM_KULLANICI', 'NETGSM_SIFRE', 'NETGSM_BASLIK', 'NETGSM_YONTEM']) delete process.env[k];
  }
});

test('sayimda en yakin SKT doner (telefonda renkli uyari icin)', async () => {
  const ilac = (await admin.post('/api/ilaclar', { ad: 'Sayim SKT Urunu', satis_fiyati: 5 })).data;
  await admin.post(`/api/ilaclar/${ilac.id}/stok`, { tip: 'giris', adet: 2, parti_no: 'P1', skt: gun(400) });
  await admin.post(`/api/ilaclar/${ilac.id}/stok`, { tip: 'giris', adet: 1, parti_no: 'P2', skt: gun(60) });
  const sayim = (await admin.post('/api/sayimlar', { kapsam: 'hepsi', aciklama: 'test' })).data;
  const r = (await admin.put(`/api/sayimlar/${sayim.id}/kalemler`, { ilac_id: ilac.id, sayilan: 1, arti: true })).data;
  assert.equal(r.en_yakin_skt, gun(60));
  assert.equal(r.sayilan, 1);
});
