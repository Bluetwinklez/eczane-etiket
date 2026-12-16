const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-gecmis-'));
process.env.ECZAM_FATURA_KLASORU = klasor;
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(klasor, 'olmayan-ayar');
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yedekVerisi, geriYukle } = require('../server/yedek');

const SAYFA = 'data:image/jpeg;base64,' + Buffer.from([255, 216, 255, 224, 9, 255, 217]).toString('base64');

let s;
let eczaci;
let admin;
let kasiyer;

test.before(async () => {
  s = await sunucuBaslat();
  eczaci = await girisliIstemci(s.base, 'eczaci');
  admin = await girisliIstemci(s.base, 'admin');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
});

test.after(async () => {
  await s?.kapat();
  fs.rmSync(klasor, { recursive: true, force: true });
});

async function istek(istemci, method, yol, govde, ekBaslik = {}) {
  const headers = { Cookie: istemci.cerez(), ...ekBaslik };
  if (govde !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(s.base + yol, {
    method,
    headers,
    body: govde !== undefined ? JSON.stringify(govde) : undefined
  });
  const ct = res.headers.get('content-type') || '';
  const data = res.status === 204 ? null : ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, data, headers: res.headers };
}

test('iki düzenleme revizyon çakışmasında ikincisi 409 döner ve satır kimliği korunur', async () => {
  const olusan = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo A', fatura_no: 'GEC-2026-001', tarih: '2026-12-05', toplam: 110
  });
  assert.equal(olusan.status, 201);
  assert.equal(olusan.data.revizyon, 1);

  const ilkKayit = await eczaci.put(`/api/faturalar/${olusan.data.id}`, {
    revizyon: 1,
    gerekce: 'İlk kalem girişi',
    kdv_haric: 100,
    kdv: 10,
    toplam: 110,
    kalemler: [
      { urun_adi: 'Deneme Urun 1', miktar: 2, birim_fiyat: 50, kdv_orani: 10, kdv_tutari: 10, tutar: 100 }
    ]
  });
  assert.equal(ilkKayit.status, 200);
  assert.equal(ilkKayit.data.revizyon, 2);

  const detay = (await eczaci.get(`/api/faturalar/${olusan.data.id}`)).data;
  assert.equal(detay.revizyon, 2);
  const satirId = detay.kalemler[0].id;
  assert.ok(satirId > 0);

  // Aynı revizyonla iki düzenleme: ilki başarılı, ikincisi 409 revizyon çakışması
  const ilkDuzenleme = await eczaci.put(`/api/faturalar/${olusan.data.id}`, {
    revizyon: 2,
    gerekce: 'Not güncellendi',
    notlar: 'Birinci kullanıcı notu',
    kalemler: [{ ...detay.kalemler[0], urun_adi: 'Deneme Urun 1 Guncel' }]
  });
  assert.equal(ilkDuzenleme.status, 200);
  assert.equal(ilkDuzenleme.data.revizyon, 3);

  const ikinciDuzenleme = await eczaci.put(`/api/faturalar/${olusan.data.id}`, {
    revizyon: 2,
    notlar: 'İkinci kullanıcı notu'
  });
  assert.equal(ikinciDuzenleme.status, 409);
  assert.equal(ikinciDuzenleme.data.kod, 'revizyon_cakismasi');
  assert.equal(ikinciDuzenleme.data.guncel_revizyon, 3);

  // Eski satır kimliği korunmuş olmalı
  const guncel = (await eczaci.get(`/api/faturalar/${olusan.data.id}`)).data;
  assert.equal(guncel.notlar, 'Birinci kullanıcı notu');
  assert.equal(guncel.kalemler[0].id, satirId);
  assert.equal(guncel.kalemler[0].urun_adi, 'Deneme Urun 1 Guncel');

  // If-Match başlığı ile koşullu yazma ve geçersiz başlık kontrolü
  assert.equal((await istek(eczaci, 'PUT', `/api/faturalar/${olusan.data.id}`, { notlar: 'x' }, { 'If-Match': 'bozuk' })).status, 400);
  assert.equal((await istek(eczaci, 'PUT', `/api/faturalar/${olusan.data.id}`, { notlar: 'x' }, { 'If-Match': '"rev-2"' })).status, 409);
  const ifMatchOk = await istek(eczaci, 'PUT', `/api/faturalar/${olusan.data.id}`, { notlar: 'If-Match ile', gerekce: 'Başlık testi' }, { 'If-Match': '"rev-3"' });
  assert.equal(ifMatchOk.status, 200);
  assert.equal(ifMatchOk.data.revizyon, 4);

  // Geçmiş kayıtları önce/sonra ve gerekçeyle tutulur
  const gecmis = (await eczaci.get(`/api/faturalar/${olusan.data.id}/gecmis`)).data;
  assert.equal(gecmis.revizyon, 4);
  assert.equal(gecmis.kayitlar.length, 4);
  assert.equal(gecmis.kayitlar[0].islem_turu, 'duzenleme');
  assert.equal(gecmis.kayitlar[0].gerekce, 'Başlık testi');
  assert.equal(gecmis.kayitlar[0].onceki.notlar, 'Birinci kullanıcı notu');
  assert.equal(gecmis.kayitlar[0].sonraki.notlar, 'If-Match ile');
});

