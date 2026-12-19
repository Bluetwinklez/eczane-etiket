const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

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

const okuma = (ham, ek = {}) => ({ id: randomUUID(), ham, ...ek });
const karekod = (gtin, seri, skt, parti = 'P1') => `01${gtin.padStart(14, '0')}21${seri}${GS}17${skt}${GS}10${parti}`;

async function acikSayimlariKapat() {
  for (const x of (await admin.get('/api/sayimlar')).data.filter((y) => y.durum === 'acik')) {
    await admin.post(`/api/sayimlar/${x.id}/iptal`, {});
  }
}

async function ikiliIndir(client, url) {
  const res = await fetch(s.base + url, { headers: { Cookie: client.cerez() } });
  return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) };
}

test('SKT listesi: aralıklar, ayarlanabilir eşikler, gruplama, tekil kutu ve yetkiye göre PDF/Excel', async () => {
  await acikSayimlariKapat();
  const urun1 = db.prepare('SELECT id, barkod FROM ilaclar WHERE id = 1').get();
  const urun2 = db.prepare('SELECT id, barkod FROM ilaclar WHERE id = 2').get();
  const { data: sayim } = await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme SKT raporu' });
  const url = `/api/raf-sayim/${sayim.id}`;

  const rafA = { istemci_id: randomUUID(), ad: 'Deneme Raf A', durum: 'acik' };
  const rafB = { istemci_id: randomUUID(), ad: 'Deneme Raf B', durum: 'acik' };
  const bugun = '2026-12-17';

  // Geçmiş, 30g, 60g, 90g, 180g, 180g+ ve serisiz (belirsiz SKT) kutular + aynı kutunun tekrar okutulması
  const ayniKutu = karekod(urun1.barkod, 'SKT-SERI-1', '261210', 'PA1');
  await kasiyer.post(`${url}/okumalar`, {
    bolum: rafA,
    okumalar: [
      okuma(ayniKutu),
      okuma(ayniKutu), // Aynı kutu iki kez sayılmamalı
      okuma(karekod(urun1.barkod, 'SKT-SERI-2', '261210', 'PA1')), // Aynı ürün/raf/parti/SKT -> adet 2
      okuma(karekod(urun1.barkod, 'SKT-SERI-3', '270110', 'PA2')), // 30 gün içinde
      okuma(karekod(urun1.barkod, 'SKT-SERI-4', '270210', 'PA3')), // 60 gün içinde
      okuma(karekod(urun1.barkod, 'SKT-SERI-5', '270310', 'PA4'))  // 90 gün içinde
    ]
  });
  await kasiyer.post(`${url}/okumalar`, {
    bolum: rafB,
    okumalar: [
      okuma(karekod(urun2.barkod, 'SKT-SERI-6', '270520', 'PB1')), // 180 gün içinde
      okuma(karekod(urun2.barkod, 'SKT-SERI-7', '270901', 'PB2')), // 180 günden uzun
      okuma(urun2.barkod) // Serisiz okuma -> belirlenemeyen SKT
    ]
  });

  const { status, data } = await eczaci.get(`${url}/skt-raporu?bugun=${bugun}`);
  assert.equal(status, 200);
  assert.deepEqual(data.esikler, [30, 60, 90, 180]);
  assert.equal(data.ozet.toplam_kutu, 8, 'aynı kutu iki kez sayılmamalı');
  assert.equal(data.ozet.gecmis, 2);
  assert.equal(data.ozet['30'], 1);
  assert.equal(data.ozet['60'], 1);
  assert.equal(data.ozet['90'], 1);
  assert.equal(data.ozet['180'], 1);
  assert.equal(data.ozet['180_ustu'], 1);
  assert.equal(data.ozet.belirsiz, 1);

  const gecmisGrup = data.satirlar.find((r) => r.sinif === 'gecmis');
  assert.equal(gecmisGrup.adet, 2);
  assert.equal(gecmisGrup.raf, 'Deneme Raf A');
  assert.equal(gecmisGrup.parti, 'PA1');
  assert.ok(gecmisGrup.sube);

  // Ayarlanabilir eşikler (örn. 15, 45, 120)
  const ozel = await eczaci.get(`${url}/skt-raporu?bugun=${bugun}&esikler=15,45,120`);
  assert.equal(ozel.status, 200);
  assert.deepEqual(ozel.data.esikler, [15, 45, 120]);
  assert.equal(ozel.data.ozet['45'], 1); // 2027-01-10 -> 24 gün -> 45 gün içinde
  assert.equal(ozel.data.ozet['120_ustu'], 2); // 2027-05-20 ve 2027-09-01

  // Yetkiye göre PDF ve Excel dışa aktarma: kasiyer 403, eczacı 200
  assert.equal((await kasiyer.get(`${url}/skt-raporu?format=pdf&bugun=${bugun}`)).status, 403);
  assert.equal((await kasiyer.get(`${url}/skt-raporu?format=xlsx&bugun=${bugun}`)).status, 403);
  const pdf = await ikiliIndir(eczaci, `${url}/skt-raporu?format=pdf&bugun=${bugun}`);
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type') || '', /application\/pdf/);
  assert.equal(pdf.buf.subarray(0, 5).toString('ascii'), '%PDF-');

  const xlsx = await ikiliIndir(eczaci, `${url}/skt-raporu?format=xlsx&bugun=${bugun}`);
  assert.equal(xlsx.status, 200);
  assert.match(xlsx.headers.get('content-type') || '', /spreadsheetml/);
  assert.equal(xlsx.buf.subarray(0, 2).toString('ascii'), 'PK');
});

