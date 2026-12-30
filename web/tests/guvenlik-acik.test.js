// Derin guvenlik incelemesinde bulunan aciklarin regresyon testleri
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const T = require('../server/totp');
const sinirlayici = require('../server/girisSinirlayici');
const { BETIKLER } = require('../server/yerelKaynak');

let sunucu;
let admin;
let kasiyer;
let sube2;

async function kullaniciAc(kullanici_adi, rol, sube_id) {
  const k = await admin.post('/api/kullanicilar', { kullanici_adi, sifre: 'IlkSifre2026', ad_soyad: kullanici_adi, rol, sube_id });
  assert.equal(k.status, 201, JSON.stringify(k.data));
  const c = istemci(sunucu.base);
  await c.girisYap(kullanici_adi, 'IlkSifre2026');
  await c.post('/api/auth/sifre-degistir', { mevcut_sifre: 'IlkSifre2026', yeni_sifre: 'YeniSifre2026' });
  return { c, id: k.data.id };
}

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  sube2 = (await kullaniciAc('eczaci_sube2', 'eczaci', 2)).c;
});
after(() => sunucu.kapat());

test('baska subenin satisi, gideri, siparisi ve gorevi gorulemez/degistirilemez', async () => {
  const satis = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], recete_no: 'GIZLI', hasta_tc: '12345678901', recete_turu: 'beyaz' })).data;
  assert.equal((await sube2.get(`/api/satislar/${satis.id}`)).status, 404, 'hasta TC iceren satis baska subeden okunamaz');
  assert.equal((await sube2.get(`/api/satislar/${satis.id}/kullanim-etiketleri`)).status, 404);
  assert.equal((await kasiyer.get(`/api/satislar/${satis.id}`)).status, 200, 'kendi subesi gorur');
  assert.equal((await admin.get(`/api/satislar/${satis.id}`)).status, 200, 'yonetici gorur');

  const gider = (await admin.post('/api/giderler', { kategori: 'kira', tutar: 1000, tarih: '2026-12-01', aciklama: 'Kira' })).data;
  assert.equal((await sube2.put(`/api/giderler/${gider.id}`, { kategori: 'kira', tutar: 1, tarih: '2026-12-01' })).status, 404);
  assert.equal((await sube2.del(`/api/giderler/${gider.id}`)).status, 404);

  const gorev = (await admin.post('/api/gorevler', { baslik: 'Raf duzenle' })).data;
  assert.equal((await sube2.del(`/api/gorevler/${gorev.id}`)).status, 404);

  const siparis = await admin.post('/api/siparisler', { tedarikci_id: 1, kalemler: [{ ilac_id: 1, istenen_adet: 2 }] });
  if (siparis.status === 201) {
    assert.equal((await sube2.get(`/api/siparisler/${siparis.data.id}`)).status, 404);
    assert.equal((await sube2.del(`/api/siparisler/${siparis.data.id}`)).status, 404);
    assert.equal((await admin.get(`/api/siparisler/${siparis.data.id}`)).status, 200);
  }
});

test('ayni iki adimli kod ikinci kez kullanilamaz', async () => {
  const { c } = await kullaniciAc('totp_kisi', 'eczaci', 1);
  const k = (await c.post('/api/auth/iki-adim/baslat')).data;
  const etkinlestirmeKodu = T.kodUret(k.sir);
  assert.equal((await c.post('/api/auth/iki-adim/etkinlestir', { kod: etkinlestirmeKodu })).status, 200);
  await c.post('/api/auth/logout');
  const ilk = await istemci(sunucu.base).post('/api/auth/login', { kullanici_adi: 'totp_kisi', sifre: 'YeniSifre2026', kod: etkinlestirmeKodu });
  assert.equal(ilk.status, 401, 'etkinleştirmede kullanılan kod girişte reddedilir');
  assert.match(ilk.data.error, /az önce kullanıldı/);
  // Sonraki 30 saniyenin kodu (saat payı içinde kabul edilir)
  const kod = T.kodUret(k.sir, Date.now() + 30000);
  const g1 = istemci(sunucu.base);
  assert.equal((await g1.post('/api/auth/login', { kullanici_adi: 'totp_kisi', sifre: 'YeniSifre2026', kod })).status, 200);
  const g2 = istemci(sunucu.base);
  const tekrar = await g2.post('/api/auth/login', { kullanici_adi: 'totp_kisi', sifre: 'YeniSifre2026', kod });
  assert.equal(tekrar.status, 401, 'yakalanan kod tekrar oynatilamaz');
  assert.equal(tekrar.data.iki_adim, true);
  assert.equal((await g1.get('/api/auth/me')).data.user.totp_son_adim, undefined, 'ic alan disari verilmez');
});

