const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const Y = require('../server/yerelKaynak');

const gecici = (t) => {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-eksik-'));
  const eskiKok = process.env.ECZAM_TARAMA_KOKLERI;
  process.env.ECZAM_TARAMA_KOKLERI = kok;
  t.after(() => {
    if (eskiKok === undefined) delete process.env.ECZAM_TARAMA_KOKLERI;
    else process.env.ECZAM_TARAMA_KOKLERI = eskiKok;
    Y.powershellAyarla(null);
    fs.rmSync(kok, { recursive: true, force: true });
  });
  return kok;
};

test('taranamayan SQL veritabanı nedeniyle birlikte listelenir', async (t) => {
  gecici(t);
  Y.powershellAyarla(async (islem, p) => {
    if (islem === 'programlar') return { programlar: [], sql: ['A', 'B'] };
    if (p.sunucu === 'localhost\\B') return [{ veritabani: 'KapaliDB', taranamadi: 'sunucu_yok' }];
    return [
      { veritabani: 'DenemeDB', sema: 'dbo', tablo: 'URUN', basliklar: ['Barkod'] },
      { veritabani: 'IzinsizDB', taranamadi: 'izin_yok' }
    ];
  });
  const r = await Y.tara();
  assert.deepEqual(r.kaynaklar.filter((k) => k.tur === 'sqlserver').map((k) => k.veritabani), ['DenemeDB']);
  assert.deepEqual(r.sebepler.filter((s) => s.bolum === 'sqlserver').map((s) => [s.kod, s.hedef]), [
    ['izin_yok', 'IzinsizDB (SQL Server localhost\\A)'],
    ['veritabani_taranamadi', 'KapaliDB (SQL Server localhost\\B)']
  ]);
  assert.match(Y.BETIKLER.sqlListele({ sunucu: '.' }), /taranamadi = \(Hata-Kodu/);
});

// Access taraması: PowerShell yerine tablo listesi ve satır dosyası taklit edilir
function accessTaklidi(liste) {
  const okunan = [];
  Y.powershellAyarla(async (islem, p) => {
    if (islem === 'accessListele') return liste.map((x) => ({ ...x, surucu: 'ACE' }));
    okunan.push(p.tablo);
    const x = liste.find((y) => y.tablo === p.tablo);
    fs.writeFileSync(p.cikti, JSON.stringify({ basliklar: x.sutunlar.split('|'), satirlar: [x.sutunlar.split('|').map(() => '1')] }));
    return { ok: true };
  });
  return okunan;
}

test('Access: düşük puanlı tablolar ve sekizden sonrakiler de listelenir, kendiliğinden seçilmez', async (t) => {
  const kok = gecici(t);
  const asil = Array.from({ length: 10 }, (_, i) => ({ tablo: `STOK${i}`, sutunlar: 'Barkod|UrunAdi|Fiyat|Stok', satir: 5 }));
  const okunan = accessTaklidi([...asil, { tablo: 'NOTLAR', sutunlar: 'Sira|Metin', satir: 3 }]);
  const r = await Y.kaynakOku({ tur: 'access', yol: path.join(kok, 'a.mdb'), ad: 'a.mdb' });
  assert.equal(okunan.length, 11);
  assert.deepEqual(r.uyarilar, []);
  assert.equal(r.tablolar.find((x) => x.kaynak.endsWith('NOTLAR')).oto_disi, true);
  assert.equal(r.tablolar.filter((x) => x.oto_disi).length, 1);
});

test('Access: sınıra sığmayan tabloların sayısı söylenir', async (t) => {
  const kok = gecici(t);
  const okunan = accessTaklidi(Array.from({ length: 43 }, (_, i) => ({ tablo: `T${i}`, sutunlar: 'Sira|Metin', satir: 1 })));
  const r = await Y.kaynakOku({ tur: 'access', yol: path.join(kok, 'a.mdb'), ad: 'a.mdb' });
  assert.equal(okunan.length, 40);
  assert.match(r.uyarilar.join(' '), /3 tablo okunmadı/);
});

test('açılamayan .mdf için doğrudan açılamadığı ve ne yapılacağı söylenir', async (t) => {
  const kok = gecici(t);
  const yol = path.join(kok, 'eski.mdf');
  fs.writeFileSync(yol, Buffer.alloc(200000, 7));
  const tarama = await Y.tara({ klasorler: [kok], haric: new Set(), derinlik: 0 });
  const kaynak = tarama.kaynaklar.find((k) => k.ad === 'eski.mdf');
  assert.equal(kaynak.okunur, false);
  assert.match(kaynak.neden, /\.mdf dosyası doğrudan açılamıyor.*\.bak.*Excel/);

  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const admin = await girisliIstemci(s.base, 'admin');
  const cevap = await fetch(`${s.base}/api/veri-tasima/analiz?ad=eski.mdf`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: fs.readFileSync(yol)
  });
  const veri = await cevap.json();
  assert.equal(cevap.status, 200);
  assert.match(veri.uyarilar.join(' '), /\.mdf dosyası doğrudan açılamadı.*\.bak.*Excel/);
});
