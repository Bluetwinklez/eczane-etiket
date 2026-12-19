// Recete Kontrol: bekleyen numaralarin Medula'dan doldurulmasi (sahte Medula sunucusuyla; canli Medula denenmedi).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const kamuXml = require('../server/kamu/xml');
const { db } = require('../server/db');

let sunucu;
let admin;
let eczaci;
let kasiyer;
let istekler = [];
let cevap = () => '';

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  kamuXml.ayarla({
    fetch: async (url, secenek) => {
      istekler.push({ url, ...secenek });
      const c = cevap(url, secenek);
      return { ok: c.status ? c.status < 400 : true, status: c.status || 200, text: async () => c.govde ?? c };
    }
  });
});
after(async () => {
  delete process.env.MEDULA_KULLANICI;
  delete process.env.MEDULA_SIFRE;
  await sunucu.kapat();
});

const yanit = (no, ilaclar) => `<?xml version="1.0"?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>
  <ns2:gunlukStokBilgisiSorgulamaResponse xmlns:ns2="http://servisler.ws.eczane.gss.sgk.gov.tr"><gunlukStokBilgisiSorgulamaReturn>
    <sonucKodu>0</sonucKodu><sonucMesaji>İşlem başarılı</sonucMesaji>
    <receteListesi><receteNo>${no}</receteNo><receteTarihi>05.12.2026</receteTarihi><ilacAlimTarihi>05.12.2026</ilacAlimTarihi><kapsamTuru>1</kapsamTuru>
      <receteTuru>1</receteTuru><toplamTutar>100</toplamTutar><odenecekTutar>90</odenecekTutar></receteListesi>
    ${ilaclar.map((i) => `<receteIlacListesi><receteNo>${no}</receteNo><barkod>${i.barkod}</barkod><adet>${i.adet}</adet><raporlu>${i.raporlu ? 'E' : 'H'}</raporlu><toplamTutar>50</toplamTutar><ilacAdi>${i.ad}</ilacAdi></receteIlacListesi>`).join('')}
  </gunlukStokBilgisiSorgulamaReturn></ns2:gunlukStokBilgisiSorgulamaResponse></S:Body></S:Envelope>`;

const kayit = async (no) => {
  const l = (await eczaci.get('/api/recete-kontrol?q=' + no)).data.liste[0];
  return (await eczaci.get('/api/recete-kontrol/' + l.id)).data;
};

