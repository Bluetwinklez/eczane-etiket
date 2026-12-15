const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { fork } = require('node:child_process');
const { once } = require('node:events');

const VARSAYILAN_SAYIMLAR = Object.freeze({
  urun: 20000,
  musteri: 8000,
  satis: 60000,
  satisKalemi: 180000,
  fatura: 4000,
  faturaKalemi: 40000,
  tedarikci: 32,
  partiOrani: 0.8
});

const KATEGORILER = [
  'Agri Kesici',
  'Vitamin',
  'Dermokozmetik',
  'Soguk Alginligi',
  'Sindirim',
  'Goz Bakim',
  'Anne Bebek',
  'Ilk Yardim'
];

function istatistik(degerler, { minTekrar = 20 } = {}) {
  const sirali = (Array.isArray(degerler) ? degerler : [])
    .filter((v) => typeof v === 'number' && Number.isFinite(v))
    .sort((a, b) => a - b);
  const n = sirali.length;
  if (n === 0) {
    return { n: 0, olculmedi: true, ortanca: null, p95: null, min: null, max: null, ortalama: null };
  }
  const toplam = sirali.reduce((acc, v) => acc + v, 0);
  const min = sirali[0];
  const max = sirali[n - 1];
  const ortalama = toplam / n;
  if (n < minTekrar) {
    return { n, olculmedi: true, ortanca: null, p95: null, min, max, ortalama };
  }
  const ortanca = n % 2 === 0
    ? (sirali[n / 2 - 1] + sirali[n / 2]) / 2
    : sirali[(n - 1) / 2];
  const p95Indeks = Math.min(n - 1, Math.max(0, Math.ceil(0.95 * n) - 1));
  return {
    n,
    olculmedi: false,
    ortanca,
    p95: sirali[p95Indeks],
    min,
    max,
    ortalama
  };
}

function isoGun(gunFarki) {
  const d = new Date(Date.now() + gunFarki * 86400000);
  return d.toISOString().slice(0, 10);
}

