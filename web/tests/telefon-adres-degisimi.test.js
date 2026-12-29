'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPublicKey, verify, webcrypto } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { sunucuBaslat, istemci } = require('./helpers');
const { depo, dosyaAdi } = require('../public/mobil/baglanti-deposu');
const Raf = require('../public/mobil/raf-sayim-cekirdek');
const Fatura = require('../public/mobil/fatura-taslak');

test('bağlantı denetimi ve sağlık yoklaması aynı bilgisayarı tanımlar, kopyalanan kanıt yeni yoklamada geçersizdir', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const { telefonKimligi } = require('../server/telefonBaglanti');
  const kod = '1'.repeat(32);
  const digerKod = '2'.repeat(32);
  const r = await istemci(sunucu.base).get('/api/health?telefon=' + kod);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.data.bilgisayar, telefonKimligi().bilgisayar);
  assert.equal(r.data.kimlik, telefonKimligi().kimlik);
  const ham = Buffer.from(r.data.kimlik, 'base64url');
  const acik = createPublicKey({ key: {
    kty: 'EC', crv: 'P-256', x: ham.subarray(1, 33).toString('base64url'), y: ham.subarray(33).toString('base64url')
  }, format: 'jwk' });
  const imza = Buffer.from(r.data.imza, 'base64url');
  assert.equal(verify('sha256', Buffer.from('eczam-telefon:' + kod), acik, imza), true);
  assert.equal(verify('sha256', Buffer.from('eczam-telefon:' + digerKod), acik, imza), false);
});

function kabuk({ kayit, sunucuYanitlari }) {
  const kaynak = readFileSync(join(__dirname, '../../mobil-uygulama/www/baglan.js'), 'utf8');
  const anahtar = 'eczanem:sunucu-bilgisayar';
  const adresler = new Map(kayit ? [[anahtar, JSON.stringify(kayit)], ['eczanem:sunucu', kayit.adres]] : []);
  const denemeler = [];
  const gecisler = [];
  const baglananlar = [];
  const oge = () => ({ style: {}, addEventListener(ad, fn) { this[ad] = fn; }, querySelector: oge });
  const ogeler = new Map();
  const sec = (id) => {
    if (!ogeler.has(id)) ogeler.set(id, oge());
    return ogeler.get(id);
  };
  const ortam = {
    URL, URLSearchParams, AbortController, crypto: webcrypto,
    location: { search: kayit ? '' : '?degistir=1', replace: (adres) => gecisler.push(adres) },
    document: { querySelector: sec },
    navigator: { mediaDevices: { getUserMedia() {} } },
    localStorage: { getItem: (k) => adresler.get(k), setItem: (k, v) => adresler.set(k, v) },
    fetch: async (url) => {
      const { origin, searchParams } = new URL(url);
      denemeler.push(origin);
      assert.match(searchParams.get('telefon'), /^[a-f0-9]{32}$/);
      const sonuc = sunucuYanitlari.get(origin);
      return { ok: Boolean(sonuc), json: async () => sonuc && { ok: true, uygulama: 'eczam', ...sonuc } };
    },
    setTimeout, clearTimeout,
    EczamCihaz: {
      async istek(islem, veri) {
        if (islem === 'dogrula') return veri.imza === 'test-test-test';
        if (islem === 'bagla') { baglananlar.push(veri.adres); return true; }
        return [];
      }
    }
  };
  ortam.window = ortam;
  vm.runInNewContext(kaynak, ortam);
  return { ortam, adresler, denemeler, gecisler, baglananlar, sec, anahtar };
}

const bilgisayar = 'deneme-pc';
const kimlik = 'A'.repeat(87);
const imza = 'test-test-test';
const ilkAdres = 'http://192.168.25.20:3100';

test('kamera okutması QR adresini ve bilgisayar adını doğrulamadan kaydetmez', async () => {
  const yeni = kabuk({ sunucuYanitlari: new Map([[ilkAdres, { bilgisayar, kimlik, imza }]]) });
  const qr = JSON.stringify(['eczam-1', ilkAdres, bilgisayar, kimlik]);
  let okundu;
  yeni.ortam.ZXing = { BrowserQRCodeReader: class {
    async decodeFromConstraints(_kosullar, _video, geriCagir) { okundu = geriCagir; }
    reset() {}
  } };
  assert.equal(yeni.ortam.EczamBaglan.qrCoz('http://192.168.25.20:3100'), null);
  assert.equal(yeni.sec('#form').hidden, true);
  await yeni.sec('#qr-oku').click();
  okundu({ getText: () => qr });
  await new Promise(setImmediate);
  assert.deepEqual(yeni.baglananlar, [ilkAdres]);
  assert.deepEqual(yeni.gecisler, [ilkAdres + '/mobil/']);
  assert.deepEqual(JSON.parse(yeni.adresler.get(yeni.anahtar)), { adres: ilkAdres, bilgisayar, kimlik });
});

