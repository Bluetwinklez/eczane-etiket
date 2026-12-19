// Medula / ITS baglantisinin dayanikliligi: yonlendirme, buyuk yanit, tekrar deneme, kuyruk davranisi
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, ayarOku } = require('../server/db');
const X = require('../server/kamu/xml');
const medula = require('../server/kamu/medula');
const its = require('../server/kamu/its');
const { yerelGun } = require('../server/zaman');

let sunucu;
let admin;
let istekler = [];
let cevap = () => '';
let beklemeler = [];

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  X.ayarla({
    fetch: async (url, secenek) => {
      istekler.push({ url, ...secenek });
      const c = await cevap(url, secenek);
      if (c && c.ham) return c.ham;
      return { ok: c.status ? c.status < 400 : true, status: c.status || 200, text: async () => c.govde ?? c };
    },
    bekle: async (ms) => {
      beklemeler.push(ms);
    }
  });
});
after(() => sunucu.kapat());
beforeEach(() => {
  istekler = [];
  beklemeler = [];
});

const itsCevabi = (seriler, kod = '00000') => `<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><x><BILDIRIMID>77</BILDIRIMID><URUNLER>${seriler
  .map((s) => `<URUNDURUM><GTIN>08699504010012</GTIN><SN>${s}</SN><UC>${kod}</UC></URUNDURUM>`)
  .join('')}</URUNLER></x></S:Body></S:Envelope>`;
const seriler = (govde) => [...govde.matchAll(/<SN>([^<]+)<\/SN>/g)].map((m) => m[1]);
const ekle = (seri, tip = 'deaktivasyon', ek = {}) =>
  its.kuyrugaEkle({ subeId: 1, tip, k: { gtin: '8699504010012', seri_no: seri, parti_no: 'L1', skt: '2030-12-31' }, ds: tip === 'deaktivasyon' ? '03' : null, ...ek });
const satir = (id) => db.prepare('SELECT * FROM its_bildirimleri WHERE id = ?').get(id);
const simdiDene = () => db.prepare("UPDATE its_bildirimleri SET sonraki_deneme = NULL WHERE durum = 'hata'").run();
const temizle = () => db.prepare('DELETE FROM its_bildirimleri').run();

test('SOAP: yonlendirme izlenmez, sifreli istek baska adrese gitmez', async () => {
  cevap = () => ({ status: 302, govde: '' });
  await assert.rejects(X.soapGonder('https://its2.saglik.gov.tr/x', '<a/>', { kullanici: 'k', sifre: 's' }), /yönlendirdi/);
  assert.equal(istekler.length, 1);
  assert.equal(istekler[0].redirect, 'manual');
});

test('SOAP: cok buyuk yanit okunmaz (baslik ve akis)', async () => {
  cevap = () => ({ ham: { ok: true, status: 200, headers: { get: () => String(30 * 1024 * 1024) }, text: async () => assert.fail('okunmamali') } });
  await assert.rejects(X.soapGonder('https://x', '<a/>'), /çok büyük/);
  let okunan = 0;
  let iptal = false;
  cevap = () => ({
    ham: {
      ok: true, status: 200, headers: { get: () => null },
      body: {
        getReader: () => ({
          read: async () => {
            okunan++;
            return { done: false, value: new Uint8Array(8 * 1024 * 1024) };
          },
          cancel: async () => {
            iptal = true;
          }
        })
      }
    }
  });
  await assert.rejects(X.soapGonder('https://x', '<a/>'), /çok büyük/);
  assert.equal(okunan, 3, '20 MB asilinca okuma durur');
  assert.equal(iptal, true);
  // Akistan gelen normal yanit UTF-8 olarak birlestirilir
  const parcalar = [Buffer.from('<a>İlaç '), Buffer.from('şurubu</a>')];
  cevap = () => ({ ham: { ok: true, status: 200, body: { getReader: () => ({ read: async () => (parcalar.length ? { done: false, value: parcalar.shift() } : { done: true }) }) } } });
  assert.equal(await X.soapGonder('https://x', '<a/>'), '<a>İlaç şurubu</a>');
});

