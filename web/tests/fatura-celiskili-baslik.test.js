// Telefon fotoğrafında sessiz okuma hataları: çelişen iki vade, alıcı eczanenin numarasının satıcıya yazılması,
// ürün adına yapışan sıra numarası. Bütün numaralar uydurmadır; sağlamaları burada hesaplanır.
const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.ECZANEM_DB_PATH = ':memory:';
const { metindenFaturaCoz, alanKaynaklari } = require('../server/faturaMetinCoz');

const vknYap = (dokuz) => {
  const toplam = [...dokuz].reduce((t, h, i) => {
    const x = (Number(h) + 9 - i) % 10;
    return t + (x === 9 ? 9 : (x * 2 ** (9 - i)) % 9);
  }, 0);
  return dokuz + ((10 - (toplam % 10)) % 10);
};
const tcYap = (dokuz) => {
  const d = [...dokuz].map(Number);
  const on = ((d[0] + d[2] + d[4] + d[6] + d[8]) * 7 - (d[1] + d[3] + d[5] + d[7]) + 100) % 10;
  return dokuz + on + ((d.reduce((t, n) => t + n, 0) + on) % 10);
};
const SATICI = vknYap('482715936');
const BASKA = vknYap('730164829');
const ALICI_TC = tcYap('234567891');
const bozuk = (vkn) => vkn.slice(0, 9) + ((Number(vkn[9]) + 1) % 10);
const aralikli = (v) => `${v.slice(0, 3)} ${v.slice(3, 6)} ${v.slice(6)}`;
const vkn = (satirlar, secenek = {}) => metindenFaturaCoz(satirlar.join('\n'), null, { haricVknler: [], ...secenek }).baslik.tedarikci_vkn;

const vadeli = ({ satirlar = ['Vade = 10.08.2026 | 1.234,56'], ortalama = '16.08.2026', once = false } = {}) => {
  const ort = ortalama ? [`Ortalama Vade ${ortalama}`] : [];
  return ['SENTETIK ECZA DEPOSU A.S.', 'Fatura No: DNM2026000000501', 'Fatura Tarihi: 10.05.2026', ...(once ? ort : []),
    'Mal Hizmet Toplam Tutari 1.122,33', 'Hesaplanan KDV (%10) 112,23', 'Odenecek Tutar 1.234,56', ...satirlar, ...(once ? [] : ort)].join('\n');
};
const vadeUyarisi = (r) => r.kaynak.uyarilar.filter((u) => /vade/i.test(u));

test('tek vade satırı tutarıyla belge toplamına eşitse o tarih alınır; Ortalama Vade farklıysa iki tarihi yazan uyarı çıkar', () => {
  for (const once of [false, true]) {
    const r = metindenFaturaCoz(vadeli({ once }));
    assert.equal(r.baslik.toplam, 1234.56);
    assert.equal(r.baslik.vade_tarihi, '2026-08-10', `ortalama önce: ${once}`);
    assert.equal(vadeUyarisi(r).length, 1);
    assert.match(vadeUyarisi(r)[0], /10\.08\.2026.*16\.08\.2026/);
    const satir = alanKaynaklari(r, { yol: 'ocr' }).satirlar.find((s) => s.alan === 'vade_tarihi');
    assert.match(JSON.stringify(satir), /16\.08\.2026/);
  }
});

test('tek vade satırının tutarı toplamı tutmuyorsa ya da okunmuyorsa tarih seçimi değişmez ama iki tarih yine bildirilir', () => {
  for (const satir of ['Vade = 10.08.2026 | 600,00', 'Vade = 10.08.2026']) {
    const uyari = vadeUyarisi(metindenFaturaCoz(vadeli({ satirlar: [satir] })));
    assert.equal(uyari.length, 1, satir);
    assert.match(uyari[0], /10\.08\.2026.*16\.08\.2026/);
  }
});

