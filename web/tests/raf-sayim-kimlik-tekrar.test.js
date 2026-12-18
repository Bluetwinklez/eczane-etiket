const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const C = require('../public/mobil/raf-sayim-cekirdek');
const T = require('../public/mobil/raf-sayim-tarayici');

const GS = '\x1d';
let s;
let admin;
let eczaci;
let kasiyer;

before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  eczaci = await girisliIstemci(s.base, 'eczaci');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
});
after(() => s.kapat());

const karekod = (gtin, seri, skt = '291231', parti = 'P1') => `01${gtin.padStart(14, '0')}21${seri}${GS}17${skt}${GS}10${parti}`;

async function acikSayimlariKapat() {
  for (const x of (await admin.get('/api/sayimlar')).data.filter((y) => y.durum === 'acik')) {
    await admin.post(`/api/sayimlar/${x.id}/iptal`, {});
  }
}

test('yanitIsle: ürün kimliği yoksa ya da katalog dışı/kapsam dışıysa ayni_okuma yanıtı eklendi olmaz', () => {
  const t = C.yeniTaslak({ sahip: '1:1', sayimId: 41, bolumAdi: 'Deneme Raf 1', kimlik: 'raf-test-01' });
  const o1 = C.okumaEkle(t, karekod('8690000000001', 'K1'), { kimlik: () => 'okuma-test-01' }).okuma;
  const o2 = C.okumaEkle(t, karekod('8690000000002', 'K2'), { kimlik: () => 'okuma-test-02' }).okuma;
  const o3 = C.okumaEkle(t, karekod('8690000000003', 'K3'), { kimlik: () => 'okuma-test-03' }).okuma;
  const o4 = C.okumaEkle(t, karekod('8699504010012', 'K4'), { kimlik: () => 'okuma-test-04' }).okuma;

  C.yanitIsle(t, {
    sonuclar: [
      { id: o1.id, durum: 'zaten', ayni_okuma: true, ilac_id: null, sayilan: 3 },
      { id: o2.id, durum: 'zaten', ayni_okuma: true, ilac_id: null, sayima_alindi: true },
      { id: o3.id, durum: 'zaten', ayni_okuma: true, sayilan: 2 },
      { id: o4.id, durum: 'zaten', ayni_okuma: true, ilac_id: 1, sayima_alindi: false, sayilan: 2 }
    ]
  });

  assert.equal(o1.sonuc.durum, 'katalogda_yok');
  assert.equal(o1.sonuc.sayima_alindi, false);
  assert.equal(o2.sonuc.durum, 'katalogda_yok');
  assert.equal(o2.sonuc.sayima_alindi, false);
  assert.equal(o3.sonuc.durum, 'katalogda_yok');
  assert.equal(o3.sonuc.sayima_alindi, false);
  assert.equal(o4.sonuc.durum, 'kapsam_disi');
  assert.equal(o4.sonuc.sayima_alindi, false);

  const ozet = C.ozet(t);
  assert.equal(ozet.onayli, 0);
  assert.equal(ozet.kontrol, 4);
});

