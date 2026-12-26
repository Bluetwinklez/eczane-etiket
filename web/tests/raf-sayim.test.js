const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const C = require('../public/mobil/raf-sayim-cekirdek');
const { sunucuSayaclari } = C;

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

const stok = async (id) => (await admin.get(`/api/ilaclar/${id}`)).data.stok;
const okuma = (ham) => ({ id: randomUUID(), ham });
const karekod = (gtin, seri, skt = '291231', parti = 'P1') => `01${gtin.padStart(14, '0')}21${seri}${GS}17${skt}${GS}10${parti}`;

async function acikSayimlariKapat() {
  for (const x of (await admin.get('/api/sayimlar')).data.filter((y) => y.durum === 'acik')) await admin.post(`/api/sayimlar/${x.id}/iptal`, {});
}

test('yeni raf Türkçe adıyla tek sefer açılır, ikinci telefon uyarılır ve raf kullanıcı listesinde kalır', async () => {
  await acikSayimlariKapat();
  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
  const yol = `/api/raf-sayim/${sayim.id}/okumalar`;
  const bolum = { istemci_id: randomUUID(), ad: 'Deneme IŞIK Rafı', cihaz_id: 'deneme-cihaz-1', durum: 'acik', raf_ac: true };
  const gonder = (b) => eczaci.post(yol, { paketli: true, bolum: b, okumalar: [] });
  const [birinci, ikinci] = await Promise.all([gonder(bolum), gonder({ ...bolum, istemci_id: randomUUID(), ad: 'deneme ışık rafı', cihaz_id: 'deneme-cihaz-2' })]);
  assert.deepEqual([birinci.status, ikinci.status].sort(), [200, 409]);
  const kabul = birinci.status === 200 ? birinci.data.bolum : ikinci.data.bolum;
  const ret = birinci.status === 409 ? birinci : ikinci;
  assert.equal(ret.data.kod, 'RAF_BASKA_CIHAZ');
  const liste = await eczaci.get('/api/raf-sayim/raflarim');
  assert.ok(liste.data.some((raf) => raf.id === kabul.id && raf.onayli === 0));
  assert.ok(!(await kasiyer.get('/api/raf-sayim/raflarim')).data.some((raf) => raf.id === kabul.id));
  const kapanis = await eczaci.post(`/api/raf-sayim/${sayim.id}/bolum-kapat`, {
    istemci_id: kabul.istemci_id, son_sira: 0, kayit_sayisi: 0, surum: kabul.surum
  });
  assert.equal(kapanis.status, 200);
  assert.ok((await eczaci.get('/api/raf-sayim/raflarim')).data.some((raf) => raf.id === kabul.id && raf.durum === 'bitti'));
});

test('karekod menüsü yaklaşan SKT kayıtlarını parti ve rafla gruplar, çalışana kendi kontrollerini gösterir', async () => {
  await acikSayimlariKapat();
  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
  const url = '/api/raf-sayim/' + sayim.id;
  const raf = { istemci_id: randomUUID(), ad: 'Deneme Raf 2', cihaz_id: 'deneme-cihaz-2', durum: 'acik', raf_ac: true };
  // Sunucunun takviminde yarını kullan; istekler gece yarısını aşsa da SKT geçmişe düşmez.
  const skt = yerelGun(1).replaceAll('-', '').slice(2);
  const okumalar = [
    karekod('8699504010012', 'DENEME1', skt, 'PARTI1'),
    karekod('8699504010012', 'DENEME2', skt, 'PARTI1'),
    karekod('8699504010012', 'DENEME3', skt, 'PARTI2'),
    karekod('8690000000001', 'DENEME4', skt, 'PARTI2')
  ].map((ham, i) => ({ ...okuma(ham), sira: i + 1 }));
  const kayit = await kasiyer.post(url + '/okumalar', { paketli: true, bolum: raf, okumalar });
  assert.equal(kayit.status, 200);
  const liste = await kasiyer.get(url + '/menu-listeleri');
  assert.equal(liste.status, 200);
  assert.deepEqual(liste.data.skt.map(({ raf: ad, parti_no, adet }) => [ad, parti_no, adet]).sort(),
    [['Deneme Raf 2', 'PARTI1', 2], ['Deneme Raf 2', 'PARTI2', 1]]);
  assert.ok(liste.data.kontroller.some((k) => k.bolum_adi === 'Deneme Raf 2'));
  assert.ok(liste.data.kontroller.every((k) => !Object.hasOwn(k, 'okuma_id')));
});

