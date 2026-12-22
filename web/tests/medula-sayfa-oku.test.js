// Medula sayfa ayrıştırıcı: sentetik yerleşimler. Gerçek Medula sayfası değildir; başlıklar oda kılavuzlarında geçen adlardır.
const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../server/medulaSayfaOku');

const gruplar = [['A', 'A grubu'], ['B', 'B grubu'], ['C', 'C grubu'], ['yurtdisi', 'Yurtdışı SSK'], ['tibbi', 'Tıbbi malzeme'], ['kan', 'Kan ürünü'], ['diger', 'Diğer']].map(([kod, ad]) => ({ kod, ad }));
const oku = (ham, ek) => O.sayfaOku(ham, { gruplar, ...ek });
const tablo = (satirlar, baslik = '', alanlar = []) => ({ baslik, alanlar, tablolar: [{ satirlar }] });
const deger = (s, alan) => s.alanlar[alan]?.deger ?? null;
const FATURA = [
  ['Dönem', 'Grup', 'Döküm No', 'Reçete Sayısı', 'Brüt Tutar', 'Ödenecek Tutar', 'Kesinti Tutarı', 'Ödenen Tutar'],
  ['2026/10', 'A Grubu', 'DK-1', '1.250', '120.000,00', '100.000,10', '1.000,05', '99.000,05'],
  ['2026/10', 'B', 'DK-2', '300', '30.000,00', '25.000,00', '0,00', '25.000,00'],
  ['TOPLAM', '', '', '1.550', '150.000,00', '125.000,10', '1.000,05', '124.000,05']
];

test('sayı, dönem ve grup biçimleri; belirsiz metin null', () => {
  const t = { '1.234,56': 123456, '-1.234,5': -123450, '(10,00)': -1000, '10,00-': -1000, '1.234': 123400, '1234.56': 123456, '1,234.56': 123456, '0,00': 0, '₺ 5': 500, '−3,10 TL': -310 };
  for (const [k, v] of Object.entries(t)) assert.equal(O.tutarCoz(k), v, k);
  for (const k of ['', '1.23.4', '12,345', 'abc', '1,2,3', '--5', '(-5)', '5 adet', '1e5', '99999999999999']) assert.equal(O.tutarCoz(k), null, k);
  for (const k of ['2026/10', '10/2026', '2026-10', 'Ekim 2026', '202610', '2026 EKİM']) assert.equal(O.donemCoz(k), '2026-10', k);
  for (const k of ['13/2026', '2026', 'Ekim', '10', '01.10.2026']) assert.equal(O.donemCoz(k), null, k);
  assert.deepEqual(['A', 'a grubu', 'B Grubu Faturası', 'YURTDIŞI SSK', 'Yurt Dışı', 'TIBBİ MALZEME', 'Kan Ürünleri', 'Z'].map((g) => O.grupCoz(g, gruplar)), ['A', 'A', 'B', 'yurtdisi', 'yurtdisi', 'tibbi', 'kan', null]);
});

test('fatura listesi: değerler kaynak başlığıyla gelir, toplamlar tutar', () => {
  const r = oku(tablo(FATURA, 'Eski Fatura Sorgu'));
  assert.equal(r.tur, 'fatura');
  assert.equal(r.satirlar.length, 2);
  assert.deepEqual(r.satirlar[0].alanlar.odenecek, { deger: 10000010, ham: '100.000,10', etiket: 'Ödenecek Tutar' });
  assert.deepEqual([deger(r.satirlar[0], 'recete_sayisi'), deger(r.satirlar[0], 'donem'), deger(r.satirlar[1], 'grup')], [1250, '2026-10', 'B']);
  assert.ok(r.kontroller.length === 4 && r.kontroller.every((k) => k.tutuyor));
  assert.ok(r.satirlar.every((s) => !s.sorunlar.length && !s.farklar.length));
});

