// Kasa istek bütçeleri ve devir bakiyeli aktarımın geri alınması
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { sinirlayiciOlustur } = require('../server/apiSinirlayici');
const { db } = require('../server/db');
const V = require('../server/veriTasima');

const SEPET_YOLLARI = ['/satislar/onizleme', '/etkilesimler/kontrol', '/urun-rehberi/sepet', '/oneriler/sepet', '/musteri-ekrani'];

function istekci(secenek) {
  const limit = sinirlayiciOlustur({ simdi: () => 1500, ...secenek });
  return (path, { method = 'POST', userId = 1, ip = '127.0.0.1' } = {}) => {
    let durum = 200;
    limit({ method, path, ip, session: { userId } }, { locals: {}, set() {}, status(d) { durum = d; return this; }, json() {} }, () => {});
    return durum;
  };
}
// Reddedilene kadar kaç istek kabul edildi
function kabul(istek, yol, secenek) {
  let n = 0;
  while (n < 5000 && istek(yol(n), typeof secenek === 'function' ? secenek(n) : secenek) === 200) n += 1;
  return n;
}

test('sepet sorguları satış kaydını, yazma ve okuma bütçesini tüketmez', () => {
  const istek = istekci();
  assert.equal(kabul(istek, (i) => SEPET_YOLLARI[i % 5]), 700, 'sepet sorguları da sınırlıdır');
  assert.equal(istek('/satislar'), 200);
  assert.equal(istek('/ilaclar', { method: 'GET' }), 200);
  assert.equal(kabul(istek, () => '/musteriler'), 120, 'yazma sınırı aynı kalır');
  assert.equal(istek('/satislar'), 200, 'başka yazmalar bitince de satış kaydedilir');
});

test('iki kasa ve telefon aynı hesapla: dakikada 2 x 60 okutma sonrası satış kaydedilir', () => {
  const istek = istekci();
  for (let i = 0; i < 120; i++) for (const yol of SEPET_YOLLARI) assert.equal(istek(yol), 200);
  for (let i = 0; i < 40; i++) assert.equal(istek('/satislar'), 200);
});

test('satış kaydının kendi sınırı vardır; kullanıcı ve IP başına ayrı sayılır', () => {
  const istek = istekci();
  assert.equal(kabul(istek, () => '/satislar'), 120);
  assert.equal(istek('/satislar', { userId: 2 }), 200);
  assert.equal(istek('/musteriler'), 200);
  const tekIp = istekci();
  assert.equal(kabul(tekIp, () => '/satislar', (i) => ({ userId: i })), 600);
  assert.equal(tekIp('/satislar', { userId: 9999, ip: '10.0.0.2' }), 200);
  const sepetIp = istekci();
  assert.equal(kabul(sepetIp, () => SEPET_YOLLARI[0], (i) => ({ userId: i })), 2100);
});

test('ayrı bütçe yalnız listedeki yolların POST isteği içindir', () => {
  for (const yol of ['/satislar/onizleme/1', '/satislar/bekleyen', '/satislar/1', '/etkilesimler', '/oneriler/sepet/ek', '/urun-rehberi/1', '/musteri-ekrani/x']) {
    assert.equal(kabul(istekci(), () => yol), 120, yol);
  }
  for (const yol of [...SEPET_YOLLARI, '/satislar']) assert.equal(kabul(istekci(), () => yol, { method: 'DELETE' }), 120, yol);
});

test('aktarımı geri almada devir bakiyesiyle kalan tedarikçi ve müşteri sayısı ile toplamı döner; ters kayıt borcu sıfırlar', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const id = V.aktarimKaydiOlustur({ subeId: 1, kullaniciId: 1, dosyaAdi: 'sentetik.csv', dosyaOzeti: 'kvi', tekilOzetler: ['kvi'] });
    const aktar = (tur, ad, satirlar) => V.aktar(tur, { satirlar, basliklar: [ad, 'bakiye'] }, { 0: ad, 1: 'bakiye' }, { subeId: 1, kullaniciId: 1, aktarimId: id });
    V.aktarimKaydiTamamla(id, [
      aktar('tedarikci', 'firma_adi', [['Kalan Depo A', 1250.4], ['Kalan Depo B', -200.1], ['Borçsuz Depo', 0]]),
      aktar('musteri', 'ad_soyad', [['Kalan Müşteri', 75.25]])
    ]);
    const r = V.aktarimiGeriAl(id, 1);
    assert.equal(r.silinen, 1);
    assert.equal(r.korunan_sayisi, 3);
    assert.deepEqual(r.kalan_devir, { tedarikciler: { adet: 2, toplam: 1050.3 }, musteriler: { adet: 1, toplam: 75.25 } });
    const kayitli = (await admin.get('/api/veri-tasima/aktarimlar')).data.aktarimlar.find((a) => a.id === id);
    assert.deepEqual(kayitli.geri_alma_ozeti.kalan_devir, r.kalan_devir);

    // Sonuç ekranının gösterdiği yol: Muhasebe > Alış faturaları > Ters kayıt
    const gun = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
    const liste = (await admin.get(`/api/muhasebe/faturalar?bas=${gun}&bit=${gun}`)).data;
    for (const ad of ['Kalan Depo A', 'Kalan Depo B']) {
      const h = liste.find((x) => x.firma_adi === ad);
      assert.ok(h && !h.ters_hareket_id, ad);
      const t = await admin.post(`/api/muhasebe/hareket/${h.id}/ters-islem`, { gerekce: 'Yanlış devir bakiyesi' });
      assert.ok(t.status < 300, JSON.stringify(t.data));
      const kalan = db.prepare("SELECT ROUND(SUM(CASE WHEN tip = 'fatura' THEN tutar ELSE -tutar END), 2) AS b FROM tedarikci_hareketleri h JOIN tedarikciler t ON t.id = h.tedarikci_id WHERE t.firma_adi = ?").get(ad).b;
      assert.equal(kalan, 0, ad);
    }
  } finally {
    await s.kapat();
  }
});

test('devir bakiyesi olmayan aktarımın geri alınmasında kalan devir boştur', () => {
  const id = V.aktarimKaydiOlustur({ subeId: 1, kullaniciId: 1, dosyaAdi: 'sentetik2.csv', dosyaOzeti: 'kvi2', tekilOzetler: ['kvi2'] });
  V.aktarimKaydiTamamla(id, [V.aktar('tedarikci', { satirlar: [['Devirsiz Depo']], basliklar: ['firma_adi'] }, { 0: 'firma_adi' }, { subeId: 1, kullaniciId: 1, aktarimId: id })]);
  assert.deepEqual(V.aktarimiGeriAl(id, 1).kalan_devir, {});
});