test('hesap bazli kilit: farkli IP lerden dagitik deneme de durur', () => {
  const ad = 'dagitik-' + Date.now();
  for (let i = 0; i < sinirlayici.HESAP_MAKS_DENEME; i++) {
    assert.equal(sinirlayici.kilitliMi(`10.0.${i}.1`, ad), 0);
    sinirlayici.basarisizKaydet(`10.0.${i}.1`, ad);
  }
  assert.ok(sinirlayici.kilitliMi('10.9.9.9', ad) > 0, 'yeni IP de kilitli');
  assert.equal(sinirlayici.kilitliMi('10.9.9.9', 'baska-kullanici'), 0);
  sinirlayici.sifirla('10.9.9.9', ad);
  assert.equal(sinirlayici.kilitliMi('10.9.9.9', ad), 0);
});

test('yerel kaynak: dosya/tablo/sunucu adindaki $(...) PowerShell komutu olarak calismaz', () => {
  const zararli = '$(Start-Process calc)';
  const betikler = [
    BETIKLER.accessAktar({ dosya: `C:\\x\\${zararli}'.mdb`, tablo: `T${zararli}`, surucu: 'Microsoft.ACE.OLEDB.12.0', cikti: 'C:\\o.csv' }),
    BETIKLER.accessListele({ dosya: `C:\\x\\${zararli}.mdb` }),
    BETIKLER.sqlAktar({ sunucu: `.\\SQL${zararli}`, veritabani: `db${zararli}`, sema: 'dbo', tablo: `T${zararli}`, cikti: 'o', ust: 5 }),
    BETIKLER.sqlListele({ sunucu: `.\\SQL${zararli}` })
  ];
  for (const b of betikler) {
    // Zararli metin yalnizca tek tirnakli (genisletilmeyen) PowerShell metinlerinin icinde gecebilir
    const tekTirnaklilar = b.replace(/'(?:[^']|'')*'/g, "''");
    assert.ok(!tekTirnaklilar.includes('Start-Process'), b);
  }
});

test('son aktif yonetici dusurulemez; sifre sifirlaninca acik oturum kapanir', async () => {
  const me = (await admin.get('/api/auth/me')).data.user;
  const r = await admin.put(`/api/kullanicilar/${me.id}`, { ad_soyad: me.ad_soyad, rol: 'kasiyer', sube_id: me.sube_id });
  assert.equal(r.status, 409);
  const { c, id } = await kullaniciAc('sifirlanan', 'kasiyer', 1);
  assert.equal((await c.get('/api/ilaclar?q=a')).status, 200);
  await admin.put(`/api/kullanicilar/${id}`, { ad_soyad: 'sifirlanan', rol: 'kasiyer', sube_id: 1, sifre: 'Sifirla2026x' });
  assert.equal((await c.get('/api/ilaclar?q=a')).status, 401, 'eski oturum kapandi');
});

test('miadi gecmis parti satilamaz; satis yalnizca miadi gecmemis partiden duser', async () => {
  const ilac = (await admin.post('/api/ilaclar', { ad: 'Miad Testi', satis_fiyati: 10 })).data;
  await admin.post(`/api/ilaclar/${ilac.id}/stok`, { tip: 'giris', adet: 3, parti_no: 'ESKI', skt: '2020-01-01' });
  let r = await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: ilac.id, adet: 1 }] });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /miadı geçmiş/);
  assert.equal((await kasiyer.post('/api/satislar/onizleme', { kalemler: [{ ilac_id: ilac.id, adet: 1 }] })).status, 400);
  await admin.post(`/api/ilaclar/${ilac.id}/stok`, { tip: 'giris', adet: 2, parti_no: 'YENI', skt: '2099-01-01' });
  assert.equal((await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: ilac.id, adet: 3 }] })).status, 400, 'satilabilir 2 kutu var');
  r = await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: ilac.id, adet: 2 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const partiler = (await admin.get(`/api/ilaclar/${ilac.id}/partiler`)).data;
  assert.equal(partiler.find((p) => p.parti_no === 'ESKI').miktar, 3, 'miadi gecmis partiye dokunulmadi');
  assert.equal(partiler.find((p) => p.parti_no === 'YENI')?.miktar ?? 0, 0, 'satis yeni partiden dustu');
});

