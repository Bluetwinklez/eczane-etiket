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