test('SOAP: tekrar yalnizca baglanti hatasinda ve istenirse yapilir', async () => {
  let n = 0;
  cevap = () => (++n < 3 ? { status: 503, govde: 'Service Unavailable' } : '<ok/>');
  assert.equal(await X.soapGonder('https://x', '<a/>', { tekrar: 2 }), '<ok/>');
  assert.equal(istekler.length, 3);
  assert.deepEqual(beklemeler, [2000, 4000]);

  istekler = [];
  cevap = () => {
    throw new Error('ECONNRESET');
  };
  const h = await X.soapGonder('https://x', '<a/>', { tekrar: 1 }).catch((e) => e);
  assert.equal(h.tur, 'baglanti');
  assert.equal(istekler.length, 2);

  // Varsayilan: tekrar yok. Servisin verdigi hata (Fault) ve yetki hatasi hic tekrar edilmez
  istekler = [];
  await X.soapGonder('https://x', '<a/>').catch(() => {});
  assert.equal(istekler.length, 1);
  istekler = [];
  cevap = () => ({ status: 500, govde: '<S:Fault><faultstring>Hatalı</faultstring></S:Fault>' });
  assert.equal((await X.soapGonder('https://x', '<a/>', { tekrar: 2 }).catch((e) => e)).tur, 'servis');
  cevap = () => ({ status: 401, govde: '' });
  assert.equal((await X.soapGonder('https://x', '<a/>', { tekrar: 2 }).catch((e) => e)).tur, 'yetki');
  assert.equal(istekler.length, 2);
});

test('ITS: internet yokken deneme hakki bitmez; baglanti gelince gider', async () => {
  its.ayarKaydet(1, {
    mod: 'canli', gln: '8680001000001', elden_gln: '0869000000000',
    adresler: { deaktivasyon: 'https://its2.saglik.gov.tr/Deaktivasyon', devir: 'https://its2.saglik.gov.tr/Devir' }
  });
  process.env.ITS_KULLANICI = 'e';
  process.env.ITS_SIFRE = 's';
  try {
    temizle();
    const a = ekle('N1');
    const b = ekle('N2', 'devir', { togln: '8680002345678' });
    cevap = () => {
      throw new Error('getaddrinfo ENOTFOUND');
    };
    for (let i = 0; i < 8; i++) {
      simdiDene();
      const r = await its.gonder(1);
      assert.equal(r.durduruldu, 'baglanti');
    }
    assert.equal(istekler.length, 8, 'baglanti yokken her turda tek istek: kalan gruplar beklemez');
    assert.equal(satir(a).durum, 'hata');
    assert.equal(satir(a).deneme, 4, 'deneme 5 e ulasmaz');
    assert.equal(satir(b).durum, 'bekliyor', 'denenmeyen grup oldugu gibi kalir');
    assert.equal(its.durum(1).takilan, 0);
    // Bekleme en fazla 60 dakika
    const fark = (new Date(satir(a).sonraki_deneme.replace(' ', 'T') + 'Z') - Date.now()) / 60000;
    assert.ok(fark > 55 && fark <= 60, String(fark));

    simdiDene();
    cevap = (url, s) => itsCevabi(seriler(s.body));
    const r = await its.gonder(1);
    assert.equal(r.basarili, 2);
    assert.equal(satir(a).durum, 'gonderildi');
    assert.equal(satir(b).durum, 'gonderildi');
    assert.ok(its.durum(1).son_basarili);
  } finally {
    delete process.env.ITS_KULLANICI;
    delete process.env.ITS_SIFRE;
  }
});