test('kasiyer veresiye limitini degistiremez, depo iade maliyetlerini goremez; CSV formul calistirmaz', async () => {
  const m = (await admin.post('/api/musteriler', { ad_soyad: '=HYPERLINK("http://x","tikla")', veresiye_limiti: 100 })).data;
  const guncel = { ad_soyad: m.ad_soyad, telefon: '05551234567' };
  assert.equal((await kasiyer.put(`/api/musteriler/${m.id}`, { ...guncel, veresiye_limiti: null })).status, 403);
  assert.equal((await kasiyer.put(`/api/musteriler/${m.id}`, { ...guncel, veresiye_limiti: 99999 })).status, 403);
  assert.equal((await kasiyer.put(`/api/musteriler/${m.id}`, { ...guncel, veresiye_limiti: 100 })).status, 200, 'limit ayniysa diger alanlar guncellenir');
  assert.equal((await admin.put(`/api/musteriler/${m.id}`, { ...guncel, veresiye_limiti: 250 })).data.veresiye_limiti, 250);
  assert.equal((await kasiyer.get('/api/depo-iade/adaylar')).status, 403);
  assert.equal((await admin.get('/api/depo-iade/adaylar')).status, 200);
  const csv = (await admin.get('/api/musteriler/disa-aktar')).data;
  assert.ok(csv.includes("'=HYPERLINK"), 'formul metne cevrildi');
  assert.ok(!/(^|;)=HYPERLINK/m.test(csv));
});

test('bozuk veri 500 yerine anlasilir hata doner; kullanilan tedarikci silinemez', async () => {
  assert.equal((await admin.post('/api/satislar', { kalemler: [null] })).status, 400);
  assert.equal((await admin.post('/api/ilaclar', { ad: ['x'], satis_fiyati: 1 })).status, 400);
  assert.equal((await admin.post('/api/takip/raporlar', { musteri_id: { $ne: 1 } })).status, 400);
  assert.equal((await admin.get('/api/raporlar/en-cok-satan?limit=1e99')).status, 200);
  const t = (await admin.post('/api/tedarikciler', { firma_adi: 'Silinemez Depo' })).data;
  const s = await admin.post('/api/siparisler', { tedarikci_id: t.id, kalemler: [{ ilac_id: 1, istenen_adet: 1 }] });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  const sil = await admin.del(`/api/tedarikciler/${t.id}`);
  assert.equal(sil.status, 409);
  assert.match(sil.data.error, /kullanıldığı için/);
});

