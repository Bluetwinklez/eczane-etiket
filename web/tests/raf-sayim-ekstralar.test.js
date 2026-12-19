const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const C = require('../public/mobil/raf-sayim-cekirdek');
const T = require('../public/mobil/raf-sayim-tarayici');

test('ek özellikler ayrı kapanır ve eski ayarlar korunur', () => {
  const ayar = { ses: false, ekstralar: { sonOn: false, solEl: true, sktRaf: false } };
  assert.equal(C.rafEkOzellikAcik(ayar, 'sonOn'), false);
  assert.equal(C.rafEkOzellikAcik(ayar, 'taramaGecmisi'), true);
  assert.equal(C.rafEkOzellikAcik(ayar, 'solEl'), true);
  assert.equal(C.rafEkOzellikAcik({}, 'solEl'), false);
  assert.equal(C.rafEkOzellikAcik(ayar, 'sktRaf'), false);
});

test('son on kutu tekrar ve geri alınan okuma içermeden okutma sırasına göre listelenir', () => {
  const okumalar = Array.from({ length: 13 }, (_, i) => ({
    id: String(i), okuma_zamani: i + 1, durum: i === 11 ? 'tekrar' : 'onayli', ham: 'ornekkod'
  }));
  okumalar.push({ id: 'geri', okuma_zamani: 20, durum: 'geri_alindi' });
  assert.deepEqual(C.rafTaramaKayitlari(okumalar, { limit: 10, tekrar: false }).map((o) => o.id), ['12', '10', '9', '8', '7', '6', '5', '4', '3', '2']);
  assert.equal(C.rafTaramaKayitlari(okumalar).length, 13);
  assert.ok(C.rafTaramaKayitlari(okumalar).every((o) => !Object.hasOwn(o, 'ham')));
});

test('manuel kontrol listesi eski taslağı açar, yeniden yüklenir ve sayaca girmez', async () => {
  const depo = C.bellekDepo();
  const t = C.yeniTaslak({ sahip: '1:1', sayimId: 1, bolumAdi: 'Deneme Raf 1' });
  assert.deepEqual(C.taslakGecir(t).manuel_kontroller, []);
  t.manuel_kontroller = [{ id: 'deneme-1', not: 'Deneme Urun 1', tamam: true }];
  t.manuel_kontrol_taslagi = 'Deneme Urun 2';
  await depo.yaz(t);
  const geri = await depo.oku(t.anahtar);
  assert.deepEqual(geri.manuel_kontroller, t.manuel_kontroller);
  assert.equal(geri.manuel_kontrol_taslagi, t.manuel_kontrol_taslagi);
  assert.equal(C.ozet(geri).onayli, 0);
  assert.equal(C.ozet(geri).kontrol, 0);
  assert.deepEqual(C.gonderilecekler(geri), []);
});

test('hızlı yeniden sayım yalnızca açık farklar için sunulur', () => {
  assert.equal(C.hizliYenidenSayimUygun({ fark: -1 }), true);
  assert.equal(C.hizliYenidenSayimUygun({ fark: 2, ikinci_sayim_durum: 'acik' }), true);
  assert.equal(C.hizliYenidenSayimUygun({ fark: -1, ikinci_sayim_durum: 'tamamlandi' }), false);
  assert.equal(C.hizliYenidenSayimUygun({ fark: 0 }), false);
  assert.equal(C.hizliYenidenSayimUygun({ sayilan: 1 }), false);
});

test('kamera analiz hızı ve geri bildirim tercihleri bağımsızdır', () => {
  const temel = T.kameraAnalizAyari('otomatik', false);
  assert.equal(T.kameraAnalizAyari('hizli', true).aralik < temel.aralik, true);
  assert.equal(T.kameraAnalizAyari('tasarruf', true).aralik > temel.aralik, true);
  assert.equal(T.kameraAnalizAyari('hizli', false).aralik, temel.aralik);
  assert.equal(T.kameraAnalizAyari('hizli', false).uyarlanir, false);
  assert.equal(T.geriBildirimAyari('yeni', { sesSeviyesi: 'hafif', titresimDeseni: 'kisa' }).sesSeviyesi, 0.025);
  assert.equal(T.geriBildirimAyari('uyari', { titresimDeseni: 'kisa' }).titresim, 25);
});

test('cihaz sağlığı yalnızca canlı ve görüntü veren kamerayı hazır gösterir', () => {
  assert.equal(T.kameraHazirMi({ readyState: 'live', muted: false }, 2), true);
  assert.equal(T.kameraHazirMi({ readyState: 'live', muted: true }, 2), false);
  assert.equal(T.kameraHazirMi({ readyState: 'live', muted: false }, 1), false);
  assert.equal(T.kameraHazirMi({ readyState: 'ended', muted: false }, 4), false);
  assert.equal(T.kameraHazirMi(null, 4), false);
});

let sunucu;
let eczaci;
let kasiyer;
before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu?.kapat());

