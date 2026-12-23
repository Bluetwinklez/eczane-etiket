// SGK web servisi bağlantısı: sahte yerel SOAP sunucusuyla her hata türü, durdurma, bekleme, kilit, eksik gün, yarım gün ve sorun raporu
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, ayarOku, ayarYaz } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const X = require('../server/kamu/xml');
const T = require('../server/kamu/medulaTakip');
const H = require('../server/kamu/medulaHata');
const medula = require('../server/kamu/medula');
const sinama = require('../server/kamu/medulaSinama');

const GIZLI = { kullanici: 'gizlikullanici77', sifre: 'cokGizliSifre99', kod: '87654321', ad: 'AYSE SENTETIK', tc: '12345678901' };
const ASIL = { ...medula.ADRESLER };
let s;
let admin;
let sgk;
let istekler = [];
let cevap;
const kok = () => `http://127.0.0.1:${sgk.address().port}/ws`;
const zarf = (ic) => `<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>${ic}</S:Body></S:Envelope>`;
const gunYaniti = (...receteler) => zarf(`<gunlukStokBilgisiSorgulamaReturn><sonucKodu>0</sonucKodu>${receteler.join('')}</gunlukStokBilgisiSorgulamaReturn>`);
const recete = (no, { adet = 1, tutar = '10', gun = yerelGun(-1) } = {}) => `<receteListesi><receteNo>${no}</receteNo><ilacAlimTarihi>${gun.split('-').reverse().join('.')}</ilacAlimTarihi><receteTuru>1</receteTuru><toplamTutar>${tutar}</toplamTutar></receteListesi>
  <receteIlacListesi><receteNo>${no}</receteNo><barkod>8699504010012</barkod><adet>${adet}</adet><toplamTutar>10</toplamTutar><ilacAdi>${GIZLI.ad}</ilacAdi></receteIlacListesi>`;
const fault = (kod, mesaj) => ({ durum: 500, govde: zarf(`<S:Fault><faultcode>${kod}</faultcode><faultstring>${mesaj}</faultstring></S:Fault>`) });
const istenen = () => istekler.map((g) => /<receteSonIslemTarihi>([^<]+)/.exec(g)[1].split('.').reverse().join('-'));
const say = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
const durum = async () => (await admin.get('/api/kamu/durum')).data.medula;
const temizle = () => db.prepare("DELETE FROM ayarlar WHERE anahtar GLOB 'kamu:medula-*'").run();
const bitene = async () => { for (let i = 0; i < 400 && T.kilitli(1); i++) await new Promise((r) => setTimeout(r, 10)); assert.equal(T.kilitli(1), null); };

