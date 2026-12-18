const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const Y = require('../server/yerelKaynak');
const { dosyadanTablolar } = require('../server/veriOkuyucu');

const API = '/api/veri-tasima/yerel';
const SAHTE_SIFRE = ['test', 'test', 'test'].join('-');
const CSV = 'Barkod,UrunAdi,Fiyat,Stok\n8690000000018,Deneme Urun 1,24.50,5\n';

function ortamAyarla(t, ad, deger) {
  const onceki = process.env[ad];
  process.env[ad] = deger;
  t.after(() => {
    if (onceki === undefined) delete process.env[ad];
    else process.env[ad] = onceki;
  });
}

async function yerelOrtam(t) {
  const kok = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-profil-')));
  ortamAyarla(t, 'ECZAM_TARAMA_KOKLERI', kok);
  const s = await sunucuBaslat();
  t.after(async () => {
    Y.powershellAyarla(null);
    await s.kapat();
    fs.rmSync(kok, { recursive: true, force: true });
  });
  return { kok, base: s.base, admin: await girisliIstemci(s.base, 'admin') };
}

test('kaynakProfiliTemizle eski ve ana profili doğrular, sistem klasörü/uzak sunucuyu reddeder ve şifre saklamaz', (t) => {
  const kok = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-p-birim-')));
  const veriKlasor = path.join(kok, 'Deneme Arsiv');
  const haricKlasor = path.join(veriKlasor, 'Yedek');
  const sistemKlasor = path.join(kok, 'Windows');
  fs.mkdirSync(haricKlasor, { recursive: true });
  fs.mkdirSync(sistemKlasor, { recursive: true });
  ortamAyarla(t, 'ECZAM_TARAMA_KOKLERI', kok);
  t.after(() => fs.rmSync(kok, { recursive: true, force: true }));

  assert.ok(Y.kaynakProfiliTemizle('diger', { klasorler: [veriKlasor] }).hata);
  assert.ok(Y.kaynakProfiliTemizle('eski', {}).hata);
  assert.ok(Y.kaynakProfiliTemizle('eski', { klasorler: [sistemKlasor] }).hata);
  assert.ok(Y.kaynakProfiliTemizle('eski', { sql: { sunucu: 'uzak.example', giris: 'windows' } }).hata);

  const temiz = Y.kaynakProfiliTemizle('eski', {
    klasorler: [veriKlasor, veriKlasor],
    haric: [haricKlasor],
    derinlik: 3,
    sql: {
      sunucu: '.\\SQLEXPRESS',
      giris: 'sql',
      kullanici: 'deneme_okur',
      sifre: SAHTE_SIFRE,
      password: SAHTE_SIFRE,
      connectionString: ['Server=.\\SQLEXPRESS', `Password=${SAHTE_SIFRE}`].join(';'),
      veritabanlari: ['DenemeDB', 'denemedb']
    },
    tablo_turleri: {
      'DenemeDB › dbo.Urunler': 'urun',
      'DenemeDB › dbo.Log': 'atla',
      'GecersizTablo': 'bilinmeyen'
    }
  });

  assert.equal(temiz.hata, undefined);
  assert.equal(temiz.profil.anahtar, 'eski');
  assert.equal(temiz.profil.ad, 'Eski program');
  assert.deepEqual(temiz.profil.klasorler, [veriKlasor]);
  assert.deepEqual(temiz.profil.haric, [haricKlasor]);
  assert.equal(temiz.profil.derinlik, 3);
  assert.deepEqual(temiz.profil.sql, {
    sunucu: '.\\SQLEXPRESS',
    giris: 'sql',
    kullanici: 'deneme_okur',
    veritabanlari: ['DenemeDB']
  });
  assert.deepEqual(temiz.profil.tablo_turleri, {
    'DenemeDB › dbo.Urunler': 'urun',
    'DenemeDB › dbo.Log': 'atla'
  });
  assert.ok(!JSON.stringify(temiz.profil).includes(SAHTE_SIFRE));
  assert.equal(temiz.profil.sql.sifre, undefined);
  assert.equal(temiz.profil.sql.password, undefined);
});