test('ITS: yanlis sifrede tur durur, 5 denemede takilir; "hepsini tekrar dene" kuyruga alir', async () => {
  process.env.ITS_KULLANICI = 'e';
  process.env.ITS_SIFRE = 'yanlis';
  try {
    temizle();
    const a = ekle('Y1');
    ekle('Y2', 'devir', { togln: '8680002345678' });
    cevap = () => ({ status: 401, govde: '' });
    const r = await its.gonder(1);
    assert.equal(r.durduruldu, 'yetki');
    assert.equal(istekler.length, 1, 'yanlis sifre ikinci kez denenmez (hesap kilitlenmesin)');
    db.prepare('DELETE FROM its_bildirimleri WHERE id <> ?').run(a);
    for (let i = 0; i < 6; i++) {
      simdiDene();
      await its.gonder(1);
    }
    assert.equal(satir(a).deneme, 5);
    assert.equal(istekler.length, 5, '5 denemeden sonra kendiliginden gonderilmez');
    const d = (await admin.get('/api/kamu/durum')).data.its;
    assert.equal(d.takilan, 1);
    assert.ok(d.en_eski_bekleyen);
    assert.deepEqual((await admin.post('/api/kamu/its/tekrar-hepsi')).data, { alinan: 1 });
    assert.equal(satir(a).durum, 'bekliyor');
    assert.equal(satir(a).deneme, 0);
    assert.equal(its.durum(1).takilan, 0);
  } finally {
    delete process.env.ITS_KULLANICI;
    delete process.env.ITS_SIFRE;
  }
});

test('ITS: 100 den fazla kutu ayni turda bolunerek gider; anlasilmayan yanit reddedildi sayilmaz', async () => {
  process.env.ITS_KULLANICI = 'e';
  process.env.ITS_SIFRE = 's';
  try {
    temizle();
    for (let i = 0; i < 230; i++) ekle('K' + i);
    cevap = (url, s) => itsCevabi(seriler(s.body));
    const r = await its.gonder(1);
    assert.equal(r.basarili, 230);
    assert.deepEqual(istekler.map((i) => seriler(i.body).length), [100, 100, 30]);

    temizle();
    const a = ekle('B1');
    cevap = () => '<html><body>Bakım çalışması</body></html>';
    await its.gonder(1);
    assert.equal(satir(a).durum, 'hata');
    assert.match(satir(a).son_hata, /anlaşılamadı/);
    assert.ok(satir(a).sonraki_deneme, 'tekrar denenecek');

    // Bozuk kayit (belge alani okunamiyor) kuyrugu durdurmaz: kendisi hataya duser, digeri gider
    temizle();
    const bozuk = ekle('Z1');
    db.prepare("UPDATE its_bildirimleri SET belge = '{bozuk' WHERE id = ?").run(bozuk);
    const saglam = ekle('Z2', 'devir', { togln: '8680002345678' });
    cevap = (url, s) => itsCevabi(seriler(s.body));
    const r2 = await its.gonder(1);
    assert.equal(r2.basarili, 1);
    assert.equal(satir(bozuk).durum, 'hata');
    assert.equal(satir(bozuk).deneme, 1);
    assert.equal(satir(saglam).durum, 'gonderildi');
  } finally {
    delete process.env.ITS_KULLANICI;
    delete process.env.ITS_SIFRE;
  }
});

test('ITS: ayni subenin gonderimi ust uste binmez; eksik ayar deneme hakkini bitirmez', async () => {
  temizle();
  const a = ekle('E1');
  // Sifre yok: ayar hatasi
  for (let i = 0; i < 7; i++) {
    simdiDene();
    await its.gonder(1);
  }
  assert.equal(istekler.length, 0);
  assert.equal(satir(a).deneme, 4);
  assert.match(satir(a).son_hata, /ITS_KULLANICI/);

  process.env.ITS_KULLANICI = 'e';
  process.env.ITS_SIFRE = 's';
  try {
    simdiDene();
    let birak;
    cevap = (url, s) => new Promise((coz) => (birak = () => coz(itsCevabi(seriler(s.body)))));
    const ilk = its.gonder(1);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(await its.gonder(1), { atlandi: true });
    birak();
    assert.equal((await ilk).basarili, 1);
    assert.equal((await its.gonder(1)).atlandi, undefined, 'kilit birakildi');
  } finally {
    delete process.env.ITS_KULLANICI;
    delete process.env.ITS_SIFRE;
    its.ayarKaydet(1, { mod: 'kapali' });
  }
});

