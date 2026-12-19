// Yan (90/270 derece) ya da ters (180 derece) çekilmiş fatura fotoğrafı: sayfa yönü bulunur, sayfa döndürülür.
// Sunucu maskesi alıcının kişisel bilgisini düz sayfada bulup kapatır ve düz (döndürülmüş) sayfayı gönderir; tarayıcıdaki
// yerel OCR işçisi fatura no ve toplamı okur, satır kutularını özgün fotoğrafın pikseline çevirir.
// Görüntü sentetiktir (tests/ornekler/fatura-maske-iki-sutun.png, eğik çekilmiş iki sütunlu A4); ad ve numaralar uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../server/faturaKisiselMaske');
const sayfaOcr = require('../server/faturaSayfaOcr');

const I = sayfaOcr.ic();
const TC = '23456789138';
const VKN = '3456789012';
const FATURA_NO = 'ODP2026000004512';
const DUZ = M.pngCoz(fs.readFileSync(path.join(__dirname, 'ornekler', 'fatura-maske-iki-sutun.png')));

// Düz sayfayı saat yönünde derece kadar döndürür (yan/ters çekilmiş fotoğraf benzetimi)
function dondurulmus(derece) {
  const d = I.goruntuDondur({ data: DUZ.gri, width: DUZ.genislik, height: DUZ.yukseklik }, derece, 1);
  return { genislik: d.width, yukseklik: d.height, gri: d.data };
}
function rgba({ genislik, yukseklik, gri }) {
  const data = new Uint8ClampedArray(genislik * yukseklik * 4);
  for (let p = 0; p < gri.length; p++) {
    data[p * 4] = data[p * 4 + 1] = data[p * 4 + 2] = gri[p];
    data[p * 4 + 3] = 255;
  }
  return { data, width: genislik, height: yukseklik };
}

test('döndürme: 90+270 ve 180+180 görüntüyü değiştirmez; kutu özgün piksele doğru çevrilir', () => {
  const img = { data: Uint8Array.from({ length: 12 }, (_, i) => i), width: 4, height: 3 };
  const d90 = I.goruntuDondur(img, 90, 1);
  assert.deepEqual([d90.width, d90.height], [3, 4]);
  // Saat yönünde: özgün sol alt köşe (0, 2) sol üste gelir
  assert.equal(d90.data[0], 8);
  assert.deepEqual([...I.goruntuDondur(d90, 270, 1).data], [...img.data]);
  assert.deepEqual([...I.goruntuDondur(I.goruntuDondur(img, 180, 1), 180, 1).data], [...img.data]);
  assert.equal(I.goruntuDondur(img, 0, 1), img);
  // 4 kanallı (RGBA) dizide piksel bütün taşınır
  const r = I.goruntuDondur({ data: Uint8ClampedArray.from([1, 2, 3, 4, 5, 6, 7, 8]), width: 2, height: 1 }, 90);
  assert.deepEqual([r.width, r.height, ...r.data], [1, 2, 1, 2, 3, 4, 5, 6, 7, 8]);
  // Özgün (W=100, H=60) sayfadaki kutu döndürülüp geri çevrilince aynı yere düşer
  const W = 100;
  const H = 60;
  const ozgun = { x: 10, y: 5, genislik: 30, yukseklik: 8 };
  const ileri = {
    90: { x: H - (ozgun.y + ozgun.yukseklik), y: ozgun.x, genislik: ozgun.yukseklik, yukseklik: ozgun.genislik },
    180: { x: W - (ozgun.x + ozgun.genislik), y: H - (ozgun.y + ozgun.yukseklik), genislik: ozgun.genislik, yukseklik: ozgun.yukseklik },
    270: { x: ozgun.y, y: W - (ozgun.x + ozgun.genislik), genislik: ozgun.yukseklik, yukseklik: ozgun.genislik }
  };
  for (const d of [90, 180, 270]) assert.deepEqual(I.kutuGeriCevir(ileri[d], d, W, H), ozgun, `${d} derece`);
});