test('stok, transfer, emanet ve kasa hareketi: bozuk metin ya da olmayan sube sunucu hatasi vermez, kayit olusmaz', async () => {
  const stokOnce = (await admin.get('/api/ilaclar/1')).data.stok;
  const denemeler = [
    ['post', '/api/ilaclar/1/stok', { tip: 'giris', adet: 1, sube_id: 9999 }, 404],
    ['post', '/api/ilaclar/1/stok', { tip: 'giris', adet: 1, sube_id: 'abc' }, 404],
    ['post', '/api/ilaclar/1/stok', { tip: 'giris', adet: 1, aciklama: { a: 1 } }, 400],
    ['post', '/api/ilaclar/1/stok', { tip: 'giris', adet: 1, aciklama: 'x'.repeat(301) }, 400],
    ['post', '/api/ilaclar/1/stok', { tip: 'giris', adet: 1, parti_no: { a: 1 } }, 400],
    ['post', '/api/ilaclar/1/stok', { tip: 'giris', adet: 1, skt: 20300101 }, 400],
    ['post', '/api/ilaclar/1/stok', { tip: 'giris', adet: 1e15 }, 400],
    ['post', '/api/ilaclar/1/stok', { tip: 'giris', adet: 1000001 }, 400],
    ['post', '/api/transferler', { hedef_sube_id: 2, kalemler: [{ ilac_id: 1, adet: 1 }], aciklama: { a: 1 } }, 400],
    ['post', '/api/transferler', { hedef_sube_id: 2, kalemler: [{ ilac_id: 1, adet: 1 }], aciklama: 'x'.repeat(301) }, 400],
    ['post', '/api/emanetler', { yon: 'alinan', karsi_eczane: 'X', ilac_id: 1, adet: 1, telefon: { a: 1 } }, 400],
    ['post', '/api/emanetler', { yon: 'alinan', karsi_eczane: 'X', ilac_id: 1, adet: 1, notlar: [1] }, 400],
    ['post', '/api/emanetler', { yon: 'alinan', karsi_eczane: { a: 1 }, ilac_id: 1, adet: 1 }, 400],
    ['post', '/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: 1, aciklama: { a: 1 } }, 400]
  ];
  for (const [yontem, yol, govde, beklenen] of denemeler) {
    const r = await admin[yontem](yol, govde);
    assert.equal(r.status, beklenen, `${yol} ${JSON.stringify(govde).slice(0, 80)} -> ${JSON.stringify(r.data)}`);
  }
  assert.equal((await admin.get('/api/ilaclar/1')).data.stok, stokOnce, 'reddedilen istekler stogu degistirmedi');
  // Gecerli istekler calismaya devam eder
  assert.equal((await admin.post('/api/ilaclar/1/stok', { tip: 'giris', adet: 2, aciklama: 'Sayım farkı', parti_no: 'GV1', skt: '2031-05-31' })).status, 200);
  assert.equal((await admin.post('/api/ilaclar/1/stok', { tip: 'cikis', adet: 2, sube_id: 1 })).status, 200);
  assert.equal((await admin.post('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: 1, aciklama: 'Bozuk para' })).status, 201);
  const emanet = await admin.post('/api/emanetler', { yon: 'alinan', karsi_eczane: 'Komşu Eczane', ilac_id: 1, adet: 1, telefon: '0212 000 00 00', notlar: 'yarın iade' });
  assert.equal(emanet.status, 201, JSON.stringify(emanet.data));
});

test('takvimde olmayan tarih (2026-13-45, 2026-02-30) kabul edilmez', async () => {
  const { gecerliGun, GUN_DENETIMI } = require('../server/zaman');
  for (const iyi of ['2026-12-06', '2028-02-29', '0001-01-01', '9999-12-31']) assert.equal(gecerliGun(iyi), true, iyi);
  for (const kotu of ['2026-13-45', '2026-02-30', '2027-02-29', '2026-00-10', '2026-1-1', '06.12.2026', '', null, undefined, 20261206, {}, ['2026-12-06']]) {
    assert.equal(gecerliGun(kotu), false, String(kotu));
    assert.equal(GUN_DENETIMI.test(kotu), false, String(kotu));
  }
  const cek = (vade, duzenleme) => admin.post('/api/cek-senet', { tur: 'cek', yon: 'alinan', taraf: 'Deneme', tutar: 100, vade_tarihi: vade, duzenleme_tarihi: duzenleme });
  assert.equal((await cek('2026-13-45')).status, 400);
  assert.equal((await cek('2026-02-30')).status, 400);
  assert.equal((await cek('2027-01-15', '2026-02-31')).status, 400);
  assert.equal((await cek('2027-01-15', '2026-12-01')).status, 201);
  assert.equal((await admin.post('/api/ilaclar/1/stok', { tip: 'giris', adet: 1, skt: '2030-02-30' })).status, 400);
  assert.equal((await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], recete_tarihi: '2026-13-01' })).status, 400);
});

test('musteri karti: gecersiz ya da tekrarli TC ve bozuk metin kabul edilmez; eski bozuk TCli karta satis yapilabilir', async () => {
  const { db } = require('../server/db');
  const yeni = (govde) => admin.post('/api/musteriler', govde);
  for (const tc_no of ['abc', '12345', '01234567890', '123456789012', { a: 1 }, 1.5]) {
    assert.equal((await yeni({ ad_soyad: 'TC Deneme', tc_no })).status, 400, JSON.stringify(tc_no));
  }
  const ilk = await yeni({ ad_soyad: 'Ayşe Örnek', tc_no: ' 10000000146 ' });
  assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
  assert.equal(ilk.data.tc_no, '10000000146', 'bosluklar atilir');
  const ayni = await yeni({ ad_soyad: 'Ayşe Ornek', tc_no: '10000000146' });
  assert.equal(ayni.status, 409);
  assert.match(ayni.data.error, /Ayşe Örnek/);
  assert.equal((await yeni({ ad_soyad: 'Sayı TC', tc_no: 10000000146 })).status, 409, 'sayi olarak gelen TC de ayni sayilir');
  const sayi = await yeni({ ad_soyad: 'Sayı TC', tc_no: 20000000292 });
  assert.equal(sayi.status, 201);
  assert.equal(sayi.data.tc_no, '20000000292', 'sayi metne cevrilir (".0" eklenmez)');
  // Baska kartin TCsi guncellemeyle de alinamaz; kendi TCsi degismeden kart duzenlenebilir
  assert.equal((await admin.put(`/api/musteriler/${sayi.data.id}`, { ad_soyad: 'Sayı TC', tc_no: '10000000146' })).status, 409);
  assert.equal((await admin.put(`/api/musteriler/${ilk.data.id}`, { ad_soyad: 'Ayşe Örnek', tc_no: '10000000146', telefon: '0555 000 00 00' })).status, 200);

  for (const govde of [{ ad_soyad: 'x'.repeat(121) }, { ad_soyad: 'A', telefon: { a: 1 } }, { ad_soyad: 'A', telefon: 'x'.repeat(41) }, { ad_soyad: 'A', email: 'degil' },
    { ad_soyad: 'A', adres: 'x'.repeat(501) }, { ad_soyad: 'A', saglik_notu: ['x'] }]) {
    assert.equal((await yeni(govde)).status, 400, JSON.stringify(govde).slice(0, 60));
  }
  assert.equal((await yeni({ ad_soyad: 'E Posta', email: 'hasta@ornek.com', adres: 'Örnek Mah. 1. Sk.' })).status, 201);

  // Baska programdan gelmis bozuk TCli eski kart: duzenlenebilir ve o musteriye satis yapilabilir
  const eski = Number(db.prepare("INSERT INTO musteriler (ad_soyad, tc_no) VALUES ('Eski Kayıt', 'TC-YOK')").run().lastInsertRowid);
  assert.equal((await admin.put(`/api/musteriler/${eski}`, { ad_soyad: 'Eski Kayıt', tc_no: 'TC-YOK', telefon: '0212 000 00 00' })).status, 200, 'degismeyen eski TC engel olmaz');
  const satis = await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], musteri_id: eski });
  assert.equal(satis.status, 201, JSON.stringify(satis.data));
  assert.equal(satis.data.hasta_tc ?? null, null, 'bozuk TC satisa yazilmaz');
  assert.equal((await admin.put(`/api/musteriler/${eski}`, { ad_soyad: 'Eski Kayıt', tc_no: 'YENI-BOZUK' })).status, 400, 'yeni girilen TC denetlenir');
});