test('201 kayıt: ikinci paket kesilince raf açık kalır, ayrı kapanış doğrulanır ve tekrarlanabilir', async () => {
  await acikSayimlariKapat();
  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
  const url = `/api/raf-sayim/${sayim.id}`;
  const taslak = C.yeniTaslak({ sahip: '2:1', sayimId: sayim.id, bolumAdi: 'Deneme Raf 1' });
  for (let i = 0; i < 201; i++) C.okumaEkle(taslak, karekod('8699504010012', 'DENEME' + i));
  taslak.bolum.durum = 'bitti';
  const gecersizPaket = await eczaci.post(url + '/okumalar', {
    paketli: true,
    bolum: { istemci_id: taslak.bolum.istemci_id, ad: taslak.bolum.ad, durum: 'acik' },
    okumalar: taslak.okumalar.map(({ id, ham }, i) => ({ id, ham, sira: i + 1 }))
  });
  assert.equal(gecersizPaket.status, 400);
  const depo = C.bellekDepo();
  let kes = true;
  let kapanisiKes = true;
  let istek;
  const paketler = [];
  const secenek = {
    kaydet: depo.yaz,
    gonder: async (govde) => {
      assert.equal(govde.bolum.durum, 'acik');
      paketler.push(govde.okumalar.length);
      if (kes && govde.okumalar.length === 1) throw new Error('Bağlantı kesildi');
      const yanit = await eczaci.post(url + '/okumalar', govde);
      assert.equal(yanit.status, 200);
      return yanit.data;
    },
    kapat: async (govde) => {
      istek = govde;
      if (kapanisiKes) throw new Error('Kapanış isteği kesildi');
      const adres = url + '/bolum-kapat';
      for (const alan of ['son_sira', 'kayit_sayisi', 'surum']) {
        assert.equal((await eczaci.post(adres, { ...govde, [alan]: govde[alan] - 1 })).status, 409);
      }
      const yanit = await eczaci.post(adres, govde);
      assert.equal(yanit.status, 200);
      throw new Error('Kapanış yanıtı kayboldu');
    }
  };
  await assert.rejects(C.esitle(taslak, secenek), /Bağlantı kesildi/);
  const ara = (await eczaci.get(url + '/sonuc')).data;
  assert.equal(ara.bolumler[0].durum, 'acik');
  assert.equal(ara.bolumler[0].okunan, 200);
  assert.equal(istek, undefined);
  assert.equal((await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {})).data.kod, 'RAF_ACIK');
  kes = false;
  const geri = await depo.oku(taslak.anahtar);
  await assert.rejects(C.esitle(geri, secenek), /Kapanış isteği kesildi/);
  assert.equal((await eczaci.get(url + '/sonuc')).data.bolumler[0].durum, 'acik');
  assert.equal(C.ozet(geri).bekleyen, 0);
  kapanisiKes = false;
  await assert.rejects(C.esitle(geri, secenek), /Kapanış yanıtı kayboldu/);
  assert.deepEqual(paketler, [200, 1, 1]);
  assert.equal(geri.bolum.gonderilen_durum, 'acik');
  const tekrar = await depo.oku(taslak.anahtar);
  await C.esitle(tekrar, {
    ...secenek,
    gonder: async () => assert.fail('Onaylanan kayıtlar tekrar gönderilmemeli'),
    kapat: async (govde) => {
      assert.deepEqual(govde, istek);
      const yanit = await eczaci.post(url + '/bolum-kapat', govde);
      assert.equal(yanit.status, 200);
      return yanit.data;
    }
  });
  assert.equal(tekrar.bolum.gonderilen_durum, 'bitti');
  const son = (await eczaci.get(url + '/sonuc')).data;
  assert.equal(son.bolumler[0].okunan, 201);
  assert.equal(son.satirlar[0].sayilan, 201);
});

