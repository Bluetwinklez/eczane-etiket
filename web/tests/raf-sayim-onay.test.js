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

const stok = async (id) => (await admin.get(`/api/ilaclar/${id}`)).data.stok;
const okuma = (ham, ek = {}) => ({ id: randomUUID(), ham, ...ek });
const karekod = (gtin, seri, skt = '291231', parti = 'P1') => `01${gtin.padStart(14, '0')}21${seri}${GS}17${skt}${GS}10${parti}`;

async function acikSayimlariKapat() {
  for (const x of (await admin.get('/api/sayimlar')).data.filter((y) => y.durum === 'acik')) {
    await admin.post(`/api/sayimlar/${x.id}/iptal`, {});
  }
}

test('raf özeti kutu geçmişini ve açık kontrolü gösterir, gerekçeli inceleme ve kapanış stok yazmaz', async () => {
  await acikSayimlariKapat();
  const { data: sayim } = await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme raf özeti' });
  const url = `/api/raf-sayim/${sayim.id}`;
  const bolum = { istemci_id: randomUUID(), ad: 'Deneme Raf 1', durum: 'acik', cihaz_id: 'deneme-cihaz' };
  const baslangicStok = await stok(1);
  const zaman = Date.UTC(2030, 0, 1);
  const a = okuma(karekod('8699504010012', 'DENEME1'), { sira: 1, zaman });
  const b = okuma(karekod('1111111111111', 'DENEME2'), { sira: 2, zaman });
  const paket = await kasiyer.post(`${url}/okumalar`, { bolum, okumalar: [a, b], paketli: true });
  assert.equal(paket.status, 200);
  const ozetYolu = `${url}/raflar/${bolum.istemci_id}/ozet`;
  const { data: ozet } = await eczaci.get(ozetYolu);
  const kutu = ozet.okumalar.find((o) => o.id === a.id);
  assert.equal(kutu.okuma_zamani, zaman);
  assert.equal(kutu.cihaz_id, bolum.cihaz_id);
  assert.ok(kutu.sunucu_zamani);
  assert.equal(kutu.seri_no, 'DENEME1');
  assert.equal((await kasiyer.get(ozetYolu)).data.okumalar[0].cihaz_id, undefined);
  const duzeltme = { ilac_id: 1, bolum_id: paket.data.bolum.id, beklenen_sayilan: 1, sayilan: 2, gerekce: 'Deneme elle doğrulandı' };
  assert.equal((await kasiyer.post(`${url}/duzeltme`, duzeltme)).status, 403);
  assert.equal((await eczaci.post(`${url}/duzeltme`, duzeltme)).status, 200);
  assert.equal((await eczaci.post(`${url}/duzeltme`, { ...duzeltme, sayilan: 3 })).status, 409);
  const geriAl = { ilac_id: 1, bolum_id: paket.data.bolum.id, okuma_id: a.id, gerekce: 'Deneme yanlış raftan okundu' };
  assert.equal((await eczaci.post(`${url}/geri-al`, geriAl)).data.sayilan, 1);
  assert.equal((await eczaci.post(`${url}/geri-al`, geriAl)).data.sayilan, 1);
  const { data: duzeltilen } = await eczaci.get(ozetYolu);
  assert.ok(!duzeltilen.okumalar.some((o) => o.id === a.id));
  assert.equal(duzeltilen.gecmis.filter((g) => g.islem === 'geri_al').length, 1);
  assert.equal(duzeltilen.gecmis.find((g) => g.islem === 'geri_al').detay.seri_no, 'DENEME1');
  const kapanis = { istemci_id: bolum.istemci_id, son_sira: 2, kayit_sayisi: 2, surum: paket.data.bolum.surum, kontrol_dogrula: true };
  assert.equal((await kasiyer.post(`${url}/bolum-kapat`, kapanis)).data.kod, 'RAF_KONTROL_BEKLIYOR');
  const kontrol = ozet.kontroller.find((k) => k.okuma_id === b.id);
  assert.equal((await kasiyer.post(`${url}/kontroller/${kontrol.id}/incele`, { gerekce: 'Etiket tekrar okundu, ürün eşleşmedi' })).status, 200);
  assert.equal((await eczaci.get(ozetYolu)).data.kontroller.find((k) => k.id === kontrol.id).inceleme, 'Etiket tekrar okundu, ürün eşleşmedi');
  assert.equal((await kasiyer.post(`${url}/kontroller/${kontrol.id}/coz`, { gerekce: 'Deneme gerekçesi' })).status, 403);
  assert.equal((await eczaci.post(`${url}/kontroller/${kontrol.id}/coz`, { gerekce: 'Deneme gerekçesi', karar: 'yoksayildi' })).status, 200);
  assert.equal((await kasiyer.post(`${url}/bolum-kapat`, kapanis)).data.bolum.durum, 'bitti');
  assert.equal(await stok(1), baslangicStok);
});

