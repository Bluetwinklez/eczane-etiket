'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { oturumAc, duzenlemeyiEsitle } = require('../public/mobil/fatura-taslak');

function ornekDepo() {
  const kayitlar = new Map();
  return async (islem, kimlik, deger) => {
    const adres = JSON.stringify(kimlik);
    if (islem === 'yaz') kayitlar.set(adres, structuredClone(deger));
    if (islem === 'sil') kayitlar.delete(adres);
    if (islem === 'oku') return structuredClone(kayitlar.get(adres));
    if (islem === 'bosalt') {
      if (!kayitlar.get(adres)?.sonGonderim) kayitlar.delete(adres);
    }
    if (islem === 'taramaTamamla') {
      if (kayitlar.get(adres)?.sonGonderim?.anahtar === deger) kayitlar.delete(adres);
    }
    if (islem === 'liste') {
      return [...kayitlar.keys()]
        .map((k) => JSON.parse(k))
        .filter((k) => k[0] === kimlik[0] && k[1] === kimlik[1] && Number.isSafeInteger(k[2]) && k[2] >= 1);
    }
    if (islem === 'kalemYaz' || islem === 'kalemSil') {
      const mevcut = kayitlar.get(adres);
      if ((mevcut?.anahtar ?? null) !== deger.beklenen) {
        throw new Error('Bu kalemin cihazdaki taslağı başka bir sekmede değişti. Pencereyi yeniden açın.');
      }
      if (islem === 'kalemYaz') kayitlar.set(adres, structuredClone(deger.kayit));
      else kayitlar.delete(adres);
    }
  };
}

test('aynı kullanıcı ve şube uygulamayı yeniden açınca belgeyi, özgünü ve gönderim kaydını yükler', async () => {
  const depo = ornekDepo();
  const kullaniciOku = () => ({ id: 12, sube_id: 4 });
  const tarama = {
    sayfalar: ['Deneme Sayfa 1'],
    kaynaklar: new Map([['Deneme Sayfa 1', { ozgun: new Blob(['Deneme Özgün 1']) }]]),
    qrKaynak: new Set(['Deneme Sayfa 1']),
    sonGonderim: { anahtar: 'test-test-test', govde: { sayfalar: ['Deneme Sayfa 1'] } }
  };
  const ilk = oturumAc(kullaniciOku, depo);
  await ilk.yaz('tarama', tarama);
  ilk.kapat();
  const yeniden = oturumAc(kullaniciOku, depo);
  const sonuc = await yeniden.oku('tarama');
  assert.deepEqual(sonuc.sayfalar, tarama.sayfalar);
  assert.deepEqual(sonuc.qrKaynak, tarama.qrKaynak);
  assert.deepEqual(sonuc.sonGonderim, tarama.sonGonderim);
  assert.equal(await sonuc.kaynaklar.get('Deneme Sayfa 1').ozgun.text(), 'Deneme Özgün 1');
});

test('farklı kişi ve şube tarama ve kalem taslaklarını okuyamaz, kapatılan oturum yeniden kullanılamaz', async () => {
  const depo = ornekDepo();
  let kullanici = { id: 12, sube_id: 4 };
  const kullaniciOku = () => kullanici;
  const ilk = oturumAc(kullaniciOku, depo);
  await ilk.yaz('tarama', { sayfalar: ['Deneme Sayfa 1'] });
  await ilk.yaz(8, { govde: { kalemler: [{ urun_adi: 'Deneme Urun 1' }] } });
  for (const kim of [{ id: 13, sube_id: 4 }, { id: 12, sube_id: 5 }, null]) {
    kullanici = kim;
    assert.equal(await ilk.oku('tarama'), undefined);
    const diger = oturumAc(kullaniciOku, depo);
    assert.equal(await diger.oku('tarama'), undefined);
    assert.equal(await diger.oku(8), undefined);
  }
  ilk.kapat();
  kullanici = { id: 12, sube_id: 4 };
  assert.equal(await ilk.oku('tarama'), undefined);
  assert.ok(await oturumAc(kullaniciOku, depo).oku(8));
});