test('kalıcı işlem kimliği: yeniden gönderimde ilk sonuç döner, sayım ve stok ikinci kez artmaz', async () => {
  await acikSayimlariKapat();
  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme P0-2 Kimlik' })).data;
  const url = `/api/raf-sayim/${sayim.id}/okumalar`;
  const raf = { istemci_id: randomUUID(), ad: 'Deneme Raf A', cihaz_id: 'deneme-cihaz-a', durum: 'acik' };
  const idKabul = randomUUID();
  const idKatalogDisi = randomUUID();
  const idBozuk = randomUUID();
  const istek = {
    paketli: true,
    bolum: raf,
    okumalar: [
      { id: idKabul, sira: 1, ham: karekod('8699504010012', 'P02-A1') },
      { id: idKatalogDisi, sira: 2, ham: karekod('8690000000099', 'P02-YOK1') },
      { id: idBozuk, sira: 3, ham: '0108699504010012XXXX' }
    ]
  };

  const ilk = await eczaci.post(url, istek);
  assert.equal(ilk.status, 200);
  assert.deepEqual(ilk.data.sonuclar.map((x) => x.durum), ['eklendi', 'katalogda_yok', 'bozuk']);

  // Aynı işlem kimlikleriyle yeniden gönderim ilk sonucu korur, adedi artırmaz
  const tekrar = await eczaci.post(url, istek);
  assert.equal(tekrar.status, 200);
  assert.deepEqual(tekrar.data.sonuclar.map((x) => x.durum), ['eklendi', 'katalogda_yok', 'bozuk']);
  assert.equal(db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = 1').get(sayim.id).sayilan, 1);

  // Aynı işlem kimliği başka raf üzerinden gelirse de ilk sonucu döndürür ve sayımı artırmaz
  const baskaRaf = { istemci_id: randomUUID(), ad: 'Deneme Raf B', cihaz_id: 'deneme-cihaz-b', durum: 'acik' };
  const capraz = await eczaci.post(url, {
    paketli: true,
    bolum: baskaRaf,
    okumalar: [{ id: idKabul, sira: 1, ham: karekod('8699504010012', 'P02-A2') }]
  });
  assert.equal(capraz.status, 200);
  assert.equal(capraz.data.sonuclar[0].durum, 'eklendi');
  assert.equal(capraz.data.sonuclar[0].seri_no, 'P02-A1');
  assert.equal(db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = 1').get(sayim.id).sayilan, 1);
});

test('farklı seri ayrı sayılır, aynı seri farklı GTIN ile ayrı kutu sayılır, iki cihaz eşzamanlı tek kabul üretir', async () => {
  await acikSayimlariKapat();
  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme P0-2 Tekillik' })).data;
  const url = `/api/raf-sayim/${sayim.id}/okumalar`;

  // Aynı ürünün farklı serileri + aynı serinin farklı GTIN ile gelmesi
  const r1 = await eczaci.post(url, {
    paketli: true,
    bolum: { istemci_id: randomUUID(), ad: 'Deneme Raf 1', cihaz_id: 'deneme-c1', durum: 'acik' },
    okumalar: [
      { id: randomUUID(), sira: 1, ham: karekod('8699504010012', 'ORTAK-S1') },
      { id: randomUUID(), sira: 2, ham: karekod('8699504010012', 'FARKLI-S2') },
      { id: randomUUID(), sira: 3, ham: karekod('8699504010029', 'ORTAK-S1') }
    ]
  });
  assert.equal(r1.status, 200);
  assert.deepEqual(r1.data.sonuclar.map((x) => x.durum), ['eklendi', 'eklendi', 'eklendi']);
  assert.equal(db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = 1').get(sayim.id).sayilan, 2);
  assert.equal(db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = 2').get(sayim.id).sayilan, 1);

  // Aynı kutunun başka cihazdan/başka raftan ikinci okuması tekrar sayılır, adedi artırmaz
  const r2 = await kasiyer.post(url, {
    paketli: true,
    bolum: { istemci_id: randomUUID(), ad: 'Deneme Raf 2', cihaz_id: 'deneme-c2', durum: 'acik' },
    okumalar: [{ id: randomUUID(), sira: 1, ham: karekod('8699504010012', 'ORTAK-S1') }]
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.sonuclar[0].durum, 'zaten');
  assert.equal(r2.data.sonuclar[0].ayni_okuma, false);
  assert.equal(db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = 1').get(sayim.id).sayilan, 2);

  // İki cihaz aynı yeni kutuyu eşzamanlı okutursa veritabanında yalnız bir kabul oluşur
  const eszamanliKod = karekod('8699504010012', 'ESZAMANLI-S1');
  const [c1, c2] = await Promise.all([
    eczaci.post(url, {
      paketli: true,
      bolum: { istemci_id: randomUUID(), ad: 'Deneme Raf 3', cihaz_id: 'deneme-c3', durum: 'acik' },
      okumalar: [{ id: randomUUID(), sira: 1, ham: eszamanliKod }]
    }),
    kasiyer.post(url, {
      paketli: true,
      bolum: { istemci_id: randomUUID(), ad: 'Deneme Raf 4', cihaz_id: 'deneme-c4', durum: 'acik' },
      okumalar: [{ id: randomUUID(), sira: 1, ham: eszamanliKod }]
    })
  ]);
  assert.equal(c1.status, 200);
  assert.equal(c2.status, 200);
  assert.deepEqual([c1.data.sonuclar[0].durum, c2.data.sonuclar[0].durum].sort(), ['eklendi', 'zaten']);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM sayim_karekodlari WHERE sayim_id = ? AND seri_no = 'ESZAMANLI-S1'").get(sayim.id).n,
    1
  );
  assert.equal(db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = 1').get(sayim.id).sayilan, 3);
});

test('tekrar uyarısı video kareleri boyunca çoğaltılmaz; ses ve titreşim sıklığı sınırlıdır', () => {
  const t = C.yeniTaslak({ sahip: '1:1', sayimId: 42, bolumAdi: 'Deneme Raf Video', kimlik: 'raf-video-01' });
  const ham = karekod('8699504010012', 'VIDEO-S1');
  assert.equal(C.okumaEkle(t, ham, { simdi: 0 }).durum, 'yeni');

  // 30 kare/sn boyunca kamera aynı kutuda kalırken tekrar uyarısı çoğalmaz
  let uyariSayisi = 0;
  for (let ms = 33; ms <= 3000; ms += 33) {
    const r = C.okumaEkle(t, ham, { simdi: ms });
    assert.equal(r.durum, 'zaten');
    if (r.bildir) uyariSayisi++;
  }
  assert.equal(uyariSayisi, 0);
  assert.equal(C.ozet(t).tekrar, 0);

  // Tarayıcı ses/titreşim geri bildirimi de tekrar türünde ardışık çağrıları bastırır
  assert.equal(T.bildir('zaten', { ses: false, titresim: false, simdi: 10000 }), true);
  assert.equal(T.bildir('zaten', { ses: false, titresim: false, simdi: 10100 }), false);
  assert.equal(T.bildir('zaten', { ses: false, titresim: false, simdi: 10500 }), false);
  assert.equal(T.bildir('zaten', { ses: false, titresim: false, simdi: 10900 }), true);
});

test('serisiz düz barkod kutu kimliği uydurmaz, adet onayı ister ve onaylanan adet kadar benzersiz işlem kimliği üretir', async () => {
  const t = C.yeniTaslak({ sahip: '1:1', sayimId: 43, bolumAdi: 'Deneme Serisiz Raf', kimlik: 'raf-serisiz-01' });
  const ilk = C.okumaEkle(t, '8699504010029', { adetDogrula: true });
  assert.equal(ilk.durum, 'adet_gerekli');
  assert.equal(t.okumalar.length, 0);

  const eklenenler = C.serisizAdetEkle(t, '8699504010029', 5);
  assert.equal(eklenenler.length, 5);
  assert.equal(new Set(eklenenler.map((o) => o.id)).size, 5, 'her kutu kalıcı ve benzersiz işlem kimliği alır');
  assert.ok(eklenenler.every((o) => o.seri_yok === true && o.seri_no === null));

  await acikSayimlariKapat();
  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme P0-2 Serisiz' })).data;
  const url = `/api/raf-sayim/${sayim.id}/okumalar`;
  const bolum = { istemci_id: randomUUID(), ad: 'Deneme Serisiz Raf', cihaz_id: 'deneme-s1', durum: 'acik' };
  const paket = {
    paketli: true,
    bolum,
    okumalar: eklenenler.map((o, idx) => ({ id: o.id, sira: idx + 1, ham: o.ham }))
  };
  const r1 = await eczaci.post(url, paket);
  assert.equal(r1.status, 200);
  assert.equal(db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = 2').get(sayim.id).sayilan, 5);

  // Aynı paketin yeniden gönderimi adedi 10 yapmaz, 5 kalır
  const r2 = await eczaci.post(url, paket);
  assert.equal(r2.status, 200);
  assert.equal(db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = 2').get(sayim.id).sayilan, 5);
});