test('sütun sırası değişse ve fazladan sütun gelse de aynı sonuç; imza yerleşime göre değişir', () => {
  const sira = [7, 2, 5, 0, 3, 1, 6, 4];
  const karisik = FATURA.map((s, i) => [...sira.map((k) => s[k]), i === 0 ? 'Birim Kodu' : 'X9', i === 0 ? 'Fatura Tutarı' : '1,00']);
  const r = oku(tablo(karisik));
  const ilk = oku(tablo(FATURA));
  assert.deepEqual(r.satirlar.map((s) => deger(s, 'odenen')), ilk.satirlar.map((s) => deger(s, 'odenen')));
  assert.notEqual(r.imza, ilk.imza);
  assert.deepEqual(r.sutunlar.filter((c) => !c.alan).map((c) => c.baslik), ['Birim Kodu', 'Fatura Tutarı'], 'iki anlama gelen başlık tahmin edilmez');
});

test('tanınmayan sütun elle eşlenir; aynı alan iki sütuna verilmez; geçersiz eşleme yok sayılır', () => {
  const s = [['Dönem', 'Grup', 'Fatura Tutarı', 'Net'], ['10/2026', 'C', '500,00', '450,00']];
  assert.ok(oku(tablo(s), { tur: 'fatura' }).satirlar[0].sorunlar.some((x) => /Ödenecek bulunamadı/.test(x)));
  const r = oku(tablo(s), { tur: 'fatura', esleme: { net: 'odenecek', 'fatura tutari': 'brut' } });
  assert.deepEqual([deger(r.satirlar[0], 'odenecek'), deger(r.satirlar[0], 'brut')], [45000, 50000]);
  const cift = oku(tablo(s), { tur: 'fatura', esleme: { net: 'odenecek', 'fatura tutari': 'odenecek' } });
  assert.equal(cift.sutunlar.filter((c) => c.alan === 'odenecek').length, 1);
  assert.ok(cift.sutunlar.some((c) => c.sorun));
  assert.equal(oku(tablo(s), { tur: 'fatura', esleme: { net: '__proto__' } }).sutunlar[3].alan, null);
});

test('yanlış toplam ve satır içi tutmazlık gösterilir, düzeltilmez', () => {
  const s = structuredClone(FATURA);
  s[1][7] = '98.000,00';
  const r = oku(tablo(s));
  assert.equal(r.kontroller.find((k) => k.etiket === 'Ödenen Tutar').tutuyor, false);
  assert.deepEqual(r.satirlar[0].farklar[0], { ad: 'Ödenecek − kesinti = ödenen', beklenen: 9900005, yazan: 9800000 });
  assert.equal(deger(r.satirlar[0], 'odenen'), 9800000);
  s[1][5] = '1OO,00';
  assert.ok(oku(tablo(s)).satirlar[0].sorunlar.some((x) => /Ödenecek okunamadı/.test(x)));
});

test('ek fatura: etiketli alanlardan, eksi tutarla; ödenecek hesaplanıp uydurulmaz', () => {
  const r = oku({ baslik: 'Ek Fatura', alanlar: [{ etiket: 'Dönem', deger: '09/2026' }, { etiket: 'Grup', deger: 'A' }, { etiket: 'ECZANE İNDİRİM TUTARI', deger: '-1.234,56' }, { etiket: 'ECZANE HİZMET BEDELİ', deger: '200,00' }], tablolar: [] });
  assert.equal(r.tur, 'ek');
  assert.deepEqual([deger(r.satirlar[0], 'indirim'), deger(r.satirlar[0], 'hizmet'), deger(r.satirlar[0], 'odenecek')], [-123456, 20000, null]);
  assert.deepEqual(r.satirlar[0].sorunlar, []);
  const t = oku(tablo([['Dönem', 'Grup', 'ECZANE HİZMET BEDELİ', 'ECZANE İNDİRİM TUTARI'], ['2026/09', 'B', '-5,00', '7,00']], 'EK FATURA'));
  assert.deepEqual([t.tur, deger(t.satirlar[0], 'hizmet')], ['ek', -500]);
});

