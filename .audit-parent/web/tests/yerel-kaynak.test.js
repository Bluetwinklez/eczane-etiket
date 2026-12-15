const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Sahte "bilgisayar": C:\ yerine gecici kok; icinde eski eczane programi klasoru ve veri dosyalari
const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-tarama-'));
const eskiProgram = path.join(kok, 'Eski Eczane Programi', 'Data');
fs.mkdirSync(eskiProgram, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'ornekler', 'tasima', 'stok.xls'), path.join(eskiProgram, 'stok.xls'));
fs.copyFileSync(path.join(__dirname, 'ornekler', 'tasima', 'stok.dbf'), path.join(eskiProgram, 'ILAC.DBF'));
fs.writeFileSync(path.join(eskiProgram, 'yedek.bak'), 'x');
fs.mkdirSync(path.join(kok, 'Oyunlar'));
fs.writeFileSync(path.join(kok, 'Oyunlar', 'kayit.db'), 'x');
fs.mkdirSync(path.join(kok, 'Eczam'));
fs.writeFileSync(path.join(kok, 'Eczam', 'eczane.db'), 'x');
process.env.ECZAM_TARAMA_KOKLERI = kok;

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const Y = require('../server/yerelKaynak');

// Sahte PowerShell: kayit defteri + bir SQL Server veritabani
const SQL_CSV = 'Hasta Adı Soyadı,TC Kimlik No,Cep Telefonu,Bakiye\n"Zeynep Kaya","","0533 444 55 66","75,50"\n"Ali Veli","","05445556677","0"\n';
Y.powershellAyarla(async (islem, p) => {
  if (islem === 'programlar') return { programlar: [{ DisplayName: 'Örnek Eczane Otomasyonu', InstallLocation: 'C:\\OrnekEczane', DisplayVersion: '9.1' }, { DisplayName: 'Google Chrome' }], sql: ['SQLEXPRESS'] };
  if (islem === 'sqlListele') {
    assert.equal(p.sunucu, 'localhost\\SQLEXPRESS');
    return [
      { veritabani: 'EczaneDB', sema: 'dbo', tablo: 'HASTA', satir: 2, sutunlar: 'ID|Hasta Adı Soyadı|TC Kimlik No|Cep Telefonu|Bakiye' },
      { veritabani: 'EczaneDB', sema: 'dbo', tablo: 'LOG', satir: 5000, sutunlar: 'ID|Zaman|Mesaj' }
    ];
  }
  if (islem === 'sqlAktar') {
    assert.equal(p.tablo, 'HASTA');
    fs.writeFileSync(p.cikti, SQL_CSV);
    return { ok: true };
  }
  throw new Error('beklenmeyen islem ' + islem);
});

test('tarama: eczane klasorleri, kayit defteri ve SQL Server bulunur; ilgisiz ve kendi klasorumuz atlanir', async () => {
  const r = await Y.tara();
  assert.equal(r.destek, true);
  assert.ok(r.programlar.some((p) => p.ad === 'Eski Eczane Programi'));
  assert.ok(r.programlar.some((p) => p.ad === 'Örnek Eczane Otomasyonu' && p.surum === '9.1'));
  assert.ok(!r.programlar.some((p) => /Chrome/.test(p.ad)));
  const adlar = r.kaynaklar.map((k) => k.ad);
  assert.ok(adlar.includes('stok.xls') && adlar.includes('ILAC.DBF'));
  assert.ok(!adlar.includes('kayit.db'), 'eczane disi klasor taranmaz');
  assert.ok(!adlar.includes('eczane.db'), 'kendi kurulumumuz atlanir');
  assert.equal(r.kaynaklar.find((k) => k.ad === 'yedek.bak').okunur, false);
  const sql = r.kaynaklar.find((k) => k.tur === 'sqlserver');
  assert.equal(sql.veritabani, 'EczaneDB');
  assert.deepEqual(sql.adaylar.map((a) => a.tablo), ['HASTA'], 'LOG gibi ilgisiz tablolar elenir');
  assert.equal(r.kaynaklar[0].tur, 'sqlserver', 'veritabani once onerilir');
});

test('yerel kaynaklardan oku, otomatik sec, aktar ve duzenle', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    assert.equal((await eczaci.get('/api/veri-tasima/yerel/tara')).status, 403);
    const t = (await admin.get('/api/veri-tasima/yerel/tara')).data;
    assert.equal(t.kaynaklar[0].adaylar, undefined, 'ic ayrinti istemciye gitmez');
    const sec = t.kaynaklar.filter((k) => k.okunur && (k.tur === 'sqlserver' || k.ad === 'stok.xls')).map((k) => k.id);
    const o = (await admin.post('/api/veri-tasima/yerel/oku', { kaynaklar: sec })).data;
    assert.ok(o.tablolar.length >= 3, JSON.stringify(o.uyarilar));
    const turler = o.otomatik.map((x) => x.tur).sort();
    assert.deepEqual(turler, ['musteri', 'urun']);
    // Musteri icin en iyi tablo: SQL'deki HASTA ya da xls'teki Hastalar (ikisi de uygun); urun: Stok Listesi
    assert.match(o.otomatik.find((x) => x.tur === 'urun').kaynak, /Stok Listesi/);

    // TITCK kaydi: aktarilacak yeni urunun barkoduyla
    const { db } = require('../server/db');
    db.prepare("INSERT OR REPLACE INTO titck_ilaclar (barkod, ad, atc_kodu, atc_adi, firma, recete_turu, durum) VALUES ('8691111111117', 'SURUP', 'R05CA', 'GUAIFENESIN', 'Deneme İlaç A.Ş.', 'Normal', 'aktif')").run();
    const r = (await admin.post('/api/veri-tasima/aktar', { token: o.token, islemler: o.otomatik, duzenle: true })).data;
    assert.ok(r.sonuclar.every((x) => !x.hata), JSON.stringify(r.sonuclar));
    assert.ok(r.duzenleme.titck_tamamlanan >= 1);
    const surup = (await admin.get('/api/ilaclar')).data.find((i) => i.barkod === '8691111111117');
    assert.equal(surup.etken_madde, 'guaifenesin');
    assert.ok(surup.kategori, 'ATC ana grubundan kategori');
    assert.equal((await admin.post('/api/veri-tasima/yerel/oku', { kaynaklar: ['yok'] })).status, 200);
  } finally {
    await s.kapat();
  }
});

test('desteklenmeyen ortam', () => {
  const eski = process.env.RENDER;
  process.env.RENDER = '1';
  assert.equal(Y.desteklenirMi().destek, false);
  if (eski === undefined) delete process.env.RENDER;
  else process.env.RENDER = eski;
});
