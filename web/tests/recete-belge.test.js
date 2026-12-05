const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-belge-test-'));
process.env.ECZAM_BELGE_DIZINI = path.join(klasor, 'belgeler');
process.env.ECZANEM_YEDEK_DIZINI = path.join(klasor, 'yedekler');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('recete ve rapor dosyasi rol, sube, imza, yedek ve anonimlestirme denetiminden gecer', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const recete = Number(db.prepare("INSERT INTO satislar (sube_id, musteri_id, odeme_tipi, toplam_tutar) VALUES (1, 1, 'nakit', 10)").run().lastInsertRowid);
    const rapor = Number(db.prepare("INSERT INTO hasta_raporlari (sube_id, musteri_id, bitis) VALUES (1, 1, '2027-01-01')").run().lastInsertRowid);
    const adres = '/api/belgeler?tur=recete&kayit_id=' + recete;
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
    const dosyaGonder = (istemci, url, body) => fetch(s.base + url, { method: 'POST',
      headers: { Cookie: istemci.cerez(), 'Content-Type': 'application/octet-stream', 'X-Dosya-Adi': encodeURIComponent('../örnek.pdf') }, body });
    assert.equal((await dosyaGonder(kasiyer, adres, pdf)).status, 403);
    assert.equal((await dosyaGonder(eczaci, adres, Buffer.from('<html>pdf değil</html>'))).status, 415);
    const gonderilen = await dosyaGonder(eczaci, adres, pdf);
    assert.equal(gonderilen.status, 201, await gonderilen.clone().text());
    const belge = await gonderilen.json();
    assert.equal(belge.dosya_adi, 'örnek.pdf');
    assert.equal((await dosyaGonder(eczaci, '/api/belgeler?tur=rapor&kayit_id=' + rapor, pdf)).status, 201);
    const belgeUrl = '/api/belgeler/' + belge.id;
    assert.equal((await kasiyer.get(belgeUrl)).status, 403);
    const indir = await fetch(s.base + belgeUrl, { headers: { Cookie: eczaci.cerez() } });
    assert.equal(indir.headers.get('x-content-type-options'), 'nosniff');
    assert.match(indir.headers.get('content-disposition'), /^attachment/);
    assert.deepEqual(Buffer.from(await indir.arrayBuffer()), pdf);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM belge_erisimleri WHERE belge_id = ?').get(belge.id).n, 1);
    const sube = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('Başka şube')").run().lastInsertRowid);
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(sube);
    assert.equal((await eczaci.get(belgeUrl)).status, 404);
    assert.equal((await dosyaGonder(eczaci, adres, pdf)).status, 404);
    assert.equal((await admin.get('/api/yedekleme/export')).data.belge_dosyalari, undefined);
    assert.equal((await admin.put('/api/belgeler/yedek-ayari', { dahil: true })).data.dahil, true);
    const yedek = (await admin.get('/api/yedekleme/export')).data;
    assert.equal(yedek.belge_dosyalari.length, 2);
    const bozuk = { ...yedek, belge_dosyalari: yedek.belge_dosyalari.map((d) => ({ ...d, veri: 'abc' })) };
    assert.equal((await admin.post('/api/yedekleme/import', bozuk)).status, 400);
    assert.equal((await admin.post('/api/yedekleme/import', yedek)).status, 200);
    const sil = await admin.post('/api/musteriler/kvkk/1/anonimlestir');
    assert.equal(sil.status, 200, JSON.stringify(sil.data));
    assert.equal((await admin.get(belgeUrl)).status, 404);
    assert.deepEqual(fs.readdirSync(process.env.ECZAM_BELGE_DIZINI), []);
  } finally {
    await s.kapat();
    fs.rmSync(klasor, { recursive: true, force: true });
  }
});