test('depo fişinde (PSF/DSF tablosu) çelişen vade de uyarılır', () => {
  const r = metindenFaturaCoz(['SENTETIK ECZA DEPOSU A.S.', 'Fatura No: DNM2026000000502', 'Fatura Tarihi: 10.05.2026', 'PSF Miktar Ecz. Kârı DSF İskonto KDV Tutar',
    '1 DENEME KOMPRES SETİ', '125,00 3 25,00 100,00 30,00 %10 270,00', 'Vade = 10.08.2026 | 297,00', 'Toplam 270,00', 'Kdv 27,00', 'Genel 297,00', 'Ortalama Vade 16.08.2026'].join('\n'));
  assert.equal(r.baslik.vade_tarihi, '2026-08-10');
  assert.equal(vadeUyarisi(r).length, 1);
});

test('taksitli belgede, aynı tarihte ve tek kaynakta yanlış vade uyarısı çıkmaz', () => {
  const taksitli = metindenFaturaCoz(vadeli({ satirlar: ['Vade = 10.08.2026 | 600,00', 'Vade = 22.08.2026 | 634,56'] }));
  assert.deepEqual(vadeUyarisi(taksitli), []);
  // İkinci taksidin tarihi okunamasa da belge taksitlidir
  assert.deepEqual(vadeUyarisi(metindenFaturaCoz(vadeli({ satirlar: ['Vade = 10.08.2026 | 600,00', 'Vade = 2?.08.2026 | 634,56'] }))), []);
  for (const m of [vadeli({ ortalama: '10.08.2026' }), vadeli({ ortalama: null })]) {
    const r = metindenFaturaCoz(m);
    assert.equal(r.baslik.vade_tarihi, '2026-08-10');
    assert.deepEqual(vadeUyarisi(r), []);
  }
  assert.equal(metindenFaturaCoz(vadeli({ satirlar: [] })).baslik.vade_tarihi, '2026-08-16');
});

const ALICI = ['DENEME ECZANESI', 'ECZ. AD SOYAD', 'ORNEK MAH. KURGU SOK. NO 5', `SEMT- TCKN: ${ALICI_TC}`, 'Fatura No: DNM2026000000503'];

test('alıcı eczanenin numarası satıcıya yazılmaz; "V.D." ardındaki aralıklı numara ve Mersis okunur', () => {
  const vd = `Örnekköy V.D. ${aralikli(SATICI)}`;
  const mersis = `Mersis: 0${SATICI}00001`;
  assert.equal(vkn(['SENTETIK ECZA DEPOSU A.S.', vd, mersis, ...ALICI]), SATICI);
  assert.equal(vkn(['SENTETIK ECZA DEPOSU A.S.', vd, ...ALICI]), SATICI);
  assert.equal(vkn(['SENTETIK ECZA DEPOSU A.S.', mersis, ...ALICI]), SATICI);
  // İki sütun tek satırda birleşince de
  assert.equal(vkn([`SENTETIK ECZA DEPOSU A.S. ${ALICI[0]}`, `${vd} ${ALICI[1]}`, `Kurgu Cad. No 1 ${ALICI[2]}`, `${mersis} ${ALICI[3]}`]), SATICI);
  // Satıcı bilgisi hiç okunamadıysa alan boş kalır
  assert.equal(vkn(['SENTETIK ECZA DEPOSU A.S.', ...ALICI]), null);
  assert.equal(vkn(['SENTETIK ECZA DEPOSU A.S.', ...ALICI.slice(0, 3), `VKN: ${BASKA}`]), null);
});

test('sağlaması tutmayan ya da birbiriyle çelişen numara satıcıya yazılmaz', () => {
  const ust = 'SENTETIK ECZA DEPOSU A.S.';
  assert.equal(vkn([ust, `Örnekköy V.D. ${aralikli(bozuk(SATICI))}`, ...ALICI]), null);
  assert.equal(vkn([ust, `Mersis: 0${bozuk(SATICI)}00001`, ...ALICI]), null);
  assert.equal(vkn([ust, `Örnekköy V.D. ${aralikli(bozuk(SATICI))}`, `Mersis: 0${SATICI}00001`, ...ALICI]), SATICI, 'bozuk V.D. yerine sağlaması tutan Mersis');
  assert.equal(vkn([ust, `Örnekköy V.D. ${aralikli(BASKA)}`, `Mersis: 0${SATICI}00001`, ...ALICI]), null, 'ikisi de geçerli ama farklı');
});