test('yeniden okutma katalogla sonradan eşleşen kutuyu bir kez sayar ve ilk yanıtı korur', async () => {
  await acikSayimlariKapat();
  const { data: sayim } = await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme yeniden okutma' });
  const url = `/api/raf-sayim/${sayim.id}`;
  const bolum = { istemci_id: randomUUID(), ad: 'Deneme Raf 2', durum: 'acik' };
  const barkod = '8699999912345';
  const ham = karekod(barkod, 'DENEME1');
  const ilk = okuma(ham, { sira: 1 });
  const gonder = (okumalar) => kasiyer.post(`${url}/okumalar`, { bolum, okumalar, paketli: true });
  assert.equal((await gonder([ilk])).data.sonuclar[0].durum, 'katalogda_yok');
  db.prepare('INSERT INTO ilaclar (ad, barkod) VALUES (?, ?)').run('Deneme Ürün 1', barkod);
  try {
    const yeni = okuma(ham, { sira: 2, yeniden_okuma_id: ilk.id });
    assert.equal((await gonder([yeni])).data.sonuclar[0].durum, 'eklendi');
    assert.equal((await gonder([ilk])).data.sonuclar[0].durum, 'katalogda_yok');
    assert.equal((await gonder([okuma(ham, { sira: 3, yeniden_okuma_id: ilk.id })])).data.sonuclar[0].durum, 'zaten');
    const { data } = await kasiyer.get(`${url}/raflar/${bolum.istemci_id}/ozet`);
    assert.deepEqual(data.okumalar.map((o) => o.durum).sort(), ['kontrol', 'onayli', 'tekrar']);
    assert.equal(data.kontroller.length, 0);
    const { data: ozet } = await eczaci.get(`${url}/raflar/${bolum.istemci_id}/ozet`);
    assert.equal(ozet.gecmis[0].detay.karar, 'yeniden_sayildi');
  } finally {
    await eczaci.post(`/api/sayimlar/${sayim.id}/iptal`, {});
    db.prepare('DELETE FROM sayimlar WHERE id = ?').run(sayim.id);
    db.prepare('DELETE FROM ilaclar WHERE barkod = ?').run(barkod);
  }
});