test('ITS: ayni kutunun bildirimleri sirayla gider; satis gecmeden iptali gonderilmez', async () => {
  its.ayarKaydet(1, {
    mod: 'canli', gln: '8680001000001', elden_gln: '0869000000000',
    adresler: { satis: 'https://its2.saglik.gov.tr/EczaneSatis', satis_iptal: 'https://its2.saglik.gov.tr/EczaneSatisIptal' }
  });
  process.env.ITS_KULLANICI = 'e';
  process.env.ITS_SIFRE = 's';
  try {
    temizle();
    // J kutusu: satis + iptal; K kutusu: iptal grubu J'nin iptaliyle basladigi icin K'nin satisindan once siraya girer
    const satisAc = async () => (await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }] })).data.id;
    const [s1, s2, s3] = [await satisAc(), await satisAc(), await satisAc()];
    assert.ok(s1 && s2 && s3);
    const jSatis = ekle('J', 'satis', { satisId: s1 });
    const jIptal = ekle('J', 'satis_iptal');
    const kSatis = ekle('K', 'satis', { satisId: s2 });
    const kIptal = ekle('K', 'satis_iptal');
    // 1. tur: satis servisi hata verir, iptal servisi calisir
    cevap = (url, s) => (/EczaneSatisIptal/.test(url) ? itsCevabi(seriler(s.body)) : { status: 500, govde: '<Fault><faultstring>gecici</faultstring></Fault>' });
    await its.gonder(1);
    assert.deepEqual(istekler.filter((i) => /EczaneSatisIptal/.test(i.url)).map((i) => seriler(i.body)), [], 'satisi gecmeyen kutunun iptali gonderilmez');
    assert.equal(satir(jSatis).durum, 'hata');
    assert.equal(satir(kSatis).durum, 'hata');
    assert.equal(satir(jIptal).durum, 'bekliyor');
    assert.equal(satir(kIptal).durum, 'bekliyor');

    // 2. tur: satislar beklemede (sonraki_deneme ileride); iptaller yine one gecmez
    istekler = [];
    cevap = (url, s) => itsCevabi(seriler(s.body));
    await its.gonder(1);
    assert.equal(istekler.length, 0, 'eskisi beklemedeyken sonraki bildirim gitmez');

    // 3. tur: bekleme doldu; once satislar, sonra iptaller gider
    simdiDene();
    await its.gonder(1);
    const sira = istekler.map((i) => [/EczaneSatisIptal/.test(i.url) ? 'iptal' : 'satis', seriler(i.body).join(',')]);
    assert.deepEqual(sira.filter(([t]) => t === 'satis').map(([, x]) => x).sort(), ['J', 'K']);
    for (const kutu of ['J', 'K']) {
      const satisSira = sira.findIndex(([t, x]) => t === 'satis' && x.split(',').includes(kutu));
      const iptalSira = sira.findIndex(([t, x]) => t === 'iptal' && x.split(',').includes(kutu));
      assert.ok(iptalSira === -1 || satisSira < iptalSira, kutu + ': ' + JSON.stringify(sira));
    }
    await its.gonder(1);
    for (const id of [jSatis, jIptal, kSatis, kIptal]) assert.equal(satir(id).durum, 'gonderildi', String(id));

    // Takilan (5 deneme) satis da iptalini bekletir; "tekrar dene" ile ikisi de gider
    temizle();
    const tSatis = ekle('T', 'satis', { satisId: s3 });
    const tIptal = ekle('T', 'satis_iptal');
    db.prepare("UPDATE its_bildirimleri SET durum = 'hata', deneme = 5 WHERE id = ?").run(tSatis);
    istekler = [];
    await its.gonder(1);
    assert.equal(istekler.length, 0);
    assert.equal(satir(tIptal).durum, 'bekliyor');
    assert.equal(its.takilanlariTekrarDene(1), 1);
    await its.gonder(1);
    await its.gonder(1);
    assert.equal(satir(tSatis).durum, 'gonderildi');
    assert.equal(satir(tIptal).durum, 'gonderildi');
  } finally {
    delete process.env.ITS_KULLANICI;
    delete process.env.ITS_SIFRE;
    its.ayarKaydet(1, { mod: 'kapali' });
  }
});