test('kesinti listesi iki aya yayılır; sayfa üstündeki döküm no satırlara geçer', () => {
  const r = oku(tablo([['Kesinti Türü', 'Açıklama', 'Kesinti Tutarı', 'Kesinti Tarihi'], ['İcra', 'Dosya', '100,00', '05.10.2026'], ['Avans Artığı', '', '20,50', '04.11.2026'], ['Reçete', 'Rapor yok', '3,00', '04.11.2026'], ['Toplam', '', '123,50', '']],
    'Muhasebe Kesinti Sorgula', [{ etiket: 'Döküm No', deger: 'DK-1' }]));
  assert.equal(r.tur, 'kesinti');
  assert.deepEqual(r.satirlar.map((s) => [deger(s, 'kesinti_turu'), deger(s, 'tutar'), deger(s, 'tarih'), deger(s, 'dokum_no')]), [['icra', 10000, '2026-10-05', 'DK-1'], ['avans', 2050, '2026-11-04', 'DK-1'], ['recete', 300, '2026-11-04', 'DK-1']]);
  assert.equal(r.kontroller[0].tutuyor, true);
});

test('emekli katılım ve reçete listesi tanınır; tanınmayan sayfa tür sorar', () => {
  const e = oku({ alanlar: [{ etiket: 'Dönem', deger: 'Ekim 2026' }, { etiket: 'Yatırılması Gereken Katılım Payı Tutarı', deger: '900,00' }, { etiket: 'Yatırılan Katılım Payı Tutarı', deger: '850,00' }], tablolar: [] });
  assert.deepEqual([e.tur, deger(e.satirlar[0], 'gereken'), deger(e.satirlar[0], 'yatirilan')], ['emekli', 90000, 85000]);
  const d = oku(tablo([['Reçete No', 'Hasta Adı Soyadı', 'Reçete Tutarı'], ['SNT01', 'AYŞE ÖRNEK', '10,00']], '', [{ etiket: 'Döküm No', deger: 'DK-9' }]));
  assert.equal(d.tur, 'detay');
  assert.doesNotMatch(JSON.stringify(d), /AYŞE|Hasta Adı/);
  const y = oku(tablo([['Bir', 'İki'], ['x', 'y']]));
  assert.equal(y.tur, null);
  assert.match(y.uyarilar[0], /türü/);
});

test('kişisel veri: hasta sütunu, TC ve açıklamadaki ad çıktıda yoktur', () => {
  const r = oku(tablo([['Reçete No', 'T.C. Kimlik No', 'Hasta', 'Açıklama', 'Kesinti Tutarı', 'Kesinti Tarihi'], ['SNT02', '12345678901', 'Mehmet Deneme', 'Hasta: MEHMET DENEME 12345678901 rapor yok', '1,00', '01.10.2026']], 'Kesinti'));
  const m = JSON.stringify(r);
  assert.doesNotMatch(m, /12345678901|MEHMET|Mehmet/);
  assert.equal(r.gizlenen, 2);
  assert.match(O.temizle('Hasta katılım payı yanlış'), /katılım payı yanlış/);
  assert.match(O.temizle('HASTA RAPORU EKSİK'), /RAPORU EKSİK/);
});

test('kötü niyetli ve bozuk içerik: betik okunmaz, iç içe tablo ve kapanmayan etiket işi uzatmaz', () => {
  const html = `<html><head><title>Eski Fatura Sorgu</title><script>var x="<table><tr><td>1</td></tr></table>"</script></head><body><table><tr><td>
    <select name="d"><option>2026/09</option><option selected>2026/10</option></select><input type="password" value="GIZLI-DEGER">
    <table><tr>${FATURA[0].map((h) => `<th>${h}</th>`).join('')}</tr>${FATURA.slice(1).map((s) => `<tr>${s.map((h) => `<td><b onclick="x()">${h}</b></td>`).join('')}</tr>`).join('')}</table></td></tr></table></body></html>`;
  const r = oku(O.htmlden(html));
  assert.equal(r.satirlar.length, 2);
  assert.doesNotMatch(JSON.stringify(O.htmlden(html)), /GIZLI-DEGER|onclick|var x/);
  for (const kotu of ['<table>'.repeat(50000), '<script'.repeat(100000), '<table><tr><td>'.repeat(30000) + '</table>', '<!--'.repeat(100000)]) {
    const t = Date.now();
    try { oku(O.htmlden(kotu)); } catch (e) { assert.ok(e.oku); }
    assert.ok(Date.now() - t < 3000, 'süre');
  }
  const x = oku(tablo([['Dönem', 'Grup', 'Ödenecek Tutar'], ['2026/10', '<img src=x onerror=alert(1)>', '1,00']]), { tur: 'fatura' });
  assert.ok(x.satirlar[0].sorunlar.some((s) => /Grup okunamadı/.test(s)));
  for (const b of [null, 5, 'x']) assert.throws(() => oku(b));
  for (const b of [{}, { tablolar: [{ satirlar: 'x' }] }, { alanlar: [null, { etiket: {}, deger: 1 }], tablolar: [null, { satirlar: [null, [{}, []]] }] }]) assert.equal(oku(b).satirlar.length, 0);
});

