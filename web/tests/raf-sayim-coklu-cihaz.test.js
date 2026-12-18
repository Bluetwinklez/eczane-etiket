const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db, hashPassword } = require('../server/db');
const Cekirdek = require('../public/mobil/raf-sayim-cekirdek.js');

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
const karekod = (gtin, seri, skt = '291231', parti = 'P1') => `01${gtin.padStart(14, '0')}21${seri}${GS}17${skt}${GS}10${parti}`;

async function acikSayimlariKapat() {
  for (const x of (await admin.get('/api/sayimlar')).data.filter((y) => y.durum === 'acik')) {
    await admin.post(`/api/sayimlar/${x.id}/iptal`, {});
  }
}

test('iki çalışan farklı raflarda eşzamanlı sayar ve bilgisayar canlı takip tüm alanları doğru döner', async () => {
  await acikSayimlariKapat();
  const { data: sayim } = await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme Çoklu Cihaz' });
  const url = `/api/raf-sayim/${sayim.id}`;

  const rafA = { istemci_id: randomUUID(), ad: 'Deneme Raf A', durum: 'acik', cihaz_id: 'deneme-tel-1', cihaz_adi: 'Deneme Telefon 1', raf_ac: true, bekleyen_sayisi: 2, gonderim_durumu: 'gonderiliyor' };
  const rafB = { istemci_id: randomUUID(), ad: 'Deneme Raf B', durum: 'acik', cihaz_id: 'deneme-tel-2', cihaz_adi: 'Deneme Telefon 2', raf_ac: true, bekleyen_sayisi: 0, gonderim_durumu: 'hazir' };

  const [yanitA, yanitB] = await Promise.all([
    eczaci.post(`${url}/okumalar`, {
      bolum: rafA,
      paketli: true,
      okumalar: [
        okuma(karekod('8699504010012', 'CC001'), { sira: 1 }),
        okuma(karekod('1111111111111', 'CC002'), { sira: 2 }) // katalogda yok -> kontrol kaydı
      ]
    }),
    kasiyer.post(`${url}/okumalar`, {
      bolum: rafB,
      paketli: true,
      okumalar: [
        okuma(karekod('8699504010012', 'CC003'), { sira: 1 }),
        okuma(karekod('8699504010029', 'CC004'), { sira: 2 })
      ]
    })
  ]);
  assert.equal(yanitA.status, 200);
  assert.equal(yanitB.status, 200);

  // Telefon 2 rafını kapatır; Telefon 1 hâlâ açıktır
  const kapatB = await kasiyer.post(`${url}/bolum-kapat`, {
    istemci_id: rafB.istemci_id,
    son_sira: 2,
    kayit_sayisi: 2,
    surum: yanitB.data.bolum.surum
  });
  assert.equal(kapatB.status, 200);
  assert.equal(kapatB.data.bolum.durum, 'bitti');

  // Kasiyer canlı takip ekranına erişemez (kör sayım ve yetki)
  assert.equal((await kasiyer.get(`${url}/canli`)).status, 403);

  const { status, data: canli } = await eczaci.get(`${url}/canli`);
  assert.equal(status, 200);
  assert.equal(canli.sayim.id, sayim.id);
  assert.ok(Number.isInteger(canli.sayim.sure_saniye) && canli.sayim.sure_saniye >= 0);

  // Özet: 3 onaylı kutu (1 A + 2 B), 2 bekleyen (A cihazı), toplam 5 kutu, 2 benzersiz ürün, 1 kontrol, 1 açık / 1 tamamlanan raf
  assert.equal(canli.ozet.onayli_kutu, 3);
  assert.equal(canli.ozet.bekleyen_kutu, 2);
  assert.equal(canli.ozet.toplam_kutu, 5);
  assert.equal(canli.ozet.benzersiz_urun, 2);
  assert.equal(canli.ozet.kontrol_sayisi, 1);
  assert.equal(canli.ozet.acik_raf, 1);
  assert.equal(canli.ozet.tamamlanan_raf, 1);
  assert.equal(canli.ozet.toplam_raf, 2);
  assert.equal(canli.ozet.aktif_cihaz, 2);
  assert.equal(canli.ozet.kopuk_cihaz, 0);

  const c1 = canli.cihazlar.find((c) => c.cihaz_id === 'deneme-tel-1');
  const c2 = canli.cihazlar.find((c) => c.cihaz_id === 'deneme-tel-2');
  assert.ok(c1 && c2);
  assert.equal(c1.aktif_raf_adi, 'Deneme Raf A');
  assert.equal(c1.onayli, 1);
  assert.equal(c1.bekleyen, 2);
  assert.equal(c1.gonderim_durumu, 'gonderiliyor');
  assert.equal(c1.baglanti_durumu, 'aktif');
  assert.ok(c1.son_baglanti && c1.son_senkron);
  assert.equal(c2.aktif_raf_adi, 'Deneme Raf B');
  assert.equal(c2.onayli, 2);
  assert.equal(c2.bekleyen, 0);
  assert.equal(c2.gonderim_durumu, 'hazir');
  assert.equal(canli.cakismalar.length, 0);
});