test('Medula: eczane kodu olmadan canli/test acilmaz', async () => {
  assert.equal((await admin.put('/api/kamu/medula/ayar', { mod: 'canli' })).status, 400);
  assert.equal((await admin.put('/api/kamu/medula/ayar', { mod: 'test' })).status, 400);
  assert.equal((await admin.put('/api/kamu/medula/ayar', { mod: 'deneme' })).status, 200);
  assert.equal((await admin.put('/api/kamu/medula/ayar', { mod: 'canli', eczane_kodu: '123' })).status, 200);
  assert.equal((await admin.put('/api/kamu/medula/ayar', { eczane_kodu: '' })).status, 400, 'canlidayken kod silinemez');
});

test('Medula: taninmayan yanit recete yok sayilmaz; sayisal harfler cozulur', () => {
  const X = require('../server/kamu/xml');
  for (const kotu of ['', '<html><body>Bakım</body></html>', '<S:Envelope><S:Body></S:Body></S:Envelope>']) {
    assert.throws(() => medula.yanitiCoz(kotu), (e) => e.tur === 'baglanti' && /tanınmadı/.test(e.message));
  }
  // Bos gun gecerlidir
  assert.deepEqual(medula.yanitiCoz('<a><gunlukStokBilgisiSorgulamaReturn><sonucKodu>0</sonucKodu></gunlukStokBilgisiSorgulamaReturn></a>').receteler, []);
  assert.equal(X.deger('<a><b>&#350;&#252;kr&#xFC; &amp;#65; &lt;x&gt; &#0; &#xD800;</b></a>', 'b'), 'Şükrü &#65; <x> &#0; &#xD800;');
  const v = medula.yanitiCoz('<gunlukStokBilgisiSorgulamaReturn><sonucKodu>0</sonucKodu><receteIlacListesi><receteNo>R1</receteNo><barkod>869</barkod><ilacAdi>&#304;la&#231;</ilacAdi></receteIlacListesi></gunlukStokBilgisiSorgulamaReturn>');
  assert.equal(v.receteler[0].ilaclar[0].ad, 'İlaç');
});

test('Medula: kendiliginden alma gunun ilk turunda dunu de alir; hata ekrana yazilir, basarida silinir', async () => {
  const bos = '<x><gunlukStokBilgisiSorgulamaReturn><sonucKodu>0</sonucKodu><sonucMesaji>ok</sonucMesaji></gunlukStokBilgisiSorgulamaReturn></x>';
  const gunler = () => istekler.map((i) => /<receteSonIslemTarihi>([^<]+)</.exec(i.body)[1]);
  const tr = (iso) => iso.split('-').reverse().join('.');
  process.env.MEDULA_KULLANICI = 'k';
  process.env.MEDULA_SIFRE = 's';
  try {
    // Servis kapali: sorgu 3 kez denenir, hata saklanir
    cevap = () => ({ status: 503, govde: '' });
    await assert.rejects(medula.otomatikEsitle(1), /yanıt vermiyor/);
    assert.equal(istekler.length, 3);
    let d = (await admin.get('/api/kamu/durum')).data.medula;
    assert.match(d.son_hata.mesaj, /yanıt vermiyor/);
    assert.ok(d.son_hata.zaman);

    istekler = [];
    cevap = () => bos;
    await medula.otomatikEsitle(1);
    assert.deepEqual(gunler(), [tr(yerelGun(-1)), tr(yerelGun())], 'ilk basarili turda dun + bugun');
    d = (await admin.get('/api/kamu/durum')).data.medula;
    assert.equal(d.son_hata, null);
    assert.equal(ayarOku('kamu:medula-dun:1'), yerelGun());

    istekler = [];
    await medula.otomatikEsitle(1);
    assert.deepEqual(gunler(), [tr(yerelGun())], 'ayni gun icinde yalnizca bugun');

    // Sunucu 4 gun kapali kaldi: son basarili gunden bugune kadar hepsi alinir
    const { ayarYaz } = require('../server/db');
    ayarYaz('kamu:medula-dun:1', yerelGun(-4));
    istekler = [];
    await medula.otomatikEsitle(1);
    assert.deepEqual(gunler(), [-4, -3, -2, -1, 0].map((n) => tr(yerelGun(n))));
    // Cok eski (ya da bozuk) kayit: en cok 7 gun geriye gidilir
    assert.equal(medula.alinacakGunler('2020-01-01', yerelGun()).length, 8);
    assert.deepEqual(medula.alinacakGunler('bozuk', yerelGun()), [yerelGun(-1), yerelGun()]);
    assert.deepEqual(medula.alinacakGunler(null, yerelGun()), [yerelGun(-1), yerelGun()]);
    assert.deepEqual(medula.alinacakGunler('2999-01-01', yerelGun()), [yerelGun(-1), yerelGun()], 'ilerideki tarih yok sayilir');

    // Yarida kesilirse ilerleme saklanir: kalan gunler sonraki turda alinir
    ayarYaz('kamu:medula-dun:1', yerelGun(-3));
    istekler = [];
    let sira = 0;
    cevap = () => (++sira === 2 ? '<html><body>Bakim</body></html>' : bos);
    await assert.rejects(medula.otomatikEsitle(1), /tanınmadı/);
    assert.equal(ayarOku('kamu:medula-dun:1'), yerelGun(-3), 'ilk gun alindi, ikincide durdu');
    d = (await admin.get('/api/kamu/durum')).data.medula;
    assert.match(d.son_hata.mesaj, /tanınmadı/);
    cevap = () => bos;
  } finally {
    delete process.env.MEDULA_KULLANICI;
    delete process.env.MEDULA_SIFRE;
    await admin.put('/api/kamu/medula/ayar', { mod: 'kapali' });
  }
});