test('yumuşak iptal gerekçe, revizyon ve olay kaydıyla çalışır ve yedekten geri gelir', async () => {
  const olusan = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo B', fatura_no: 'GEC-2026-002', tarih: '2026-12-06', toplam: 220
  });
  const id = olusan.data.id;

  // Gerekçesiz iptal reddedilir
  assert.equal((await eczaci.post(`/api/faturalar/${id}/iptal`, {})).status, 400);
  assert.equal((await eczaci.post(`/api/faturalar/${id}/iptal`, { gerekce: 'ab' })).status, 400);

  // Yanlış revizyonla iptal 409
  assert.equal((await eczaci.post(`/api/faturalar/${id}/iptal`, { gerekce: 'Hatalı belge kaydı', revizyon: 99 })).status, 409);

  // Geçerli yumuşak iptal
  const iptal = await eczaci.post(`/api/faturalar/${id}/iptal`, { gerekce: 'Mükerrer taslak iptali', revizyon: 1 });
  assert.equal(iptal.status, 200);
  assert.equal(iptal.data.revizyon, 2);
  assert.ok(iptal.data.iptal_tarihi);

  // İkinci kez iptal 409
  assert.equal((await eczaci.post(`/api/faturalar/${id}/iptal`, { gerekce: 'Tekrar iptal' })).status, 409);
  // İptal edilen belge düzenlenemez
  assert.equal((await eczaci.put(`/api/faturalar/${id}`, { notlar: 'değişmemeli' })).status, 409);
  // Varsayılan listede görünmez, durum=iptal ile görünür
  assert.equal((await eczaci.get('/api/faturalar?q=GEC-2026-002')).data.length, 0);
  assert.equal((await eczaci.get('/api/faturalar?durum=iptal&q=GEC-2026-002')).data.length, 1);

  // İptal edilen fatura ekstre karşılaştırmasında etkin belge sayılmaz ve aynı numarayla yeniden elle açılabilir
  const ekstre = await eczaci.post('/api/faturalar/ekstre-karsilastir', {
    tedarikci: 'Deneme Depo B',
    icerik: 'Fatura No;Tarih;Tutar\nGEC-2026-002;2026-12-06;220,00\n'
  });
  assert.equal(ekstre.status, 200);
  assert.equal(ekstre.data.sadece_ekstrede.length, 1);
  assert.equal(ekstre.data.eslesen.length, 0);
  const yeniden = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo B', fatura_no: 'GEC-2026-002', tarih: '2026-12-06', toplam: 220
  });
  assert.equal(yeniden.status, 201);
  assert.equal((await eczaci.del(`/api/faturalar/${yeniden.data.id}`)).status, 204);

  // Yedekleme ve geri yüklemede revizyon ve geçmiş korunur
  const { tablolar, ayarlar } = JSON.parse(JSON.stringify(yedekVerisi()));
  geriYukle(tablolar, ayarlar);
  const gecmis = (await eczaci.get(`/api/faturalar/${id}/gecmis`)).data;
  assert.equal(gecmis.revizyon, 2);
  assert.equal(gecmis.kayitlar[0].islem_turu, 'iptal');
  assert.equal(gecmis.kayitlar[0].gerekce, 'Mükerrer taslak iptali');
});