function sayimlariOku(db) {
  return db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM ilaclar) AS urun,
      (SELECT COUNT(*) FROM musteriler) AS musteri,
      (SELECT COUNT(*) FROM satislar) AS satis,
      (SELECT COUNT(*) FROM satis_kalemleri) AS satisKalemi,
      (SELECT COUNT(*) FROM faturalar) AS fatura,
      (SELECT COUNT(*) FROM fatura_kalemleri) AS faturaKalemi,
      (SELECT COUNT(*) FROM tedarikciler) AS tedarikci,
      (SELECT COUNT(*) FROM ilac_partileri) AS parti
  `).get();
}

function sentetikVeriDoldur(db, secenekler = {}) {
  const hedef = { ...VARSAYILAN_SAYIMLAR, ...secenekler };
  const baslangic = performance.now();

  const admin = db.prepare("SELECT id, sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  const subeId = admin?.sube_id || db.prepare('SELECT id FROM subeler ORDER BY id LIMIT 1').get()?.id || 1;
  const kullaniciId = admin?.id || null;

  const satisGunleri = Array.from({ length: 730 }, (_, i) => isoGun(-i));
  const faturaGunleri = Array.from({ length: 365 }, (_, i) => isoGun(-i));
  const sktGunleri = Array.from({ length: 24 }, (_, i) => isoGun(30 + i * 30));

  db.exec('BEGIN');
  try {
    const tedarikciEkle = db.prepare(
      'INSERT INTO tedarikciler (firma_adi, yetkili, telefon) VALUES (?, ?, ?)'
    );
    const tedarikciler = [];
    for (let i = 1; i <= hedef.tedarikci; i++) {
      const ad = `Deneme Depo ${i}`;
      const id = tedarikciEkle.run(ad, `Deneme Yetkili ${i}`, `0212000${String(i).padStart(4, '0')}`).lastInsertRowid;
      tedarikciler.push({ id, ad });
    }

    const urunEkle = db.prepare(`
      INSERT INTO ilaclar (ad, barkod, kategori, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati, skt)
      VALUES (?, ?, ?, ?, ?, 10, ?, ?, ?)
    `);
    const stokEkle = db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)');
    const partiEkle = db.prepare(`
      INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak)
      VALUES (?, ?, ?, ?, ?, ?, 'fikstur')
    `);

    const partiSiniri = Math.floor(hedef.urun * hedef.partiOrani);
    const urunIdler = new Int32Array(hedef.urun);
    const urunFiyatlar = new Float64Array(hedef.urun);
    const urunAlislar = new Float64Array(hedef.urun);

    for (let i = 0; i < hedef.urun; i++) {
      const no = i + 1;
      const ad = `Deneme Urun ${no}`;
      const barkod = `86999${String(no).padStart(8, '0')}`;
      const kategori = KATEGORILER[i % KATEGORILER.length];
      const uretici = `Deneme Laboratuvar ${(i % 6) + 1}`;
      const receteli = i % 3 === 0 ? 1 : 0;
      const alis = 10 + (i % 90);
      const satisF = Number((alis * 1.35).toFixed(2));
      const skt = sktGunleri[i % sktGunleri.length];
      const stok = 5 + (i % 45);
      const id = Number(urunEkle.run(ad, barkod, kategori, uretici, receteli, alis, satisF, skt).lastInsertRowid);
      urunIdler[i] = id;
      urunAlislar[i] = alis;
      urunFiyatlar[i] = satisF;
      stokEkle.run(id, subeId, stok);
      // Urunlerin bir bolumunde parti yok; eski stok/parti uyumluluk yolu korunur.
      if (i < partiSiniri) {
        partiEkle.run(id, subeId, `DNM-${no}`, skt, stok, stok);
      }
    }

    const musteriEkle = db.prepare(
      'INSERT INTO musteriler (ad_soyad, telefon, email, adres) VALUES (?, ?, ?, ?)'
    );
    const musteriIdler = new Int32Array(hedef.musteri);
    for (let i = 0; i < hedef.musteri; i++) {
      const no = i + 1;
      const id = Number(musteriEkle.run(
        `Deneme Musteri ${no}`,
        `0500${String(1000000 + no)}`,
        `deneme${no}@ornek.invalid`,
        `Deneme Mahalle ${no % 50}`
      ).lastInsertRowid);
      musteriIdler[i] = id;
    }

    const satisEkle = db.prepare(`
      INSERT INTO satislar (musteri_id, sube_id, kullanici_id, ara_toplam, indirim_tutari, toplam_tutar, odeme_tipi, sgk_recete, tarih)
      VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)
    `);
    const satisKalemEkle = db.prepare(`
      INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const tabanKalem = hedef.satis > 0 ? Math.floor(hedef.satisKalemi / hedef.satis) : 0;
    let kalanKalem = hedef.satis > 0 ? hedef.satisKalemi - tabanKalem * hedef.satis : 0;
    const odemeTipleri = ['nakit', 'kart', 'nakit'];

    for (let i = 0; i < hedef.satis; i++) {
      const kalemAdet = tabanKalem + (kalanKalem > 0 ? 1 : 0);
      if (kalanKalem > 0) kalanKalem--;

      const musteriId = hedef.musteri > 0 && i % 2 === 0 ? musteriIdler[i % hedef.musteri] : null;
      const gun = satisGunleri[i % satisGunleri.length];
      const saat = String(8 + (i % 12)).padStart(2, '0');
      const dakika = String(i % 60).padStart(2, '0');
      const tarih = `${gun} ${saat}:${dakika}:00`;
      const odeme = odemeTipleri[i % odemeTipleri.length];
      const sgk = i % 10 === 0 ? 1 : 0;

      let toplam = 0;
      for (let k = 0; k < kalemAdet; k++) {
        const uIdx = (i * 3 + k) % hedef.urun;
        toplam += urunFiyatlar[uIdx];
      }
      toplam = Number(toplam.toFixed(2));
      const satisId = Number(satisEkle.run(musteriId, subeId, kullaniciId, toplam, toplam, odeme, sgk, tarih).lastInsertRowid);

      for (let k = 0; k < kalemAdet; k++) {
        const uIdx = (i * 3 + k) % hedef.urun;
        const birim = urunFiyatlar[uIdx];
        satisKalemEkle.run(
          satisId,
          urunIdler[uIdx],
          `Deneme Urun ${uIdx + 1}`,
          1,
          birim,
          urunAlislar[uIdx],
          birim
        );
      }
    }

    const faturaEkle = db.prepare(`
      INSERT INTO faturalar
        (sube_id, kullanici_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, kdv_haric, iskonto, kdv, toplam, belge_tipi)
      VALUES (?, ?, 'elle', ?, ?, ?, ?, ?, ?, 0, ?, ?, 'alis')
    `);
    const faturaKalemEkle = db.prepare(`
      INSERT INTO fatura_kalemleri
        (fatura_id, sira, urun_adi, barkod, miktar, mf, birim, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar, parti_no, skt, ilac_id)
      VALUES (?, ?, ?, ?, 2, 0, 'ADET', ?, 0, 10, ?, ?, ?, ?, ?)
    `);

    const tabanFaturaKalem = hedef.fatura > 0 ? Math.floor(hedef.faturaKalemi / hedef.fatura) : 0;
    let kalanFaturaKalem = hedef.fatura > 0 ? hedef.faturaKalemi - tabanFaturaKalem * hedef.fatura : 0;

    for (let i = 0; i < hedef.fatura; i++) {
      const kalemAdet = tabanFaturaKalem + (kalanFaturaKalem > 0 ? 1 : 0);
      if (kalanFaturaKalem > 0) kalanFaturaKalem--;

      const ted = tedarikciler[i % tedarikciler.length];
      const durum = i % 5 === 0 ? 'kontrol' : 'onaylandi';
      const tarih = faturaGunleri[i % faturaGunleri.length];
      const faturaNo = `DNM2026${String(i + 1).padStart(6, '0')}`;
      const vkn = String(1000000000 + (i % tedarikciler.length));

      let kdvHaric = 0;
      for (let k = 0; k < kalemAdet; k++) {
        const uIdx = (i * 10 + k) % hedef.urun;
        kdvHaric += urunAlislar[uIdx] * 2;
      }
      kdvHaric = Number(kdvHaric.toFixed(2));
      const kdv = Number((kdvHaric * 0.1).toFixed(2));
      const toplam = Number((kdvHaric + kdv).toFixed(2));

      const faturaId = Number(faturaEkle.run(
        subeId, kullaniciId, durum, ted.ad, vkn, faturaNo, tarih, kdvHaric, kdv, toplam
      ).lastInsertRowid);

      for (let k = 0; k < kalemAdet; k++) {
        const uIdx = (i * 10 + k) % hedef.urun;
        const no = uIdx + 1;
        const alis = urunAlislar[uIdx];
        const tutar = Number((alis * 2).toFixed(2));
        const kdvTutari = Number((tutar * 0.1).toFixed(2));
        faturaKalemEkle.run(
          faturaId,
          k + 1,
          `Deneme Urun ${no}`,
          `86999${String(no).padStart(8, '0')}`,
          alis,
          kdvTutari,
          tutar,
          `DNM-${no}`,
          sktGunleri[uIdx % sktGunleri.length],
          urunIdler[uIdx]
        );
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    sureMs: performance.now() - baslangic,
    sayimlar: sayimlariOku(db)
  };
}