test('Medula: bozuk alanlar guvenli okunur (eksi adet, bozuk tutar, gecersiz tarih)', () => {
  const v = medula.yanitiCoz(`<x><gunlukStokBilgisiSorgulamaReturn><sonucKodu>0</sonucKodu>
    <receteListesi><receteNo>R1</receteNo><receteTarihi>31.02.2026</receteTarihi><ilacAlimTarihi>05.12.2026</ilacAlimTarihi><toplamTutar>abc</toplamTutar><odenecekTutar>-5</odenecekTutar><ilacKatilimPayiTutari>12,50</ilacKatilimPayiTutari></receteListesi>
    <receteIlacListesi><receteNo>R1</receteNo><barkod>8699504010012</barkod><adet>-3</adet><toplamTutar>NaN</toplamTutar></receteIlacListesi>
    <receteIlacListesi><receteNo>R1</receteNo><barkod>8699504010012</barkod><adet>2.0</adet><toplamTutar>1e99</toplamTutar></receteIlacListesi>
    <receteIlacListesi><receteNo>R1</receteNo><barkod>8699504010012</barkod><adet>999999</adet><toplamTutar>10.5</toplamTutar></receteIlacListesi>
  </gunlukStokBilgisiSorgulamaReturn></x>`);
  const r = v.receteler[0];
  assert.equal(r.recete_tarihi, null, '31 Subat tarih degil');
  assert.equal(r.alim_tarihi, '2026-12-05');
  assert.equal(r.toplam, 0);
  assert.equal(r.odenecek, 0);
  assert.equal(r.katilim_payi, 12.5);
  assert.deepEqual(r.ilaclar.map((i) => [i.adet, i.tutar]), [[1, 0], [2, 0], [10000, 10.5]]);
});