test('bekleyen depo okuması hesap değiştikten sonra eski hesabın verisini vermez', async () => {
  let kullanici = { id: 12, sube_id: 4 };
  let tamamla;
  const oturum = oturumAc(() => kullanici, () => new Promise((coz) => { tamamla = coz; }));
  const okuma = oturum.oku('tarama');
  kullanici = { id: 13, sube_id: 4 };
  tamamla({ sayfalar: ['Deneme Sayfa 1'] });
  assert.equal(await okuma, undefined);
});

test('bağlantı döndüğünde aynı istek yeniden gönderilir ve eski revizyon güncel kalemleri ezmez', async () => {
  const depo = ornekDepo();
  const kullaniciOku = () => ({ id: 12, sube_id: 4 });
  const tarayici = oturumAc(kullaniciOku, depo);
  const belge = 8;
  const istek = { govde: { revizyon: 1, kalemler: [{ urun_adi: 'Deneme Urun 1' }] }, anahtar: 'test-test-test' };
  let sunucu = { revizyon: 1, kalemler: [] };
  let cevrimici = false;
  const denemeler = [];
  const yaz = async (govde, anahtar) => {
    denemeler.push({ govde, anahtar });
    if (!cevrimici) throw new TypeError('Bağlantı kesildi');
    if (govde.revizyon !== sunucu.revizyon) throw Object.assign(new Error('Revizyon çakışması'), { data: { kod: 'revizyon_cakismasi' } });
    sunucu = { revizyon: sunucu.revizyon + 1, kalemler: govde.kalemler };
    return sunucu;
  };
  const sunucuyuOku = async () => sunucu;
  await tarayici.yaz(belge, istek);
  await assert.rejects(duzenlemeyiEsitle(istek, yaz, sunucuyuOku), TypeError);
  tarayici.kapat();
  cevrimici = true;
  await yaz({ revizyon: 1, kalemler: [{ urun_adi: 'Deneme Urun 2' }] });
  const yeniden = oturumAc(kullaniciOku, depo);
  const kayit = await yeniden.oku(belge);
  assert.deepEqual(await duzenlemeyiEsitle(kayit, yaz, sunucuyuOku), {
    cakisma: { cihaz: istek.govde, sunucu: { revizyon: 2, kalemler: [{ urun_adi: 'Deneme Urun 2' }] } }
  });
  assert.deepEqual(denemeler[0], denemeler[2]);
  assert.deepEqual(await yeniden.oku(belge), istek);
  assert.equal(sunucu.revizyon, 2);
});

test('çıkışta gönderilmemiş tarama silinir, başlatılmış gönderim aynı hesap için korunur ve yalnız eşleşen anahtarla kapanır', async () => {
  const depo = ornekDepo();
  const kullaniciOku = () => ({ id: 12, sube_id: 4 });
  const oturum = oturumAc(kullaniciOku, depo);
  await oturum.yaz('tarama', { sayfalar: ['Deneme Sayfa 1'], sonGonderim: null });
  await oturum.gonderilmemisTaramayiSil();
  assert.equal(await oturum.oku('tarama'), undefined);

  await oturum.yaz('tarama', {
    sayfalar: ['Deneme Sayfa 2'],
    sonGonderim: { anahtar: 'test-test-test', govde: { sayfalar: ['Deneme Sayfa 2'] } }
  });
  await oturum.gonderilmemisTaramayiSil();
  assert.ok(await oturum.oku('tarama'));

  await oturum.taramayiTamamla('test-baska-anahtar');
  assert.ok(await oturum.oku('tarama'));
  await oturum.taramayiTamamla('test-test-test');
  assert.equal(await oturum.oku('tarama'), undefined);
});