test('çok büyük sayfa sınırlanır ve eksik okunduğu söylenir', () => {
  const cok = [FATURA[0], ...Array.from({ length: 6000 }, (_, i) => ['2026/10', 'A', `D-${i}`, '1', '1,00', '1,00', '0,00', '1,00'])];
  const r = oku(tablo(cok));
  assert.equal(r.kesildi, true);
  assert.ok(r.satirlar.length < 5000 && /tamamı okunamadı/.test(r.uyarilar[0]));
});

test('yapıştırılan metin ve PDF döküm aynı sonucu verir; boş hücre sütunu kaydırmaz', () => {
  const m = oku(O.metinden(FATURA.map((s) => s.join('\t')).join('\n')));
  assert.deepEqual(m.satirlar.map((s) => deger(s, 'odenecek')), [10000010, 2500000]);
  const ogeler = FATURA.flatMap((s, y) => s.map((h, x) => ({ m: h, x: 20 + x * 90, y: 50 + y * 15, g: h.length * 5, h: 8 })).filter((o) => o.m));
  const eksik = ogeler.filter((o) => o.m !== '300');
  const p = oku(O.pdften({ sayfalar: [{ n: 1, ogeler: [{ m: 'Döküm Özeti', x: 20, y: 20, g: 60, h: 10 }, ...eksik] }] }));
  assert.deepEqual(p.satirlar.map((s) => [deger(s, 'recete_sayisi'), deger(s, 'odenecek')]), [[1250, 10000010], [null, 2500000]]);
  assert.ok(p.kontroller.every((k) => k.tutuyor));
});

test('elle seçilen dönem ve grup satıra yazılır, sayfada çelişen etiket kullanılmaz', () => {
  const s = tablo([['Döküm No', 'Ödenecek Tutar'], ['D-5', '10,00']], '', [{ etiket: 'Dönem', deger: '2026/10' }, { etiket: 'Dönem', deger: '2026/09' }]);
  const r = oku(s, { tur: 'fatura' });
  assert.ok(r.uyarilar.some((u) => /birden çok farklı/.test(u)));
  assert.equal(r.satirlar[0].sorunlar.length, 2);
  const d = oku(s, { tur: 'fatura', duzeltme: { 0: { donem: '2026-10', grup: 'B' } } });
  assert.deepEqual([d.satirlar[0].sorunlar, deger(d.satirlar[0], 'grup')], [[], 'B']);
});

// ---- Ön izleme → onay → deftere yazma ----
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { xlsxYaz } = require('../server/xlsxYaz');
const A = '/api/sgk-alacak';
const temizDefter = () => { for (const t of ['sgk_odeme_dagitimlari', 'sgk_odemeleri', 'sgk_kesintileri', 'sgk_fatura_receteleri', 'sgk_fatura_gecmisi', 'sgk_faturalari', 'sgk_emekli_katilim', 'sgk_sayfa_eslemeleri']) db.exec(`DELETE FROM ${t}`); };
const adet = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
const metin = (...satirlar) => satirlar.map((s) => s.join('\t')).join('\n');
const faturaMetni = (odenen = '0,00', kesinti = '0,00', kalan) => metin(['Fatura listesi'],
  ['Dönem', 'Fatura Grubu', 'Döküm No', 'Reçete Sayısı', 'Ödenecek Tutar', 'Kesinti Tutarı', 'Ödenen Tutar'],
  ['2026/01', 'A', 'D-100', '3', '1.000,50', kesinti, odenen],
  ['2026/01', 'B', 'D-101', '1', '200,00', '0,00', '0,00'],
  ['Toplam', '', '', '4', kalan || '1.200,50', kesinti, odenen]);