test('eski IP aynı adlı başka bilgisayara verilince doğru bilgisayar adıyla yeni adres bulunur', async () => {
  const yeniAdres = 'http://deneme-pc.local:3100';
  const s = kabuk({
    kayit: { adres: ilkAdres, bilgisayar, kimlik },
    sunucuYanitlari: new Map([
      [ilkAdres, { bilgisayar, kimlik: 'B'.repeat(87), imza }],
      [yeniAdres, { bilgisayar, kimlik, imza }]
    ])
  });
  await new Promise(setImmediate);
  assert.deepEqual(s.denemeler, [ilkAdres, yeniAdres]);
  assert.deepEqual(s.baglananlar, [yeniAdres]);
  assert.deepEqual(s.gecisler, [yeniAdres + '/mobil/']);
  assert.equal(JSON.parse(s.adresler.get(s.anahtar)).adres, yeniAdres);
});

test('bilgisayar adı DNS’te çözülmezse telefonun yeni yerel ağında kayıtlı kimlik aranır', async () => {
  const yeniAdres = 'http://10.27.4.32:3100';
  const s = kabuk({ sunucuYanitlari: new Map() });
  const adaylar = [];
  const sonuc = await s.ortam.EczamBaglan.yeniAdresiBul({ adres: ilkAdres, bilgisayar, kimlik }, new AbortController().signal, {
    kopru: { istek: async (islem) => islem === 'aglar' ? ['10.27.4.18'] : [] },
    yoklaAday: async (adres, _ms, _signal, beklenen) => {
      assert.equal(beklenen.kimlik, kimlik);
      adaylar.push(adres);
      return adres === yeniAdres ? { adres, bilgisayar, kimlik } : null;
    }
  });
  assert.equal(sonuc.adres, yeniAdres);
  assert.equal(adaylar[0], 'http://deneme-pc.local:3100');
  assert.ok(adaylar.every((adres) => adres !== 'http://192.168.25.32:3100'));
});

function cihazDeposu() {
  const dosyalar = new Map();
  const kopru = depo(async (islem, { alan, anahtar, deger }) => {
    const k = alan + '/' + anahtar;
    if (islem === 'liste') return [...dosyalar.keys()].filter((x) => x.startsWith(alan + '/')).map((x) => x.split('/')[1]);
    if (islem === 'oku') return dosyalar.get(k) ?? null;
    if (islem === 'yaz') dosyalar.set(k, deger);
    if (islem === 'sil') dosyalar.delete(k);
    return true;
  });
  return { depo: kopru, dosyaAdi, kimlik: async () => kimlik };
}

test('eski adresteki bekleyen satış yeni adrese aynı işlem kimliğiyle gider', async () => {
  const kaynak = readFileSync(join(__dirname, '../public/mobil/mobil.js'), 'utf8');
  const kuyrukKodu = kaynak.slice(kaynak.indexOf('  const KUYRUK ='), kaynak.indexOf('  function kuyrukRozeti()'));
  const cihaz = cihazDeposu();
  const satis = { id: 'deneme-satis', kullaniciId: 3, subeId: 1, yontem: 'POST', url: '/api/satislar', govde: { odeme_tipi: 'nakit' } };
  const giden = [];
  async function ac(yerelKuyruk, adres, kullaniciId) {
    const ortam = {
      window: { EczamCihaz: cihaz },
      oturum: { kullanici: { id: kullaniciId, sube_id: 1 } }, cevrimiciMi: true,
      sunucuErisiminiDogrula: async () => true,
      yerel: () => yerelKuyruk, localStorage: { removeItem() { yerelKuyruk = []; } },
      toast() {}, kuyrukRozeti() {},
      api: async (yontem, url, govde, ayar) => giden.push({ adres, yontem, url, govde, id: ayar.istekId })
    };
    return vm.runInNewContext(kuyrukKodu + '\n(async () => { await cihazKuyrugunuAc(); return kuyruguBosalt; })()', ortam);
  }
  await ac([satis], ilkAdres, 3);
  const yeniAdres = 'http://192.168.25.99:3100';
  await (await ac([], yeniAdres, 4))();
  assert.deepEqual(giden, []);
  await (await ac([], yeniAdres, 3))();
  assert.deepEqual(giden, [{ adres: yeniAdres, yontem: satis.yontem, url: satis.url, govde: satis.govde, id: satis.id }]);
  assert.deepEqual(await cihaz.depo.oku('kuyruk', 'genel'), []);
});