for (const derece of [90, 180, 270]) {
  test(`sunucu maskesi: ${derece} derece döndürülmüş fotoğrafta alıcı bulunur, düz maskeli sayfa gönderilir`, async () => {
    const png = M.griPngYaz(dondurulmus(derece));
    const { gorseller, turler } = await M.gorselleriMaskele([{ tur: 'image/png', veri: png }], { eczaneAdi: 'Deneme Eczanesi' });
    for (const t of ['tc', 'eposta', 'kisi_adi', 'kisi_adresi']) assert.ok(turler.includes(t), `${t} bulunmalı: ${turler}`);
    const cikti = M.pngCoz(gorseller[0].veri);
    assert.deepEqual([cikti.genislik, cikti.yukseklik], [DUZ.genislik, DUZ.yukseklik], 'gönderilen sayfa düz (yatay A4 değil)');
    const okuma = await sayfaOcr.oku(cikti);
    assert.equal(okuma.yon, 0, 'gönderilen sayfa yeniden döndürme gerektirmez');
    const okunan = okuma.kelimeler.map((k) => k.metin).join(' ');
    for (const gizli of [TC, 'AYSE', 'Lale', 'Gul Sok', 'example', '5550000']) assert.ok(!okunan.includes(gizli), `${gizli} görüntüde kalmamalı:\n${okunan}`);
    for (const kalir of [VKN, FATURA_NO, '12.11.2026', 'DENEME ECZANES', '8699546090110', '2.880,00']) {
      assert.ok(okunan.includes(kalir), `${kalir} okunmalı:\n${okunan}`);
    }
  });
}

test('sunucu maskesi: sayfa yazısız ise (her yönde) gönderilmez', async () => {
  const bos = M.griPngYaz({ genislik: 600, yukseklik: 400, gri: new Uint8Array(600 * 400).fill(240) });
  await assert.rejects(M.gorselleriMaskele([{ tur: 'image/png', veri: bos }]), (e) => e.neden === 'konum_yok');
});

test('tarayıcı yerel OCR işçisi: düz, yan ve ters fotoğrafta fatura no ve toplam okunur; kutular özgün fotoğrafa düşer', async () => {
  const motor = await sayfaOcr.yukle();
  const merkez = (s) => [s.x + s.genislik / 2, s.y + s.yukseklik / 2];
  const bul = (satirlar, parca) => satirlar.find((s) => s.metin.replace(/\s+/g, '').includes(parca));
  const duz = await I.okuMotor(motor, rgba(DUZ));
  assert.equal(duz.olcum.yon, 0);
  const duzNo = bul(duz.satirlar, FATURA_NO);
  assert.ok(duzNo, duz.satirlar.map((s) => s.metin).join('\n'));
  for (const derece of [90, 180, 270]) {
    const resim = dondurulmus(derece);
    const { satirlar, olcum } = await I.okuMotor(motor, rgba(resim));
    assert.equal(olcum.yon, (360 - derece) % 360, `${derece} derece döndürülmüş sayfa geri çevrilmeli`);
    const metin = satirlar.map((s) => s.metin).join('\n');
    const no = bul(satirlar, FATURA_NO);
    assert.ok(no, `${derece}: fatura no okunmalı:\n${metin}`);
    assert.ok(bul(satirlar, '2.880,00'), `${derece}: toplam okunmalı:\n${metin}`);
    // Fatura no satırının kutusu, düz okumadaki kutunun bu fotoğraftaki yerine düşer
    const beklenen = merkez(I.kutuGeriCevir({ x: duzNo.x, y: duzNo.y, genislik: duzNo.genislik, yukseklik: duzNo.yukseklik }, (360 - derece) % 360, resim.genislik, resim.yukseklik));
    const [x, y] = merkez(no);
    assert.ok(Math.hypot(x - beklenen[0], y - beklenen[1]) < 40, `${derece}: kutu ${[x, y]} beklenen ${beklenen}`);
  }
});