test('raf ekleri onaylı okumaları ve yetkiyi korur; gün çıktıları ve stok anları gerçek kayıtlardan gelir', async () => {
  const ilac = db.prepare('SELECT id, barkod FROM ilaclar WHERE id = 1').get();
  const eksik = db.prepare('SELECT id FROM ilaclar WHERE id = 2').get();
  const urunYaz = db.prepare("UPDATE ilaclar SET ad = ?, raf_konumu = 'Deneme Raf 1' WHERE id = ?");
  urunYaz.run('Deneme Urun 1', ilac.id);
  urunYaz.run('Deneme Urun 2', eksik.id);
  const stokYaz = db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?) ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = excluded.stok');
  stokYaz.run(ilac.id, 5);
  stokYaz.run(eksik.id, 3);
  const raf1 = randomUUID();
  const raf2 = randomUUID();
  const baslat = await eczaci.post('/api/sayimlar', {
    tur: 'karekod', raflar: [{ ad: 'Deneme Raf 1', istemci_id: raf1 }, { ad: 'Deneme Raf 2', istemci_id: raf2 }]
  });
  assert.equal(baslat.status, 201);
  const sayim = baslat.data;
  const yol = `/api/raf-sayim/${sayim.id}`;
  stokYaz.run(ilac.id, 7);
  const gonder = (raf, ad, okumalar) => eczaci.post(`${yol}/okumalar`, {
    paketli: true, bolum: { istemci_id: raf, ad, durum: 'acik' }, okumalar
  });
  const okuma = { id: randomUUID(), ham: ilac.barkod, sira: 1 };
  const { status, data: yanit } = await gonder(raf2, 'Deneme Raf 2', [okuma]);
  assert.equal(status, 200);
  assert.equal(yanit.sonuclar[0].sayima_alindi, true);
  assert.equal(yanit.sonuclar[0].raf_uyarisi.beklenen_raf, 'Deneme Raf 1');
  const eksikler = await eczaci.get(`${yol}/raflar/${raf1}/eksikler`);
  assert.equal(eksikler.status, 200);
  assert.ok(eksikler.data.satirlar.some((s) => s.id === eksik.id));
  assert.equal((await kasiyer.get(`${yol}/raflar/${raf1}/eksikler`)).status, 403);
  const skt = await eczaci.get(`${yol}/skt-raporu?raf_id=${raf2}`);
  assert.equal(skt.status, 200);
  assert.deepEqual(skt.data.satirlar.map((s) => s.raf), ['Deneme Raf 2']);
  assert.equal((await eczaci.get(`${yol}/skt-raporu?raf_id=${raf1}`)).data.toplam, 0);
  assert.equal((await kasiyer.get(`${yol}/skt-raporu?raf_id=${raf2}`)).status, 404);
  const ilerleme = await eczaci.get(`${yol}/ilerleme`);
  assert.equal(ilerleme.data.kalan_raf, 2);
  assert.equal(ilerleme.data.tamamlanan_yuzde, 0);
  assert.equal(ilerleme.data.kalan_saniye, null);
  assert.equal(ilerleme.data.calisanlar.reduce((n, s) => n + s.onayli, 0), 1);
  const stokYolu = `${yol}/stok-karsilastirma`;
  assert.equal((await kasiyer.get(stokYolu)).status, 403);
  const stok = (await eczaci.get(stokYolu)).data.satirlar.find((s) => s.id === ilac.id);
  assert.equal(stok.once, 5);
  assert.equal(stok.sonra, null);
  const gun = yerelGun();
  const rapor = `/api/raf-sayim/gunluk-rapor?gun=${gun}`;
  assert.equal((await kasiyer.get(rapor)).status, 403);
  assert.equal((await eczaci.get(rapor)).data.satirlar.reduce((n, s) => n + s.onayli, 0), 1);

  const kapat = (raf, b) => eczaci.post(`${yol}/bolum-kapat`, {
    istemci_id: raf, son_sira: b.son_sira, kayit_sayisi: b.kayit_sayisi, surum: b.surum
  });
  assert.equal((await kapat(raf2, yanit.bolum)).status, 200);
  const yarisi = (await eczaci.get(`${yol}/ilerleme`)).data;
  assert.equal(yarisi.kalan_raf, 1);
  assert.equal(yarisi.tamamlanan_yuzde, 50);
  assert.ok(Number.isInteger(yarisi.kalan_saniye) && yarisi.kalan_saniye >= 0);
  assert.equal(yarisi.calisanlar[0].tamamlanan, 1);
  const bosRaf = await gonder(raf1, 'Deneme Raf 1', []);
  assert.equal(bosRaf.status, 200);
  assert.equal((await kapat(raf1, bosRaf.data.bolum)).status, 200);
  const surum = (await eczaci.get(`${yol}/sonuc`)).data.sayim.surum;
  assert.equal((await eczaci.post(`/api/sayimlar/${sayim.id}/tamamla`, { surum })).status, 200);
  stokYaz.run(ilac.id, 8);
  const kapanis = (await eczaci.get(stokYolu)).data.satirlar.find((s) => s.id === ilac.id);
  assert.deepEqual([kapanis.once, kapanis.sonra], [5, 1]);
  assert.equal((await eczaci.get(rapor)).data.satirlar.reduce((n, s) => n + s.tamamlanan, 0), 2);
  for (const [format, imza] of [['pdf', '%PDF-'], ['xlsx', 'PK']]) {
    const r = await fetch(sunucu.base + rapor + '&format=' + format, { headers: { Cookie: eczaci.cerez() } });
    assert.equal(r.status, 200);
    assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, imza.length).toString('ascii'), imza);
  }
});