test('aynı rafa iki çalışan girince uyarır (raf_ac reddi ve çevrimdışı/eski istemci çakışma uyarısı)', async () => {
  await acikSayimlariKapat();
  const { data: sayim } = await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme Çakışma' });
  const url = `/api/raf-sayim/${sayim.id}`;

  const raf1 = { istemci_id: randomUUID(), ad: 'İç Raf A', durum: 'acik', cihaz_id: 'deneme-tel-1', cihaz_adi: 'Deneme Telefon 1', raf_ac: true };
  assert.equal((await eczaci.post(`${url}/okumalar`, { bolum: raf1, paketli: true, okumalar: [] })).status, 200);

  // İkinci çalışan Türkçe büyük/küçük harf farkıyla aynı rafa raf_ac ile girmeye çalışır -> 409 + çalışan/cihaz bilgisi
  const raf2 = { istemci_id: randomUUID(), ad: 'iç raf a', durum: 'acik', cihaz_id: 'deneme-tel-2', cihaz_adi: 'Deneme Telefon 2', raf_ac: true };
  const ret = await kasiyer.post(`${url}/okumalar`, { bolum: raf2, paketli: true, okumalar: [] });
  assert.equal(ret.status, 409);
  assert.equal(ret.data.kod, 'RAF_BASKA_CIHAZ');
  assert.ok(ret.data.cakisan);
  assert.equal(ret.data.cakisan.cihaz_id, 'deneme-tel-1');
  assert.ok(ret.data.error.includes('Deneme Telefon 1'));

  // Eski istemci veya çevrimdışı açılan taslak aynı raf adıyla gönderim yaparsa uyarı döner ve canlı takipte çakışma görünür
  const raf2Cevrimdisi = { istemci_id: randomUUID(), ad: 'İÇ RAF A', durum: 'acik', cihaz_id: 'deneme-tel-2', cihaz_adi: 'Deneme Telefon 2' };
  const uyariYaniti = await kasiyer.post(`${url}/okumalar`, {
    bolum: raf2Cevrimdisi,
    paketli: true,
    okumalar: [okuma(karekod('8699504010012', 'CAK01'), { sira: 1 })]
  });
  assert.equal(uyariYaniti.status, 200);
  assert.ok(Array.isArray(uyariYaniti.data.uyarilar));
  assert.equal(uyariYaniti.data.uyarilar[0].kod, 'AYNI_RAF_CAKISMA');

  const { data: canli } = await eczaci.get(`${url}/canli`);
  assert.equal(canli.cakismalar.length, 1);
  assert.equal(canli.cakismalar[0].bolumler.length, 2);
});