test('sayım başında cihaz/raf kaydı, çevrimdışı taslak, tüm engellerde tamamla reddi ve sürüm kontrolü', async () => {
  await acikSayimlariKapat();
  const rafAId = `raf-${randomUUID()}`;
  const rafBId = `raf-${randomUUID()}`;
  const sayimYanit = await eczaci.post('/api/sayimlar', {
    tur: 'karekod',
    aciklama: 'Deneme P0-6 sayımı',
    cihazlar: [{ cihaz_id: 'deneme-cihaz-1', cihaz_adi: 'Deneme Telefon 1' }],
    raflar: [
      { ad: 'Deneme Raf A', istemci_id: rafAId, cihaz_id: 'deneme-cihaz-1' },
      { ad: 'Deneme Raf B', istemci_id: rafBId }
    ]
  });
  assert.equal(sayimYanit.status, 201);
  const sayim = sayimYanit.data;
  assert.equal(sayim.raflar.length, 2);
  assert.equal(sayim.raflar[0].durum, 'atanmis');
  assert.equal(sayim.cihazlar.length, 1);

  const url = `/api/raf-sayim/${sayim.id}`;
  const katil = await kasiyer.post(`${url}/cihaz-katil`, { cihaz_id: 'deneme-cihaz-2', cihaz_adi: 'Deneme Telefon 2' });
  assert.equal(katil.status, 200);
  assert.equal(katil.data.cihaz.cihaz_id, 'deneme-cihaz-2');

  // Raf A okutulur ama açık kalır: tamamla RAF_ACIK ile reddeder ve Raf A kendiliğinden bitti olmaz
  assert.equal((await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: rafAId, ad: 'Deneme Raf A', durum: 'acik', cihaz_id: 'deneme-cihaz-1' },
    okumalar: [okuma(karekod('8699504010012', 'P06A1'))]
  })).status, 200);
  const acikRed = await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {});
  assert.equal(acikRed.status, 409);
  assert.equal(acikRed.data.kod, 'RAF_ACIK');
  assert.equal(db.prepare('SELECT durum FROM sayim_bolumleri WHERE sayim_id = ? AND istemci_id = ?').get(sayim.id, rafAId).durum, 'acik');

  // Raf A duraklatılır: tamamla RAF_DURAKLATILDI ile reddeder
  assert.equal((await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: rafAId, ad: 'Deneme Raf A', durum: 'duraklatildi' },
    okumalar: []
  })).status, 200);
  assert.equal((await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {})).data.kod, 'RAF_DURAKLATILDI');

  // Raf A bitti yapılır ama atanmış Raf B teslim edilmemiş: RAF_TESLIM_EDILMEDI
  assert.equal((await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: rafAId, ad: 'Deneme Raf A', durum: 'bitti' },
    okumalar: []
  })).status, 200);
  assert.equal((await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {})).data.kod, 'RAF_TESLIM_EDILMEDI');

  // Raf B beklenen_kayit: 3 ama yalnızca 1 kayıt aktarıldı: RAF_EKSIK_AKTARIM
  assert.equal((await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: rafBId, ad: 'Deneme Raf B', durum: 'bitti', beklenen_kayit: 3 },
    okumalar: [okuma(karekod('8699504010012', 'P06B1'))]
  })).status, 200);
  assert.equal((await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {})).data.kod, 'RAF_EKSIK_AKTARIM');

  // Kalan 2 kayıt aktarılır -> Raf B tam olur
  assert.equal((await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: rafBId, ad: 'Deneme Raf B', durum: 'bitti', beklenen_kayit: 3 },
    okumalar: [okuma(karekod('8699504010012', 'P06B2')), okuma(karekod('8699504010012', 'P06B3'))]
  })).status, 200);

  // Çevrimdışı oluşturulan taslak eşleşene kadar ayrı bekler
  const taslakId = `taslak-${randomUUID()}`;
  const cevrimdisi = await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: taslakId, ad: 'Deneme Çevrimdışı Raf', durum: 'bitti', cevrimdisi_taslak: true },
    okumalar: [okuma(karekod('8699504010012', 'P06C1'))]
  });
  assert.equal(cevrimdisi.status, 200);
  assert.equal(cevrimdisi.data.bolum.durum, 'cevrimdisi_bekleyen');
  assert.equal((await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {})).data.kod, 'CEVRIMDISI_TASLAK_BEKLIYOR');

  // Kasiyer eşleştiremez, eczacı gerekçeyle eşleştirir
  const taslakBolumId = cevrimdisi.data.bolum.id;
  assert.equal((await kasiyer.post(`${url}/raflar/${taslakBolumId}/esle`, { gerekce: 'Kasiyer denemesi' })).status, 403);
  assert.equal((await eczaci.post(`${url}/raflar/${taslakBolumId}/esle`, { gerekce: 'Çevrimdışı raf doğrulandı', durum: 'bitti' })).status, 200);

  // Eski sayım sürümüyle tamamla reddedilir
  const sonuc = (await eczaci.get(`${url}/sonuc`)).data;
  const eskiSurum = await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, { surum: sonuc.sayim.surum - 1 });
  assert.equal(eskiSurum.status, 409);
  assert.equal(eskiSurum.data.kod, 'SAYIM_SURUM_UYUSMAZLIGI');

  // Güncel sürümle tamamlanır
  const tamam = await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, { surum: sonuc.sayim.surum });
  assert.equal(tamam.status, 200);
  assert.equal(tamam.data.durum, 'tamamlandi');
});