test('bozuk "Ver No" etiketi yalnız sağlama ve Mersis doğrularsa kabul edilir', () => {
  const ust = 'SENTETIK ECZA DEPOSU A.S.';
  assert.equal(vkn([ust, `Ver No ${SATICI}`, `Mersis: 0${SATICI}00001`, ...ALICI]), SATICI);
  assert.equal(vkn([ust, `Ver No ${SATICI}`, ...ALICI]), null);
  assert.equal(vkn([ust, `Ver No ${BASKA}`, `Mersis: 0${SATICI}00001`, ...ALICI]), null);
});

test('şahıs satıcının kendi bölümündeki TCKN ve etiketli VKN eskisi gibi okunur; eczanenin kendi numarası V.D. ile de alınmaz', () => {
  assert.equal(vkn(['KURGU KISI MEDIKAL', `TCKN: ${ALICI_TC}`, 'Fatura No: DNM2026000000504', 'DENEME ECZANESI']), ALICI_TC);
  assert.equal(vkn(['SENTETIK ECZ. DEP. A.S.', `VKN: ${SATICI}`, ...ALICI]), SATICI, '"ECZ. DEP." satıcı unvanıdır');
  assert.equal(vkn([`Örnekköy V.D. ${aralikli(SATICI)}`, 'Fatura No: DNM2026000000505'], { haricVknler: [SATICI] }), null);
});

const urunler = (adlar, baslik = 'Sıra Ürün Adı Miktar Birim Fiyat KDV Tutar') => metindenFaturaCoz(['SENTETIK ECZA DEPOSU A.S.', 'Fatura No: DNM2026000000506', 'Fatura Tarihi: 10.05.2026', baslik,
  ...adlar.map((a) => `${a} 2 10,00 %10 20,00`), `Ara Toplam ${adlar.length * 20},00`].join('\n')).kalemler.map((k) => k.urun_adi);

test('ürün adına yapışan bozuk sıra numarası yalnız öbür satırlar sırayı kanıtlarsa atılır', () => {
  assert.deepEqual(urunler(['F1 ORNEKOL 360 MG', '2 DENEMOL 20 MG', '3 KURGUFEN 5 MG']), ['ORNEKOL 360 MG', 'DENEMOL 20 MG', 'KURGUFEN 5 MG']);
  // Sıra kanıtı yoksa, sayı sırayı tutmuyorsa ya da harf adın parçası olabilirse dokunulmaz
  assert.equal(urunler(['F1 ORNEKOL 360 MG', 'DENEMOL 20 MG', 'KURGUFEN 5 MG'], 'Ürün Adı Miktar Birim Fiyat KDV Tutar')[0], 'F1 ORNEKOL 360 MG');
  assert.equal(urunler(['F4 ORNEKOL 360 MG', '2 DENEMOL 20 MG', '3 KURGUFEN 5 MG'])[0], 'F4 ORNEKOL 360 MG');
  assert.equal(urunler(['B1 VITAMINI 100 MG', '2 DENEMOL 20 MG', '3 KURGUFEN 5 MG'])[0], 'B1 VITAMINI 100 MG');
});

const mfFatura = (baslik, satirlar) => metindenFaturaCoz(['SENTETIK ECZA DEPOSU A.S.', 'Fatura No: DNM2026000000507', 'Fatura Tarihi: 10.05.2026', baslik, ...satirlar,
  'Mal Hizmet Toplam Tutari 452,50', 'Hesaplanan KDV (%10) 45,25', 'Odenecek Tutar 497,75'].join('\n')).kalemler
  .map((k) => [k.urun_adi, k.miktar, k.mf, k.birim_fiyat, k.tutar]);

