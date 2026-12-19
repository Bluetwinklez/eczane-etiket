// Fotoğraflanmış e-faturada kişisel bilgi maskesi: iki sütunlu başlık (solda satıcı + alıcı bloğu, sağda Senaryo /
// İrsaliye Tarihi / Fatura No aynı yükseklikte). OCR iki sütunu tek satır okusa da yalnız alıcının kişisel bilgisi
// (TC, telefon, e-posta, kişi adı, açık adres) kapanır; satıcı VKN, fatura no, tarih, ETTN, tablo ve toplamlar kalır.
// Tüm ad, numara ve adresler uydurmadır; TC sağlaması tutan sahte numaradır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../server/faturaKisiselMaske');

const TC = '23456789138';
const VKN = '3456789012';
const FATURA_NO = 'ODP2026000004512';
const ETTN = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';

// Kelime kutuları: her harf 10 piksel, yükseklik 16
function kelimeler(metin, x, y) {
  let imlec = x;
  return metin.split(' ').map((k) => {
    const kutu = { metin: k, x: imlec, y, genislik: k.length * 10, yukseklik: 16 };
    imlec += k.length * 10 + 8;
    return kutu;
  });
}
// tesseract'ın fotoğrafta yaptığı gibi sol ve sağ sütunu (ve kâğıt dışı kırıntıyı) tek satırda birleştirir
function satir(y, ...parcalar) {
  const k = parcalar.flatMap(([metin, x]) => kelimeler(metin, x, y));
  const x = Math.min(...k.map((w) => w.x));
  const x1 = Math.max(...k.map((w) => w.x + w.genislik));
  return { metin: k.map((w) => w.metin).join(' '), x, y: y - 2, genislik: x1 - x, yukseklik: 20, bolge: 1, kelimeler: k };
}
const SAYFA_SATIRLARI = () => [
  satir(20, ['ORNEK ILAC DEPOSU TIC. A.S.', 40]),
  satir(44, ['Deneme Mah. Ornek Cad. No:12', 40]),
  satir(68, [`VKN: ${VKN}`, 40]),
  satir(92, ['DENEME ECZANESI', 40]),
  satir(116, ['AYSE ORNEK', 40]),
  satir(140, ['Lale Mah. Gul Sok. No:7 D:3', 40], ['Senaryo : TEMELFATURA', 700]),
  satir(164, ['ILCE / ISTANBUL', 40], ['İrsaliye Tarihi : 12.11.2026', 700]),
  satir(188, ['E-Mail/Tel:ayse@example.com / 5550000', 40], ['Fatura Kodu : SATIS', 700], ['|', 1180]),
  satir(212, [`VD/VKN:ILCE / ${TC}`, 40], [`Fatura No : ${FATURA_NO}`, 700]),
  satir(236, [`ETTN: ${ETTN}`, 40], ['İrsaliye No : IRS2026000123', 700]),
  satir(290, ['Sira Urun Adi Barkod Miktar Fiyat Tutar', 40]),
  satir(314, ['1 DENEME URUN 20 MG TABLET 8699546090110 10 60,00 600,00', 40]),
  satir(360, ['Odenecek Tutar: 2.880,00 TL', 700])
];

test('satır: VKN ve harfle başlayan fatura/irsaliye numarası telefon sayılmaz; etiketli telefon yine maskelenir', () => {
  assert.deepEqual(M.satirBulgulari(`VKN: ${VKN}`), []);
  assert.deepEqual(M.satirBulgulari(`Vergi No: ${VKN}`), []);
  assert.deepEqual(M.satirBulgulari(`Fatura No : ${FATURA_NO}`), []);
  assert.deepEqual(M.satirBulgulari('İrsaliye No : IRS2026000123'), []);
  assert.deepEqual(M.satirBulgulari(`ETTN: ${ETTN}`), []);
  assert.deepEqual([...new Set(M.satirBulgulari('Tel: 3456789012').map((b) => b.tur))], ['telefon']);
  assert.deepEqual([...new Set(M.satirBulgulari('aranacak 5321234567').map((b) => b.tur))], ['telefon']);
  // OCR kırıntısı ("Te el:") etiketin değerini erken kesmez: bozuk okunan e-posta yine kapanır
  const metin = 'E-Mail/Te el:ayseDexample.com / 5550000';
  const b = M.satirBulgulari(metin).find((x) => x.tur === 'eposta');
  assert.ok(b && metin.slice(b.bas, b.son).includes('ayseDexample.com'), JSON.stringify(b));
});

