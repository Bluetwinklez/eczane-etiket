const test = require('node:test');
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');

function denemeVerisi(db) {
  const { sube_id: sube } = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  db.exec('BEGIN');
  try {
    const digerSube = db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Sube 2')").run().lastInsertRowid;
    const urun = db.prepare('INSERT INTO ilaclar (ad, alis_fiyati, kritik_stok) VALUES (?, 10, 10)');
    const stok = db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)');
    const satis = db.prepare('INSERT INTO satislar (sube_id, tarih, toplam_tutar) VALUES (?, ?, 60)');
    const kalem = db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, 1, 20, 20)');

    const urunler = Array.from({ length: 5000 }, (_, i) => {
      const ad = `Deneme Urun ${i + 1}`;
      const id = urun.run(ad).lastInsertRowid;
      stok.run(id, sube, 3);
      stok.run(id, digerSube, 30);
      return { id, ad };
    });
    const { eski, yeni } = db.prepare("SELECT datetime('now', '-180 days') AS eski, datetime('now') AS yeni").get();
    for (let i = 0; i < 20000; i++) {
      const satisId = satis.run(sube, i < 10000 ? eski : yeni).lastInsertRowid;
      for (let k = 0; k < 3; k++) {
        const { id, ad } = urunler[(i * 3 + k) % 2000 + (i < 10000 ? 0 : 1000)];
        kalem.run(satisId, id, ad);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

async function denemeSunucusu() {
  const { sunucuBaslat, girisliIstemci } = require('./helpers');
  const { db } = require('../server/db');
  denemeVerisi(db);
  const { base, kapat } = await sunucuBaslat();
  process.once('disconnect', kapat);
  const admin = await girisliIstemci(base, 'admin');
  process.send({ base, cerez: admin.cerez() });
}

if (process.argv[2] === 'deneme-sunucusu') {
  denemeSunucusu().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  test('büyük veriyle yedi API isteği, diğer istemcinin yoklamasını 1500 ms bekletmez', { timeout: 30000 }, async (t) => {
    // Yoklama zamanlayıcısı sunucudan ayrı bir olay döngüsünde çalışır.
    const sunucu = fork(__filename, ['deneme-sunucusu'], { execArgv: ['--no-warnings=ExperimentalWarning'] });
    const cikis = once(sunucu, 'exit');
    t.after(async () => {
      sunucu.kill();
      await cikis;
    });
    const { base, cerez } = await Promise.race([
      once(sunucu, 'message').then(([bilgi]) => bilgi),
      cikis.then(([kod, sinyal]) => { throw new Error(`Deneme sunucusu kapandı (${kod ?? sinyal})`); })
    ]);

    async function istek(adres) {
      const baslangic = performance.now();
      const yanit = await fetch(base + adres, { headers: { Cookie: cerez }, signal: AbortSignal.timeout(5000) });
      await yanit.arrayBuffer();
      assert.equal(yanit.status, 200, adres);
      return performance.now() - baslangic;
    }

    const yoklamaAdresi = '/api/auth/me';
    await Promise.all([istek(yoklamaAdresi), istek(yoklamaAdresi)]);
    const adresler = [
      '/api/raporlar/olu-stok', '/api/oneriler', '/api/siparisler/oneri', '/api/siparisler/stok-yeterlilik',
      '/api/transferler/oneri', '/api/bildirim-merkezi', '/api/hedefler'
    ];

    for (const adres of adresler) {
      const yoklamalar = [];
      const yokla = () => yoklamalar.push(istek(yoklamaAdresi).catch((err) => err));
      const agirIstek = istek(adres);
      yokla();
      const zamanlayici = setInterval(yokla, 10);
      try {
        await agirIstek;
      } finally {
        clearInterval(zamanlayici);
      }
      const sureler = await Promise.all(yoklamalar);
      for (const sonuc of sureler) if (sonuc instanceof Error) throw sonuc;
      const enUzun = Math.max(...sureler);
      t.diagnostic(`${adres} — ${sureler.length} yoklama, en uzun ${enUzun.toFixed(0)} ms`);
      assert.ok(enUzun < 1500, `${adres} sırasında yoklama ${enUzun.toFixed(0)} ms sürdü`);
    }
  });
}
