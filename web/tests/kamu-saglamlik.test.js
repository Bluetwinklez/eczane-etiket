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

test('Medula: eczane kodu olmadan canli/test acilmaz', async () => {
  assert.equal((await admin.put('/api/kamu/medula/ayar', { mod: 'canli' })).status, 400);
  assert.equal((await admin.put('/api/kamu/medula/ayar', { mod: 'test' })).status, 400);
  assert.equal((await admin.put('/api/kamu/medula/ayar', { mod: 'deneme' })).status, 200);
  assert.equal((await admin.put('/api/kamu/medula/ayar', { mod: 'canli', eczane_kodu: '123' })).status, 200);
  assert.equal((await admin.put('/api/kamu/medula/ayar', { eczane_kodu: '' })).status, 400, 'canlidayken kod silinemez');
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
  } finally {
    delete process.env.MEDULA_KULLANICI;
    delete process.env.MEDULA_SIFRE;
    await admin.put('/api/kamu/medula/ayar', { mod: 'kapali' });
  }
});