test('Medula: tek bozuk recete digerlerini engellemez; kendisi geri alinir ve bildirilir', async () => {
  const ilac = db.prepare("SELECT id FROM ilaclar WHERE barkod = '8699504010012'").get();
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 50) ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = 50').run(ilac.id);
  const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(ilac.id).stok;
  const recete = (no, adet) => `<receteListesi><receteNo>${no}</receteNo><receteTarihi>05.12.2026</receteTarihi><ilacAlimTarihi>05.12.2026</ilacAlimTarihi><receteTuru>1</receteTuru><toplamTutar>${adet * 10}</toplamTutar></receteListesi>
    <receteIlacListesi><receteNo>${no}</receteNo><barkod>8699504010012</barkod><adet>${adet}</adet><toplamTutar>${adet * 10}</toplamTutar><ilacAdi>X</ilacAdi></receteIlacListesi>`;
  const yanit = `<x><gunlukStokBilgisiSorgulamaReturn><sonucKodu>0</sonucKodu>${recete('IYI1', 2)}${recete('BOZUK', 5)}${recete('IYI2', 3)}</gunlukStokBilgisiSorgulamaReturn></x>`;
  // Kayit sirasinda hata: yalnizca BOZUK recetede
  db.exec("CREATE TEMP TRIGGER bozuk_recete BEFORE INSERT ON medula_receteler WHEN NEW.recete_no = 'BOZUK' BEGIN SELECT RAISE(ABORT, 'bozuk kayit'); END");
  process.env.MEDULA_KULLANICI = 'k';
  process.env.MEDULA_SIFRE = 's';
  try {
    await admin.put('/api/kamu/medula/ayar', { mod: 'canli', eczane_kodu: '123' });
    cevap = () => yanit;
    const satisOnce = db.prepare('SELECT COUNT(*) AS n FROM satislar').get().n;
    const r = (await admin.post('/api/kamu/medula/esitle', { tarih: '2026-12-05' })).data;
    assert.equal(r.aktarilan, 2, JSON.stringify(r));
    assert.equal(r.hatali.length, 1);
    assert.equal(r.hatali[0].recete_no, 'BOZUK');
    assert.match(r.hatali[0].hata, /bozuk kayit/);
    assert.equal(stok(), 45, 'bozuk recetenin stok dususu geri alindi (50 - 2 - 3)');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM satislar').get().n, satisOnce + 2, 'bozuk recetenin satisi kalmadi');
    assert.match((await admin.get('/api/kamu/durum')).data.medula.son_hata.mesaj, /1 reçete aktarılamadı \(BOZUK/);

    // Sorun giderilince ayni gun yeniden alinir: yalnizca kalan recete aktarilir, uyari silinir
    db.exec('DROP TRIGGER bozuk_recete');
    const r2 = (await admin.post('/api/kamu/medula/esitle', { tarih: '2026-12-05' })).data;
    assert.equal(r2.aktarilan, 1);
    assert.equal(r2.atlanan, 2);
    assert.equal(stok(), 40);
    assert.equal((await admin.get('/api/kamu/durum')).data.medula.son_hata, null);
  } finally {
    db.exec('DROP TRIGGER IF EXISTS bozuk_recete');
    delete process.env.MEDULA_KULLANICI;
    delete process.env.MEDULA_SIFRE;
    await admin.put('/api/kamu/medula/ayar', { mod: 'kapali' });
  }
});