test('aktarma: ön izleme yazmaz, onay yazar; aynı sayfa ikinci kez kayıt çoğaltmaz, değişen değer eski → yeni görünür', async () => {
  temizDefter();
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const k = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await k.post(A + '/oku', { metin: faturaMetni() })).status, 403);
    const on = await e.post(A + '/oku', { metin: faturaMetni() });
    assert.equal(on.status, 200, JSON.stringify(on.data));
    assert.deepEqual(on.data.satirlar.map((x) => [x.eylem, x.onerilen]), [['yeni', true], ['yeni', true]]);
    assert.equal(adet('sgk_faturalari'), 0);
    assert.equal((await e.post(A + '/aktar', { metin: faturaMetni(), secilen: [0, 1], ozet: 'x' })).status, 409);
    assert.equal((await e.post(A + '/aktar', { metin: faturaMetni(), secilen: [], ozet: on.data.ozet })).status, 400);
    const yaz = await e.post(A + '/aktar', { metin: faturaMetni(), secilen: [0, 1], ozet: on.data.ozet });
    assert.deepEqual([yaz.status, yaz.data.yeni], [201, 2], JSON.stringify(yaz.data));
    assert.deepEqual(db.prepare('SELECT dokum_no, odenecek_kurus, durum, kaynak FROM sgk_faturalari ORDER BY dokum_no').all().map((r) => ({ ...r })),
      [{ dokum_no: 'D-100', odenecek_kurus: 100050, durum: 'teslim', kaynak: 'medula' }, { dokum_no: 'D-101', odenecek_kurus: 20000, durum: 'teslim', kaynak: 'medula' }]);
    const ikinci = (await e.post(A + '/oku', { metin: faturaMetni() })).data;
    assert.deepEqual(ikinci.satirlar.map((x) => x.eylem), ['ayni', 'ayni']);
    // Medula ödendi yazıyorsa kendiliğinden ödeme kaydı açılmaz, yalnız bildirilen değer saklanır
    const degisen = (await e.post(A + '/oku', { metin: faturaMetni('900,50', '100,00') })).data;
    assert.equal(degisen.satirlar[0].eylem, 'degisti');
    assert.deepEqual(degisen.satirlar[0].degisim.map((d) => [d.alan, d.eski, d.yeni]), [['medula_odenen_kurus', 0, 90050], ['medula_kesinti_kurus', 0, 10000]]);
    assert.equal((await e.post(A + '/aktar', { metin: faturaMetni('900,50', '100,00'), secilen: [0], ozet: degisen.ozet })).status, 201);
    assert.deepEqual([adet('sgk_faturalari'), adet('sgk_odemeleri'), adet('sgk_kesintileri')], [2, 0, 0]);
    // Eski ön izleme ile yazılamaz
    assert.equal((await e.post(A + '/aktar', { metin: faturaMetni('900,50', '100,00'), secilen: [0], ozet: degisen.ozet })).status, 409);
  } finally { await s.kapat(); }
});

test('aktarma: tutmayan toplam ayrı onay ister, okunamayan satır yazılamaz', async () => {
  temizDefter();
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const m = faturaMetni('0,00', '0,00', '9.999,00');
    const on = (await e.post(A + '/oku', { metin: m })).data;
    assert.equal(on.uyumsuz, true);
    assert.equal((await e.post(A + '/aktar', { metin: m, secilen: [0], ozet: on.ozet })).status, 400);
    assert.equal(adet('sgk_faturalari'), 0);
    assert.equal((await e.post(A + '/aktar', { metin: m, secilen: [0], ozet: on.ozet, uyumsuzluk_onayi: true })).status, 201);
    const bozuk = faturaMetni().replace('200,00', '2oo');
    const b = (await e.post(A + '/oku', { metin: bozuk })).data;
    assert.equal(b.satirlar[1].eylem, 'engelli');
    assert.equal((await e.post(A + '/aktar', { metin: bozuk, secilen: [1], ozet: b.ozet, uyumsuzluk_onayi: true })).status, 400);
    assert.equal(adet('sgk_faturalari'), 1);
    for (const g of [{}, { metin: 'x' }, { metin: 5 }, { dosya: { ad: 'a', veri: '%%%' } }, { dosya: { ad: 'a.pdf', veri: Buffer.from('%PDF-bozuk').toString('base64') } }, { kopru_id: 'yok' }, { metin: faturaMetni(), tur: 'constructor' }]) {
      const r = await e.post(A + '/oku', g);
      assert.ok(r.status >= 400 && r.status < 500, JSON.stringify([g, r.status, r.data]).slice(0, 300));
    }
  } finally { await s.kapat(); }
});