test('gider, gorev, kalite, olcum, kullanici ve kampanya: bozuk tarih, dev tutar ve nesne metin kabul edilmez', async () => {
  const N = { a: 1 };
  const partiId = require('../server/db').db.prepare('SELECT id FROM ilac_partileri WHERE sube_id = 1 AND miktar > 0 LIMIT 1').get().id;
  const denemeler = [
    ['/api/giderler', { kategori: 'kira', tutar: 1, tarih: '2026-13-45' }],
    ['/api/giderler', { kategori: 'kira', tutar: 1, tarih: '2026-02-30' }],
    ['/api/giderler', { kategori: 'kira', tutar: 1e300, tarih: '2026-12-01' }],
    ['/api/giderler', { kategori: 'kira', tutar: 1, tarih: '2026-12-01', aciklama: 'x'.repeat(501) }],
    ['/api/gorevler', { baslik: 'x'.repeat(201) }],
    ['/api/gorevler', { baslik: 'x', aciklama: 'x'.repeat(2001) }],
    ['/api/kalite/sicaklik', { sicaklik: 5, dolap: N }],
    ['/api/kalite/sicaklik', { sicaklik: 5, notlar: N }],
    ['/api/kalite/imhalar', { yontem: 'diger', tanik: N, kalemler: [{ parti_id: partiId, adet: 1 }] }],
    ['/api/kalite/imhalar', { yontem: 'diger', aciklama: 'x'.repeat(501), kalemler: [{ parti_id: partiId, adet: 1 }] }],
    ['/api/kullanicilar', { kullanici_adi: 'nesne1', sifre: 'IlkSifre2026', ad_soyad: N, rol: 'kasiyer', sube_id: 1 }],
    ['/api/kullanicilar', { kullanici_adi: N, sifre: 'IlkSifre2026', ad_soyad: 'A B', rol: 'kasiyer', sube_id: 1 }],
    ['/api/kampanyalar', { ad: N, tip: 'yuzde', hedef_tip: 'tumu', indirim_yuzdesi: 10 }],
    ['/api/kampanyalar', { ad: 'x'.repeat(121), tip: 'yuzde', hedef_tip: 'tumu', indirim_yuzdesi: 10 }]
  ];
  for (const [yol, govde] of denemeler) {
    const r = await admin.post(yol, govde);
    assert.equal(r.status, 400, `${yol} ${JSON.stringify(govde).slice(0, 70)} -> ${r.status} ${JSON.stringify(r.data).slice(0, 80)}`);
  }
  // Olcum notu nesne gelirse "[object Object]" yazilmaz
  const musteri = (await admin.post('/api/musteriler', { ad_soyad: 'Ölçüm Hastası' })).data;
  const olcum = await admin.post('/api/takip/olcumler', { musteri_id: musteri.id, tip: 'tansiyon', deger1: 120, deger2: 80, notlar: N });
  assert.equal(olcum.status, 201, JSON.stringify(olcum.data));
  assert.equal(olcum.data.notlar, null);
  // Gecerli kayitlar calismaya devam eder
  const gider = await admin.post('/api/giderler', { kategori: 'kira', tutar: '1500,5'.replace(',', '.'), tarih: '2026-12-01', aciklama: 'Aralık kirası' });
  assert.equal(gider.status, 201, JSON.stringify(gider.data));
  assert.equal(gider.data.tutar, 1500.5);
  assert.equal((await admin.put(`/api/giderler/${gider.data.id}`, { kategori: 'kira', tutar: 1600, tarih: '2026-13-01' })).status, 400);
  assert.equal((await admin.post('/api/gorevler', { baslik: 'Raf düzeni', aciklama: 'Üst raflar' })).status, 201);
  assert.equal((await admin.post('/api/kalite/sicaklik', { sicaklik: 5, dolap: 'Aşı dolabı', notlar: 'sabah' })).status, 201);
  assert.equal((await admin.post('/api/kampanyalar', { ad: 'Kış kampanyası', tip: 'yuzde', hedef_tip: 'tumu', indirim_yuzdesi: 10 })).status, 201);
});