test('satır: sütunlara bölme sağ sütunu ve kırıntıyı ayırır, etiket ile değeri ayırmaz', () => {
  const bolunmus = M.sutunlaraBol(SAYFA_SATIRLARI());
  const metinler = bolunmus.map((s) => s.metin);
  for (const m of ['Lale Mah. Gul Sok. No:7 D:3', 'Senaryo : TEMELFATURA', 'E-Mail/Tel:ayse@example.com / 5550000', 'Fatura Kodu : SATIS', '|', `Fatura No : ${FATURA_NO}`]) {
    assert.ok(metinler.includes(m), `${m} ayrı satır olmalı:\n${metinler.join('\n')}`);
  }
  const no = bolunmus.find((s) => s.metin.startsWith('Fatura No'));
  assert.equal(no.x, 700, 'parça kutusu kendi kelimelerinden hesaplanır');
  // Sekmeyle hizalı etiket: "Tel :" ile değeri arasındaki geniş boşluk bölmez
  const [tel] = M.sutunlaraBol([satir(10, ['Tel :', 40], ['0532 123 45 67', 400])]);
  assert.equal(tel.metin, 'Tel : 0532 123 45 67');
  assert.equal(M.sutunlaraBol(SAYFA_SATIRLARI()).filter((s) => s.tablo).length, 1, 'tablo başlığı işaretlenir');
});

test('satır: alıcı bloğunda yalnız kişisel bilgi; satıcı ve sağ sütun korunur', () => {
  const satirlar = M.sutunlaraBol(SAYFA_SATIRLARI());
  const bulgular = M.satirlariTara(satirlar);
  const tur = (metin) => {
    const i = satirlar.findIndex((s) => s.metin === metin);
    assert.ok(i >= 0, metin);
    return [...new Set(bulgular[i].map((b) => b.tur))].join(',');
  };
  assert.equal(tur('AYSE ORNEK'), 'kisi_adi', 'eczane unvanı altındaki ad');
  assert.equal(tur('Lale Mah. Gul Sok. No:7 D:3'), 'kisi_adresi');
  assert.equal(tur('ILCE / ISTANBUL'), 'kisi_adresi');
  assert.match(tur('E-Mail/Tel:ayse@example.com / 5550000'), /eposta/);
  assert.equal(tur(`VD/VKN:ILCE / ${TC}`), 'tc');
  for (const kalir of ['ORNEK ILAC DEPOSU TIC. A.S.', 'Deneme Mah. Ornek Cad. No:12', `VKN: ${VKN}`, 'DENEME ECZANESI', `ETTN: ${ETTN}`,
    'Senaryo : TEMELFATURA', 'İrsaliye Tarihi : 12.11.2026', 'Fatura Kodu : SATIS', `Fatura No : ${FATURA_NO}`, 'İrsaliye No : IRS2026000123', '|',
    '1 DENEME URUN 20 MG TABLET 8699546090110 10 60,00 600,00', 'Odenecek Tutar: 2.880,00 TL']) {
    assert.equal(tur(kalir), '', `${kalir} korunmalı`);
  }
  // Satır aralığı geniş olsa da (fotoğraf) blok kopmadan ad yine bulunur; firma VKN satırı bloğu keser
  const genis = M.sutunlaraBol(SAYFA_SATIRLARI().map((s, i) => ({ ...s, y: s.y + i * 10, kelimeler: s.kelimeler.map((k) => ({ ...k, y: k.y + i * 10 })) })));
  const b2 = M.satirlariTara(genis);
  assert.ok(b2[genis.findIndex((s) => s.metin === 'AYSE ORNEK')].some((b) => b.tur === 'kisi_adi'));
  assert.deepEqual(b2[genis.findIndex((s) => s.metin === `VKN: ${VKN}`)], []);
});