test('aktarma: kesinti faturasına bağlanır, tekrar gelince çoğalmaz, tutarı değişirse eski satır geri alınır', async () => {
  temizDefter();
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const f = (await e.post(A + '/oku', { metin: faturaMetni() })).data;
    await e.post(A + '/aktar', { metin: faturaMetni(), secilen: [0, 1], ozet: f.ozet });
    const kes = (tutar, no = 'D-100') => metin(['Kesinti listesi'], ['Döküm No', 'Kesinti Türü', 'Açıklama', 'Kesinti Tutarı', 'Kesinti Tarihi', 'Reçete No'],
      [no, 'Reçete', 'Rapor eksik', tutar, '05.03.2026', '2ABC1'], [no, 'Reçete', 'Rapor eksik', tutar, '05.03.2026', '2ABC1'], [no, 'Emanet', 'Dosya', '5,00', '06.03.2026', '']);
    const aktar = async (m, ek = {}) => {
      const o = (await e.post(A + '/oku', { metin: m, ...ek })).data;
      const r = await e.post(A + '/aktar', { metin: m, ...ek, secilen: o.satirlar.filter((x) => ['yeni', 'degisti'].includes(x.eylem)).map((x) => x.no), ozet: o.ozet, uyumsuzluk_onayi: true });
      return { o, r };
    };
    let x = await aktar(kes('10,00'));
    assert.deepEqual([x.r.status, x.r.data.yeni], [201, 3], JSON.stringify(x.r.data));
    const id = db.prepare("SELECT id FROM sgk_faturalari WHERE dokum_no = 'D-100'").get().id;
    const id2 = db.prepare("SELECT id FROM sgk_faturalari WHERE dokum_no = 'D-101'").get().id;
    const kesinti = async () => (await e.get(`${A}/faturalar/${id}`)).data.kesinti_kurus;
    assert.equal(await kesinti(), 2500);
    assert.equal(db.prepare("SELECT tur FROM sgk_kesintileri WHERE tutar_kurus = 500").get().tur, 'diger');
    assert.deepEqual((await e.post(A + '/oku', { metin: kes('10,00') })).data.satirlar.map((y) => y.eylem), ['ayni', 'ayni', 'ayni']);
    x = await aktar(kes('12,00'));
    assert.deepEqual([x.r.data.degisti, x.r.data.ayni, await kesinti()], [2, 0, 2900]);
    // Faturası bilinmeyen kesinti yazılmaz; kullanıcı fatura seçince yazılır
    const bos = (await e.post(A + '/oku', { metin: kes('7,00', 'D-999') })).data;
    assert.ok(bos.satirlar.every((y) => y.eylem === 'engelli' && y.fatura_sec));
    x = await aktar(kes('7,00', 'D-999'), { duzeltme: { 0: { fatura_id: id2 } } });
    assert.deepEqual([x.r.status, x.r.data.yeni], [201, 1]);
    // Reçete numarası yoksa farklı tutar "değişiklik" sayılmaz: ayrı kesinti olabilir, uyarıyla sorulur
    const son = (await e.post(A + '/oku', { metin: kes('12,00').replace('5,00', '6,00') })).data.satirlar[2];
    assert.deepEqual([son.eylem, son.onerilen, /farklı tutarda/.test(son.dikkat)], ['yeni', false, true]);
  } finally { await s.kapat(); }
});

