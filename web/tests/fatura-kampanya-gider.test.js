const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f10-'));
process.env.ECZAM_FATURA_KLASORU = klasor;

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { TABLO_SIRASI } = require('../server/yedek');

let s;
let eczaci;
let kasiyer;
let ilacA;
let ilacB;
let tedarikci;
let digerTedarikci;

const VKN = '9100000010';
const VKN_DIGER = '9100000020';

test.before(async () => {
  s = await sunucuBaslat();
  eczaci = await girisliIstemci(s.base, 'eczaci');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
  ilacA = (await eczaci.post('/api/ilaclar', { ad: 'Deneme Urun F10 A', barkod: '8690000100011', satis_fiyati: 150, alis_fiyati: 100 })).data;
  ilacB = (await eczaci.post('/api/ilaclar', { ad: 'Deneme Urun F10 B', barkod: '8690000100028', satis_fiyati: 150, alis_fiyati: 100 })).data;
  tedarikci = (await eczaci.post('/api/tedarikciler', { firma_adi: 'Deneme Depo F10', vergi_no: VKN })).data;
  digerTedarikci = (await eczaci.post('/api/tedarikciler', { firma_adi: 'Deneme Depo F10 Diger', vergi_no: VKN_DIGER })).data;
});

test.after(async () => {
  await s?.kapat();
  fs.rmSync(klasor, { recursive: true, force: true });
});

// Elle alis faturasi: 10 ucretli adet x 100 TL, %10 KDV
async function faturaKur({ no, tarih = '2026-11-10', vkn = VKN, kalemler, belge_turu, toplam }) {
  const satirlar = kalemler ?? [{ urun_adi: 'Deneme Urun F10 A', barkod: '8690000100011', ilac_id: ilacA.id, miktar: 10, mf: 1, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 100, tutar: 1000 }];
  const net = satirlar.reduce((t, k) => t + k.tutar, 0);
  const kdv = satirlar.reduce((t, k) => t + k.kdv_tutari, 0);
  const olustur = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo F10', fatura_no: no, tarih, kdv_haric: net, kdv, toplam: toplam ?? net + kdv, ...(belge_turu ? { belge_turu } : {})
  });
  assert.equal(olustur.status, 201, JSON.stringify(olustur.data));
  const duzenle = await eczaci.put(`/api/faturalar/${olustur.data.id}`, {
    revizyon: olustur.data.revizyon, tedarikci_vkn: vkn, kdv_haric: net, kdv, toplam: toplam ?? net + kdv, kalemler: satirlar
  });
  assert.equal(duzenle.status, 200, JSON.stringify(duzenle.data));
  return olustur.data.id;
}