test('başka şube belge ve görsele erişemez, görsel önbelleği oturumlar arasında yalıtılır ve yabancı köken reddedilir', async () => {
  const foto = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA] });
  assert.equal(foto.status, 201);
  const id = foto.data.id;

  // Görsel yanıtında önbellek yalıtım başlıkları zorunludur
  const sayfaYanit = await istek(eczaci, 'GET', `/api/faturalar/${id}/sayfa/1`);
  assert.equal(sayfaYanit.status, 200);
  const cc = sayfaYanit.headers.get('cache-control') || '';
  assert.match(cc, /no-store/i);
  assert.doesNotMatch(cc, /max-age=86400/i);
  assert.match(sayfaYanit.headers.get('vary') || '', /Cookie/i);

  // Yetkisiz rol (kasiyer) erişemez
  assert.equal((await kasiyer.get(`/api/faturalar/${id}`)).status, 403);
  assert.equal((await kasiyer.get(`/api/faturalar/${id}/sayfa/1`)).status, 403);
  assert.equal((await kasiyer.post(`/api/faturalar/${id}/iptal`, { gerekce: 'Yetkisiz deneme' })).status, 403);

  // Yabancı köken (Origin) başlığıyla yazma isteği reddedilir
  const yabanciKoken = await istek(eczaci, 'PUT', `/api/faturalar/${id}`, { notlar: 'csrf' }, { Origin: 'https://dis-site.example' });
  assert.equal(yabanciKoken.status, 403);
  assert.equal(yabanciKoken.data.kod, 'gecersiz_koken');

  // Başka şube belgeye, görsele, geçmişe, iptale ve silmeye erişemez
  const sube2 = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('Deneme Sube 2')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'admin'").run(sube2);
  try {
    assert.equal((await admin.get(`/api/faturalar/${id}`)).status, 404);
    assert.equal((await admin.get(`/api/faturalar/${id}/sayfa/1`)).status, 404);
    assert.equal((await admin.get(`/api/faturalar/${id}/gecmis`)).status, 404);
    assert.equal((await admin.put(`/api/faturalar/${id}`, { notlar: 'sızma' })).status, 404);
    assert.equal((await admin.post(`/api/faturalar/${id}/iptal`, { gerekce: 'sızma iptali' })).status, 404);
    assert.equal((await admin.del(`/api/faturalar/${id}`)).status, 404);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = 1 WHERE rol = 'admin'").run();
  }
});