test('aktarma: ek fatura, reçete listesi, emekli katılım, elle eşleme ve Excel', async () => {
  temizDefter();
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const ek = metin(['Ek fatura'], ['Dönem', 'Grup', 'Eczane İndirim Tutarı', 'Eczane Hizmet Bedeli'], ['2026/01', 'A', '100,00', '10,00'], ['2026/01', 'B', '-50,00', '0,00']);
    let o = (await e.post(A + '/oku', { metin: ek })).data;
    assert.deepEqual([o.tur, o.satirlar[0].hesap.odenecek_kurus, o.satirlar[1].hesap.odenecek_kurus], ['ek', 12200, -5500]);
    assert.match((await e.post(A + '/aktar', { metin: ek, secilen: [0, 1], ozet: o.ozet })).data.error, /KDV/);
    const farkliOran = (await e.post(A + '/oku', { metin: ek, oranlar: { indirim: 1, hizmet: 20 } })).data;
    assert.equal(farkliOran.satirlar[0].hesap.odenecek_kurus, 11300);
    assert.equal((await e.post(A + '/aktar', { metin: ek, secilen: [0, 1], ozet: o.ozet, oran_onayi: true })).status, 201);
    assert.deepEqual(db.prepare('SELECT grup, tur, durum FROM sgk_faturalari ORDER BY grup').all().map((r) => Object.values(r)), [['A', 'ek', 'taslak'], ['B', 'ek', 'teslim']]);
    // Ana fatura aynı dönem ve gruptaki ek faturayla karışmaz
    o = (await e.post(A + '/oku', { metin: faturaMetni() })).data;
    assert.deepEqual(o.satirlar.map((x) => x.eylem), ['yeni', 'yeni']);
    await e.post(A + '/aktar', { metin: faturaMetni(), secilen: [0, 1], ozet: o.ozet });
    const detay = metin(['Döküm No: D-100'], ['Reçete No', 'Hasta Adı', 'Reçete Tutarı'], ['2ABC1', 'Sentetik Kişi', '10,00'], ['2ABC2', 'Sentetik Kişi', '20,00']);
    o = (await e.post(A + '/oku', { metin: detay })).data;
    assert.deepEqual([o.tur, o.gizlenen, JSON.stringify(o).includes('Sentetik')], ['detay', 1, false]);
    assert.equal((await e.post(A + '/aktar', { metin: detay, secilen: [0, 1], ozet: o.ozet })).status, 201);
    assert.equal(adet('sgk_fatura_receteleri'), 2);
    const emekli = 'Dönem: 2026/01\nYatırılması Gereken Katılım Payı Tutarı: 50,00\nYatırılan Katılım Payı Tutarı: 30,00';
    o = (await e.post(A + '/oku', { metin: emekli })).data;
    assert.equal((await e.post(A + '/aktar', { metin: emekli, secilen: [0], ozet: o.ozet })).status, 201);
    assert.equal((await e.post(A + '/oku', { metin: emekli })).data.satirlar[0].eylem, 'ayni');
    // Tanınmayan sütun elle eşlenir ve aynı sayfa düzeninde hatırlanır; Excel dosyası da aynı yoldan geçer
    const satirlar = [['Fatura listesi'], ['Dönem', 'Grup', 'Döküm No', 'Fatura Tutarı'], ['2026/02', 'A', 'D-200', '300,00']];
    const dosya = { ad: 'liste.xlsx', veri: xlsxYaz([{ ad: 'Fatura', satirlar }]).toString('base64') };
    o = (await e.post(A + '/oku', { dosya, tur: 'fatura' })).data;
    assert.equal(o.satirlar[0].eylem, 'engelli');
    const esleme = { [o.sutunlar.find((c) => c.baslik === 'Fatura Tutarı').anahtar]: 'odenecek' };
    o = (await e.post(A + '/oku', { dosya, tur: 'fatura', esleme })).data;
    assert.equal(o.satirlar[0].eylem, 'yeni', JSON.stringify(o.satirlar));
    assert.equal((await e.post(A + '/aktar', { dosya, tur: 'fatura', esleme, secilen: [0], ozet: o.ozet })).status, 201);
    o = (await e.post(A + '/oku', { dosya, tur: 'fatura' })).data;
    assert.deepEqual([o.hatirlandi, o.satirlar[0].eylem], [true, 'ayni']);
  } finally { await s.kapat(); }
});