async function onayla(id) {
  const kontrol = (await eczaci.get(`/api/faturalar/${id}/kontrol`)).data;
  const f = (await eczaci.get(`/api/faturalar/${id}`)).data;
  const r = await eczaci.put(`/api/faturalar/${id}`, { revizyon: f.revizyon, onayla: true, kontrol_onay: kontrol.maddeler.filter((m) => m.sorun).map((m) => m.kod) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}

const kampanyaMaddesi = async (id) => (await eczaci.get(`/api/faturalar/${id}/kontrol`)).data.maddeler.find((m) => m.kod === 'kampanya');

test('tedarikçi kampanyası satış kampanyalarından ayrı saklanır, doğrulanır ve yetki ister', async () => {
  const satisKampanyasi = db.prepare('SELECT COUNT(*) AS c FROM kampanyalar').get().c;
  const govde = {
    tedarikci_id: tedarikci.id, ad: 'Deneme 10+2', tur: 'mf', baz_adet: 10, mf_adet: 2, baslangic: '2026-11-01', bitis: '2026-11-30',
    urunler: [{ ilac_id: ilacA.id }]
  };
  assert.equal((await kasiyer.post('/api/tedarikciler/kampanyalar', govde)).status, 403);
  assert.equal((await eczaci.post('/api/tedarikciler/kampanyalar', { ...govde, bitis: '2026-10-01' })).status, 400);
  assert.equal((await eczaci.post('/api/tedarikciler/kampanyalar', { ...govde, urunler: [] })).status, 400);
  assert.equal((await eczaci.post('/api/tedarikciler/kampanyalar', { ...govde, dogrulama: 'sozlesme' })).status, 400, 'sözleşme bilgisi zorunlu');
  assert.equal((await eczaci.post('/api/tedarikciler/kampanyalar', { ...govde, tedarikci_id: 999999 })).status, 404);
  const k = await eczaci.post('/api/tedarikciler/kampanyalar', govde);
  assert.equal(k.status, 201, JSON.stringify(k.data));
  assert.equal(k.data.kosul, '10+2');
  assert.equal(k.data.dogrulama, 'dogrulanmadi');
  assert.deepEqual(k.data.urunler, [{ ilac_id: ilacA.id, barkod: null }]);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM kampanyalar').get().c, satisKampanyasi, 'satış kampanyası oluşmaz');
  assert.ok(TABLO_SIRASI.includes('tedarik_kampanyalari') && TABLO_SIRASI.includes('tedarik_kampanya_urunleri'));

  // Revizyonlu güncelleme: eski revizyon 409
  assert.equal((await eczaci.put(`/api/tedarikciler/kampanyalar/${k.data.id}`, { revizyon: 99, ad: 'X' })).status, 409);
  const g = await eczaci.put(`/api/tedarikciler/kampanyalar/${k.data.id}`, { revizyon: 1, dogrulama: 'sozlesme', dogrulama_belgesi: 'Deneme sözleşme S-10' });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.equal(g.data.dogrulama, 'sozlesme');
  assert.equal(g.data.revizyon, 2);
  assert.ok(g.data.dogrulama_zamani);
  assert.equal(g.data.urunler.length, 1, 'ürün listesi gönderilmezse korunur');

  // Kampanyası olan tedarikçi silinemez
  assert.equal((await eczaci.del(`/api/tedarikciler/${tedarikci.id}`)).status, 409);
});

test('10+2 sözleşmeli koşula 10+1 fatura: 1 eksik bedelsiz ürün, yaklaşık tutar ve kanıt; onayda işaret ister', async () => {
  const id = await faturaKur({ no: 'F10-MF-001' });
  const madde = await kampanyaMaddesi(id);
  assert.ok(madde, 'kampanya maddesi eklenir');
  assert.equal(madde.sorun, true);
  assert.equal(madde.bilgi, undefined);
  assert.equal(madde.kesin_kayip, 100);
  assert.match(madde.detay[0], /kampanya 10\+2, faturada 10\+1\. 1 adet bedelsiz ürün eksik görünüyor\./);
  assert.match(madde.detay[0], /Yaklaşık karşılığı 100,00 TL/);
  assert.match(madde.detay[0], /Deneme sözleşme S-10/);

  const ayrinti = (await eczaci.get(`/api/tedarikciler/kampanyalar/fatura/${id}`)).data;
  assert.equal(ayrinti.farklar.length, 1);
  const f = ayrinti.farklar[0];
  assert.equal(f.eksik_adet, 1);
  assert.equal(f.beklenen_mf, 2);
  assert.equal(f.faturalanan_mf, 1);
  assert.equal(f.kesin, true);
  assert.equal(f.tahmini_tutar, 100);
  assert.equal(f.kanit.kosul, '10+2');
  assert.equal(f.kanit.dogrulama_belgesi, 'Deneme sözleşme S-10');
  assert.equal(f.kanit.gecerlilik, '2026-11-01 – 2026-11-30');

  // Kampanya maddesi işaretlenmeden onay verilmez
  const kontrol = (await eczaci.get(`/api/faturalar/${id}/kontrol`)).data;
  const fat = (await eczaci.get(`/api/faturalar/${id}`)).data;
  const red = await eczaci.put(`/api/faturalar/${id}`, {
    revizyon: fat.revizyon, onayla: true, kontrol_onay: kontrol.maddeler.filter((m) => m.sorun && m.kod !== 'kampanya').map((m) => m.kod)
  });
  assert.equal(red.status, 409);
  assert.ok(red.data.eksik.includes('kampanya'));
  await onayla(id);

  // Kampanya dönemi dışındaki ve başka tedarikçinin faturası karşılaştırılmaz
  const disarida = await faturaKur({ no: 'F10-MF-002', tarih: '2026-12-02' });
  assert.equal(await kampanyaMaddesi(disarida), undefined);
  const baska = await faturaKur({ no: 'F10-MF-003', vkn: VKN_DIGER });
  assert.equal(await kampanyaMaddesi(baska), undefined);
  // Kampanya ürünü olmayan satır karşılaştırılmaz
  const urunB = await faturaKur({ no: 'F10-MF-004', kalemler: [{ urun_adi: 'Deneme Urun F10 B', barkod: '8690000100028', ilac_id: ilacB.id, miktar: 10, mf: 0, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 100, tutar: 1000 }] });
  const bMadde = await kampanyaMaddesi(urunB);
  assert.equal(bMadde.sorun, false);
  assert.deepEqual(bMadde.detay, []);
  // Tam 10+2 gelen fatura uyumlu
  const tam = await faturaKur({ no: 'F10-MF-005', kalemler: [{ urun_adi: 'Deneme Urun F10 A', barkod: '8690000100011', ilac_id: ilacA.id, miktar: 20, mf: 4, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 200, tutar: 2000 }] });
  assert.equal((await kampanyaMaddesi(tam)).sorun, false);
  await onayla(tam);

  // Dönem özeti: yalnız onaylı faturanın kesin kaybı, belge ve satır bağlantısıyla
  const ozet = (await eczaci.get('/api/tedarikciler/kampanyalar/eksikler?bas=2026-11-01&bit=2026-11-30')).data;
  assert.equal(ozet.kesin_kayip, 100);
  assert.equal(ozet.kesin_eksik_mf_adet, 1);
  assert.equal(ozet.olasi_fark, 0);
  assert.equal(ozet.belgeler.length, 1);
  assert.equal(ozet.belgeler[0].fatura_id, id);
  assert.equal(ozet.belgeler[0].satirlar[0].sira, 1);
  assert.ok(ozet.onay_bekleyen_fatura >= 1, 'onay bekleyen ayrı sayılır');
  assert.equal((await kasiyer.get('/api/tedarikciler/kampanyalar/eksikler')).status, 403);
});

test('doğrulanmamış kampanya kesin kayıp üretmez; çakışan kampanya otomatik hesaplanmaz', async () => {
  const k = (await eczaci.post('/api/tedarikciler/kampanyalar', {
    tedarikci_id: digerTedarikci.id, ad: 'Deneme duyuru 10+2', tur: 'mf', baz_adet: 10, mf_adet: 2,
    baslangic: '2026-11-01', bitis: '2026-11-30', urunler: [{ barkod: '8690000100011' }]
  })).data;
  const id = await faturaKur({ no: 'F10-DOG-001', vkn: VKN_DIGER });
  const madde = await kampanyaMaddesi(id);
  assert.equal(madde.sorun, false, 'onayı engellemez');
  assert.equal(madde.kesin_kayip, 0);
  assert.equal(madde.olasi_fark, 100);
  assert.match(madde.bilgi, /kesin kayıp sayılmadı/);
  assert.match(madde.detay[0], /doğrulanmadığı için kesin kayıp sayılmadı/);
  await onayla(id);
  const ozet = (await eczaci.get(`/api/tedarikciler/kampanyalar/eksikler?bas=2026-11-01&bit=2026-11-30&tedarikci_id=${digerTedarikci.id}`)).data;
  assert.equal(ozet.kesin_kayip, 0);
  assert.equal(ozet.olasi_fark, 100);

  // MF bilgisi boş satır sıfır kabul edilmez: sözleşmeli olsa da kesinleşmez
  await eczaci.put(`/api/tedarikciler/kampanyalar/${k.id}`, { revizyon: k.revizyon, dogrulama: 'sozlesme', dogrulama_belgesi: 'Deneme yazı Y-2' });
  const mfsiz = await faturaKur({ no: 'F10-DOG-002', vkn: VKN_DIGER, kalemler: [{ urun_adi: 'Deneme Urun F10 A', barkod: '8690000100011', miktar: 10, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 100, tutar: 1000 }] });
  const m2 = (await eczaci.get(`/api/tedarikciler/kampanyalar/fatura/${mfsiz}`)).data;
  assert.equal(m2.farklar[0].kesin, false);
  assert.equal(m2.kesin_kayip, 0);

  // Üst üste iki MF kampanyası: kayıp hesaplanmaz, çakışma bildirilir
  await eczaci.post('/api/tedarikciler/kampanyalar', {
    tedarikci_id: digerTedarikci.id, ad: 'Deneme ikinci 10+3', tur: 'mf', baz_adet: 10, mf_adet: 3, baslangic: '2026-11-15', bitis: '2026-11-30',
    dogrulama: 'sozlesme', dogrulama_belgesi: 'Deneme yazı Y-3', urunler: [{ ilac_id: ilacA.id }]
  });
  const cakisan = await faturaKur({ no: 'F10-DOG-003', vkn: VKN_DIGER, tarih: '2026-11-20' });
  const m3 = (await eczaci.get(`/api/tedarikciler/kampanyalar/fatura/${cakisan}`)).data;
  assert.equal(m3.farklar.length, 0);
  assert.equal(m3.cakisanlar.length, 1);
  assert.equal(m3.kesin_kayip, 0);
  assert.equal((await kampanyaMaddesi(cakisan)).sorun, false);
});

test('sözleşmeli yüzde iskonto ve tutar üzeri indirim farkı kuruşla çıkarılır; uyum göstergesi yetersiz veride değer üretmez', async () => {
  const ted = (await eczaci.post('/api/tedarikciler', { firma_adi: 'Deneme Depo F10 Iskonto', vergi_no: '9100000030' })).data;
  await eczaci.post('/api/tedarikciler/kampanyalar', {
    tedarikci_id: ted.id, ad: 'Deneme %10', tur: 'yuzde_iskonto', iskonto_orani: 10, baslangic: '2026-11-01', bitis: '2026-11-30',
    dogrulama: 'sozlesme', dogrulama_belgesi: 'Deneme sözleşme I-1', urunler: [{ ilac_id: ilacB.id }]
  });
  await eczaci.post('/api/tedarikciler/kampanyalar', {
    tedarikci_id: ted.id, ad: 'Deneme 5.000 üzeri 100', tur: 'tutar_ustu_indirim', esik_tutar: 5000, indirim_tutari: 100,
    baslangic: '2026-11-01', bitis: '2026-11-30', dogrulama: 'sozlesme', dogrulama_belgesi: 'Deneme sözleşme I-2'
  });
  // Brüt 1.000,00 TL, %5 iskonto (950,00) ; ikinci satır 5.000 TL ; faturada belge iskontosu 40 TL
  const kalemler = [
    { urun_adi: 'Deneme Urun F10 B', barkod: '8690000100028', ilac_id: ilacB.id, miktar: 10, birim_fiyat: 100, iskonto_orani: 5, kdv_orani: 10, kdv_tutari: 95, tutar: 950 },
    { urun_adi: 'Deneme Urun F10 Diger', miktar: 50, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 500, tutar: 5000 }
  ];
  const id = await faturaKur({ no: 'F10-ISK-001', vkn: '9100000030', kalemler });
  db.prepare('UPDATE faturalar SET iskonto = 40 WHERE id = ?').run(id);
  const s2 = (await eczaci.get(`/api/tedarikciler/kampanyalar/fatura/${id}`)).data;
  const iskonto = s2.farklar.find((f) => f.tur === 'yuzde_iskonto');
  assert.equal(iskonto.tahmini_tutar, 50);
  assert.equal(iskonto.beklenen_iskonto, 100);
  assert.equal(iskonto.uygulanan_iskonto, 50);
  const tutarUstu = s2.farklar.find((f) => f.tur === 'tutar_ustu_indirim');
  assert.equal(tutarUstu.tahmini_tutar, 60);
  assert.equal(s2.kesin_kayip, 110);

  // Belge iskontosu okunamamışsa sıfır sayılmaz: karşılaştırma yapılmaz, not düşülür
  db.prepare('UPDATE faturalar SET iskonto = NULL WHERE id = ?').run(id);
  const s3 = (await eczaci.get(`/api/tedarikciler/kampanyalar/fatura/${id}`)).data;
  assert.equal(s3.farklar.some((f) => f.tur === 'tutar_ustu_indirim'), false);
  assert.ok(s3.notlar.some((n) => /iskonto toplamı yok/.test(n)));
  assert.equal(s3.kesin_kayip, 50);

  await onayla(id);
  const uyum = (await eczaci.get(`/api/tedarikciler/${ted.id}/kampanya-uyumu?bas=2026-11-01&bit=2026-11-30`)).data;
  assert.equal(uyum.degerlendirilen, 1);
  assert.equal(uyum.yeterli_veri, false);
  assert.equal(uyum.oran, null);
  assert.match(uyum.neden, /en az 3/);
});

test('aynı kira belgesi tek gider; alış belgesi gidere bağlanmaz; kategori ve sabit/değişken önerilir', async () => {
  const kalemler = [{ urun_adi: 'Kasım ayı işyeri kirası', miktar: 1, birim_fiyat: 10000, kdv_orani: 20, kdv_tutari: 2000, tutar: 10000 }];
  const kira = await faturaKur({ no: 'F10-KIRA-001', vkn: '9100000040', belge_turu: 'genel_gider', kalemler });

  // Onaysız belge gider toplamına girmez
  assert.equal((await eczaci.post('/api/giderler/faturadan', { fatura_id: kira })).data.kod, 'onay_bekliyor');
  const oneri = (await eczaci.get(`/api/giderler/fatura-onerisi/${kira}`)).data;
  assert.equal(oneri.baglanabilir, true);
  assert.equal(oneri.oneri.alt_kategori, 'kira');
  assert.equal(oneri.oneri.gider_tipi, 'sabit');
  await onayla(kira);

  const once = db.prepare('SELECT COUNT(*) AS c FROM giderler').get().c;
  const ilk = await eczaci.post('/api/giderler/faturadan', { fatura_id: kira });
  assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
  assert.equal(ilk.data.gider.kategori, 'kira');
  assert.equal(ilk.data.gider.alt_kategori, 'kira');
  assert.equal(ilk.data.gider.gider_tipi, 'sabit');
  assert.equal(ilk.data.gider.tutar, 12000);
  assert.equal(ilk.data.gider.tarih, '2026-11-10');
  assert.equal(ilk.data.gider.kaynak_fatura_id, kira);
  const ikinci = await eczaci.post('/api/giderler/faturadan', { fatura_id: kira });
  assert.equal(ikinci.status, 200);
  assert.equal(ikinci.data.tekrar, true);
  assert.equal(ikinci.data.gider.id, ilk.data.gider.id);
  // Aynı belge elle de girilemez (aynı VKN + belge no)
  const elle = await eczaci.post('/api/giderler', { kategori: 'kira', tutar: 12000, tarih: '2026-11-10', belge_vkn: '9100000040', belge_no: 'f10-kira-001' });
  assert.equal(elle.status, 409);
  assert.equal(elle.data.kod, 'ayni_belge');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM giderler').get().c, once + 1);
  // Veritabanı da ikinci bağlantıyı reddeder
  assert.throws(() => db.prepare("INSERT INTO giderler (sube_id, kategori, tutar, tarih, kaynak_fatura_id) VALUES (1, 'kira', 1, '2026-11-10', ?)").run(kira));

  // Faturaya bağlı giderin tutarı değiştirilemez, kategori değiştirilebilir
  const gid = ilk.data.gider.id;
  assert.equal((await eczaci.put(`/api/giderler/${gid}`, { kategori: 'kira', tutar: 11000 })).status, 409);
  const kat = await eczaci.put(`/api/giderler/${gid}`, { kategori: 'diger', alt_kategori: 'bakim_onarim', gider_tipi: 'degisken', tutar: 12000 });
  assert.equal(kat.status, 200, JSON.stringify(kat.data));
  assert.equal(kat.data.alt_kategori, 'bakim_onarim');
  assert.equal(kat.data.kaynak_fatura_id, kira);
  await eczaci.put(`/api/giderler/${gid}`, { kategori: 'kira', alt_kategori: 'kira', gider_tipi: 'sabit', tutar: 12000 });

  // Alış faturası işletme giderine eklenmez (mal alışında zaten sayılır)
  const alis = await faturaKur({ no: 'F10-ALIS-009', vkn: '9100000040' });
  await onayla(alis);
  const red = await eczaci.post('/api/giderler/faturadan', { fatura_id: alis });
  assert.equal(red.status, 409);
  assert.equal(red.data.kod, 'cifte_sayim');
  assert.equal((await eczaci.post('/api/giderler/faturadan', { fatura_id: 999999 })).status, 404);

  // Anahtar sözcükle öneri ve elle seçilen ayrıntılı kategori
  const elektrik = await faturaKur({
    no: 'F10-ELK-001', vkn: '9100000050', belge_turu: 'genel_gider',
    kalemler: [{ urun_adi: 'Elektrik aktif enerji bedeli', miktar: 1, birim_fiyat: 500, kdv_orani: 20, kdv_tutari: 100, tutar: 500 }]
  });
  const eOneri = (await eczaci.get(`/api/giderler/fatura-onerisi/${elektrik}`)).data.oneri;
  assert.equal(eOneri.alt_kategori, 'elektrik');
  assert.equal(eOneri.gider_tipi, 'degisken');
  assert.equal(eOneri.kategori, 'fatura');

  // Aylık sabit/değişken ayrımı ve önceki aylarla kıyas
  for (const [ay, tutar] of [['2026-08-05', 1000], ['2026-09-05', 1000], ['2026-10-05', 1000], ['2026-11-05', 2500]]) {
    assert.equal((await eczaci.post('/api/giderler', { kategori: 'fatura', alt_kategori: 'elektrik', gider_tipi: 'degisken', tutar, tarih: ay })).status, 201);
  }
  const ozet = (await eczaci.get('/api/giderler/ozet?ay=2026-11')).data;
  assert.equal(ozet.sabit, 12000);
  assert.equal(ozet.degisken, 2500);
  const elk = ozet.kategoriler.find((k) => k.kod === 'elektrik');
  assert.equal(elk.onceki_ortalama, 1000);
  assert.equal(elk.olagan_disi, true);
  assert.equal(elk.degisim_orani, 150);
  const kiraKat = ozet.kategoriler.find((k) => k.kod === 'kira');
  assert.equal(kiraKat.olagan_disi, false);
  assert.match(kiraKat.karsilastirma, /karşılaştırma yapılmadı/);
  assert.deepEqual(ozet.cifte_sayim_riski, []);
  assert.equal((await eczaci.get('/api/giderler/ozet?ay=2026-13')).status, 400);
  assert.equal((await eczaci.post('/api/giderler', { kategori: 'diger', alt_kategori: 'yok', tutar: 5 })).status, 400);
  assert.equal((await kasiyer.get('/api/giderler/ozet')).status, 403);
});