before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  sgk = http.createServer((req, res) => {
    let g = '';
    req.on('data', (d) => { g += d; });
    req.on('end', async () => {
      istekler.push(g);
      const c = await cevap(g, req, res);
      if (c === null) return;
      res.writeHead(c.durum || 200, { 'Content-Type': 'text/xml; charset=utf-8', ...c.baslik });
      res.end(c.govde ?? c);
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => sgk.once('listening', r));
  X.ayarla({ bekle: async () => {} });
  process.env.MEDULA_KULLANICI = GIZLI.kullanici;
  process.env.MEDULA_SIFRE = GIZLI.sifre;
});
after(async () => {
  Object.assign(medula.ADRESLER, ASIL);
  delete process.env.MEDULA_KULLANICI;
  delete process.env.MEDULA_SIFRE;
  sgk.closeAllConnections();
  await new Promise((r) => sgk.close(r));
  await s.kapat();
});
beforeEach(async () => {
  temizle();
  istekler = [];
  cevap = () => gunYaniti();
  medula.ADRESLER.canli = kok();
  await admin.put('/api/kamu/medula/ayar', { mod: 'canli', eczane_kodu: GIZLI.kod, otomatik: true });
});

test('sınama: her adım ve hata türü ayrılır; reçete, satış ve stok yazılmaz', async () => {
  const once = [say('satislar'), say('medula_receteler'), say('stok_hareketleri')];
  const sina = async () => (await admin.post('/api/kamu/medula/sina')).data;
  cevap = () => gunYaniti(recete('S1'));
  let r = await sina();
  assert.deepEqual([r.basarili, r.okunan, r.adimlar.map((a) => a.durum)], [true, 1, Array(6).fill('tamam')], JSON.stringify(r));
  assert.equal(istekler.length, 1);

  const bekle = async (c, tur, adim) => {
    cevap = c;
    const x = await sina();
    assert.deepEqual([x.basarili, x.tur, x.adim], [false, tur, adim], JSON.stringify(x));
    assert.ok(x.baslik && x.ne_yapmali);
    return x;
  };
  await bekle(() => ({ durum: 401, govde: '' }), 'kimlik', 'kimlik');
  await bekle(() => ({ durum: 403, govde: '' }), 'tesis', 'kimlik');
  await bekle(() => fault('wsse:FailedAuthentication', 'x'), 'kimlik', 'kimlik');
  r = await bekle(() => fault('S:Client', 'Kullanıcı adı veya şifre hatalı'), 'kimlik', 'kimlik');
  assert.equal(r.sgk_mesaji, 'Kullanıcı adı veya şifre hatalı', 'SGK mesajı olduğu gibi');
  await bekle(() => zarf('<gunlukStokBilgisiSorgulamaReturn><sonucKodu>12</sonucKodu><sonucMesaji>Bu eczane için yetkiniz yok</sonucMesaji></gunlukStokBilgisiSorgulamaReturn>'), 'tesis', 'kimlik');
  await bekle(() => zarf('<gunlukStokBilgisiSorgulamaReturn><sonucKodu>99</sonucKodu><sonucMesaji>Beklenmeyen durum</sonucMesaji></gunlukStokBilgisiSorgulamaReturn>'), 'servis', 'kimlik');
  for (const d of [503, 502, 500]) await bekle(() => ({ durum: d, govde: '' }), 'bakim', 'yanit');
  await bekle(() => '<!DOCTYPE html><html><body>Bakım çalışması</body></html>', 'bakim', 'yanit');
  r = await bekle(() => zarf('<baskaServis><sonuc>1</sonuc></baskaServis>'), 'yanit', 'yanit');
  assert.equal(r.adimlar.find((a) => a.kod === 'kimlik').durum, 'belirsiz');
  await bekle(() => gunYaniti(recete('Y1')).slice(0, -90), 'yarim', 'yanit');
  await bekle(() => ({ durum: 302, govde: '', baslik: { Location: 'https://example.invalid/' } }), 'yonlendirme', 'yanit');
  await bekle((g, req) => { req.socket.destroy(); return null; }, 'baglanti', 'ulasim');

  cevap = () => ({ govde: gunYaniti(), baslik: { Date: new Date(Date.now() - 20 * 60000).toUTCString() } });
  r = await sina();
  assert.equal(r.basarili, true);
  assert.match(r.uyarilar[0], /20 dakika ileri/);

  // Ağ adımları
  const hata = (code) => async () => { throw Object.assign(new Error('x'), { code }); };
  const asil = { agVar: () => true, coz: async () => {}, tcp: async () => {} };
  const agla = async (ek, tur, adim) => { sinama.ayarla({ ...asil, ...ek }); istekler = []; const x = await sina(); assert.deepEqual([x.tur, x.adim, istekler.length], [tur, adim, 0], JSON.stringify(x)); };
  await agla({ agVar: () => false }, 'internet', 'internet');
  await agla({ coz: hata('ENOTFOUND') }, 'internet', 'internet');
  await agla({ coz: async (ad) => { if (ad !== 'github.com') await hata('ENOTFOUND')(); } }, 'dns', 'ulasim');
  await agla({ tcp: hata('ETIMEDOUT') }, 'zaman_asimi', 'ulasim');
  await agla({ tcp: hata('ECONNREFUSED') }, 'baglanti', 'ulasim');
  sinama.ayarla(asil);

  await admin.put('/api/kamu/medula/ayar', { mod: 'deneme' });
  istekler = [];
  r = await sina();
  assert.deepEqual([r.tur, istekler.length], ['ayar', 0]);
  assert.deepEqual([say('satislar'), say('medula_receteler'), say('stok_hareketleri')], once);
});

test('sertifika hatası, süresi başlamamış sertifika ve yanıt vermeyen sunucu gerçek bağlantıda ayrılır', async () => {
  const forge = require('node-forge');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const c = forge.pki.createCertificate();
  c.publicKey = forge.pki.publicKeyFromPem(publicKey);
  c.serialNumber = '01';
  c.validity.notBefore = new Date(Date.now() - 86400000);
  c.validity.notAfter = new Date(Date.now() + 86400000);
  c.setSubject([{ name: 'commonName', value: 'localhost' }]);
  c.setIssuer([{ name: 'commonName', value: 'localhost' }]);
  c.sign(forge.pki.privateKeyFromPem(privateKey), forge.md.sha256.create());
  let geldi = 0;
  const h = https.createServer({ key: privateKey, cert: forge.pki.certificateToPem(c) }, (_q, y) => { geldi++; y.end(); }).listen(0, '127.0.0.1');
  await new Promise((r) => h.once('listening', r));
  try {
    medula.ADRESLER.canli = `https://127.0.0.1:${h.address().port}/ws`;
    const r = (await admin.post('/api/kamu/medula/sina')).data;
    assert.deepEqual([r.tur, r.adim, geldi], ['sertifika', 'sertifika', 0], 'şifre güvensiz bağlantıya gönderilmez');
  } finally { h.closeAllConnections(); await new Promise((r) => h.close(r)); }
  const tur = (ek) => H.hataTuru(Object.assign(new X.KamuHatasi('x', null, 'baglanti'), ek));
  assert.equal(tur({ ag: 'CERT_NOT_YET_VALID' }), 'saat');
  assert.equal(tur({ ag: 'CERT_HAS_EXPIRED' }), 'sertifika');
  cevap = () => null;
  await assert.rejects(X.soapGonder(kok(), '<a/>', { sure: 150 }), (e) => H.hataTuru(e) === 'zaman_asimi');
});

test('yanlış şifre kendiliğinden denemeyi durdurur; elle başarı ya da ayar değişikliği yeniden açar', async () => {
  cevap = () => ({ durum: 401, govde: '' });
  await assert.rejects(medula.otomatikEsitle(1));
  assert.equal(istekler.length, 1);
  let d = await durum();
  assert.equal(d.takip.durduruldu.tur, 'kimlik');
  assert.equal(d.takip.sonraki_deneme, null);
  await medula.zamanlayiciTuru(1);
  await medula.zamanlayiciTuru(1);
  assert.equal(istekler.length, 1, 'zamanlayıcı bir daha denemez');
  // Elle yeniden deneme de başarısızsa durmuş kalır
  assert.ok((await admin.post('/api/kamu/medula/esitle', {})).status >= 400);
  assert.ok((await durum()).takip.durduruldu);
  cevap = () => gunYaniti();
  assert.equal((await admin.post('/api/kamu/medula/sina')).data.basarili, true);
  d = await durum();
  assert.deepEqual([d.takip.durduruldu, d.takip.hata], [null, null]);
  cevap = () => ({ durum: 401, govde: '' });
  await assert.rejects(medula.otomatikEsitle(1));
  await admin.put('/api/kamu/medula/ayar', { otomatik: true });
  assert.ok((await durum()).takip.durduruldu, 'aynı ayarı kaydetmek yeterli değil');
  await admin.put('/api/kamu/medula/ayar', { eczane_kodu: '1234' });
  assert.equal((await durum()).takip.durduruldu, null);
});

test('anlamı bilinmeyen SGK reddi üç kez üst üste gelirse de durulur', async () => {
  cevap = () => fault('S:Server', 'Beklenmeyen durum');
  for (let i = 1; i <= 3; i++) {
    await assert.rejects(medula.otomatikEsitle(1));
    assert.equal(Boolean(T.takipOku(1).durduruldu), i === 3);
  }
});

test('bağlantı hatasında bekleme büyür, üst sınırı aşmaz, başarıda sıfırlanır', async () => {
  cevap = () => ({ durum: 503, govde: '' });
  const dk = [];
  for (let i = 0; i < 7; i++) {
    await assert.rejects(medula.otomatikEsitle(1));
    dk.push(Math.round((Date.parse(T.takipOku(1).sonraki) - Date.now()) / 60000));
  }
  assert.deepEqual(dk, [30, 60, 120, 240, 480, 480, 480]);
  assert.equal(T.takipOku(1).durduruldu, null);
  assert.equal(T.zamaniGeldi(1), false);
  const n = istekler.length;
  await medula.zamanlayiciTuru(1);
  assert.equal(istekler.length, n);
  cevap = () => gunYaniti();
  await medula.otomatikEsitle(1);
  assert.equal(T.takipOku(1).hata_sayisi, 0);
});

test('bir şubede aynı anda tek alma sürer: ikinci istek 409 alır, zamanlayıcı bekler', async () => {
  let birak;
  const kapi = new Promise((r) => { birak = r; });
  cevap = async () => { await kapi; return gunYaniti(recete('TEK1')); };
  const ilk = admin.post('/api/kamu/medula/esitle', { tarih: yerelGun(-1) });
  while (!istekler.length) await new Promise((r) => setTimeout(r, 5));
  for (const yol of ['esitle', 'sina']) assert.equal((await admin.post('/api/kamu/medula/' + yol, {})).status, 409);
  assert.equal((await admin.post('/api/kamu/medula/eksik', { bas: yerelGun(-2), bit: yerelGun(-1) })).status, 409);
  await medula.zamanlayiciTuru(1);
  assert.equal(istekler.length, 1);
  birak();
  assert.equal((await ilk).data.aktarilan, 1);
  assert.equal((await admin.post('/api/kamu/medula/esitle', { tarih: yerelGun(-1) })).data.atlanan, 1, 'kilit bırakıldı, tekrar yazılmadı');
});

test('canlıda önizleme hiçbir şey yazmaz', async () => {
  cevap = () => gunYaniti(recete('ON1', { tutar: '12,50' }));
  const once = say('satislar');
  const r = (await admin.post('/api/kamu/medula/esitle', { tarih: yerelGun(-1), onizle: true })).data;
  assert.deepEqual([r.onizleme, r.mod, r.recete_sayisi, r.toplam, say('satislar')], [true, 'canli', 1, 12.5, once]);
  assert.equal(T.gunleriOku(1)[yerelGun(-1)], undefined, 'önizlenen gün alınmış sayılmaz');
});

test('okunamayan reçete diğerlerini durdurmaz, listelenir ve gün tamam sayılmaz', async () => {
  const gun = yerelGun(-1);
  T.takipYaz(1, { baslangic: yerelGun(-3) });
  cevap = () => gunYaniti(recete('OK1'), recete('BOZUK1', { adet: 'iki' }), recete('BOZUK2', { tutar: 'abc' }), '<receteListesi><toplamTutar>5</toplamTutar></receteListesi>');
  const r = (await admin.post('/api/kamu/medula/esitle', { tarih: gun })).data;
  assert.deepEqual([r.aktarilan, r.hatali.map((h) => h.recete_no), r.gun_durumu], [1, ['BOZUK1', 'BOZUK2'], 'hatali']);
  assert.match(r.uyari, /1 satırın reçete numarası/);
  let d = await durum();
  assert.deepEqual(d.takip.hatali_receteler.map((h) => [h.gun, h.recete_no]), [[gun, 'BOZUK1'], [gun, 'BOZUK2']]);
  assert.equal(d.takip.eksik_gunler.find((e) => e.gun === gun).durum, 'hatali');
  // Başka günün başarısı uyarıyı silmez
  cevap = () => gunYaniti();
  await admin.post('/api/kamu/medula/esitle', { tarih: yerelGun(-2) });
  assert.match((await durum()).son_hata.mesaj, /2 reçete aktarılamadı/);
  cevap = () => gunYaniti(recete('OK1'), recete('BOZUK1'), recete('BOZUK2'));
  await admin.post('/api/kamu/medula/esitle', { tarih: gun });
  d = await durum();
  assert.deepEqual([d.son_hata, d.takip.hatali_receteler.length, d.takip.eksik_gunler.map((e) => e.gun)], [null, 0, [yerelGun(-3)]]);
});

test('gün bitmeden alınan gün tamam olmaz; telafi penceresinden eski günler gösterilir', async () => {
  T.takipYaz(1, { baslangic: yerelGun(-12) });
  ayarYaz('kamu:medula-dun:1', yerelGun(-12));
  await medula.otomatikEsitle(1);
  assert.equal(T.gunleriOku(1)[yerelGun()].durum, 'suruyor');
  assert.deepEqual((await durum()).takip.eksik_gunler.map((e) => e.gun), [12, 11, 10, 9, 8].map((n) => yerelGun(-n)));
});

test('eksik günler: aralık alınır, tekrarı güvenlidir, hata ve durdurma ilerlemeyi korur', async () => {
  T.takipYaz(1, { baslangic: yerelGun(-5) });
  const aralik = { bas: yerelGun(-5), bit: yerelGun(-2) };
  for (const kotu of [{}, { bas: '2026-02-30', bit: '2026-03-01' }, { bas: yerelGun(-1), bit: yerelGun(1) }, { bas: yerelGun(-2), bit: yerelGun(-5) }, { bas: yerelGun(-200), bit: yerelGun(-1) }]) {
    assert.equal((await admin.post('/api/kamu/medula/eksik', kotu)).status, 400, JSON.stringify(kotu));
  }
  let sira = 0;
  cevap = () => (++sira === 3 ? { durum: 401, govde: '' } : gunYaniti(recete('E' + sira, { gun: yerelGun(-6 + sira) })));
  assert.equal((await admin.post('/api/kamu/medula/eksik', aralik)).status, 202);
  await bitene();
  let is = (await durum()).takip.is;
  assert.deepEqual([is.durum, is.sira, is.gunler.length, is.yeni, is.hata.baslik], ['durdu', 2, 4, 2, H.anlat('kimlik').baslik]);
  assert.equal(is.kullanici_id, undefined);
  cevap = () => gunYaniti();
  assert.equal((await admin.post('/api/kamu/medula/eksik/surdur')).status, 202);
  await bitene();
  is = (await durum()).takip.is;
  assert.deepEqual([is.durum, is.sira], ['bitti', 4]);
  assert.match((await admin.post('/api/kamu/medula/eksik', aralik)).data.error, /eksik gün yok/);
  assert.deepEqual((await durum()).takip.eksik_gunler.map((e) => e.gun), [yerelGun(-1)]);

  // Durdurma: süren gün biter, sonraki başlamaz
  temizle();
  T.takipYaz(1, { baslangic: yerelGun(-5) });
  istekler = [];
  let birak;
  const kapi = new Promise((r) => { birak = r; });
  cevap = async () => { await kapi; return gunYaniti(); };
  await admin.post('/api/kamu/medula/eksik', aralik);
  while (!istekler.length) await new Promise((r) => setTimeout(r, 5));
  await admin.post('/api/kamu/medula/eksik/durdur');
  birak();
  await bitene();
  is = (await durum()).takip.is;
  assert.deepEqual([is.durum, is.sira, istekler.length], ['iptal', 1, 1]);
});

test('yeniden başlatma: yarım kalan iş kaldığı günden sürer, son günü iki kez yazmaz; durdurulmuşsa sürmez', async () => {
  const gunler = [-4, -3, -2].map((n) => yerelGun(n));
  cevap = () => gunYaniti(recete('YB1', { gun: gunler[1] }));
  await medula.esitle(1, 1, gunler[1]);
  const once = say('satislar');
  // Program, ikinci gün yazıldıktan hemen sonra ve ilerleme saklanmadan kapandı
  T.isYaz(1, { bas: gunler[0], bit: gunler[2], gunler, sira: 1, durum: 'suruyor', kullanici_id: 999999, okunan: 0, yeni: 0, hatali: 0 });
  assert.equal((await durum()).takip.is.yarim, true);
  T.takipYaz(1, { durduruldu: { zaman: new Date().toISOString(), tur: 'kimlik' } });
  istekler = [];
  await medula.zamanlayiciTuru(1);
  assert.equal(istekler.length, 0);
  T.takipYaz(1, { durduruldu: null, sonraki: new Date(Date.now() + 3600000).toISOString() });
  await medula.zamanlayiciTuru(1);
  await bitene();
  assert.deepEqual(istenen(), gunler.slice(1));
  assert.deepEqual([(await durum()).takip.is.durum, say('satislar')], ['bitti', once]);
});

test('yedekten dönünce gün kaydı ve bekleyen sayfalar silinir, karar bekleyen reçete kalır', () => {
  const { yedekVerisi, geriYukle } = require('../server/yedek');
  const veri = yedekVerisi();
  assert.doesNotMatch(JSON.stringify(veri.ayarlar || {}), /medula-|medula_kopru/);
  for (const a of ['dun', 'gunler', 'is', 'takip', 'son', 'hata', 'karar']) ayarYaz(`kamu:medula-${a}:1`, '[]');
  ayarYaz('medula_kopru:sayfa:x', '{}');
  geriYukle(veri.tablolar || veri, veri.ayarlar);
  assert.deepEqual(db.prepare("SELECT anahtar FROM ayarlar WHERE anahtar GLOB 'kamu:medula-*' OR anahtar GLOB 'medula_kopru:*'").all().map((r) => r.anahtar), ['kamu:medula-karar:1']);
});

test('sorun raporu: ad, TC, şifre, kullanıcı, eczane kodu, reçete no, SGK mesajı ve adres çıkmaz', async () => {
  const yasak = new RegExp([GIZLI.kullanici, GIZLI.sifre, GIZLI.kod, GIZLI.tc, 'AYSE', 'SENTETIK', 'RCT123', '127\\.0\\.0\\.1', 'sgk\\.gov', 'hatalı kayıt'].join('|'), 'i');
  const rapor = async () => { const r = await admin.get('/api/kamu/medula/rapor'); assert.equal(r.status, 200); assert.doesNotMatch(r.data.metin, yasak); return r.data.metin; };
  assert.match(await rapor(), /Henüz sınanmadı/);
  cevap = () => gunYaniti(recete('RCT123'), `<ayseSentetikAdi>${GIZLI.tc}</ayseSentetikAdi><ilacBirimFiyati>5</ilacBirimFiyati>`);
  await admin.post('/api/kamu/medula/sina');
  let m = await rapor();
  assert.match(m, /receteListesi: 1/);
  assert.match(m, /bilinmeyen etiket: ilac birim fiyati/);
  cevap = () => fault(`S:${GIZLI.ad.replace(' ', '')}`, `${GIZLI.ad} ${GIZLI.tc} ${GIZLI.kullanici} hatalı kayıt`);
  await admin.post('/api/kamu/medula/sina');
  m = await rapor();
  assert.match(m, /Tür: servis/);
  assert.match(m, /Servis kodu: tanınmayan kod/);
  cevap = () => zarf(`<gunlukStokBilgisiSorgulamaReturn><sonucKodu>${GIZLI.kod}</sonucKodu></gunlukStokBilgisiSorgulamaReturn>`);
  await admin.post('/api/kamu/medula/sina');
  await rapor();
});

test('yetki: kasiyer sınayamaz, rapor alamaz', async () => {
  const k = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await k.post('/api/kamu/medula/sina')).status, 403);
  assert.equal((await k.get('/api/kamu/medula/rapor')).status, 403);
  assert.equal(ayarOku('kamu:medula-takip:2'), null);
});