test('tedarikci hareketi, alis iadesi ve nobet: akil disi tutar, olmayan gun ve nesne metin kabul edilmez', async () => {
  const N = { a: 1 };
  const ted = (await admin.post('/api/tedarikciler', { firma_adi: 'Sınır Deposu' })).data;
  const bakiyeOnce = (await admin.post('/api/muhasebe/alis-iadesi', { tedarikci_id: ted.id, tutar: 1 })).data.bakiye;
  const denemeler = [
    ['/api/muhasebe/alis-iadesi', { tedarikci_id: ted.id, tutar: 1e300 }],
    ['/api/muhasebe/alis-iadesi', { tedarikci_id: ted.id, tutar: 1e9 + 1 }],
    [`/api/tedarikciler/${ted.id}/hareketler`, { tip: 'odeme', tutar: 1e300 }],
    [`/api/tedarikciler/${ted.id}/hareketler`, { tip: 'fatura', tutar: 1e10 }],
    [`/api/tedarikciler/${ted.id}/hareketler`, { tip: 'odeme', tutar: 5, belge_no: N }],
    [`/api/tedarikciler/${ted.id}/hareketler`, { tip: 'odeme', tutar: 5, aciklama: 'x'.repeat(501) }],
    ['/api/nobetler', { tarih: '2026-13-45' }],
    ['/api/nobetler', { tarih: '2027-02-30' }],
    ['/api/nobetler', { tarih: '2027-01-05', notlar: N }]
  ];
  for (const [yol, govde] of denemeler) {
    const r = await admin.post(yol, govde);
    assert.equal(r.status, 400, `${yol} ${JSON.stringify(govde)} -> ${r.status} ${JSON.stringify(r.data).slice(0, 80)}`);
  }
  const hareket = await admin.post(`/api/tedarikciler/${ted.id}/hareketler`, { tip: 'fatura', tutar: 2500.75, belge_no: 'A-12', aciklama: 'Aralık faturası' });
  assert.equal(hareket.status, 201, JSON.stringify(hareket.data));
  assert.ok(Number.isFinite(hareket.data.bakiye) && Math.abs(hareket.data.bakiye - (bakiyeOnce + 2500.75)) < 0.001, 'bakiye reddedilen isteklerden etkilenmedi');
  assert.equal((await admin.post('/api/nobetler', { tarih: '2027-01-05', notlar: 'Gece nöbeti' })).status, 201);
});