test('kaynak profilleri eski ve ana olarak ayrı saklanır; şifre saklanmaz; deneme ve gerçek aktarım aynı seçimlerle tekrarlanır', async (t) => {
  const { kok, base, admin } = await yerelOrtam(t);
  const { db } = require('../server/db');
  const gunlukler = [];
  t.mock.method(console, 'log', (...args) => gunlukler.push(args.join(' ')));
  t.mock.method(console, 'error', (...args) => gunlukler.push(args.join(' ')));

  const eskiKlasor = path.join(kok, 'Deneme Eski');
  const anaKlasor = path.join(kok, 'Deneme Ana');
  fs.mkdirSync(eskiKlasor, { recursive: true });
  fs.mkdirSync(anaKlasor, { recursive: true });
  fs.writeFileSync(path.join(eskiKlasor, 'stok.csv'), CSV);

  const eskiKayit = await admin.put(`${API}/profiller/eski`, {
    klasorler: [eskiKlasor],
    haric: [],
    derinlik: 1,
    sql: {
      sunucu: '.\\SQLEXPRESS',
      giris: 'sql',
      kullanici: 'deneme',
      sifre: SAHTE_SIFRE,
      veritabanlari: ['DenemeEskiDB']
    },
    tablo_turleri: { 'stok.csv': 'urun' }
  });
  assert.equal(eskiKayit.status, 200);
  assert.equal(eskiKayit.headers.get('cache-control'), 'no-store');
  assert.equal(eskiKayit.data.profil.anahtar, 'eski');
  assert.equal(eskiKayit.data.profiller.ana, null);

  const anaKayit = await admin.put(`${API}/profiller/ana`, {
    klasorler: [anaKlasor],
    haric: [],
    derinlik: 2,
    sql: { sunucu: 'localhost', giris: 'windows', veritabanlari: ['DenemeAnaDB'] },
    tablo_turleri: { 'DenemeAnaDB › dbo.Musteriler': 'musteri' }
  });
  assert.equal(anaKayit.status, 200);
  assert.equal(anaKayit.data.profiller.eski.sql.veritabanlari[0], 'DenemeEskiDB');
  assert.equal(anaKayit.data.profiller.ana.sql.veritabanlari[0], 'DenemeAnaDB');

  const secenekler = await admin.get(`${API}/secenekler`);
  assert.equal(secenekler.status, 200);
  assert.deepEqual(secenekler.data.profiller.eski.klasorler, [eskiKlasor]);
  assert.deepEqual(secenekler.data.profiller.ana.klasorler, [anaKlasor]);

  const dbSatir = db.prepare("SELECT deger FROM ayarlar WHERE anahtar = 'veri_tasima_kaynak_profili:eski'").get();
  assert.ok(dbSatir && !dbSatir.deger.includes(SAHTE_SIFRE));
  assert.ok(!JSON.stringify([eskiKayit.data, anaKayit.data, secenekler.data, gunlukler]).includes(SAHTE_SIFRE));

  // Kayıtlı profildeki seçimlerle önce deneme (kuru çalıştırma), sonra gerçek aktarım tekrar çalıştırılabilir.
  const eskiProfil = secenekler.data.profiller.eski;
  const tarama = await admin.post(`${API}/tara`, {
    klasorler: eskiProfil.klasorler,
    haric: eskiProfil.haric,
    derinlik: eskiProfil.derinlik
  });
  assert.equal(tarama.status, 200);
  const kaynakId = tarama.data.kaynaklar.find((k) => k.ad === 'stok.csv').id;
  const okuma = await admin.post(`${API}/oku`, { kaynaklar: [kaynakId] });
  assert.equal(okuma.status, 200);
  const tablo = okuma.data.tablolar[0];
  const secilenTur = eskiProfil.tablo_turleri[tablo.kaynak];
  assert.equal(secilenTur, 'urun');
  const islemler = [{ id: tablo.id, tur: secilenTur, eslestirme: tablo.oneriler[secilenTur] }];

  const deneme = await admin.post('/api/veri-tasima/kuru-calistir', { token: okuma.data.token, islemler });
  assert.equal(deneme.status, 200);
  assert.equal(deneme.data.turler.urun.eklendi, 1);

  const gercek = await admin.post('/api/veri-tasima/aktar', { token: okuma.data.token, islemler });
  assert.equal(gercek.status, 200);
  assert.equal(gercek.data.sonuclar[0].eklendi, 1);

  // Silme ve yetki/bulut kısıtları
  const eczaci = await girisliIstemci(base, 'eczaci');
  assert.equal((await eczaci.get(`${API}/profiller`)).status, 403);
  assert.equal((await eczaci.put(`${API}/profiller/eski`, { klasorler: [eskiKlasor] })).status, 403);
  assert.equal((await eczaci.del(`${API}/profiller/eski`)).status, 403);

  const sil = await admin.del(`${API}/profiller/ana`);
  assert.equal(sil.status, 200);
  assert.equal(sil.data.profiller.ana, null);
  assert.ok(sil.data.profiller.eski);

  ortamAyarla(t, 'ECZAM_BULUT', '1');
  assert.equal((await admin.get(`${API}/profiller`)).status, 403);
  assert.equal((await admin.put(`${API}/profiller/eski`, { klasorler: [eskiKlasor] })).status, 403);
  assert.equal((await admin.del(`${API}/profiller/eski`)).status, 403);
});