function bosDiskDbOlustur(onek = 'eczam-hiz-bos-') {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), onek));
  const dbYolu = path.join(dizin, 'eczane.db');
  return {
    dizin,
    dbYolu,
    temizle: () => fs.rmSync(dizin, { recursive: true, force: true })
  };
}

async function serbestPortBul() {
  const srv = net.createServer();
  await new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', resolve);
  });
  const { port } = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

async function diskFiksturuOlustur(secenekler = {}) {
  const { dizin, dbYolu, temizle } = bosDiskDbOlustur('eczam-hiz-db-');
  const cocuk = fork(
    __filename,
    ['--olustur', dbYolu, JSON.stringify(secenekler)],
    {
      execArgv: ['--no-warnings=ExperimentalWarning'],
      env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }
    }
  );
  const cikis = once(cocuk, 'exit');
  try {
    const sonuc = await Promise.race([
      once(cocuk, 'message').then(([msg]) => msg),
      cikis.then(([kod, sinyal]) => {
        throw new Error(`Fikstur olusturucu kapandi (${kod ?? sinyal})`);
      })
    ]);
    const [kod] = await cikis;
    if (kod !== 0) throw new Error(`Fikstur olusturucu hata kodu dondu: ${kod}`);
    const dosyaBayt = fs.statSync(dbYolu).size;
    return {
      dizin,
      dbYolu,
      sayimlar: sonuc.sayimlar,
      sureMs: sonuc.sureMs,
      dosyaBayt,
      temizle
    };
  } catch (err) {
    cocuk.kill();
    await cikis.catch(() => {});
    temizle();
    throw err;
  }
}