test('kayıp/arızalı cihaz için yetkili gerekçeli raf iptali ve yeniden atama', async () => {
  await acikSayimlariKapat();
  const rafId = `raf-${randomUUID()}`;
  const sayim = (await eczaci.post('/api/sayimlar', {
    tur: 'karekod',
    raflar: [{ ad: 'Deneme Kayıp Raf', istemci_id: rafId, cihaz_id: 'deneme-kayip-cihaz' }]
  })).data;
  const url = `/api/raf-sayim/${sayim.id}`;
  const bolumId = sayim.raflar[0].id;

  // Kayıp cihazda kısmi okuma yapıldı
  assert.equal((await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: rafId, ad: 'Deneme Kayıp Raf', durum: 'acik', cihaz_id: 'deneme-kayip-cihaz' },
    okumalar: [okuma(karekod('8699504010012', 'KAYIP1'))]
  })).status, 200);

  // Kasiyer iptal edemez, gerekçesiz iptal reddedilir
  assert.equal((await kasiyer.post(`${url}/raflar/${bolumId}/iptal-et`, { gerekce: 'Cihaz bozuldu' })).status, 403);
  assert.equal((await eczaci.post(`${url}/raflar/${bolumId}/iptal-et`, { gerekce: 'a' })).status, 400);

  // Yetkili iptal edip yeniden atar
  const iptal = await eczaci.post(`${url}/raflar/${bolumId}/iptal-et`, {
    gerekce: 'Telefon yere düştü ekran kırıldı',
    cihaz_durumu: 'arizali',
    yeniden_ata: true
  });
  assert.equal(iptal.status, 200);
  assert.ok(iptal.data.yeni_raf);
  assert.equal(iptal.data.yeni_raf.ad, 'Deneme Kayıp Raf');
  assert.equal(iptal.data.yeni_raf.durum, 'atanmis');

  // İptal edilen eski rafa okuma gönderilemez
  const eskiRafa = await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: rafId, ad: 'Deneme Kayıp Raf', durum: 'acik' },
    okumalar: [okuma(karekod('8699504010012', 'KAYIP2'))]
  });
  assert.equal(eskiRafa.status, 409);
  assert.equal(eskiRafa.data.kod, 'RAF_IPTAL');

  // Aynı seri numarası yeni atanan rafta çakışmadan tekrar okutulabilir
  const yeniRaf = iptal.data.yeni_raf;
  const yeniOkuma = await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: yeniRaf.istemci_id, ad: yeniRaf.ad, durum: 'bitti' },
    okumalar: [okuma(karekod('8699504010012', 'KAYIP1'))]
  });
  assert.equal(yeniOkuma.status, 200);
  assert.equal(yeniOkuma.data.sonuclar[0].durum, 'eklendi');

  await eczaci.post(`/api/sayimlar/${sayim.id}/iptal`, { gerekce: 'Test bitti' });
});

test('rafı kapatmak stok yazmaz, eşzamanlı iki onay tek kez yazar, sayılmayanlar sıfırlanmaz ve geç veri reddedilir', async () => {
  await acikSayimlariKapat();
  const onceStok1 = await stok(1);
  const onceStok2 = await stok(2);
  const onceHareket = db.prepare('SELECT COUNT(*) AS n FROM stok_hareketleri').get().n;

  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
  const url = `/api/raf-sayim/${sayim.id}`;
  const rafId = `raf-${randomUUID()}`;

  const paket = await kasiyer.post(`${url}/okumalar`, {
    paketli: true,
    bolum: { istemci_id: rafId, ad: 'Deneme Kapama Rafı', durum: 'acik' },
    okumalar: [{ id: randomUUID(), ham: karekod('8699504010012', 'ESZ1'), sira: 1 }]
  });
  assert.equal(paket.status, 200);
  const kapat = await kasiyer.post(`${url}/bolum-kapat`, {
    istemci_id: rafId,
    son_sira: paket.data.bolum.son_sira,
    kayit_sayisi: paket.data.bolum.kayit_sayisi,
    surum: paket.data.bolum.surum
  });
  assert.equal(kapat.status, 200);
  // Rafı kapatmak stok ve stok hareketi yazmaz
  assert.equal(await stok(1), onceStok1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stok_hareketleri').get().n, onceHareket);

  const surum = (await eczaci.get(`${url}/sonuc`)).data.sayim.surum;
  const [r1, r2] = await Promise.all([
    eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, { surum }),
    admin.post(`/api/sayimlar/${sayim.id}/tamamla`, { surum })
  ]);
  const durumlar = [r1.status, r2.status].sort();
  assert.deepEqual(durumlar, [200, 409]);
  assert.equal(await stok(1), 1);
  assert.equal(await stok(2), onceStok2, 'sayılmayan ürün sıfırlanmamalı');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stok_hareketleri WHERE aciklama = ?').get(`Sayım farkı (sayım #${sayim.id})`).n, onceStok1 === 1 ? 0 : 1);

  // Tamamlanmış sayıma gelen geç veri reddedilir
  assert.equal((await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: `gec-${randomUUID()}`, ad: 'Geç Raf', durum: 'acik' },
    okumalar: [okuma(karekod('8699504010012', 'GEC1'))]
  })).status, 409);
});