// Tarayıcının kapattığı bağlantıda transaction() InvalidStateError verir; açılış sayısı yeniden açmayı gösterir
function sahteTarayici() {
  const kayitlar = new Map();
  const baglantilar = [];
  const indexedDB = {
    open() {
      const vt = {
        kapali: false,
        close() { this.kapali = true; },
        transaction() {
          if (this.kapali) throw Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' });
          const tx = {};
          const istek = (sonuc) => ({ result: sonuc });
          setImmediate(() => tx.oncomplete());
          tx.objectStore = () => ({
            get: (k) => istek(kayitlar.get(JSON.stringify(k))),
            put: (v, k) => istek(void kayitlar.set(JSON.stringify(k), v))
          });
          return tx;
        }
      };
      baglantilar.push(vt);
      const istek = { result: vt };
      setImmediate(() => istek.onsuccess());
      return istek;
    }
  };
  const ortam = { indexedDB, module: { exports: {} } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/mobil/fatura-taslak.js'), 'utf8'), ortam);
  return { baglantilar, depo: ortam.module.exports.oturumAc(() => ({ id: 3, sube_id: 1 })) };
}

test('tarayıcı veri tabanı bağlantısını kapatınca taslak yeniden açılan bağlantıyla okunur ve yazılır', async () => {
  const { baglantilar, depo } = sahteTarayici();
  await depo.yaz(7, 'ilk');
  // Haber veren kapanış
  baglantilar[0].kapali = true;
  baglantilar[0].onclose?.();
  assert.equal(await depo.oku(7), 'ilk');
  // Habersiz kapanış: aynı anda gelen iki istek tek yeni bağlantıda buluşur
  baglantilar[1].kapali = true;
  await Promise.all([depo.yaz(7, 'ikinci'), depo.yaz(8, 'sekiz')]);
  assert.deepEqual([await depo.oku(7), await depo.oku(8), baglantilar.length], ['ikinci', 'sekiz', 3]);
});

test('kalem taslak listesi yalnızca belge kimliklerini verir ve farklı sekme değişikliğinde yazım çakışır', async () => {
  const depo = ornekDepo();
  const kullaniciOku = () => ({ id: 12, sube_id: 4 });
  const oturum = oturumAc(kullaniciOku, depo);
  await oturum.yaz('tarama', { sayfalar: ['Deneme Sayfa 1'] });
  await oturum.kalemYaz(15, { anahtar: 'test-test-1', govde: { revizyon: 1, kalemler: [] } }, null);
  await oturum.kalemYaz(22, { anahtar: 'test-test-2', govde: { revizyon: 2, kalemler: [] } }, null);
  assert.deepEqual((await oturum.belgeler()).sort((a, b) => a - b), [15, 22]);

  await assert.rejects(
    oturum.kalemYaz(15, { anahtar: 'test-test-3', govde: { revizyon: 1, kalemler: [] } }, null),
    /başka bir sekmede değişti/
  );
  await oturum.kalemSil(15, 'test-test-1');
  assert.deepEqual(await oturum.belgeler(), [22]);
});

test('FaturaKalemKart belge düğmesini ve iki revizyon karşılaştırmasını güvenli biçimde üretir', () => {
  const kod = fs.readFileSync(path.join(__dirname, '../public/mobil/fatura-kalem-kart.js'), 'utf8');
  const pencere = {};
  vm.runInNewContext(kod, { window: pencere });
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const html = pencere.FaturaKalemKart.kart(
    { sira: 1, urun_adi: 'Deneme Urun 1', miktar: 2 },
    { esc, ondalik: String, para: String, tarih: String, duzenlenebilir: true, belgeSayfasi: 2 }
  );
  assert.match(html, /data-kalem-belge="2"/);
  assert.match(html, /Belgeyi göster/);

  const karsilastirma = pencere.FaturaKalemKart.revizyonKalemleri(
    [{ urun_adi: 'Deneme <Urun> 1', miktar: 3, tutar: 150 }],
    esc
  );
  assert.match(karsilastirma, /Deneme &lt;Urun&gt; 1/);
  assert.match(karsilastirma, /<dt>Miktar<\/dt><dd>3<\/dd>/);
  assert.equal(pencere.FaturaKalemKart.revizyonKalemleri([], esc), '<p>Kalem yok.</p>');
});