async function ayriSunucuBaslat({ dbYolu, ekEnv = {} }) {
  const cocuk = fork(
    __filename,
    ['--sunucu', dbYolu],
    {
      execArgv: ['--no-warnings=ExperimentalWarning'],
      env: {
        ...process.env,
        ECZANEM_DB_PATH: dbYolu,
        ECZAM_HTTPS: '0',
        ECZANEM_SAAT_FARKI: '3',
        ...ekEnv
      }
    }
  );
  const cikis = once(cocuk, 'exit');
  const hazir = await Promise.race([
    once(cocuk, 'message').then(([msg]) => msg),
    cikis.then(([kod, sinyal]) => {
      throw new Error(`Olcum sunucusu kapandi (${kod ?? sinyal})`);
    })
  ]);
  if (hazir.tip !== 'hazir') {
    cocuk.kill();
    await cikis.catch(() => {});
    throw new Error(`Beklenmeyen sunucu yaniti: ${JSON.stringify(hazir)}`);
  }

  async function kotaSifirla() {
    if (!cocuk.connected) return;
    const yanit = new Promise((resolve) => {
      const dinle = (msg) => {
        if (msg && msg.tip === 'kota-sifirlandi') {
          cocuk.off('message', dinle);
          resolve();
        }
      };
      cocuk.on('message', dinle);
    });
    cocuk.send({ tip: 'kota-sifirla' });
    await yanit;
  }

  async function kapat() {
    if (cocuk.exitCode !== null || cocuk.signalCode !== null) return;
    if (cocuk.connected) {
      cocuk.send({ tip: 'kapat' });
    }
    const zamanAsimi = setTimeout(() => {
      if (cocuk.exitCode === null) cocuk.kill();
    }, 4000);
    zamanAsimi.unref();
    await cikis;
    clearTimeout(zamanAsimi);
  }

  return {
    base: hazir.base,
    cerez: hazir.cerez,
    pid: hazir.pid,
    surum: hazir.surum,
    kotaSifirla,
    kapat
  };
}

async function tekHttpIstegi(base, yol, cerez, zamanAsimiMs) {
  const baslangic = performance.now();
  const res = await fetch(base + yol, {
    headers: cerez ? { Cookie: cerez } : undefined,
    signal: AbortSignal.timeout(zamanAsimiMs)
  });
  const buf = await res.arrayBuffer();
  return {
    status: res.status,
    sureMs: performance.now() - baslangic,
    bayt: buf.byteLength
  };
}