test('tamamı mal fazlası olan satır düşmez; adet MF olur, sıfır ürün adına yapışmaz', () => {
  const dolu = '1 ORNEKOL 500 MG 20 TABLET 10 2 KUTU 45,25 %0 %10 45,25 452,50';
  const bedelsiz = '2 KURGUFEN 600 MG 20 TABLET 0 5 KUTU 78,50 %0 %10 0,00 0,00';
  const beklenen = [['ORNEKOL 500 MG 20 TABLET', 10, 2, 45.25, 452.5], ['KURGUFEN 600 MG 20 TABLET', 0, 5, 78.5, 0]];
  const baslik = 'Sıra Ürün Adı Miktar MF Birim Birim Fiyat İsk. % KDV % KDV Tutarı Tutar';
  assert.deepEqual(mfFatura(baslik, [dolu, bedelsiz]), beklenen);
  assert.deepEqual(mfFatura(baslik.replace('Birim Birim', 'Birim'), [dolu, bedelsiz].map((s) => s.replace(' KUTU', ''))), beklenen);
});

test('binlik noktalı adet yalnız fiyat ve tutar kanıtlarsa okunur', () => {
  const satirlar = (tutar) => metindenFaturaCoz(['SENTETIK ECZA DEPOSU A.S.', 'Fatura No: DNM2026000000508', 'Fatura Tarihi: 10.05.2026', 'Ürün Adı Miktar Birim Fiyat KDV Tutar',
    `ORNEKOL 500 MG 20 TABLET 1.000 45,25 %10 ${tutar}`, `Mal Hizmet Toplam Tutari ${tutar}`].join('\n')).kalemler[0].miktar;
  assert.equal(satirlar('45.250,00'), 1000);
  assert.equal(satirlar('45.260,00'), null);
});

test('MF sütunlu satırda binlik adet okunur; doğrulanamazsa 1 yazılmaz, boş kalır ve uyarılır', () => {
  const oku = (satir) => metindenFaturaCoz(['SENTETIK ECZA DEPOSU A.S.', 'Fatura No: DNM2026000000509', 'Fatura Tarihi: 10.05.2026',
    'Sıra Barkod Ürün Adı Miktar MF Birim Birim Fiyat İsk. % KDV % KDV Tutarı Tutar', satir, 'Mal Hizmet Toplam Tutari 165.792,00'].join('\n'));
  const ilk = oku('1 8699000001180 KURGUFEN 600 MG 20 TABLET 2.400 100 KUTU 78,50 %12 %10 16.579,20 165.792,00').kalemler[0];
  assert.deepEqual([ilk.urun_adi, ilk.miktar, ilk.mf, ilk.birim_fiyat, ilk.tutar], ['KURGUFEN 600 MG 20 TABLET', 2400, 100, 78.5, 165792]);
  const kuskulu = oku('1 8699000001180 KURGUFEN 600 MG 20 TABLET 2.400 0 KUTU 78,50 %0 %10 16.579,20 165.792,00');
  assert.equal(kuskulu.kalemler[0].miktar, null);
  assert.ok(kuskulu.kaynak.uyarilar.some((u) => /miktar/.test(u)));
});

test('miktar sıfırı "o" okunan bedelsiz satır da mal fazlası olur', () => {
  assert.deepEqual(mfFatura('Sıra Ürün Adı Miktar MF Birim Birim Fiyat İsk. % KDV % KDV Tutarı Tutar', [
    '1 ORNEKOL 500 MG 20 TABLET 10 2 KUTU 45,25 %0 %10 45,25 452,50', '2 KURGUFEN 600 MG 20 TABLET o 5 KUTU 78,50 %0 %10 0.00 0.00'])[1],
  ['KURGUFEN 600 MG 20 TABLET', 0, 5, 78.5, 0]);
});

test('üstü kesik belgede kalem satırı satıcı adı olmaz', () => {
  const r = metindenFaturaCoz(['Vade Tarihi: 12.02.2027', 'DENEME ECZANESI', 'Sıra Barkod Ürün Adı Miktar MF Birim Birim Fiyat İsk. % KDV % KDV Tutarı Tutar',
    '1 8699000001043 BENZERIN C VITAMINI 20 EFERVESAN 24 0 KUTU 65,75 %10 %1 14,20 1.420,20', 'Mal Hizmet Toplam Tutari 1.420,20'].join('\n'));
  assert.equal(r.baslik.tedarikci_ad, null);
  assert.equal(r.kalemler.length, 1);
});