test('raf sayımı eski adresin deposundan aktarılır ve yeni adreste aynı okumayı gönderir', async () => {
  const cihaz = cihazDeposu();
  const eski = Raf.bellekDepo();
  const taslak = Raf.yeniTaslak({ sahip: '3:1', sayimId: 7, bolumAdi: 'Deneme Raf 1', kimlik: 'deneme-raf-1' });
  const okuma = Raf.okumaEkle(taslak, '010869950401001221DENEME1\x1d17291231\x1d10P1',
    { kimlik: () => 'deneme-okuma-1', bugun: '2026-12-17' }).okuma;
  await Raf.taslakKaydet(taslak, eski.yaz);
  await Raf.cihazDepo(cihaz, eski).hepsi();
  assert.deepEqual(await eski.hepsi(), []);
  const yeni = await Raf.cihazDepo(cihaz, Raf.bellekDepo()).oku(taslak.anahtar);
  assert.equal(yeni.sahip, '3:1');
  assert.equal(yeni.bolum.istemci_id, taslak.bolum.istemci_id);
  assert.deepEqual(Raf.gonderilecekler(yeni).map((x) => x.id), [okuma.id]);
});

test('taşınamayan taslak yerinde kalır, öbürlerini engellemez; gönderimi süren eski taslak silinmez', async () => {
  const cihaz = cihazDeposu();
  const asilYaz = cihaz.depo.yaz;
  cihaz.depo.yaz = async (alan, anahtar, deger) => {
    if (anahtar === '3-1-7') throw new Error('Kayıt cihaz deposuna yazılamadı.');
    return asilYaz(alan, anahtar, deger);
  };
  const anahtar = (ad) => ['deneme', ad].join('-');
  // 8: yeni depoda gönderimsiz karşılığı var; 9: aynı gönderim zaten taşınmış; 10: olağan taşıma
  const eski = new Map([
    ['3-1-7', { anahtar: 'a7' }], ['3-1-8', { sonGonderim: { anahtar: anahtar('sekiz') } }],
    ['3-1-9', { sonGonderim: { anahtar: anahtar('dokuz') } }], ['4-1-10', { anahtar: 'a10' }]
  ]);
  await asilYaz('fatura', '3-1-8', { anahtar: 'yeni8' });
  await asilYaz('fatura', '3-1-9', { sonGonderim: { anahtar: anahtar('dokuz') } });
  const onceki = async (islem, k) => {
    if (islem === 'tumAnahtarlar') return [...eski.keys()].map((x) => x.split('-').map(Number));
    if (islem === 'oku') return eski.get(k.join('-'));
    if (islem === 'sil') eski.delete(k.join('-'));
  };
  const depo = Fatura.cihazDeposu(cihaz, onceki);
  const biri = Fatura.oturumAc(() => ({ id: 4, sube_id: 1 }), depo);
  assert.deepEqual(await biri.oku(10), { anahtar: 'a10' });
  await biri.yaz(11, { anahtar: 'a11' });
  assert.deepEqual(await biri.belgeler(), [10, 11]);
  assert.deepEqual([...eski.keys()], ['3-1-7', '3-1-8']);
  assert.deepEqual(await Fatura.oturumAc(() => ({ id: 3, sube_id: 1 }), depo).oku(8), { anahtar: 'yeni8' });
});

test('fatura fotoğrafı ve bekleyen gönderim kimliği adres değişiminde korunur', async () => {
  const cihaz = cihazDeposu();
  const tarama = {
    kaynaklar: new Map([['Deneme Sayfa 1', { ozgun: new Blob(['Deneme Özgün 1'], { type: 'image/jpeg' }) }]]),
    qrKaynak: new Set(['Deneme Sayfa 1']),
    sonGonderim: { anahtar: ['deneme', 'fatura'].join('-'), govde: { sayfalar: ['Deneme Sayfa 1'] } }
  };
  const kim = [3, 1, 'tarama'];
  let eskiTarama = tarama;
  const onceki = async (islem) => {
    if (islem === 'tumAnahtarlar') return eskiTarama ? [kim] : [];
    if (islem === 'oku') return eskiTarama;
    if (islem === 'sil') eskiTarama = undefined;
  };
  const ilk = Fatura.oturumAc(() => ({ id: 3, sube_id: 1 }), Fatura.cihazDeposu(cihaz, onceki));
  await ilk.oku('tarama');
  assert.equal(eskiTarama, undefined);
  const yeni = Fatura.oturumAc(() => ({ id: 3, sube_id: 1 }), Fatura.cihazDeposu(cihaz, onceki));
  const aktarilan = await yeni.oku('tarama');
  assert.deepEqual(aktarilan.sonGonderim, tarama.sonGonderim);
  assert.deepEqual(aktarilan.qrKaynak, tarama.qrKaynak);
  assert.equal(await aktarilan.kaynaklar.get('Deneme Sayfa 1').ozgun.text(), 'Deneme Özgün 1');
  await yeni.taramayiTamamla(aktarilan.sonGonderim.anahtar);
  assert.equal(await yeni.oku('tarama'), undefined);
});