test('kutu: karartma yalnız alıcının kişisel kelimelerine düşer, sağ sütuna ve kâğıt dışına düşmez', async () => {
  const satirlar = SAYFA_SATIRLARI();
  const genislik = 1240;
  const yukseklik = 400;
  const gri = new Uint8Array(genislik * yukseklik).fill(255);
  for (const s of satirlar) for (const k of s.kelimeler) for (let y = k.y; y < k.y + k.yukseklik; y++) gri.fill(60, y * genislik + k.x, y * genislik + k.x + k.genislik);
  const png = M.griPngYaz({ genislik, yukseklik, gri });
  const { gorseller, turler } = await M.gorselleriMaskele([{ tur: 'image/png', veri: png }], { ocr: async () => ({ png, satirlar }) });
  assert.deepEqual(turler, ['tc', 'telefon', 'eposta', 'kisi_adi', 'kisi_adresi']);
  const cikti = M.pngCoz(gorseller[0].veri);
  const piksel = (k) => cikti.gri[(k.y + 8) * cikti.genislik + k.x + Math.floor(k.genislik / 2)];
  const kelime = (metin) => satirlar.flatMap((s) => s.kelimeler).find((k) => k.metin === metin);
  for (const gizli of ['Lale', 'Gul', 'ISTANBUL', 'E-Mail/Tel:ayse@example.com', '5550000', TC]) assert.equal(piksel(kelime(gizli)), 0, `${gizli} karartılmalı`);
  // Kişi adı beyazla silinir, yerine eczane adı yazılır: özgün yazı (60) kalmaz, yalnız beyaz zemin ve siyah yazı vardır
  for (const ad of ['AYSE', 'ORNEK']) {
    const k = satirlar[4].kelimeler.find((w) => w.metin === ad);
    const degerler = new Set();
    for (let y = k.y; y < k.y + k.yukseklik; y++) for (let x = k.x; x < k.x + k.genislik; x++) degerler.add(cikti.gri[y * cikti.genislik + x]);
    assert.ok(!degerler.has(60) && degerler.has(255), `${ad} silinmeli: ${[...degerler]}`);
  }
  for (const kalir of [VKN, 'ECZANESI', 'DEPOSU', 'Senaryo', 'TEMELFATURA', 'Tarihi', '12.11.2026', 'Fatura', FATURA_NO, 'IRS2026000123', ETTN, '|', '8699546090110', '2.880,00']) {
    assert.equal(piksel(kelime(kalir)), 60, `${kalir} korunmalı`);
  }
  // Sağ sütunda (x >= 690) hiçbir piksel karartılmadı
  for (let y = 0; y < yukseklik; y++) for (let x = 690; x < genislik; x++) assert.notEqual(cikti.gri[y * genislik + x], 0, `(${x},${y}) karartılmamalı`);
});

test('gerçek yerel OCR (PP-OCRv5): eğik çekilmiş iki sütunlu sentetik fatura fotoğrafı', async () => {
  const veri = fs.readFileSync(path.join(__dirname, 'ornekler', 'fatura-maske-iki-sutun.png'));
  const { gorseller } = await M.gorselleriMaskele([{ tur: 'image/png', veri }], { eczaneAdi: 'Deneme Eczanesi' });
  const { kelimeler } = await require('../server/faturaSayfaOcr').oku(M.pngCoz(gorseller[0].veri));
  const okunan = kelimeler.map((k) => k.metin).join(' ');
  for (const gizli of [TC, 'AYSE', 'Lale', 'Gul Sok', 'example', '5550000']) assert.ok(!okunan.includes(gizli), `${gizli} görüntüde kalmamalı:\n${okunan}`);
  // Eczacı adının yerine eczane adı yazıldı (DENEME ECZANESI iki kez: unvan ve ad satırı)
  assert.equal(okunan.toLocaleUpperCase('tr-TR').split('DENEME ECZANES').length - 1, 2, okunan);
  for (const kalir of [VKN, FATURA_NO, '12.11.2026', 'IRS2026000123', 'DENEME ECZANES', '8699546090110', '2.880,00', 'TEMELFATURA', '4a7b-8c9d']) {
    assert.ok(okunan.includes(kalir), `${kalir} okunmalı:\n${okunan}`);
  }
});

test('e-arşiv belge numarası ve etiketli belge numaraları maskelenmez; gerçek TC ve telefon yine maskelenir', () => {
  for (const t of ['E-Arşiv No : T5K2026000488983', 'Fatura No: T5K2026000488983', 'T5K2O26000488983', 'TSK2026000488983', 'Kayıt No: 5K-6488983', 'İrsaliye No: IRS2026000123']) {
    assert.equal(M.metniMaskele(t).metin, t, t);
  }
  assert.ok(M.metniMaskele(`TC: ${TC}`).turler.includes('tc'));
  assert.ok(M.satirBulgulari('Tel: 0532 123 45 67').some((b) => b.tur === 'telefon'));
  // Alıcı bloğunun yanındaki sütunda e-arşiv no okunur kalır
  const satirlar = SAYFA_SATIRLARI();
  satirlar.splice(7, 0, satir(176, ['E-Posta: ayse@example.com', 40], ['E-Arşiv No : T5K2026000488983', 700]));
  const sonuc = M.satirlariTara(satirlar.map((s) => ({ ...s })));
  const i = satirlar.findIndex((s) => s.metin.includes('E-Arşiv No'));
  assert.ok(!sonuc[i].some((b) => b.bas <= satirlar[i].metin.indexOf('T5K') && b.son >= satirlar[i].metin.length), 'belge no kapanmamalı');
});