test('cari veya stok bağlı belge silinemez ve ters işlem ikinci kez uygulanmaz', async () => {
  const tedId = Number(db.prepare("INSERT INTO tedarikciler(firma_adi, vergi_no) VALUES ('Deneme Depo Cari', '2223334445')").run().lastInsertRowid);
  const ilacId = Number(db.prepare("INSERT INTO ilaclar(ad) VALUES ('Deneme Urun Cari')").run().lastInsertRowid);

  // 1) Cari bağlı fiyat farkı faturası
  const ff = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo Cari', fatura_no: 'FF-2026-001', tarih: '2026-12-07', toplam: 150, belge_tipi: 'fiyat_farki'
  });
  assert.equal(ff.status, 201);
  const cariIslem = await eczaci.post(`/api/faturalar/${ff.data.id}/tedarikci-hesabina-isle`, {
    tedarikci_id: tedId, revizyon: 1, gerekce: 'Fiyat farkı cari kaydı'
  });
  assert.equal(cariIslem.status, 201);
  assert.equal(cariIslem.data.revizyon, 2);

  // Cari bağlı belge silinemez ve düzenlenemez
  const silCari = await eczaci.del(`/api/faturalar/${ff.data.id}`);
  assert.equal(silCari.status, 409);
  assert.equal(silCari.data.kod, 'bagli_mali_hareket');
  const duzenleCari = await eczaci.put(`/api/faturalar/${ff.data.id}`, { notlar: 'değişmemeli', revizyon: 2 });
  assert.equal(duzenleCari.status, 409);
  assert.equal(duzenleCari.data.kod, 'bagli_mali_hareket');

  // Ters işlem gerekçesiz 400; eşzamanlı iki çağrıda yalnızca biri 201, diğeri 409
  assert.equal((await eczaci.post(`/api/faturalar/${ff.data.id}/ters-islem`, {})).status, 400);
  const eszamanli = await Promise.all([
    eczaci.post(`/api/faturalar/${ff.data.id}/ters-islem`, { gerekce: 'Hatalı fiyat farkı iptali', revizyon: 2 }),
    eczaci.post(`/api/faturalar/${ff.data.id}/ters-islem`, { gerekce: 'Hatalı fiyat farkı iptali', revizyon: 2 })
  ]);
  assert.deepEqual(eszamanli.map((r) => r.status).sort(), [201, 409]);

  // Güncel revizyonla bile ikinci kez ters işlem uygulanamaz
  const guncelFf = (await eczaci.get(`/api/faturalar/${ff.data.id}`)).data;
  const ikinciTers = await eczaci.post(`/api/faturalar/${ff.data.id}/ters-islem`, {
    gerekce: 'İkinci ters denemesi', revizyon: guncelFf.revizyon
  });
  assert.equal(ikinciTers.status, 409);
  assert.equal(ikinciTers.data.kod, 'ters_islem_zaten_uygulandi');

  // Cari hareket toplamı ters işlem sonrası net sıfır olur
  const hareketler = db.prepare('SELECT tutar FROM tedarikci_hareketleri WHERE tedarikci_id = ?').all(tedId);
  assert.equal(hareketler.length, 2);
  assert.equal(hareketler.reduce((t, h) => t + h.tutar, 0), 0);

  // Mali hareket izi taşıyan belge ters işlem sonrası bile fiziken silinemez (yumuşak iptal edilebilir)
  assert.equal((await eczaci.del(`/api/faturalar/${ff.data.id}`)).status, 409);
  const yumusakIptal = await eczaci.post(`/api/faturalar/${ff.data.id}/iptal`, {
    gerekce: 'Ters kayıt sonrası belge iptali', revizyon: guncelFf.revizyon
  });
  assert.equal(yumusakIptal.status, 200);

  // 2) Stok bağlı fatura silinemez
  const alis = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo Cari', fatura_no: 'ST-2026-001', tarih: '2026-12-07', toplam: 100
  });
  assert.equal(alis.status, 201);
  const alisKontrol = (await eczaci.get(`/api/faturalar/${alis.data.id}/kontrol`)).data;
  const alisOnay = await eczaci.put(`/api/faturalar/${alis.data.id}`, {
    onayla: true, revizyon: 1, kontrol_onay: alisKontrol.maddeler.filter((m) => m.sorun).map((m) => m.kod)
  });
  assert.equal(alisOnay.status, 200, JSON.stringify(alisOnay.data));
  const kabul = await eczaci.post('/api/mal-kabul', {
    tedarikci_id: tedId, fatura_id: alis.data.id,
    kalemler: [{ ilac_id: ilacId, adet: 2, alis_fiyati: 50 }]
  });
  assert.equal(kabul.status, 201);
  const silStok = await eczaci.del(`/api/faturalar/${alis.data.id}`);
  assert.equal(silStok.status, 409);
  assert.equal(silStok.data.kod, 'bagli_mali_hareket');
});
