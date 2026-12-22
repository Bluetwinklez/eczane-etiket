// Gerçek SQL Server (LocalDB) denemesi: tests/fixtures/sql-yedek/tam.bak "SQL Server ile aç" yolundan, gerçek
// HTTP uçlarıyla açılır, her tablo okunur ve SQL Server'ın yazdığı tam-beklenen.json ile karşılaştırılır.
// Sonunda sunucuda EczamGecici_* veritabanı ve diskte EczamGeciciVT-* klasörü kalmadığı doğrulanır.
// LocalDB bulunan bir makinede:  node tool/bak-ornek/sqlserver-dene.js ["(localdb)\MSSQLLocalDB"] [baska.bak]
// İkinci dosya verilirse (ör. gerçek sıkıştırılmış yedek) aynı veritabanının yedeği olmalıdır.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const WEB = path.join(__dirname, '..', '..', 'web');
process.chdir(WEB);
process.env.ECZANEM_DB_PATH = ':memory:';
const { sunucuBaslat, girisliIstemci } = require(path.join(WEB, 'tests', 'helpers.js'));
const Y = require(path.join(WEB, 'server', 'yerelKaynak.js'));
const S = require(path.join(WEB, 'server', 'sqlYedekSunucu.js'));

const SUNUCU = process.argv[2] || '(localdb)\\MSSQLLocalDB';
const ORNEK = path.join(WEB, 'tests', 'fixtures', 'sql-yedek');
const ac = (ad) => zlib.gunzipSync(fs.readFileSync(path.join(ORNEK, `${ad}.gz`)));
const API = '/api/veri-tasima';
const klasorler = () => [os.tmpdir(), process.env.ProgramData].filter(Boolean).flatMap((k) => fs.readdirSync(k).filter((a) => a.startsWith('EczamGeciciVT-')).map((a) => path.join(k, a)));

// Karşılaştırma biçimi: beklenen dosya ile köprünün metin biçimi arasındaki bilinen farklar (sayı ve tarih yazımı)
const SAYI = new Set(['decimal', 'numeric', 'money', 'smallmoney', 'float', 'real']);
function sade(v, tur) {
  if (v === null || v === undefined) return null;
  // Köprü ikili alanları bilerek boş döndürür.
  if (/^(varbinary|binary|image|timestamp|rowversion)$/.test(tur)) return null;
  const m = String(v);
  if (tur === 'float' || tur === 'real') return String(Number(Number(m).toPrecision(tur === 'real' ? 6 : 14)));
  if (SAYI.has(tur)) return m.replace(/^(-?)\./, '$10.').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  if (tur === 'datetimeoffset') {
    const p = /^(\d\d)\/(\d\d)\/(\d{4}) (\S+)/.exec(m);
    return p ? `${p[3]}-${p[1]}-${p[2]} ${p[4]}` : m.slice(0, 19);
  }
  return m;
}

async function geciciVtSayisi() {
  const r = await Y.psCalistir('sqlKomutlar', { sunucu: SUNUCU, komutlar: [{ sql: "SELECT name FROM sys.databases WHERE name LIKE N'EczamGecici[_]%'", sure: 60, okur: true }] });
  assert.equal(r.durum, 'tamam', `Sunucuya bağlanılamadı: ${JSON.stringify(r)}`);
  return r.sonuclar[0].satirlar.map(([ad]) => ad);
}

(async () => {
  const onceVt = await geciciVtSayisi();
  const onceKlasor = klasorler();
  assert.deepEqual(onceVt, [], 'Önceki denemeden geçici veritabanı kalmış');
  const yedek = process.argv[3] ? fs.readFileSync(process.argv[3]) : ac('tam.bak');
  const beklenen = JSON.parse(ac('tam-beklenen.json'));
  // tam.bak doğrudan da okunabilir; SQL Server yolunu denemek için doğrudan okuyucu "açamadı" sayılır.
  Y.yedekOku = async () => { throw Object.assign(new Error('Deneme: doğrudan okuma kapalı.'), { sunucuIle: true }); };
  // Uçlar yalnız ilk satırları döndürür; bütün satırlar hazırlanan tablodan alınır.
  const okunan = new Map();
  const asil = Y.sqlTabloHazirla;
  Y.sqlTabloHazirla = async (...a) => {
    const t = await asil(...a);
    if (t) okunan.set(`${t.sql_kaynak.sema}.${t.sql_kaynak.tablo}`, t);
    return t;
  };
  const s = await sunucuBaslat();
  let hata = null;
  try {
    const c = await girisliIstemci(s.base, 'admin');
    const y = await fetch(`${s.base}${API}/analiz?ad=deneme.bak`, { method: 'POST', headers: { Cookie: c.cerez(), 'Content-Type': 'application/octet-stream' }, body: yedek }).then((r) => r.json());
    assert.equal(y.sunucu_onerileri?.length, 1, JSON.stringify(y).slice(0, 500));
    const istek = { token: y.token, aday: y.sunucu_onerileri[0].id, sunucu: SUNUCU, giris: 'windows', onay: true };
    let r = await c.post(`${API}/yerel/sunucuda/ac`, istek);
    if (r.data.kod === 'klasor') {
      console.log('Sunucu dosyayı okuyamadı; kopya yolu deneniyor.');
      r = await c.post(`${API}/yerel/sunucuda/ac`, { ...istek, kopyala: true });
    }
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await geciciVtSayisi()).length, 1);
    const tablolar = r.data.tablolar.filter((t) => t.nesne_turu === 'tablo');
    assert.equal(tablolar.length, Object.keys(beklenen).length);
    for (const t of tablolar) {
      const h = await c.post(`${API}/yerel/sql/hazirla`, { token: y.token, id: t.id });
      assert.equal(h.status, 200, `${t.kaynak}: ${JSON.stringify(h.data)}`);
    }
    for (const [ad, b] of Object.entries(beklenen)) {
      const t = okunan.get(ad);
      assert.ok(t, `${ad} okunmadı`);
      assert.deepEqual(t.basliklar, b.sutunlar.map((x) => x.ad), ad);
      const metin = (satir) => JSON.stringify(satir.map((v, i) => sade(v, b.sutunlar[i].tur)));
      assert.deepEqual(t.satirlar.map(metin).sort(), b.satirlar.map(metin).sort(), ad);
      console.log(`tamam  ${ad}: ${t.satirlar.length} satır`);
    }
    const k = await c.post(`${API}/yerel/sunucuda/kapat`, { token: y.token });
    assert.equal(k.data.kaldirildi, true, JSON.stringify(k.data));
  } catch (err) {
    hata = err;
  }
  await S.hepsiniKapat();
  await s.kapat();
  try {
    assert.deepEqual(await geciciVtSayisi(), [], 'Geçici veritabanı kaldı');
    assert.deepEqual(klasorler(), onceKlasor, 'Geçici klasör kaldı');
  } catch (err) {
    hata = hata ? new AggregateError([hata, err]) : err;
  }
  if (hata) {
    console.error(hata);
    process.exit(1);
  }
  console.log('SQL Server ile açma denemesi başarılı; geçici veritabanı kalmadı.');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