test('tarama ile aktarım arasında stok hareketi varsa satır yeniden sayıma gönderilir, mevcut net hareket hesabı korunur', async () => {
  await acikSayimlariKapat();
  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
  const url = `/api/raf-sayim/${sayim.id}`;
  const rafId = `raf-${randomUUID()}`;

  // Önceki sayım testleri ürünü tüketmiş olabilir. Bu senaryo kendi stoğunu hazırlar.
  const giris = await admin.post('/api/ilaclar/1/stok', { tip: 'giris', adet: 10, aciklama: 'Deneme sayım stoğu' });
  assert.equal(giris.status, 200, JSON.stringify(giris.data));

  // Tarama zamanı satıştan önce alınır, araya satış girer, sonra okuma sunucuya aktarılır
  const taramaZamani = Date.now() - 10_000;
  const satis = await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }] });
  assert.equal(satis.status, 201);

  const aktarim = await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: rafId, ad: 'Deneme Hareket Rafı', durum: 'bitti' },
    okumalar: [okuma(karekod('8699504010012', 'HRK1'), { zaman: taramaZamani })]
  });
  assert.equal(aktarim.status, 200);
  assert.equal(aktarim.data.sonuclar[0].yeniden_sayim, true);

  // Yeniden sayım bekleyen ürün varken tamamla reddedilir
  const engel = await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {});
  assert.equal(engel.status, 409);
  assert.ok(['KONTROL_COZULMEDI', 'YENIDEN_SAYIM_GEREKLI'].includes(engel.data.kod));

  // Eczacı ürünü yeniden sayıp düzeltir -> yeniden sayım engeli kalkar
  const simdikiStok = await stok(1);
  assert.equal((await eczaci.post(`${url}/duzeltme`, {
    ilac_id: 1, sayilan: simdikiStok, gerekce: 'Satış sonrası rafta yeniden sayıldı'
  })).status, 200);

  // Düzeltmeden SONRA yapılan satış mevcut sonrakiNet hesabıyla korunur
  const sonrakiSatis = await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }] });
  assert.equal(sonrakiSatis.status, 201, JSON.stringify(sonrakiSatis.data));
  const onay = await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {});
  assert.equal(onay.status, 200);
  assert.equal(await stok(1), Math.max(0, simdikiStok - 2));
});

test('kör sayım açıkken çalışan hiçbir API yanıtından beklenen stok veya maliyet göremez, şubeler karışmaz', async () => {
  await acikSayimlariKapat();
  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;

  const liste = await kasiyer.get('/api/ilaclar?limit=5');
  assert.equal(liste.status, 200);
  assert.ok(liste.data.every((u) => !('stok' in u) && !('alis_fiyati' in u)));

  const ara = await kasiyer.get('/api/ilaclar/ara?limit=5');
  assert.equal(ara.status, 200);
  assert.ok(ara.data.satirlar.every((u) => !('stok' in u) && !('alis_fiyati' in u)));

  const tek = await kasiyer.get('/api/ilaclar/1');
  assert.equal(tek.status, 200);
  assert.equal('stok' in tek.data, false);
  assert.equal('alis_fiyati' in tek.data, false);

  const partiler = await kasiyer.get('/api/ilaclar/1/partiler');
  assert.equal(partiler.status, 200);
  assert.ok(partiler.data.every((p) => !('miktar' in p)));

  assert.equal((await kasiyer.get('/api/ilaclar/1/analiz')).status, 403);
  assert.equal((await kasiyer.get('/api/ilaclar/1/hareketler')).status, 403);

  const mobilOzet = await kasiyer.get('/api/mobil/ozet');
  assert.equal(mobilOzet.status, 200);
  assert.equal(mobilOzet.data.kritik_stok, null);
  assert.ok(mobilOzet.data.populer.every((p) => !('stok' in p)));

  // Şube uyuşmazlığı reddedilir
  const subeRed = await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, { sube_id: 9999 });
  assert.equal(subeRed.status, 403);
  assert.equal(subeRed.data.kod, 'SUBE_UYUSMAZLIGI');

  await eczaci.post(`/api/sayimlar/${sayim.id}/iptal`, { gerekce: 'Kör sayım testi bitti' });
});

