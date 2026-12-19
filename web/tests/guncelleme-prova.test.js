// Yerel kullanım: cd web && node --test --test-concurrency=1 tests/guncelleme-prova.test.js
// Ağ ve kurulum başlatıcısı sahtedir; yedek, şema göçü ve geri yükleme gerçek kodu kullanır.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { setImmediate: sonrakiTur } = require('node:timers/promises');

test('güncelleme, şema göçü ve boş veritabanına dönüş provası', { timeout: 19000 }, async (t) => {
  const baslangic = performance.now();
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), "eczam prova 'ş' "));
  // Çağıranın veri yollarını ve yedek şifrelemesini kullanma; yalnız bu sentetik dizinde çalış.
  const ortam = {
    ECZANEM_DB_PATH: path.join(dizin, 'guncellenecek.db'),
    ECZANEM_YEDEK_DIZINI: path.join(dizin, 'yedekler'),
    ECZAM_BELGE_DIZINI: path.join(dizin, 'belgeler'),
    ECZAM_FATURA_OZGUN_DIZINI: path.join(dizin, 'ozgun'),
    ECZAM_YEDEK_SIFRESI: '',
    ECZAM_DEMO: '',
    ECZANEM_YEDEK_SAKLA: '14'
  };
  const eskiOrtam = Object.fromEntries(Object.keys(ortam).map((ad) => [ad, process.env[ad]]));
  Object.assign(process.env, ortam);
  let kaynak;
  t.after(() => {
    try {
      if (kaynak?.isOpen) kaynak.close();
    } finally {
      fs.rmSync(dizin, { recursive: true, force: true });
      for (const [ad, deger] of Object.entries(eskiOrtam)) {
        if (deger === undefined) delete process.env[ad];
        else process.env[ad] = deger;
      }
    }
  });
  const { baseDb, dbContext, SEMA_SURUMU } = require('../server/db');
  kaynak = baseDb;
  const Y = require('../server/yedek');
  const G = require('../server/guncellemeServisi');
  t.after(() => G.sifirla());
  const sube = kaynak.prepare('SELECT id FROM subeler ORDER BY id LIMIT 1').get().id;
  const ilac = Number(kaynak.prepare("INSERT INTO ilaclar (ad) VALUES ('Sentetik Prova Ürünü')").run().lastInsertRowid);
  // Kuruş tamsayılarından üretilen sabit test tutarları; gerçek fiyat ya da kişisel veri yok.
  kaynak.exec('BEGIN');
  for (let i = 1; i <= 4; i++) {
    const toplam = (1200 * i) / 100;
    const fatura = kaynak.prepare(`INSERT INTO faturalar
      (sube_id, kaynak, durum, fatura_no, tarih, tedarikci_ad, toplam, odeme_sekli)
      VALUES (?, 'elle', 'onaylandi', ?, ?, 'Sentetik Prova Deposu', ?, 'pesin')`)
      .run(sube, `PROVA-${i}`, `2026-0${i}-05`, toplam).lastInsertRowid;
    kaynak.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, tutar)
      VALUES (?, 1, 'Sentetik Prova Ürünü', ?, ?, ?)`).run(fatura, ilac, i, toplam);
    const satis = kaynak.prepare(`INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, tarih)
      VALUES (?, ?, ?, ?)`)
      .run(sube, toplam, toplam, `2026-0${i}-06 10:00:00`).lastInsertRowid;
    kaynak.prepare(`INSERT INTO satis_kalemleri
      (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam)
      VALUES (?, ?, 'Sentetik Prova Ürünü', ?, 12, ?)`).run(satis, ilac, i, toplam);
    const vkn = `000000000${i}`;
    kaynak.prepare(`INSERT INTO fatura_ogrenme_depolari (sube_id, vkn, durum, ardisik_uyum, yerel_okuma)
      VALUES (?, ?, 'ogrenildi', ?, ?)`).run(sube, vkn, i, i * 2);
    kaynak.prepare(`INSERT INTO fatura_ogrenme_kurallari (sube_id, vkn, tur, kaynak, anahtar, deger, sayac)
      VALUES (?, ?, 'etiket', 'kullanici', 'ürün', ?, ?)`)
      .run(sube, vkn, `Sentetik Öğrenme ${i}`, i);
  }
  kaynak.exec('COMMIT');
  // Tarihsel bir sürümün tam kopyası değil: eksik sütun/dizin göçü için sentetik eski şema.
  kaynak.exec(`ALTER TABLE faturalar DROP COLUMN odeme_araci;
    DROP INDEX idx_faturalar_sube_odeme_sekli;
    PRAGMA user_version = ${SEMA_SURUMU - 1}`);
  const sorgular = {
    faturalar: 'SELECT id, sube_id, fatura_no, tarih, toplam, odeme_sekli FROM faturalar ORDER BY id',
    fatura_kalemleri: 'SELECT id, fatura_id, ilac_id, urun_adi, miktar, tutar FROM fatura_kalemleri ORDER BY id',
    satislar: 'SELECT id, sube_id, toplam_tutar, tarih FROM satislar ORDER BY id',
    satis_kalemleri: 'SELECT id, satis_id, ilac_id, ilac_adi, adet, ara_toplam FROM satis_kalemleri ORDER BY id',
    fatura_ogrenme_depolari: 'SELECT * FROM fatura_ogrenme_depolari ORDER BY sube_id, vkn',
    fatura_ogrenme_kurallari: 'SELECT * FROM fatura_ogrenme_kurallari ORDER BY id'
  };
  const goruntu = (vt) => JSON.parse(JSON.stringify(Object.fromEntries(
    Object.entries(sorgular).map(([ad, sql]) => [ad, vt.prepare(sql).all()])
  )));
  const beklenen = goruntu(kaynak);
  for (const satirlar of Object.values(beklenen)) assert.equal(satirlar.length, 4);

  await t.test('guncelle içindeki yedekAdimi gerçek yedeği doğrulamadan kuruluma geçmez', async () => {
    let baslatildi = false;
    G.sifirla();
    G.ayarla({
      platform: 'win32',
      surumFn: () => ({ kurulum: 'git', commit: 'a'.repeat(40), kisa: 'aaaaaaa' }),
      fetchFn: async () => new Response(JSON.stringify({ sha: 'b'.repeat(40) })),
      geciciKok: dizin,
      onbellekDosyasi: null,
      // yedekAl değiştirilmez: varsayilanYedek -> aktarimOncesiYedekAl + yedekTestiSonucu.
      baslatici: async () => {
        const yedekler = Y.otomatikYedekleriListele();
        assert.equal(yedekler.length, 1);
        assert.equal(Y.yedekTestiSonucu(yedekler[0].dosya).basarili, true);
        baslatildi = true;
      }
    });
    assert.equal((await G.guncelle({ hedef: 'bbbbbbb', kullanici: 'sentetik-prova' })).basladi, true);
    await G.sonIslem();
    assert.equal(baslatildi, true, 'gerçek yedek başarılı olmalı ve başlatıcıya ulaşılmalı');
  });
  const yedekDosyasi = Y.otomatikYedekleriListele()[0].dosya;
  const yedekYolu = Y.yedekDosyaYolu(yedekDosyasi);
  const oncekiYedek = Y.yerelYedekOku(yedekYolu);
  for (const [tablo, satirlar] of Object.entries(beklenen)) {
    assert.equal(oncekiYedek.tablolar[tablo].length, satirlar.length, tablo);
  }

  await t.test('ayrı bağlantı kuyruk yazarken alınan yedek tek görüntüden doğrulanır', async () => {
    const yazici = new DatabaseSync(ortam.ECZANEM_DB_PATH);
    try {
      yazici.exec('PRAGMA busy_timeout = 1000');
      // Bu ay fatura tetikleyicilerinden etkilenmez; yedekteki sayaç görüntüyü kesin olarak gösterir.
      yazici.prepare("INSERT INTO alis_rapor_kuyrugu (sube_id, ay, degisim) VALUES (?, '2025-01', 1)").run(sube);
      const yedekSozu = Y.aktarimOncesiYedekAl();
      let bitti = false;
      yedekSozu.finally(() => { bitti = true; }).catch(() => {});
      let yazilan = 0;
      while (!bitti) {
        yazici.prepare("UPDATE alis_rapor_kuyrugu SET degisim = degisim + 1 WHERE sube_id = ? AND ay = '2025-01'").run(sube);
        yazilan++;
        await sonrakiTur();
      }
      const alinan = await yedekSozu;
      assert.ok(yazilan > 1, 'yedek sürerken kuyruk birden fazla kez yazılmalı');
      const veri = Y.yerelYedekOku(Y.yedekDosyaYolu(alinan.dosya));
      assert.equal(veri.tablolar.alis_rapor_kuyrugu.find((r) => r.ay === '2025-01').degisim, 1);
      assert.equal(yazici.prepare("SELECT degisim FROM alis_rapor_kuyrugu WHERE sube_id = ? AND ay = '2025-01'").get(sube).degisim, yazilan + 1);
      const sonuc = Y.yedekTestiSonucu(alinan.dosya);
      assert.equal(sonuc.basarili, true, sonuc.hata);
      t.diagnostic(`Yedek sırasında ${yazilan} kuyruk yazımı yapıldı.`);
    } finally {
      yazici.close();
    }
  });

  kaynak.close();
  // Yeni süreç modül önbelleğini aşar: db.js hem eski dosyada hem boş hedefte gerçekten açılır.
  function guncelKodlaAc(dosya) {
    const sonuc = spawnSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', `
      const { baseDb } = require('./server/db');
      baseDb.close();
    `], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, ECZANEM_DB_PATH: dosya },
      encoding: 'utf8', timeout: 6000, windowsHide: true
    });
    assert.equal(sonuc.status, 0, sonuc.error?.message || sonuc.stderr);
  }
  function semayiDenetle(vt) {
    assert.equal(vt.prepare('PRAGMA user_version').get().user_version, SEMA_SURUMU);
    assert.ok(vt.prepare('PRAGMA table_info(faturalar)').all().some((r) => r.name === 'odeme_araci'));
    assert.ok(vt.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'idx_faturalar_sube_odeme_sekli'").get());
    assert.equal(vt.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(vt.prepare('PRAGMA foreign_key_check').all(), []);
  }
  await t.test('güncel açılış eksik şemayı tamamlar ve kayıtları korur', () => {
    guncelKodlaAc(ortam.ECZANEM_DB_PATH);
    const vt = new DatabaseSync(ortam.ECZANEM_DB_PATH);
    try {
      semayiDenetle(vt);
      assert.deepEqual(goruntu(vt), beklenen);
      // Geri dönüşün yükseltilen dosyadan değil, önceki yedekten geldiğini kanıtla.
      vt.exec("UPDATE faturalar SET fatura_no = 'GUNCELLEME-SONRASI'; DELETE FROM fatura_ogrenme_kurallari");
    } finally {
      vt.close();
    }
  });
  await t.test('güncelleme öncesi yedek yeni ve ayrı veritabanına eksiksiz döner', () => {
    const hedef = path.join(dizin, 'geri-yuklenen.db');
    assert.equal(fs.existsSync(hedef), false);
    guncelKodlaAc(hedef);
    const vt = new DatabaseSync(hedef);
    try {
      assert.equal(vt.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n, 0);
      dbContext.run(vt, () => {
        const sonuc = Y.geriYukle(oncekiYedek.tablolar, oncekiYedek.ayarlar);
        assert.deepEqual(sonuc.eksik_tablolar, []);
        assert.deepEqual(sonuc.yok_sayilan_tablolar, []);
      });
      semayiDenetle(vt);
      assert.deepEqual(goruntu(vt), beklenen);
    } finally {
      vt.close();
    }
  });
  const sure = performance.now() - baslangic;
  t.diagnostic(`Güncelleme ve geri yükleme provası: ${Math.round(sure)} ms.`);
  assert.ok(sure < 20000, 'prova 20 saniyeden kısa sürmeli');
});
