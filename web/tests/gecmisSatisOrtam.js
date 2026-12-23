// Geçmiş satış testlerinin ortak kurulumu: gerçek dosya veritabanı (aktarım işçisi ayrı bağlantı açar) ve HTTP sunucusu.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: bekle } = require('node:timers/promises');

async function ortamKur() {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-gecmis-satis-'));
  process.env.ECZANEM_YEDEK_DIZINI = path.join(dizin, 'yedekler');
  const { girisliIstemci } = require('./helpers');
  const app = require('../server/app');
  const { db, dbContext } = require('../server/db');
  const dosya = path.join(dizin, 'eczane.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const vt = new DatabaseSync(dosya);
  vt.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000');
  const server = createServer((req, res) => dbContext.run(vt, () => app(req, res)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const admin = await girisliIstemci(base, 'admin');
  const VT = '/api/veri-tasima';
  const o = {
    dizin, dosya, vt, base, admin, app,
    girisli: (rol) => girisliIstemci(base, rol),
    icinde: (fn) => dbContext.run(vt, fn),
    async yukle(ad, govde, token = '') {
      const r = await fetch(`${base}${VT}/analiz?ad=${encodeURIComponent(ad)}${token && '&token=' + token}`, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: govde
      });
      const v = await r.json();
      if (r.status !== 200) throw new Error(`analiz ${r.status} ${JSON.stringify(v)}`);
      return v;
    },
    // Tablonun önerilen eşleştirmesiyle geçmiş satış işlemi
    islem: (v, ek = {}, id = 0) => ({ token: v.token, islemler: [{ id, tur: 'gecmis_satis', eslestirme: v.tablolar[id].oneriler.gecmis_satis }], ...ek }),
    baslat: (govde) => {
      const id = randomBytes(18).toString('hex');
      return admin.post(VT + '/aktarim', { is_id: id, ...govde }).then((r) => ({ ...r, id }));
    },
    async bitmesini(id, kosul = (r) => r.durum !== 'suruyor', sureMs = 120000) {
      for (const son = Date.now() + sureMs; Date.now() < son; await bekle(20)) {
        app.locals.apiSinirlayici.sifirla();
        const r = await admin.get(`${VT}/aktarim/${id}`);
        if (r.status !== 200) throw new Error(JSON.stringify(r.data));
        if (kosul(r.data)) return r.data;
      }
      throw new Error('Aktarım zamanında bitmedi');
    },
    async aktar(govde) {
      const b = await o.baslat(govde);
      if (b.status !== 202) throw Object.assign(new Error(`aktarim ${b.status} ${JSON.stringify(b.data)}`), { yanit: b });
      return { ...(await o.bitmesini(b.id)), is: b.id };
    },
    async temizlensin() {
      for (let i = 0; i < 600; i++) {
        if (!vt.prepare("SELECT 1 FROM gecmis_satis_aktarimlari WHERE durum <> 'tamam' LIMIT 1").get()) return;
        await bekle(20);
      }
      throw new Error('Görünmeyen satırlar silinmedi');
    },
    satirlar: () => vt.prepare('SELECT * FROM gecmis_satislar ORDER BY id').all(),
    async kapat() {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await require('../server/agirIs').kapat?.();
      vt.close();
      fs.rmSync(dizin, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  };
  return o;
}

const BASLIK = 'Satış Tarihi;Fiş No;Barkod;Ürün Adı;Adet;Tutar;Ödeme Türü;Müşteri Adı;Telefon';
const csv = (satirlar, baslik = BASLIK) => [baslik, ...satirlar].join('\n');

module.exports = { ortamKur, csv, BASLIK };