test('karşılaştırma ekranı alanları, tüm filtreler, yalnız farka ikinci sayım ve kör sayım gizliliği', async () => {
  await acikSayimlariKapat();
  const urun1 = db.prepare('SELECT id, barkod FROM ilaclar WHERE id = 1').get();
  const urun2 = db.prepare('SELECT id, barkod FROM ilaclar WHERE id = 2').get();
  const urun3 = db.prepare('SELECT id, barkod FROM ilaclar WHERE id = 3').get();
  // Sistem stoklarını bilinen değerlere ayarla (ürün 1: 2 -> eşit, ürün 2: 5 -> eksik, ürün 3: 1 -> fazla)
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?) ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = excluded.stok').run(urun1.id, 2);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?) ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = excluded.stok').run(urun2.id, 5);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?) ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = excluded.stok').run(urun3.id, 1);

  const { data: sayim } = await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme fark ve ikinci sayım' });
  const url = `/api/raf-sayim/${sayim.id}`;
  const raf = { istemci_id: randomUUID(), ad: 'Deneme Raf 1', durum: 'bitti' };

  await kasiyer.post(`${url}/okumalar`, {
    bolum: raf,
    okumalar: [
      okuma(karekod(urun1.barkod, 'F1-1', '281231', 'PF1')),
      okuma(karekod(urun1.barkod, 'F1-2', '281231', 'PF1')), // ürün 1: 2 sayıldı (eşit)
      okuma(karekod(urun2.barkod, 'F2-1', '281231', 'PF2')),
      okuma(karekod(urun2.barkod, 'F2-2', '281231', 'PF2')), // ürün 2: 2 sayıldı (sistem 5 -> -3 eksik)
      okuma(karekod(urun3.barkod, 'F3-1', '281231', 'PF3')),
      okuma(karekod(urun3.barkod, 'F3-2', '281231', 'PF3')),
      okuma(karekod(urun3.barkod, 'F3-3', '281231', 'PF3')), // ürün 3: 3 sayıldı (sistem 1 -> +2 fazla)
      okuma(karekod('8699999000001', 'YOK-1', '281231', 'PY1')) // sistemde yok
    ]
  });

  // Karşılaştırma ekranı alanları ve filtreler
  const { data: tumu } = await eczaci.get(`${url}/sonuc?durum=tumu`);
  const satir2 = tumu.satirlar.find((x) => x.id === urun2.id);
  assert.equal(satir2.sistem_stok, 5);
  assert.equal(satir2.sayilan, 2);
  assert.equal(satir2.sonraki, 0);
  assert.equal(satir2.fark, -3);
  assert.equal(satir2.eksik, 3);
  assert.equal(satir2.fazla, 0);
  assert.deepEqual(satir2.raflar, ['Deneme Raf 1']);
  assert.deepEqual(satir2.partiler, ['PF2']);
  assert.equal(typeof satir2.maliyet_farki, 'number');
  assert.equal(satir2.kontrol_durumu, 'normal');

  assert.equal((await eczaci.get(`${url}/sonuc?durum=esit`)).data.satirlar.length, 1);
  assert.equal((await eczaci.get(`${url}/sonuc?durum=eksik`)).data.satirlar.length, 1);
  assert.equal((await eczaci.get(`${url}/sonuc?durum=fazla`)).data.satirlar.length, 1);
  assert.equal((await eczaci.get(`${url}/sonuc?durum=sistemde_yok`)).data.satirlar.length, 1);
  assert.ok((await eczaci.get(`${url}/sonuc?durum=sayilmayan`)).data.toplam >= 0);

  // Yalnız fark çıkan ürünlere ikinci sayım: eşit olan ürün 1 reddedilmeli
  const esitRed = await eczaci.post(`${url}/ikinci-sayim/baslat`, { ilac_idler: [urun1.id] });
  assert.equal(esitRed.status, 400);
  assert.equal(esitRed.data.kod, 'FARK_YOK');

  // Fark çıkan ürünler (ürün 2 ve 3) için ikinci sayım başlat
  const baslat = await eczaci.post(`${url}/ikinci-sayim/baslat`, {});
  assert.equal(baslat.status, 201);
  assert.deepEqual(baslat.data.ilac_idler.sort((a, b) => a - b), [urun2.id, urun3.id].sort((a, b) => a - b));

  // Yeniden sayım filtresi bu ürünleri göstermeli
  const yeniden = await eczaci.get(`${url}/sonuc?durum=yeniden_sayim`);
  assert.equal(yeniden.status, 200);
  assert.equal(yeniden.data.satirlar.length, 2);

  // İkinci sayımda eşit ürün (ürün 1) okutulursa ikinci_sayim_disi döner; ürün 2 okutulursa birinci sayıma EKLENMEZ
  const okuma2 = await kasiyer.post(`${url}/ikinci-sayim/okumalar`, {
    okumalar: [
      okuma(karekod(urun1.barkod, 'F1-1', '281231', 'PF1')), // kapsam dışı (farkı 0)
      okuma(karekod(urun2.barkod, 'F2-1', '281231', 'PF2')),
      okuma(karekod(urun2.barkod, 'F2-2', '281231', 'PF2')),
      okuma(karekod(urun2.barkod, 'F2-3', '281231', 'PF2')),
      okuma(karekod(urun2.barkod, 'F2-4', '281231', 'PF2')),
      okuma(karekod(urun2.barkod, 'F2-5', '281231', 'PF2'))  // 5 kutu okutuldu
    ]
  });
  assert.equal(okuma2.status, 200);
  assert.equal(okuma2.data.sonuclar[0].durum, 'ikinci_sayim_disi');
  assert.equal(okuma2.data.sonuclar[5].ikinci_sayilan, 5);

  // Birinci sayım değişmemeli (2 + 5 = 7 OLMAMALI, hâlâ 2 kalmalı!)
  const birinciKontrol = (await eczaci.get(`${url}/sonuc?durum=tumu`)).data.satirlar.find((x) => x.id === urun2.id);
  assert.equal(birinciKontrol.sayilan, 2, 'ikinci sayım birinciye eklenmemeli');

  // Birinci ve ikinci sayım karşılaştırması
  const karsilastirma = await eczaci.get(`${url}/ikinci-sayim`);
  const k2 = karsilastirma.data.satirlar.find((x) => x.ilac_id === urun2.id);
  assert.equal(k2.birinci_sayim, 2);
  assert.equal(k2.ikinci_sayim, 5);
  assert.equal(k2.tur_farki, 3);
  assert.equal(k2.birinci_fark, -3);
  assert.equal(k2.ikinci_fark, 0);
  assert.equal(k2.uyum, 'sistemle_esit');

  // KÖR SAYIM KONTROLÜ: kasiyer hiçbir uç noktadan beklenen miktar/sistem stoğu/fark/maliyet görmemeli
  const korSayimlar = await kasiyer.get('/api/sayimlar');
  const korSayim = korSayimlar.data.find((x) => x.id === sayim.id);
  assert.equal(korSayim.farkli_urun, null);
  assert.equal(korSayim.fark_degeri, null);

  const korDetay = await kasiyer.get(`/api/sayimlar/${sayim.id}?limit=10`);
  assert.equal(korDetay.data.kor, true);
  assert.equal(korDetay.data.ozet.fazla, undefined);
  assert.equal(korDetay.data.ozet.eksik, undefined);
  assert.equal(korDetay.data.ozet.fark_degeri, undefined);
  for (const u of korDetay.data.urunler) {
    assert.equal(u.sistem_stok, undefined);
    assert.equal(u.fark, undefined);
    assert.equal(u.fark_degeri, undefined);
    assert.equal(u.alis_fiyati, undefined);
  }

  const korSonuc = await kasiyer.get(`${url}/sonuc?durum=tumu`);
  assert.equal(korSonuc.data.kor, true);
  assert.equal(korSonuc.data.ozet.fark_degeri, undefined);
  for (const u of korSonuc.data.satirlar) {
    assert.equal(u.sistem_stok, undefined);
    assert.equal(u.fark, undefined);
    assert.equal(u.eksik, undefined);
    assert.equal(u.fazla, undefined);
    assert.equal(u.maliyet_farki, undefined);
    assert.equal(u.fark_degeri, undefined);
    assert.equal(u.alis_fiyati, undefined);
  }
  assert.equal((await kasiyer.get(`${url}/sonuc?durum=yeniden_sayim`)).status, 403);

  const korIkinci = await kasiyer.get(`${url}/ikinci-sayim`);
  assert.equal(korIkinci.data.kor, true);
  for (const r of korIkinci.data.satirlar) {
    assert.equal(r.sistem_stok, undefined);
    assert.equal(r.birinci_sayim, undefined);
    assert.equal(r.birinci_fark, undefined);
    assert.equal(r.ikinci_fark, undefined);
    assert.equal(r.tur_farki, undefined);
    assert.equal(r.birinci_maliyet_farki, undefined);
    assert.equal(r.ikinci_maliyet_farki, undefined);
    assert.equal(r.uyum, undefined);
  }

  // Açık ikinci sayım varken stok onayı engellenmeli
  const onayRed = await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, { skt_incelendi: true });
  assert.equal(onayRed.status, 409);
  assert.ok(onayRed.data.engeller.some((e) => e.kod === 'IKINCI_SAYIM_ACIK'));

  // Kararlar: ürün 2 için 2. sayımı esas al (sayılan 5 olur, eklenmez); ürün 3 için 1. sayımı koru (sayılan 3 kalır)
  const karar2 = await eczaci.post(`${url}/ikinci-sayim/${urun2.id}/karar`, {
    karar: 'ikinci', gerekce: 'Arka rafta 3 kutu daha bulundu'
  });
  assert.equal(karar2.status, 200);
  assert.equal(karar2.data.sayilan, 5);

  const karar3 = await eczaci.post(`${url}/ikinci-sayim/${urun3.id}/karar`, {
    karar: 'birinci', gerekce: 'Birinci sayım doğru doğrulandı'
  });
  assert.equal(karar3.status, 200);
  assert.equal(karar3.data.sayilan, 3);
});