test('Firebird (.fdb/.gdb) bulunduğunda doğrudan okunmaz ve Excel aktarım yönergesi döner', async (t) => {
  const { kok, admin } = await yerelOrtam(t);
  const klasor = path.join(kok, 'Deneme Program');
  fs.mkdirSync(klasor, { recursive: true });
  fs.writeFileSync(path.join(klasor, 'eczane.fdb'), 'deneme-fdb');
  fs.writeFileSync(path.join(klasor, 'arsiv.gdb'), 'deneme-gdb');

  const yanit = await admin.post(`${API}/tara`, { klasorler: [klasor], haric: [], derinlik: 0 });
  assert.equal(yanit.status, 200);
  const fdb = yanit.data.kaynaklar.find((k) => k.ad === 'eczane.fdb');
  const gdb = yanit.data.kaynaklar.find((k) => k.ad === 'arsiv.gdb');
  assert.ok(fdb && gdb);
  assert.equal(fdb.okunur, false);
  assert.equal(fdb.bicim, 'firebird');
  assert.match(fdb.neden, /Excel/i);
  assert.equal(gdb.okunur, false);
  assert.equal(gdb.bicim, 'firebird');
  assert.ok(!JSON.stringify(yanit.data).includes(klasor));

  const dosyaSonuc = dosyadanTablolar(Buffer.from('deneme-fdb'), 'eczane.fdb');
  assert.equal(dosyaSonuc.tablolar.length, 0);
  assert.match(dosyaSonuc.uyarilar[0], /Firebird.*Excel/i);
});

test('arayüz kaynak profili tablo türlerini uygular, eski/ana profil ve Firebird Excel yönergesini dar ekranda gösterir', () => {
  const kaynak = fs.readFileSync(require.resolve('../public/js/views/veriTasima.js'), 'utf8');
  const yardimcilar = runInNewContext(
    kaynak.replace(
      '  Views.veriTasima = view;',
      '  globalThis.yardimcilar = { yerelSeceneklerHtml, kaynakProfilTabloTurleriniUygula, kaynakProfilOzetiMetni, firebirdYonergesiHtml };'
    ) + '\nyardimcilar;',
    {
      UI: { esc: (s) => String(s ?? '').replace(/</g, '&lt;').replace(/"/g, '&quot;') }
    }
  );

  const secenekHtml = yardimcilar.yerelSeceneklerHtml();
  assert.match(secenekHtml, /id="vt-kaynak-profilleri"/);
  assert.match(secenekHtml, /value="eski"[^>]*>Eski program</);
  assert.match(secenekHtml, /value="ana"[^>]*>Ana program</);
  assert.match(secenekHtml, /id="vt-profil-calistir"/);
  assert.match(secenekHtml, /şifre saklanmaz/i);

  const tablolar = [
    {
      id: 0,
      kaynak: 'DenemeDB › dbo.Urunler',
      nesne_turu: 'tablo',
      tur: null,
      eslestirme: {},
      oneriler: { urun: { 0: 'barkod', 1: 'ad' }, musteri: {} }
    }
  ];
  const degisti = yardimcilar.kaynakProfilTabloTurleriniUygula(tablolar, {
    tablo_turleri: { 'DenemeDB › dbo.Urunler': 'urun' }
  });
  assert.equal(degisti, true);
  assert.equal(tablolar[0].secilen_tur, 'urun');
  assert.deepEqual({ ...tablolar[0].secilen_eslestirme }, { 0: 'barkod', 1: 'ad' });

  const ozet = yardimcilar.kaynakProfilOzetiMetni({
    klasorler: ['C:\\Deneme'],
    derinlik: 2,
    sql: { sunucu: '.\\SQLEXPRESS', veritabanlari: ['DenemeDB'] },
    tablo_turleri: { 'DenemeDB › dbo.Urunler': 'urun' }
  });
  assert.match(ozet, /1 klasör/);
  assert.match(ozet, /\.\\SQLEXPRESS/);
  assert.match(ozet, /1 tablo türü/);

  assert.equal(yardimcilar.firebirdYonergesiHtml([]), '');
  const fbHtml = yardimcilar.firebirdYonergesiHtml(['<eczane>.fdb', 'yedek.gdb']);
  assert.match(fbHtml, /id="vt-firebird-yonerge"/);
  assert.match(fbHtml, /min-width:0;overflow-wrap:anywhere/);
  assert.match(fbHtml, /&lt;eczane>\.fdb/);
  assert.match(fbHtml, /Excel'e aktar/);
  assert.match(fbHtml, /data-firebird-yukle/);
});