test('raf sayımı: çoklu okuma tekilleşir, yeniden gönderim sayacı artırmaz, kasiyer kör sayar ve onaylayamaz', async () => {
  await acikSayimlariKapat();
  const parolStok = await stok(1);
  const aspirinStok = await stok(2);
  assert.equal((await kasiyer.post('/api/sayimlar', { tur: 'karekod' })).status, 403, 'kasiyer sayım başlatamaz');
  const yok = await kasiyer.get('/api/raf-sayim/acik');
  assert.equal(yok.status, 200);
  assert.equal(yok.data.sayim, null);
  assert.equal(yok.data.yetki.onaylayabilir, false);

  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Raf sayımı deneme' })).data;
  const url = `/api/raf-sayim/${sayim.id}`;
  const acik = await kasiyer.get('/api/raf-sayim/acik');
  assert.equal(acik.data.sayim.id, sayim.id);
  assert.equal(acik.data.yetki.kor, true);

  const bolum = { istemci_id: randomUUID(), ad: 'Raf A1' };
  const paket = {
    bolum,
    okumalar: [
      okuma(karekod('8699504010012', 'S0001')),
      okuma(']d2' + karekod('8699504010012', 'S0002', '200101', 'ESKI')), // SKT geçmiş
      okuma(karekod('8699504010012', 'S0001')), // aynı kutu tekrar okundu
      okuma('8699504010029'), // seri numarasız EAN-13
      okuma(karekod('8690000000001', 'X1')), // katalogda yok
      okuma('0108699504010012XXXX') // bozuk
    ]
  };
  const r = await kasiyer.post(url + '/okumalar', paket);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.sonuclar.map((x) => x.durum), ['eklendi', 'eklendi', 'zaten', 'eklendi', 'katalogda_yok', 'bozuk']);
  assert.equal(r.data.sonuclar[1].skt_durumu, 'gecmis');
  assert.equal(r.data.sonuclar[1].parti_no, 'ESKI');
  assert.equal(r.data.sonuclar[2].ayni_okuma, false, 'farklı okumada aynı kutu');
  assert.equal(r.data.sonuclar[3].seri_yok, true);
  assert.equal(r.data.sonuclar[1].sayilan, 2);
  assert.equal(r.data.bolum.ad, 'Raf A1');

  // Yanıt kayboldu: telefon aynı paketi yeniden gönderir; hiçbir sayaç artmaz
  const tekrar = await kasiyer.post(url + '/okumalar', paket);
  assert.equal(tekrar.status, 200);
  assert.deepEqual(tekrar.data.sonuclar.map((x) => [x.durum, x.ayni_okuma]), [
    ['zaten', true], ['zaten', true], ['zaten', false], ['zaten', true], ['zaten', true], ['bozuk', undefined]
  ]);
  assert.deepEqual(tekrar.data.sonuclar.map((x) => x.sayima_alindi), [true, true, false, true, false, undefined]);
  assert.equal(db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = 1').get(sayim.id).sayilan, 2);
  assert.equal(db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = 2').get(sayim.id).sayilan, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sayim_karekodlari WHERE sayim_id = ?').get(sayim.id).n, 3);
  // Seri numarasız ikinci kutu ayrı okuma kimliğiyle +1 sayılır
  assert.equal((await kasiyer.post(url + '/okumalar', { bolum: { ...bolum, durum: 'duraklatildi' }, okumalar: [okuma('8699504010029')] })).data.sonuclar[0].sayilan, 2);

  // Kör sayım: kasiyer sistem stoğunu ve farkı görmez
  const kor = await kasiyer.get(url + '/sonuc');
  assert.equal(kor.data.kor, true);
  assert.equal(kor.data.satirlar.length, 2);
  assert.ok(kor.data.satirlar.every((x) => !('sistem_stok' in x) && !('fark' in x)));
  assert.equal(kor.data.ozet.sistemde_yok, 1);
  assert.deepEqual(sunucuSayaclari(kor.data), { onayli: 4, bekleyen: null, tekrar: null, kontrol: 1 });
  assert.equal(kor.data.bolumler[0].durum, 'duraklatildi');
  assert.equal(kor.data.bolumler[0].okunan, 5);
  assert.equal((await kasiyer.get(url + '/sonuc?durum=eksik')).status, 403);
  assert.equal((await kasiyer.get(url + '/urun/1')).data.urun.sistem_stok, undefined);

  // Eczacı karşılaştırması
  const tam = await eczaci.get(url + '/sonuc');
  assert.equal(tam.data.kor, false);
  assert.equal(tam.data.ozet.sayilan_urun, 2);
  assert.equal(tam.data.ozet.eksik, 2);
  assert.equal(tam.data.ozet.eksik_adet, parolStok - 2 + aspirinStok - 2);
  assert.equal(tam.data.ozet.seri_yok_kutu, 2);
  assert.ok(tam.data.ozet.sayilmayan > 0);
  const parol = tam.data.satirlar.find((x) => x.id === 1);
  assert.equal(parol.fark, 2 - parolStok);
  assert.equal(parol.skt_durumu, 'gecmis');
  const yokListe = (await eczaci.get(url + '/sonuc?durum=sistemde_yok')).data.satirlar;
  assert.deepEqual(yokListe.map((x) => [x.kod, x.adet, x.neden]), [['8690000000001', 1, 'katalogda_yok']]);
  assert.equal((await eczaci.get(url + '/bilinmeyen/' + yokListe[0].kod)).data.seriler[0].seri_no, 'X1');
  const sayilmayan = await eczaci.get(url + '/sonuc?durum=sayilmayan&limit=5');
  assert.ok(sayilmayan.data.satirlar.length > 0 && sayilmayan.data.satirlar.every((x) => x.sayilan === null && x.sistem_stok > 0));

  // Ürün ayrıntısı: seri, SKT, parti ve bölüm
  const detay = (await eczaci.get(url + '/urun/1')).data;
  assert.deepEqual(detay.seriler.map((x) => [x.seri_no, x.skt, x.parti_no, x.bolum_adi]), [['S0002', '2020-01-01', 'ESKI', 'Raf A1'], ['S0001', '2029-12-31', 'P1', 'Raf A1']]);

  // Gerekçeli düzeltme: kasiyer yapamaz, gerekçe zorunlu, eski/yeni adet kayda geçer
  assert.equal((await kasiyer.post(url + '/duzeltme', { ilac_id: 2, sayilan: aspirinStok, gerekce: 'Arka raf' })).status, 403);
  assert.equal((await eczaci.post(url + '/duzeltme', { ilac_id: 2, sayilan: aspirinStok, gerekce: '' })).status, 400);
  assert.equal((await eczaci.post(url + '/duzeltme', { ilac_id: 2, sayilan: aspirinStok, gerekce: 'Arka rafta koli' })).status, 200);
  assert.deepEqual((await eczaci.get(url + '/urun/2')).data.duzeltmeler.map((d) => [d.onceki, d.yeni, d.gerekce]), [[2, aspirinStok, 'Arka rafta koli']]);
  assert.equal((await eczaci.get(url + '/sonuc?durum=esit')).data.satirlar[0].id, 2);

  // Şube sınırı: başka şubedeki kullanıcı sayımı göremez ve yazamaz
  const ikinci = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('Raf İkinci Şube')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'kasiyer'").run(ikinci);
  try {
    assert.equal((await kasiyer.get(url + '/sonuc')).status, 404);
    assert.equal((await kasiyer.post(url + '/okumalar', { okumalar: [okuma('8699504010029')] })).status, 404);
    assert.equal((await kasiyer.get(url + '/urun/1')).status, 404);
    assert.equal((await kasiyer.get('/api/raf-sayim/acik')).data.sayim, null);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = 1 WHERE kullanici_adi = 'kasiyer'").run();
  }

  // Onay: kasiyer stoğa işleyemez; duraklatılmış raf ve çözülmemiş kontrol kaydı varken reddedilir
  assert.equal((await kasiyer.post(`/api/sayimlar/${sayim.id}/tamamla`, {})).status, 403);
  const duraklatEngel = await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {});
  assert.equal(duraklatEngel.status, 409);
  assert.equal(duraklatEngel.data.kod, 'RAF_DURAKLATILDI');
  assert.equal(await stok(1), parolStok);
  // Raf teslim edilir ama çözülmemiş kontrol kayıtları (katalogda_yok, bozuk) hâlâ engel oluşturur
  assert.equal((await kasiyer.post(url + '/okumalar', { bolum: { ...bolum, durum: 'bitti' }, okumalar: [] })).status, 200);
  const kontrolEngel = await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {});
  assert.equal(kontrolEngel.status, 409);
  assert.equal(kontrolEngel.data.kod, 'KONTROL_COZULMEDI');
  const acikKontrolListesi = (await eczaci.get(url + '/sonuc')).data.kontroller;
  assert.ok(acikKontrolListesi.length >= 2);
  for (const k of acikKontrolListesi) {
    assert.equal((await eczaci.post(`${url}/kontroller/${k.id}/coz`, { gerekce: 'Deneme kontrol incelemesi tamamlandı' })).status, 200);
  }
  const inceleme = await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {});
  assert.equal(inceleme.status, 409);
  assert.equal(inceleme.data.kod, 'SKT_INCELEME');
  assert.equal(await stok(1), parolStok);
  const onay = await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, { skt_incelendi: true });
  assert.equal(onay.status, 200);
  assert.equal(await stok(1), 2);
  assert.equal(await stok(2), aspirinStok);
  const hareket = db.prepare("SELECT tip, adet, aciklama FROM stok_hareketleri WHERE ilac_id = 1 ORDER BY id DESC LIMIT 1").get();
  assert.deepEqual({ ...hareket }, { tip: 'cikis', adet: parolStok - 2, aciklama: `Sayım farkı (sayım #${sayim.id})` });
  const kayit = db.prepare('SELECT onaylayan_id, onay_zamani FROM sayimlar WHERE id = ?').get(sayim.id);
  assert.equal(kayit.onaylayan_id, 2);
  assert.ok(kayit.onay_zamani);
  const kapali = await eczaci.get(url + '/sonuc');
  assert.equal(kapali.data.sayim.onaylayan_adi.length > 0, true);
  assert.equal(kapali.data.bolumler[0].durum, 'bitti');
  assert.deepEqual([kapali.data.ozet.esit, kapali.data.ozet.eksik, kapali.data.ozet.eksik_adet], [1, 1, parolStok - 2], 'kapanıştaki kayıtlı farka göre');
  assert.equal((await kasiyer.post(url + '/okumalar', { okumalar: [okuma('8699504010029')] })).status, 409);
});