test('firma unvanıyla aynı satırda okunan "İADE FATURASI" belgeyi iade yapar, satıcı adına karışmaz', () => {
  const oku = (ilk) => metindenFaturaCoz([ilk, 'Fatura No: DNM2026000000510', 'Fatura Tarihi: 10.05.2026', 'Ürün Adı Miktar Birim Fiyat KDV Tutar',
    'ORNEKOL 500 MG 20 TABLET 3 45,25 %10 135,75', 'Mal Hizmet Toplam Tutari 135,75'].join('\n')).baslik;
  for (const baslik of ['IADE FATURASI', 'İADE FATURASI', 'e-Fatura İade Faturası']) {
    const b = oku(`SENTETIK ECZA DEPOSU A.S. ${baslik}`);
    assert.equal(b.belge_tipi, 'iade', baslik);
    assert.equal(b.tedarikci_ad, 'SENTETIK ECZA DEPOSU A.S.', baslik);
  }
  assert.equal(oku('SENTETIK ECZA DEPOSU A.S. e-FATURA').belge_tipi, 'alis');
  assert.equal(oku('SENTETIK ECZA DEPOSU A.S. İADE KABUL SÜRESİ 7 GÜNDÜR').belge_tipi, 'alis');
});

test('barkoddan önceki yanlış okunmuş sıra numarası ürün adına girmez', () => {
  const satir = (no, barkod, ad) => `${no} ${barkod} ${ad} 2 KUTU 10,00 %10 20,00`;
  const adlar = metindenFaturaCoz(['SENTETIK ECZA DEPOSU A.S.', 'Fatura No: DNM2026000000511', 'Fatura Tarihi: 10.05.2026', 'Sıra Barkod Ürün Adı Miktar Birim Birim Fiyat KDV % Tutar',
    satir(1, '8699000001012', 'ORNEKOL 20 MG'), satir(7, '8699000001029', 'DENEMOL 5 MG'), satir(3, '8699000001036', 'KURGUFEN 10 MG'), 'Ara Toplam 60,00'].join('\n')).kalemler.map((k) => k.urun_adi);
  assert.deepEqual(adlar, ['ORNEKOL 20 MG', 'DENEMOL 5 MG', 'KURGUFEN 10 MG']);
});

test('KDV oran satırında matrah yazmasa da yanlış okunan KDV genel toplamla karşılaştırılıp işaretlenir', () => {
  const { tutarsizAlanlar } = require('../server/faturaOku');
  const baslik = (kdv) => ({ kdv_haric: 4961.9, kdv, toplam: 5458.09, kdv_dilimleri: [{ oran: 10, matrah: null, kdv }] });
  assert.deepEqual(tutarsizAlanlar({ baslik: baslik(496.19) }), []);
  assert.deepEqual(tutarsizAlanlar({ baslik: baslik(496.1) }).map((t) => t.alan), ['toplam']);
});

test('kenar lekesi ürün adının yerine geçmez, hanesi eksik barkod kaydedilmez', () => {
  const coz = (satir) => metindenFaturaCoz(['SENTETIK ECZA DEPOSU A.S.', 'Fatura No: DNM2026000000512', 'Fatura Tarihi: 10.05.2026',
    'Sıra Barkod Ürün Adı Miktar MF Birim Birim Fiyat İsk. % KDV % Tutar',
    '1 8699000001012 DENEVIT 500 MG 20 TABLET 10 0 KUTU 45,25 %0 %10 452,50', satir].join('\n')).kalemler[1];
  const leke = coz('3 RUE 8699000001036 MODELIX KREM 30 G 12 0 KUTU 86,50 %5 %20 986,10');
  assert.deepEqual([leke.urun_adi, leke.barkod, leke.miktar], ['MODELIX KREM 30 G', '8699000001036', 12]);
  const eksik = coz('3 RUE 699000001036 MODELIX KREM 30 G 12 0 KUTU 86,50 %5 %20 986,10');
  assert.equal(eksik.urun_adi, 'MODELIX KREM 30 G');
  assert.deepEqual([eksik.barkod, eksik.miktar, eksik.tutar], [null, 12, 986.1]);
});