test('bekleyen numara: Medula kapaliyken aga cikilmaz; baglanti hazirsa doldurulur, kontrol edilir', async () => {
  const parol = db.prepare("SELECT id, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  const l = await eczaci.post('/api/recete-kontrol/liste', { metin: 'Bugünküler: 1A2B3C, ZZ9Z9Z' });
  assert.equal(l.status, 201);

  // Kapali: yalnizca yerel kayitlara bakilir, istek gitmez
  istekler = [];
  let r = await eczaci.post('/api/recete-kontrol/medula-doldur', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(istekler.length, 0);
  assert.deepEqual(r.data.doldurulan, []);
  assert.deepEqual(r.data.bulunamayan.sort(), ['1A2B3C', 'ZZ9Z9Z']);
  assert.match(r.data.uyari, /Medula bağlantısı kurulu değil/);

  // Bozuk girdi
  assert.equal((await eczaci.post('/api/recete-kontrol/medula-doldur', { gun: 0 })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol/medula-doldur', { gun: 8 })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol/medula-doldur', { ids: 'x' })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol/medula-doldur', { ids: [1.5] })).status, 400);

  // Hazir (kullanici bilgileri ve eczane kodu var): son gunler sorgulanir
  await admin.put('/api/kamu/medula/ayar', { mod: 'test', eczane_kodu: '12345678' });
  process.env.MEDULA_KULLANICI = '1234567890';
  process.env.MEDULA_SIFRE = 'deneme';
  cevap = () => yanit('1A2B3C', [{ barkod: parol.barkod, adet: 2, ad: 'PAROL 500 MG', raporlu: false }, { barkod: '8690000000777', adet: 1, ad: 'BİLİNMEYEN İLAÇ', raporlu: true }]);
  istekler = [];
  r = await eczaci.post('/api/recete-kontrol/medula-doldur', { gun: 2 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(istekler.length, 2, 'ZZ9Z9Z bulunamadigi icin iki gun de sorgulanir');
  assert.match(istekler[0].url, /sgkt\.sgk\.gov\.tr/, 'test modunda SGK test sunucusu');
  assert.match(istekler[0].body, /<eczaneKodu>12345678<\/eczaneKodu>/);
  assert.deepEqual(r.data.doldurulan.map((d) => [d.recete_no, d.kaynak, d.ilac_sayisi]), [['1A2B3C', 'medula', 2]]);
  assert.deepEqual(r.data.bulunamayan, ['ZZ9Z9Z']);
  assert.equal(r.data.medula.sorgulanan_gun.length, 2);
  const k = await kayit('1A2B3C');
  assert.equal(k.recete_tarihi, '2026-12-05');
  assert.equal(k.rapor.var, true, 'raporlu ilac -> recetede rapor var');
  assert.equal(k.kalemler[0].ilac_id, parol.id);
  assert.equal(k.kalemler[0].adet, 2);
  assert.equal(k.kalemler[1].ad, 'BİLİNMEYEN İLAÇ');
  assert.ok(k.sonuc, 'kontrol edildi');
  // Test modu canli kayit yapmaz: satis olusmaz
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM medula_receteler WHERE recete_no = '1A2B3C'").get().n, 0);

  // Dolu kayit ikinci kez doldurulmaz (elle girilen bilgiler ezilmez)
  r = await eczaci.post('/api/recete-kontrol/medula-doldur', { gun: 1 });
  assert.deepEqual(r.data.doldurulan, []);

  // Medula hatasi: 500 degil, anlasilir uyari
  cevap = () => ({ status: 500, govde: '<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><S:Fault><faultcode>S:Client</faultcode><faultstring>Kullanıcı adı veya şifre hatalı</faultstring></S:Fault></S:Body></S:Envelope>' });
  r = await eczaci.post('/api/recete-kontrol/medula-doldur', { gun: 1 });
  assert.equal(r.status, 200);
  assert.match(r.data.uyari, /Medula sorgusu başarısız/);
  assert.deepEqual(r.data.bulunamayan, ['ZZ9Z9Z']);
});

test('daha once Medula ile satis olarak alinmis recete agsiz doldurulur; kasiyer de doldurabilir', async () => {
  const parol = db.prepare("SELECT id, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  await admin.put('/api/kamu/medula/ayar', { mod: 'canli', eczane_kodu: '12345678' });
  cevap = () => yanit('YR3L01', [{ barkod: parol.barkod, adet: 1, ad: 'PAROL 500 MG', raporlu: false }]);
  const e = await admin.post('/api/kamu/medula/esitle', { tarih: '2026-12-05' });
  assert.equal(e.data.aktarilan, 1, JSON.stringify(e.data));
  await admin.put('/api/kamu/medula/ayar', { mod: 'kapali' });
  await eczaci.post('/api/recete-kontrol/liste', { metin: 'YR3L01' });
  istekler = [];
  const r = await kasiyer.post('/api/recete-kontrol/medula-doldur', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(istekler.length, 0);
  assert.deepEqual(r.data.doldurulan.map((d) => [d.recete_no, d.kaynak]), [['YR3L01', 'yerel']]);
  const k = await kayit('YR3L01');
  assert.equal(k.kalemler[0].ilac_id, parol.id);
  assert.equal(k.recete_tarihi, '2026-12-05');
});

test('basvuru sayfalari: hazir kayitlar dogrulanmamis gelir; eczaci duzeltir ve ekler, kasiyer yalnizca okur', async () => {
  const l = (await kasiyer.get('/api/recete-kontrol/basvuru')).data;
  assert.equal(l.turler.medula_uyari, 'Medula uyarıları');
  const uyari = l.kayitlar.filter((x) => x.tur === 'medula_uyari');
  const brans = l.kayitlar.filter((x) => x.tur === 'brans_rapor');
  assert.ok(uyari.length >= 8);
  assert.ok(brans.length >= 5);
  assert.ok(l.kayitlar.every((x) => x.kaynak === 'baslangic' && x.dogrulandi === 0), 'hazir kayitlar dogrulanmamis');
  assert.ok(uyari.every((x) => x.kod === null), 'uydurma Medula kodu yok');
  assert.ok(brans.some((x) => /Klopidogrel/.test(x.baslik) && /kardiyoloji/.test(x.metin)));
  // Arama Turkce harf farki gozetmez
  assert.ok((await kasiyer.get('/api/recete-kontrol/basvuru?q=' + encodeURIComponent('RAPOR BULUNAMADI'))).data.kayitlar.some((x) => x.baslangic_kod === 'm-rapor-yok'));
  assert.equal((await kasiyer.get('/api/recete-kontrol/basvuru?tur=yok')).status, 400);
  assert.equal((await kasiyer.get('/api/recete-kontrol/basvuru?tur=brans_rapor')).data.kayitlar.length, brans.length);

  const hazir = uyari[0];
  assert.equal((await kasiyer.put(`/api/recete-kontrol/basvuru/${hazir.id}`, { baslik: 'x' })).status, 403);
  const d = await eczaci.put(`/api/recete-kontrol/basvuru/${hazir.id}`, { kod: '1234', baslik: hazir.baslik, metin: 'Eczanemizde kontrol: e-reçete tarihine bakın.', dogrulandi: true });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.equal(d.data.dogrulandi, 1);
  assert.equal(d.data.kod, '1234');
  assert.ok(d.data.guncelleyen);
  assert.equal(d.data.tur, 'medula_uyari', 'tur degistirilemez');
  assert.equal((await eczaci.del(`/api/recete-kontrol/basvuru/${hazir.id}`)).status, 409, 'hazir kayit silinmez');

  // Bozuk girdi
  assert.equal((await eczaci.post('/api/recete-kontrol/basvuru', { tur: 'baska', baslik: 'x' })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol/basvuru', { tur: 'brans_rapor', baslik: '' })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol/basvuru', { tur: 'brans_rapor', baslik: 'x', metin: 'a'.repeat(2001) })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol/basvuru', { tur: 'brans_rapor', baslik: { a: 1 } })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol/basvuru', { tur: 'brans_rapor', baslik: 'x', dogrulandi: 'evet' })).status, 400);
  assert.equal((await eczaci.put('/api/recete-kontrol/basvuru/999999', { baslik: 'x' })).status, 404);

  const y = await eczaci.post('/api/recete-kontrol/basvuru', { tur: 'brans_rapor', baslik: 'Statinler', metin: 'Kardiyoloji, iç hastalıkları (SUT 4.2.28 — eczacı doğruladı)', dogrulandi: true });
  assert.equal(y.status, 201);
  assert.equal(y.data.kaynak, 'eczaci');
  assert.equal((await kasiyer.del(`/api/recete-kontrol/basvuru/${y.data.id}`)).status, 403);
  assert.equal((await eczaci.del(`/api/recete-kontrol/basvuru/${y.data.id}`)).status, 204);
});

test('adim f: anahtar aciksa canli Medula esitlemesindeki receteler otomatik kontrol edilir; kapaliysa eklenmez', async () => {
  const parol = db.prepare("SELECT id, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  await admin.put('/api/kamu/medula/ayar', { mod: 'canli', eczane_kodu: '12345678' });
  process.env.MEDULA_KULLANICI = '1234567890';
  process.env.MEDULA_SIFRE = 'deneme';
  const say = (no) => db.prepare('SELECT COUNT(*) AS n FROM recete_kontrolleri WHERE recete_no = ?').get(no).n;
  // Kapali (varsayilan): esitleme recete kontrol kaydi acmaz
  assert.equal((await eczaci.get('/api/recete-kontrol/kurallar')).data.ayar.medula_otomatik, false);
  cevap = () => yanit('OTO1AA', [{ barkod: parol.barkod, adet: 1, ad: 'PAROL 500 MG', raporlu: false }]);
  let e = await admin.post('/api/kamu/medula/esitle', { tarih: '2026-12-04' });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  assert.equal(say('OTO1AA'), 0);
  assert.equal(e.data.recete_kontrol.kapali, true);
  // Acik: yeni recete eklenir ve kontrol edilir; bekleyen kayit doldurulur
  assert.equal((await admin.put('/api/recete-kontrol/ayar', { medula_otomatik: true })).status, 200);
  await eczaci.post('/api/recete-kontrol/liste', { metin: 'OTO3CC' });
  cevap = () => yanit('OTO2BB', [{ barkod: parol.barkod, adet: 2, ad: 'PAROL 500 MG', raporlu: true }]).replace('</gunlukStokBilgisiSorgulamaReturn>',
    '<receteListesi><receteNo>OTO3CC</receteNo><receteTarihi>05.12.2026</receteTarihi><ilacAlimTarihi>05.12.2026</ilacAlimTarihi><receteTuru>1</receteTuru><toplamTutar>10</toplamTutar><odenecekTutar>10</odenecekTutar></receteListesi>' +
    `<receteIlacListesi><receteNo>OTO3CC</receteNo><barkod>${parol.barkod}</barkod><adet>1</adet><raporlu>H</raporlu><toplamTutar>10</toplamTutar><ilacAdi>PAROL</ilacAdi></receteIlacListesi></gunlukStokBilgisiSorgulamaReturn>`);
  e = await admin.post('/api/kamu/medula/esitle', { tarih: '2026-12-05' });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  assert.deepEqual(e.data.recete_kontrol, { eklenen: 1, doldurulan: 1, atlanan: 0, hatali: 0 });
  const k = db.prepare("SELECT * FROM recete_kontrolleri WHERE recete_no = 'OTO2BB'").get();
  assert.ok(k.sonuc);
  assert.equal(JSON.parse(k.rapor).var, true);
  assert.equal(JSON.parse(k.kalemler)[0].ilac_id, parol.id);
  assert.equal(say('OTO3CC'), 1, 'bekleyen kayit doldurulur, yenisi acilmaz');
  assert.ok(db.prepare("SELECT sonuc FROM recete_kontrolleri WHERE recete_no = 'OTO3CC'").get().sonuc);
  // Ikinci esitleme ayni receteleri yeniden eklemez
  await admin.post('/api/kamu/medula/esitle', { tarih: '2026-12-05' });
  assert.equal(say('OTO2BB'), 1);
  // Test modunda (canli degil) hic calismaz
  await admin.put('/api/kamu/medula/ayar', { mod: 'test' });
  cevap = () => yanit('OTO4DD', [{ barkod: parol.barkod, adet: 1, ad: 'PAROL', raporlu: false }]);
  await admin.post('/api/kamu/medula/esitle', { tarih: '2026-12-06' });
  assert.equal(say('OTO4DD'), 0);
  await admin.put('/api/recete-kontrol/ayar', { medula_otomatik: false });
  await admin.put('/api/kamu/medula/ayar', { mod: 'kapali' });
});