test('geçersiz ve eksik SKT ile sayısal DataMatrix sunucuda kutu oluşturmaz', async () => {
  await acikSayimlariKapat();
  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
  const url = `/api/raf-sayim/${sayim.id}`;
  const r = await eczaci.post(url + '/okumalar', {
    okumalar: [
      okuma(karekod('8699504010012', 'T1', '270231')),
      okuma('010869950401001221T2'),
      okuma(']d28699504010012'),
      okuma('8699504010012')
    ]
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.sonuclar.map((x) => x.durum), ['skt_belirsiz', 'skt_belirsiz', 'bozuk', 'eklendi']);
  const masaustu = await eczaci.put(`/api/sayimlar/${sayim.id}/karekod`, { karekodlar: [karekod('8699504010012', 'T3', '270431')] });
  assert.equal(masaustu.status, 400);
  assert.equal(masaustu.data.kod, 'SKT_BELIRSIZ');
  const sonuc = (await eczaci.get(url + '/sonuc')).data;
  assert.equal(sonuc.okuma_sayaclari.onayli, 1);
  assert.equal(sonuc.satirlar[0].sayilan, 1);
  await eczaci.post(`/api/sayimlar/${sayim.id}/iptal`, {});
});

test('raf sayımı: bozuk istekler reddedilir, kapsam dışı ürün sistemde olmayan olarak ayrılır', async () => {
  await acikSayimlariKapat();
  const sayim = (await admin.post('/api/sayimlar', { kategori: 'Antibiyotik' })).data;
  const url = `/api/raf-sayim/${sayim.id}/okumalar`;
  assert.equal((await eczaci.post(url, ['x'])).status, 400);
  assert.equal((await eczaci.post(url, { okumalar: [] })).status, 400);
  assert.equal((await eczaci.post(url, { okumalar: [{ id: 'kisa', ham: '8699504010029' }] })).status, 400);
  assert.equal((await eczaci.post(url, { okumalar: [{ id: randomUUID(), ham: 'x'.repeat(241) }] })).status, 400);
  const aynı = randomUUID();
  assert.equal((await eczaci.post(url, { okumalar: [{ id: aynı, ham: '1' }, { id: aynı, ham: '2' }] })).status, 400);
  assert.equal((await eczaci.post(url, { okumalar: Array.from({ length: 501 }, () => okuma('8699504010029')) })).status, 400);
  assert.equal((await eczaci.post(url, { bolum: { istemci_id: randomUUID(), ad: ' ' }, okumalar: [] })).status, 400);

  const r = await eczaci.post(url, { okumalar: [okuma(karekod('8699504010012', 'K1')), okuma(karekod('8699504010036', 'K2'))] });
  assert.deepEqual(r.data.sonuclar.map((x) => x.durum), ['kapsam_disi', 'eklendi']);
  const yok = (await eczaci.get(`/api/raf-sayim/${sayim.id}/sonuc?durum=sistemde_yok`)).data.satirlar;
  assert.deepEqual(yok.map((x) => [x.kod, x.neden, x.katalog_adi]), [['8699504010012', 'kapsam_disi', 'Parol 500mg 20 Tablet']]);
  await admin.post(`/api/sayimlar/${sayim.id}/iptal`, {});
});

test('lotunda 21 geçen serisiz cihazın üç kutusu üç sayılır; kasa sorgusu lotu bütün okur', async () => {
  await acikSayimlariKapat();
  const gtin = '08690000300001';
  const ilac = db.prepare("INSERT INTO ilaclar (ad, barkod, urun_tipi, alis_fiyati, satis_fiyati) VALUES ('Deneme Lotlu Cihaz', '8690000300001', 'medikal', 10, 15) RETURNING id").get().id;
  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
  const kodlar = [1, 2, 3].map(() => `01${gtin}1729063010274218`);
  const r = await eczaci.post(`/api/raf-sayim/${sayim.id}/okumalar`, { bolum: { istemci_id: randomUUID(), ad: 'Lot rafı', durum: 'acik' }, okumalar: kodlar.map(okuma) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.sonuclar.map((x) => [x.durum, x.parti_no, x.seri_no]), Array(3).fill(['eklendi', '274218', null]));
  assert.equal(db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilac).sayilan, 3);

  // Seri numarası kesin olmayan iki kutu "zaten sayıldı" denip düşmez
  const belirsiz = ['A1042', 'A1043'].map((seri) => okuma(`01${gtin}21${seri}17290630`));
  const b = await eczaci.post(`/api/raf-sayim/${sayim.id}/okumalar`, { bolum: { istemci_id: randomUUID(), ad: 'Lot rafı 2', durum: 'acik' }, okumalar: belirsiz });
  assert.deepEqual(b.data.sonuclar.map((x) => x.durum), ['eklendi', 'eklendi']);

  // Telefon çekirdeği aynı kararı verir
  const taslak = C.yeniTaslak({ sahip: '2:1', sayimId: sayim.id, bolumAdi: 'Lot rafı' });
  let simdi = 1000;
  assert.deepEqual(kodlar.map((ham) => C.okumaEkle(taslak, ham, { simdi: (simdi += 10000) }).durum), ['yeni', 'yeni', 'yeni']);

  for (const lot of ['115838', '480112', 'AB1524', '274218']) {
    for (const [kod, seri] of [[`01${gtin}21SN1${GS}1729063010${lot}`, 'SN1'], [`01${gtin}1729063010${lot}`, null]]) {
      const k = await kasiyer.get('/api/ilaclar/karekod?kod=' + encodeURIComponent(kod));
      assert.equal(k.status, 200, `${lot} ${JSON.stringify(k.data)}`);
      assert.deepEqual([k.data.ilac.id, k.data.karekod.parti_no, k.data.karekod.seri_no, k.data.karekod.skt], [ilac, lot, seri, '2029-06-30']);
    }
  }
  await acikSayimlariKapat();
});