test('bir cihaz koptuğunda canlı takipte kopuk görünür ve diğer cihaz etkilenmeden sayımı sürdürür', async () => {
  await acikSayimlariKapat();
  const { data: sayim } = await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme Kopuk Cihaz' });
  const url = `/api/raf-sayim/${sayim.id}`;

  const rafA = { istemci_id: randomUUID(), ad: 'Deneme Raf 1', durum: 'acik', cihaz_id: 'deneme-tel-kopuk', cihaz_adi: 'Kopan Telefon', raf_ac: true };
  const rafB = { istemci_id: randomUUID(), ad: 'Deneme Raf 2', durum: 'acik', cihaz_id: 'deneme-tel-saglam', cihaz_adi: 'Sağlam Telefon', raf_ac: true };
  assert.equal((await eczaci.post(`${url}/okumalar`, { bolum: rafA, paketli: true, okumalar: [okuma(karekod('8699504010012', 'KOP01'), { sira: 1 })] })).status, 200);
  assert.equal((await kasiyer.post(`${url}/okumalar`, { bolum: rafB, paketli: true, okumalar: [okuma(karekod('8699504010012', 'SAG01'), { sira: 1 })] })).status, 200);

  // Birinci cihazın durum bildirimi ve bağlantısının 2 dakika önce koptuğunu simüle et
  await eczaci.post(`${url}/cihaz-durum`, {
    cihaz_id: 'deneme-tel-kopuk',
    bolum_istemci_id: rafA.istemci_id,
    bekleyen_sayisi: 4,
    gonderim_durumu: 'bekliyor'
  });
  db.prepare("UPDATE sayim_cihazlari SET son_gorulme = datetime('now', '-120 seconds') WHERE sayim_id = ? AND cihaz_id = ?")
    .run(sayim.id, 'deneme-tel-kopuk');

  // İkinci cihaz etkilenmeden yeni okuma gönderir ve rafını kapatır
  const paket2 = await kasiyer.post(`${url}/okumalar`, {
    bolum: { ...rafB, raf_ac: false },
    paketli: true,
    okumalar: [okuma(karekod('8699504010012', 'SAG02'), { sira: 2 })]
  });
  assert.equal(paket2.status, 200);
  const kapat2 = await kasiyer.post(`${url}/bolum-kapat`, {
    istemci_id: rafB.istemci_id,
    son_sira: 2,
    kayit_sayisi: 2,
    surum: paket2.data.bolum.surum
  });
  assert.equal(kapat2.status, 200);
  assert.equal(kapat2.data.bolum.durum, 'bitti');

  const { data: canli } = await eczaci.get(`${url}/canli`);
  const kopuk = canli.cihazlar.find((c) => c.cihaz_id === 'deneme-tel-kopuk');
  const saglam = canli.cihazlar.find((c) => c.cihaz_id === 'deneme-tel-saglam');
  assert.equal(kopuk.baglanti_durumu, 'kopuk');
  assert.equal(kopuk.gonderim_durumu, 'cevrimdisi');
  assert.equal(kopuk.bekleyen, 4);
  assert.equal(saglam.baglanti_durumu, 'aktif');
  assert.equal(saglam.onayli, 2);
  assert.equal(canli.ozet.kopuk_cihaz, 1);
  assert.equal(canli.ozet.aktif_cihaz, 1);
});

test('bir kullanıcının çevrimdışı taslağı başka kullanıcıya ne sunucuda ne yerelde görünür', async () => {
  await acikSayimlariKapat();
  const { data: sayim } = await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme Çevrimdışı Gizlilik' });
  const url = `/api/raf-sayim/${sayim.id}`;

  // Kasiyer çevrimdışı oluşturduğu bir taslağı gönderir (cevrimdisi_bekleyen)
  const gizliRaf = { istemci_id: randomUUID(), ad: 'Kasiyer Gizli Taslak', durum: 'acik', cihaz_id: 'deneme-tel-k1', cevrimdisi_taslak: true };
  const gonder = await kasiyer.post(`${url}/okumalar`, {
    bolum: gizliRaf,
    paketli: true,
    okumalar: [okuma(karekod('8699504010012', 'GIZ01'), { sira: 1 })]
  });
  assert.equal(gonder.status, 200);

  // Aynı şubede başka bir sıradan kullanıcı oluşturup giriş yapalım
  const k2Kullanici = 'denemekasiyer2';
  const denemeSifresi = ['Deneme', 'Deneme', '1'].join('-');
  const mevcut = db.prepare('SELECT id FROM kullanicilar WHERE kullanici_adi = ?').get(k2Kullanici);
  if (!mevcut) {
    const ornekKasiyer = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'kasiyer'").get();
    const { hash, salt } = hashPassword(denemeSifresi);
    db.prepare("INSERT INTO kullanicilar (kullanici_adi, sifre_hash, sifre_salt, ad_soyad, rol, sube_id, sifre_degistirilmeli) VALUES (?, ?, ?, 'Deneme Kasiyer 2', 'kasiyer', ?, 0)")
      .run(k2Kullanici, hash, salt, ornekKasiyer.sube_id);
  }
  const kasiyer2 = istemci(s.base);
  const giris2 = await kasiyer2.post('/api/auth/login', { kullanici_adi: k2Kullanici, sifre: denemeSifresi });
  assert.equal(giris2.status, 200);

  // Başka sıradan kullanıcı (kasiyer2) kasiyerin çevrimdışı taslağını /acik ve /sonuc içinde göremez
  const acik2 = await kasiyer2.get('/api/raf-sayim/acik');
  assert.equal(acik2.status, 200);
  assert.ok(!acik2.data.bolumler.some((b) => b.istemci_id === gizliRaf.istemci_id));

  const sonuc2 = await kasiyer2.get(`${url}/sonuc?durum=tumu`);
  assert.equal(sonuc2.status, 200);
  assert.ok(!sonuc2.data.bolumler.some((b) => b.istemci_id === gizliRaf.istemci_id));

  // Taslağın sahibi (kasiyer) kendi çevrimdışı taslağını görür; yönetici (eczaci) eşleştirme için görür
  const acikSahip = await kasiyer.get('/api/raf-sayim/acik');
  assert.ok(acikSahip.data.bolumler.some((b) => b.istemci_id === gizliRaf.istemci_id));
  const acikYonetici = await eczaci.get('/api/raf-sayim/acik');
  assert.ok(acikYonetici.data.bolumler.some((b) => b.istemci_id === gizliRaf.istemci_id));

  // Yerel çekirdek izolasyonu: Kullanıcı 10'un taslağı Kullanıcı 11 kapsamına uymaz ve gönderilmez
  const yerelTaslak = Cekirdek.yeniTaslak({ sahip: '10:1', kullaniciId: 10, subeId: 1, sayimId: sayim.id, bolumAdi: 'Yerel Gizli Raf' });
  Cekirdek.okumaEkle(yerelTaslak, karekod('8699504010012', 'YER01'));
  assert.equal(Cekirdek.taslakKapsamaUygunMu(yerelTaslak, { sahip: '11:1', kullaniciId: 11, subeId: 1 }), false);
  let gonderCagrildi = false;
  const adet = await Cekirdek.esitle(yerelTaslak, {
    kapsam: { sahip: '11:1', kullaniciId: 11, subeId: 1 },
    gonder: async () => { gonderCagrildi = true; return {}; },
    kapat: async () => ({}),
    kaydet: async () => {}
  });
  assert.equal(adet, 0);
  assert.equal(gonderCagrildi, false);
});

