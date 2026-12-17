// Hata avı: bozuk adres, gövde kodlaması ve bozuk dosya girdileri 500 ya da İngilizce/iç ayrıntılı mesaj döndürmez.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { dosyadanTablolar, okumaHatasiMetni } = require('../server/veriOkuyucu');
const Y = require('../server/yerelKaynak');

let sunucu;
let admin;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
beforeEach(() => app.locals.apiSinirlayici?.sifirla());
after(() => sunucu.kapat());

// fetch bozuk yüzde kodlamasını ve elle verilen gövde başlıklarını değiştirebildiği için ham HTTP kullanılır
function hamIstek(istemci, yontem, yol, govde, basliklar = {}) {
  return new Promise((coz, reddet) => {
    const headers = { Cookie: istemci.cerez(), Origin: sunucu.base, ...basliklar };
    if (govde !== undefined) headers['Content-Length'] = Buffer.byteLength(govde);
    const istek = http.request(sunucu.base + yol, { method: yontem, headers, agent: false }, (res) => {
      const parcalar = [];
      res.on('data', (p) => parcalar.push(p));
      res.on('end', () => {
        const metin = Buffer.concat(parcalar).toString('utf8');
        let data;
        try { data = JSON.parse(metin); } catch { data = metin; }
        coz({ status: res.statusCode, data });
      });
    });
    istek.on('error', reddet);
    istek.end(govde);
  });
}

const turkceMi = (m) => typeof m === 'string' && /[çğıöşüÇĞİÖŞÜ]/.test(m);

test('adresteki bozuk yüzde kodlaması 500 yerine 400 ve Türkçe mesaj döndürür', async () => {
  const yollar = [
    ['GET', '/api/ilaclar/%E0%A4%A', admin],
    ['GET', '/api/ilaclar/%ZZ', kasiyer],
    ['GET', '/api/musteriler/%E0%A4%A', admin],
    ['PUT', '/api/tedarikciler/%E0%A4%A', admin],
    ['GET', '/api/aylik-rapor/alis/arsiv/%E0%A4%A', admin],
    ['GET', '/api/faturalar/%E0%A4%A', admin]
  ];
  for (const [yontem, yol, istemci] of yollar) {
    const govde = yontem === 'PUT' ? '{}' : undefined;
    const r = await hamIstek(istemci, yontem, yol, govde, govde ? { 'Content-Type': 'application/json' } : {});
    assert.equal(r.status, 400, `${yontem} ${yol}: ${JSON.stringify(r.data)}`);
    assert.equal(r.data.error, 'Adresteki bir değer okunamadı');
  }
});

test('desteklenmeyen karakter kümesi ya da sıkıştırma 415, bozuk sıkıştırılmış gövde 400 döner', async () => {
  const govde = JSON.stringify({ baslik: 'Deneme görevi' });
  let r = await hamIstek(admin, 'POST', '/api/gorevler', govde, { 'Content-Type': 'application/json; charset=bilinmez' });
  assert.equal(r.status, 415);
  assert.ok(turkceMi(r.data.error), r.data.error);

  r = await hamIstek(admin, 'POST', '/api/gorevler', govde, { 'Content-Type': 'application/json', 'Content-Encoding': 'bilinmez' });
  assert.equal(r.status, 415);
  assert.ok(turkceMi(r.data.error), r.data.error);

  r = await hamIstek(admin, 'POST', '/api/gorevler', govde, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
  assert.equal(r.status, 400);
  assert.ok(turkceMi(r.data.error), r.data.error);

  // Doğru sıkıştırılmış gövde eskisi gibi kabul edilir
  r = await hamIstek(admin, 'POST', '/api/gorevler', zlib.gzipSync(govde), { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
  assert.equal(r.status, 201);
  assert.equal(r.data.baslik, 'Deneme görevi');
});

test('veri taşımada bozuk dosyanın uyarısı İngilizce iç hata metni taşımaz', async () => {
  const sahteSqlite = Buffer.concat([Buffer.from('SQLite format 3\0', 'latin1'), Buffer.alloc(200)]);
  const denemeler = [
    [sahteSqlite, 'eski-yedek.db'],
    [Buffer.from([0, 1, 2, 255, 254]), 'stok.dbf'],
    [Buffer.from('{"urunler": [1,'), 'liste.json']
  ];
  for (const [govde, ad] of denemeler) {
    const res = await fetch(`${sunucu.base}/api/veri-tasima/analiz?ad=${encodeURIComponent(ad)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() },
      body: govde
    });
    assert.equal(res.status, 200);
    const veri = await res.json();
    assert.deepEqual(veri.uyarilar, [`${ad}: okunamadı (içerik bozuk ya da biçimi tanınmadı)`]);
  }
  // Okuyucunun kendi Türkçe açıklaması korunur
  assert.deepEqual(dosyadanTablolar(Buffer.from('PK\x03\x04xxxxxxxx', 'latin1'), 'liste.xlsx').uyarilar,
    ['liste.xlsx: okunamadı (Geçerli bir .xlsx (zip) dosyası değil)']);
});

test('okuma hatası metni yalnız okuyucunun kendi hatasını gösterir', () => {
  assert.equal(okumaHatasiMetni(new Error('DBF dosyası bozuk (kayıt boyu)')), 'DBF dosyası bozuk (kayıt boyu)');
  const genel = 'içerik bozuk ya da biçimi tanınmadı';
  assert.equal(okumaHatasiMetni(new RangeError('The value of "offset" is out of range.')), genel);
  assert.equal(okumaHatasiMetni(new SyntaxError('Unexpected end of JSON input')), genel);
  assert.equal(okumaHatasiMetni(Object.assign(new Error('file is not a database'), { code: 'ERR_SQLITE_ERROR' })), genel);
  assert.equal(okumaHatasiMetni(Object.assign(new Error("ENOENT: no such file or directory, open 'C:\\gizli\\stok.dbf'"), { code: 'ENOENT' })), genel);
  assert.equal(okumaHatasiMetni('metin'), genel);
});

test('yerel SQL tablosu dışa aktarılamazsa komut satırı ve yol uyarıya düşmez', async (t) => {
  t.after(() => Y.powershellAyarla(null));
  Y.powershellAyarla(async () => {
    throw Object.assign(new Error("Command failed: powershell.exe -Command Invoke-Sqlcmd -ServerInstance 'GIZLI\\SQL' -OutputFile 'C:\\gizli\\t0.csv'"), { code: 1 });
  });
  const r = await Y.kaynakOku({ tur: 'sqlserver', sunucu: 'GIZLI\\SQL', veritabani: 'Eski', adaylar: [{ sema: 'dbo', tablo: 'Stok' }] });
  assert.deepEqual(r.uyarilar, ['Stok: okunamadı (içerik bozuk ya da biçimi tanınmadı)']);
});