test('işlem geçmişi, gerekçeli geri alma ve onaylanmış kaydın kontrolsüz silinememesi', async () => {
  await acikSayimlariKapat();
  const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
  const url = `/api/raf-sayim/${sayim.id}`;
  const rafId = `raf-${randomUUID()}`;
  const ilkOkuma = okuma(karekod('8699504010012', 'GECMIS1'));

  assert.equal((await kasiyer.post(`${url}/okumalar`, {
    bolum: { istemci_id: rafId, ad: 'Deneme Geçmiş Rafı', durum: 'bitti' },
    okumalar: [ilkOkuma, okuma(karekod('8699504010012', 'GECMIS2'))]
  })).status, 200);

  // Gerekçeli düzeltme ve gerekçeli geri alma
  assert.equal((await eczaci.post(`${url}/duzeltme`, { ilac_id: 1, sayilan: 5, gerekce: 'Deneme düzeltme' })).status, 200);
  assert.equal((await kasiyer.post(`${url}/geri-al`, { ilac_id: 1, gerekce: 'Kasiyer denemesi' })).status, 403);
  assert.equal((await eczaci.post(`${url}/geri-al`, { ilac_id: 1, gerekce: '' })).status, 400);
  const geriAl = await eczaci.post(`${url}/geri-al`, { ilac_id: 1, gerekce: 'Yanlış düzeltme geri alındı' });
  assert.equal(geriAl.status, 200);
  assert.equal(geriAl.data.onceki, 5);
  assert.equal(geriAl.data.sayilan, 2);

  assert.equal((await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, {})).status, 200);

  // İşlem geçmişi yalnız yetkiliye açık, kim/ne zaman/raf/önceki-yeni/neden/onaylayan içerir
  assert.equal((await kasiyer.get(`${url}/gecmis`)).status, 403);
  const gecmisYanit = await eczaci.get(`${url}/gecmis`);
  assert.equal(gecmisYanit.status, 200);
  const islemler = gecmisYanit.data.gecmis.map((g) => g.islem);
  assert.ok(islemler.includes('sayim_baslat'));
  assert.ok(islemler.includes('duzeltme'));
  assert.ok(islemler.includes('geri_al'));
  assert.ok(islemler.includes('stok_onay'));
  const onayKaydi = gecmisYanit.data.gecmis.find((g) => g.islem === 'stok_onay');
  assert.ok(onayKaydi.onaylayan_adi);
  assert.ok(onayKaydi.zaman);

  // Onaylanmış kayıt iptal edilemez ve kontrolsüz silinemez
  const iptalRed = await eczaci.post(`/api/sayimlar/${sayim.id}/iptal`, {});
  assert.equal(iptalRed.status, 409);
  assert.equal(iptalRed.data.kod, 'ONAYLANMIS_SAYIM');
  assert.throws(() => db.prepare('DELETE FROM sayimlar WHERE id = ?').run(sayim.id), /Onaylanmış sayım kaydı silinemez/);
  assert.throws(() => db.prepare('DELETE FROM sayim_kalemleri WHERE sayim_id = ?').run(sayim.id), /Onaylanmış sayımın kalemleri silinemez/);
  assert.throws(() => db.prepare('DELETE FROM sayim_islem_gecmisi WHERE sayim_id = ?').run(sayim.id), /Onaylanmış sayımın işlem geçmişi silinemez/);
});
