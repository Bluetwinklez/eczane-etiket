'use strict';
// "Fotoğraf / PDF yükle" ile seçilen dosyanın gönderimden önceki netlik kararı. Yalnız sentetik piksel.
const test = require('node:test');
const assert = require('node:assert/strict');
require('../public/mobil/fatura-gorsel-kalitesi.js');
const { bulanikGri } = require('./fixtures/fatura-kiyas/bozuk/uret');
const FT = require('../public/js/fatura-tarama.js');

const K = globalThis.FaturaGorselKalitesi;

// Beyaz sayfada koyu yazı çubukları; yaricap > 0 ise üç geçişli kutu bulanıklığı (odak kaçmasına yakın)
function sayfa(genislik, yukseklik, yaricap = 0) {
  let gri = new Uint8Array(genislik * yukseklik);
  gri.forEach((_, i) => { gri[i] = Math.floor(i / genislik) % 32 < 14 && (i % genislik) % 28 < 16 ? 20 : 245; });
  if (yaricap) gri = bulanikGri({ genislik, yukseklik, gri }, yaricap).gri;
  const veri = new Uint8ClampedArray(genislik * yukseklik * 4);
  gri.forEach((v, i) => veri.set([v, v, v, 255], i * 4));
  return { genislik, yukseklik, veri };
}
// Gerçek ölçüm modülü; kaynak boyutu dosyadan, pikseller sentetik örnekten
const olc = async (d) => K.analiz(d.ornek, { kaynakGenislik: d.en, kaynakYukseklik: d.boy, detay: d.ornek });
const dosya = (name, en, boy, yaricap = 0, type = 'image/jpeg') => ({ name, type, en, boy, ornek: sayfa(256, 256, yaricap) });

test('net ve yeterince büyük fotoğraf sorunsuz geçer; soru sorulmaz', async () => {
  const d = [dosya('iyi.jpg', 1200, 1700)];
  assert.deepEqual(await FT.netlikKontrolu(d, olc), []);
  assert.equal(await FT.yuklemeOnayi(d, () => assert.fail('soru sorulmamalı'), olc), true);
});

test('küçük fotoğraf dosya adı ve nedeniyle bildirilir', async () => {
  assert.deepEqual(await FT.netlikKontrolu([dosya('kucuk.jpg', 600, 840)], olc),
    [{ ad: 'kucuk.jpg', nedenler: ['Fotoğraf küçük (çözünürlük düşük)'] }]);
});

test('bulanık fotoğraf bildirilir', async () => {
  assert.deepEqual(await FT.netlikKontrolu([dosya('bulanik.jpg', 1200, 1700, 2)], olc),
    [{ ad: 'bulanik.jpg', nedenler: ['Görüntü bulanık'] }]);
});

test('yalnız karanlık ya da eğik gibi öteki uyarılar soru çıkarmaz', async () => {
  const analiz = async () => ({ uyarilar: ['karanlik', 'egik', 'golge', 'dusuk-kontrast'] });
  assert.deepEqual(await FT.netlikKontrolu([dosya('a.jpg', 1200, 1700)], analiz), []);
});

test('okunamayan (ölçülemeyen) dosya yüklemeyi bekletmez; PDF hiç ölçülmez', async () => {
  let olculen = 0;
  const analiz = async () => { olculen++; throw new Error('açılamadı'); };
  const d = [{ name: 'bozuk.jpg', type: 'image/jpeg' }, { name: 'f.pdf', type: 'application/pdf' }];
  assert.equal(await FT.yuklemeOnayi(d, () => assert.fail('soru sorulmamalı'), analiz), true);
  assert.equal(olculen, 1);
});

test('birden çok dosya tek pencerede sorulur; yanıt aynen döner', async () => {
  const d = [dosya('iyi.jpg', 1200, 1700), dosya('kucuk.jpg', 600, 840), dosya('bulanik.jpg', 1200, 1700, 2), { name: 'f.pdf', type: 'application/pdf' }];
  for (const yanit of [true, false]) {
    const sorular = [];
    assert.equal(await FT.yuklemeOnayi(d, async (mesaj, secenek) => { sorular.push({ mesaj, secenek }); return yanit; }, olc), yanit);
    assert.equal(sorular.length, 1);
    const { mesaj, secenek } = sorular[0];
    assert.match(mesaj, /• kucuk\.jpg: Fotoğraf küçük/);
    assert.match(mesaj, /• bulanik\.jpg: Görüntü bulanık/);
    assert.doesNotMatch(mesaj, /iyi\.jpg|f\.pdf/);
    assert.equal(secenek.onayMetni, 'Yine de oku');
    assert.equal(secenek.vazgecMetni, 'Yeniden seç');
    // Enter, odaktaki "Yeniden seç" düğmesinde "Yine de oku" sayılmasın
    assert.equal(secenek.tehlikeli, true);
  }
});
