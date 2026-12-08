// Demo modunda her ziyaretcinin kendi veritabani vardir (dbContext). Modul yuklenirken hazirlanan
// bir sorgu ana veritabanina baglanir; fatura satirinin ve recete ilacinin barkodu boyle yanlis
// veritabaninda aranip bulunamiyordu. Bu test yalnizca ziyaretcinin veritabaninda olan bir urunle dener.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { DatabaseSync } = require('node:sqlite');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ayri-vt-'));
const { girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db, dbContext } = require('../server/db');

test('ziyaretcinin kendi veritabanindaki urun barkodla bulunur (fatura ve recete kontrol)', async () => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ayri-vt-db-'));
  const dosya = path.join(dizin, 'ziyaretci.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const ziyaretci = new DatabaseSync(dosya);
  ziyaretci.exec('PRAGMA foreign_keys = ON');
  const urun = Number(ziyaretci.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('YALNIZ ZİYARETÇİDE 10 TABLET', '8691234500017', 10, 15)").run().lastInsertRowid);
  assert.equal(db.prepare('SELECT id FROM ilaclar WHERE barkod = ?').get('8691234500017'), undefined, 'ana veritabaninda yok');
  const server = createServer((req, res) => dbContext.run(ziyaretci, () => app(req, res)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const eczaci = await girisliIstemci(base, 'eczaci');
    const r = await eczaci.post('/api/faturalar/elle', {});
    assert.equal(r.status, 201);
    const kalem = { urun_adi: 'Yalnız ziyaretçide', barkod: '8691234500017', miktar: 1, birim_fiyat: 10, kdv_orani: 10, kdv_tutari: 1, tutar: 10 };
    assert.equal((await eczaci.put(`/api/faturalar/${r.data.id}`, { kalemler: [kalem] })).status, 200);
    const f = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
    assert.equal(f.kalemler[0].ilac_id, urun, 'fatura satiri ziyaretcinin katalogundaki urune baglanir');

    const rk = await eczaci.post('/api/recete-kontrol', { kalemler: [{ barkod: '8691234500017' }] });
    assert.equal(rk.status, 201, JSON.stringify(rk.data));
    assert.equal(rk.data.kalemler[0].ad, 'YALNIZ ZİYARETÇİDE 10 TABLET');
    const rk2 = await eczaci.post('/api/recete-kontrol', { kalemler: [{ ilac_id: urun }] });
    assert.equal(rk2.status, 201, JSON.stringify(rk2.data));
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    ziyaretci.close();
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});