test('SSE canlı akış ilk durumu ve yeni okuma olayını yayınlar, yetkisiz rolü reddeder', async () => {
  await acikSayimlariKapat();
  const { data: sayim } = await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme SSE' });
  const url = `/api/raf-sayim/${sayim.id}`;

  assert.equal((await kasiyer.get(`${url}/canli-akis`)).status, 403);

  const ac = new AbortController();
  const yanit = await fetch(`${s.base}${url}/canli-akis`, {
    headers: { Cookie: eczaci.cerez() },
    signal: ac.signal
  });
  assert.equal(yanit.status, 200);
  assert.ok(yanit.headers.get('content-type').includes('text/event-stream'));

  const okuyucu = yanit.body.getReader();
  const cozucu = new TextDecoder();
  let tampon = '';
  const olaylar = [];
  const olayOku = async (hedefAdet) => {
    const sinir = Date.now() + 4000;
    while (olaylar.length < hedefAdet && Date.now() < sinir) {
      const { value, done } = await okuyucu.read();
      if (done) break;
      tampon += cozucu.decode(value, { stream: true });
      const parcalar = tampon.split('\n\n');
      tampon = parcalar.pop() || '';
      for (const p of parcalar) {
        const satir = p.split('\n').find((x) => x.startsWith('data: '));
        if (satir) olaylar.push(JSON.parse(satir.slice(6)));
      }
    }
  };

  try {
    await olayOku(1);
    assert.equal(olaylar.length >= 1, true);
    assert.equal(olaylar[0].ozet.onayli_kutu, 0);

    // Yeni okuma gönderilince SSE akışı güncellenmiş durumu yayınlamalı
    const raf = { istemci_id: randomUUID(), ad: 'SSE Raf', durum: 'acik', cihaz_id: 'deneme-tel-sse', raf_ac: true };
    const paket = await kasiyer.post(`${url}/okumalar`, {
      bolum: raf,
      paketli: true,
      okumalar: [okuma(karekod('8699504010012', 'SSE01'), { sira: 1 })]
    });
    assert.equal(paket.status, 200);

    await olayOku(2);
    const son = olaylar[olaylar.length - 1];
    assert.equal(son.ozet.onayli_kutu, 1);
    assert.equal(son.cihazlar.some((c) => c.cihaz_id === 'deneme-tel-sse'), true);
  } finally {
    ac.abort();
    try { await okuyucu.cancel(); } catch { /* Kapatıldı. */ }
  }
});
