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
  assert.equal((await c.post('/api/auth/iki-adim/etkinlestir', { kod: T.kodUret(k.sir) })).status, 200);
  await c.post('/api/auth/logout');
  const kod = T.kodUret(k.sir);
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
  const guncel = { ad_soyad: m.ad_soyad, telefon: '0555' };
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