test('ITS: istek yoldayken kayit isaretlidir (program kapanirsa iz kalir); kesin yanitta isaret kalkar', async () => {
  its.ayarKaydet(1, {
    mod: 'canli', gln: '8680001000001', elden_gln: '0869000000000',
    adresler: { deaktivasyon: 'https://its2.saglik.gov.tr/Deaktivasyon' }
  });
  process.env.ITS_KULLANICI = 'e';
  process.env.ITS_SIFRE = 's';
  try {
    temizle();
    const a = ekle('YL1');
    let yoldayken = null;
    cevap = (url, s) => {
      yoldayken = satir(a).belirsiz;
      return itsCevabi(seriler(s.body));
    };
    await its.gonder(1);
    assert.equal(yoldayken, 1, 'istek gonderilirken isaretli');
    assert.equal(satir(a).durum, 'gonderildi');
    assert.equal(satir(a).belirsiz, 0);

    // Program istek yoldayken kapandi: kayit "bekliyor + isaretli" kalir; sonraki red aciklamali olur
    const b = ekle('YL2');
    db.prepare('UPDATE its_bildirimleri SET belirsiz = 1 WHERE id = ?').run(b);
    cevap = (url, s) => itsCevabi(seriler(s.body), '10219');
    await its.gonder(1);
    assert.equal(satir(b).durum, 'reddedildi');
    assert.match(satir(b).son_hata, /ulaşmış olabilir/);
    assert.equal(satir(b).belirsiz, 0, 'kesin yanittan sonra isaret kalkar');

    // Servis hata yaniti (Fault) verdi: bildirim islenmedi, isaret kalmaz
    const c = ekle('YL3');
    cevap = () => ({ status: 500, govde: '<S:Envelope><S:Body><S:Fault><faultstring>Hata</faultstring></S:Fault></S:Body></S:Envelope>' });
    await its.gonder(1);
    assert.equal(satir(c).durum, 'hata');
    assert.equal(satir(c).belirsiz, 0);

    // Anlasilmayan yanit (ara sunucu sayfasi): bildirim ulasmis olabilir, isaret kalir
    const e = ekle('YL5');
    cevap = () => '<html><body>Tamam</body></html>';
    await its.gonder(1);
    assert.equal(satir(e).durum, 'hata');
    assert.equal(satir(e).belirsiz, 1);

    // Ayar eksikse istek hic gitmez: isaret konmaz
    temizle();
    delete process.env.ITS_SIFRE;
    const d = ekle('YL4');
    await its.gonder(1);
    assert.equal(satir(d).belirsiz, 0);
  } finally {
    delete process.env.ITS_KULLANICI;
    delete process.env.ITS_SIFRE;
    temizle();
    its.ayarKaydet(1, { mod: 'kapali' });
  }
});

test('ITS: yanit kaybolduktan sonra gelen red, bildirimin ulasmis olabilecegini soyler', async () => {
  its.ayarKaydet(1, {
    mod: 'canli', gln: '8680001000001', elden_gln: '0869000000000',
    adresler: { deaktivasyon: 'https://its2.saglik.gov.tr/Deaktivasyon' }
  });
  process.env.ITS_KULLANICI = 'e';
  process.env.ITS_SIFRE = 's';
  try {
    temizle();
    const a = ekle('YK1');
    // 1. deneme: istek gitti, yanit gelmedi
    cevap = () => {
      throw Object.assign(new Error('zaman'), { name: 'TimeoutError' });
    };
    await its.gonder(1);
    assert.equal(satir(a).durum, 'hata');
    assert.equal(satir(a).belirsiz, 1);
    // 2. deneme: ITS urunu reddediyor
    simdiDene();
    cevap = (url, s) => itsCevabi(seriler(s.body), '10219');
    await its.gonder(1);
    assert.equal(satir(a).durum, 'reddedildi');
    assert.match(satir(a).son_hata, /ulaşmış olabilir/);

    // Yanit kaybi yasanmayan kutuda bu not yok
    const b = ekle('YK2');
    await its.gonder(1);
    assert.equal(satir(b).durum, 'reddedildi');
    assert.doesNotMatch(satir(b).son_hata, /ulaşmış olabilir/);
  } finally {
    delete process.env.ITS_KULLANICI;
    delete process.env.ITS_SIFRE;
    its.ayarKaydet(1, { mod: 'kapali' });
  }
});

test('SOAP: XML 1.0 da yasak denetim karakterleri ve eslesmemis vekil yarisi zarfa girmez', () => {
  const { kacis, zarf } = require('../server/kamu/xml');
  // Yapistirilan aciklamada dikey sekme, NUL, GS ve yarim emoji
  assert.equal(kacis('Hasarlı\u000b kutu\u0000 <iade> & \u001d not\uD83D'), 'Hasarlı kutu &lt;iade&gt; &amp;  not');
  assert.equal(kacis('Satır\tsekme\nŞİ 😀'), 'Satır\tsekme\nŞİ 😀', 'izinli karakterler ve tam emoji kalir');
  const xml = zarf(`<ISACIKLAMA>${kacis('a\u0001b')}</ISACIKLAMA>`);
  // eslint-disable-next-line no-control-regex -- denetim karakteri aranir
  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(xml));
});