async function ucOlc({
  base,
  cerez,
  yol,
  tekrar = 20,
  isinma = 1,
  zamanAsimiMs = 15000,
  probeAraligiMs = 15,
  probeYolu = '/api/auth/me',
  kotaSifirla
}) {
  if (kotaSifirla) await kotaSifirla();
  for (let i = 0; i < isinma; i++) {
    await tekHttpIstegi(base, yol, cerez, zamanAsimiMs);
  }

  const sureler = [];
  const baytlar = [];
  const probelar = [];
  const durumlar = {};
  const hatalar = [];

  for (let i = 0; i < tekrar; i++) {
    if (kotaSifirla && i % 5 === 0) await kotaSifirla();
    const turProbelari = [];
    const probeGonder = () => {
      turProbelari.push(
        tekHttpIstegi(base, probeYolu, cerez, zamanAsimiMs).catch((err) => ({ hata: err.message }))
      );
    };

    const anaIstek = tekHttpIstegi(base, yol, cerez, zamanAsimiMs).catch((err) => ({ hata: err.message }));
    probeGonder();
    const zamanlayici = setInterval(probeGonder, probeAraligiMs);
    let sonuc;
    try {
      sonuc = await anaIstek;
    } finally {
      clearInterval(zamanlayici);
    }

    const probeSonuclari = await Promise.all(turProbelari);
    const basariliProbelar = probeSonuclari
      .filter((p) => !p.hata && p.status === 200)
      .map((p) => p.sureMs);

    if (sonuc.hata) {
      hatalar.push(sonuc.hata);
      continue;
    }
    const durumAnahtari = String(sonuc.status);
    durumlar[durumAnahtari] = (durumlar[durumAnahtari] || 0) + 1;
    if (sonuc.status !== 200) {
      hatalar.push(`HTTP ${sonuc.status}`);
      continue;
    }
    sureler.push(sonuc.sureMs);
    baytlar.push(sonuc.bayt);
    if (basariliProbelar.length > 0) {
      probelar.push(Math.max(...basariliProbelar));
    }
  }

  return {
    yol,
    tekrar,
    basari: sureler.length,
    hataSayisi: hatalar.length,
    durumlar,
    hatalar,
    http: istatistik(sureler, { minTekrar: tekrar }),
    govdeBayt: istatistik(baytlar, { minTekrar: tekrar }),
    probe: istatistik(probelar, { minTekrar: tekrar })
  };
}

async function cocukOlusturCalistir() {
  const secenekler = process.argv[4] ? JSON.parse(process.argv[4]) : {};
  const { db, baseDb } = require('../server/db');
  const sonuc = sentetikVeriDoldur(db, secenekler);
  baseDb.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  baseDb.close();
  process.send(sonuc);
  process.exit(0);
}

async function cocukSunucuCalistir() {
  const app = require('../server/app');
  const { baseDb } = require('../server/db');
  const pkg = require('../package.json');

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  // Admin oturumu ac (gerekirse ilk sifre degisimini tamamla)
  let cerez = '';
  const girisRes = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kullanici_adi: 'admin', sifre: 'admin123' })
  });
  const setCookie = girisRes.headers.get('set-cookie');
  if (setCookie) cerez = setCookie.split(';')[0];
  const girisVeri = await girisRes.json();
  if (girisRes.status !== 200) {
    throw new Error(`Admin girisi basarisiz: ${girisRes.status} ${JSON.stringify(girisVeri)}`);
  }
  if (girisVeri.user?.sifre_degistirilmeli) {
    const degisRes = await fetch(`${base}/api/auth/sifre-degistir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cerez },
      body: JSON.stringify({ mevcut_sifre: 'admin123', yeni_sifre: 'adminYeni2026' })
    });
    if (degisRes.status !== 200) {
      throw new Error(`Admin sifre degisimi basarisiz: ${degisRes.status}`);
    }
  }

  let kapaniyor = false;
  function temizKapat() {
    if (kapaniyor) return;
    kapaniyor = true;
    server.closeAllConnections();
    server.close(() => {
      try {
        baseDb.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      } catch {
        // Kapanis sirasinda yoksay
      }
      try {
        baseDb.close();
      } catch {
        // Kapanis sirasinda yoksay
      }
      process.exit(0);
    });
  }

  process.on('message', (msg) => {
    if (!msg) return;
    if (msg.tip === 'kota-sifirla') {
      app.locals.apiSinirlayici?.sifirla?.();
      process.send({ tip: 'kota-sifirlandi' });
    } else if (msg.tip === 'kapat') {
      temizKapat();
    }
  });
  process.once('disconnect', temizKapat);

  process.send({
    tip: 'hazir',
    base,
    cerez,
    pid: process.pid,
    surum: pkg.version
  });
}

if (require.main === module) {
  if (process.argv[2] === '--olustur') {
    cocukOlusturCalistir().catch((err) => {
      console.error(err);
      process.exit(1);
    });
  } else if (process.argv[2] === '--sunucu') {
    cocukSunucuCalistir().catch((err) => {
      console.error(err);
      process.exit(1);
    });
  }
}

module.exports = {
  VARSAYILAN_SAYIMLAR,
  istatistik,
  sayimlariOku,
  sentetikVeriDoldur,
  bosDiskDbOlustur,
  serbestPortBul,
  diskFiksturuOlustur,
  ayriSunucuBaslat,
  ucOlc
};
