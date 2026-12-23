const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork } = require('node:child_process');
const { randomUUID } = require('node:crypto');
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
      const id = tedarikciEkle.run(ad, `Deneme Yetkili ${i}`, `0000000${String(i).padStart(4, '0')}`).lastInsertRowid;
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
        String(no).padStart(11, '0'),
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
      const vkn = String(i % tedarikciler.length).padStart(10, '0');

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

function testCocuguBaslat(mod, dbYolu, ...argumanlar) {
  const dizin = path.dirname(dbYolu);
  const env = Object.fromEntries(Object.entries(process.env).filter(([anahtar]) =>
    /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|SYSTEMDRIVE|USERPROFILE|ECZAM_TARAMA_KOKLERI)$/i.test(anahtar)
  ));
  const cocuk = fork(
    __filename,
    [mod, ...argumanlar],
    {
      cwd: dizin,
      execArgv: ['--no-warnings=ExperimentalWarning', '--expose-gc'],
      env: {
        ...env,
        PORT: '0',
        ECZAM_HTTPS: '0',
        ECZANEM_DB_PATH: dbYolu,
        ECZANEM_YEDEK_DIZINI: path.join(dizin, 'yedekler'),
        ECZANEM_SAAT_FARKI: '3'
      },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc']
    }
  );
  let stderr = '';
  cocuk.stderr.on('data', (parca) => { stderr = (stderr + parca).slice(-2000); });
  cocuk.on('error', (hata) => { stderr = hata.message; });
  const cikis = new Promise((resolve) => cocuk.once('close', (...durum) => resolve(durum)));

  async function mesajBekle(tip, gonderilecek, zamanAsimiMs = 30000) {
    const iptal = new AbortController();
    const signal = AbortSignal.any([iptal.signal, AbortSignal.timeout(zamanAsimiMs)]);
    try {
      const yanit = once(cocuk, 'message', { signal });
      const bekle = Promise.race([
        yanit.then(([msg]) => msg),
        cikis.then(([kod, sinyal]) => { throw new Error(`Süreç kapandı (${kod ?? sinyal}): ${stderr}`); })
      ]);
      if (gonderilecek && cocuk.connected) cocuk.send(gonderilecek, () => {});
      const mesaj = await bekle;
      if (mesaj.tip !== tip) throw new Error(`Beklenen IPC mesajı alınamadı: ${tip}`);
      return mesaj;
    } catch (hata) {
      if (signal.aborted) throw new Error(`${tip} mesajı ${zamanAsimiMs} ms içinde alınamadı: ${stderr}`, { cause: hata });
      throw hata;
    } finally {
      iptal.abort();
    }
  }

  async function sonlandir() {
    if (cocuk.exitCode === null && cocuk.signalCode === null) cocuk.kill();
    await cikis;
  }

  return { cocuk, cikis, mesajBekle, sonlandir, stderrOku: () => stderr };
}

async function diskFiksturuOlustur(secenekler = {}) {
  const { dizin, dbYolu, temizle } = bosDiskDbOlustur('eczam-hiz-db-');
  const { cikis, mesajBekle, sonlandir } = testCocuguBaslat('--olustur', dbYolu, JSON.stringify(secenekler));
  try {
    const sonuc = await mesajBekle('olusturuldu', null, 90000);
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
    await sonlandir();
    temizle();
    throw err;
  }
}

async function ayriSunucuBaslat({ dbYolu }) {
  const { cocuk, cikis, mesajBekle, sonlandir } = testCocuguBaslat('--sunucu', dbYolu);
  let hazir;
  try {
    hazir = await mesajBekle('hazir');
  } catch (hata) {
    await sonlandir();
    throw hata;
  }

  async function kotaSifirla() {
    await mesajBekle('kota-sifirlandi', { tip: 'kota-sifirla' }, 5000);
  }

  async function bellekOlc() {
    const { rss, tepeRss, heapUsed, heapTotal, external, arrayBuffers } = await mesajBekle('bellek', { tip: 'bellek' }, 10000);
    return { rss, tepeRss, heapUsed, heapTotal, external, arrayBuffers };
  }

  async function sorguPlaniniAl(yol) {
    const { plan, hata } = await mesajBekle('sorgu-plani', { tip: 'sorgu-plani', yol }, 20000);
    return { plan, hata };
  }

  // Yedek sürerken sunucu yanıt vermeye devam etmeli: sonucu beklemeden döner, bitişi bekletir.
  function yedekBaslat() {
    return mesajBekle('yedek-bitti', { tip: 'yedek' }, 120000);
  }

  async function kapat() {
    if (cocuk.exitCode !== null || cocuk.signalCode !== null) return;
    if (cocuk.connected) {
      cocuk.send({ tip: 'kapat' }, () => {});
    }
    const zamanAsimi = setTimeout(() => {
      if (cocuk.exitCode === null) cocuk.kill();
    }, 4000);
    zamanAsimi.unref();
    try {
      await cikis;
    } finally {
      clearTimeout(zamanAsimi);
    }
  }

  return {
    base: hazir.base,
    cerez: hazir.cerez,
    pid: hazir.pid,
    surum: hazir.surum,
    kotaSifirla,
    bellekOlc,
    sorguPlaniniAl,
    yedekBaslat,
    kapat
  };
}

async function tekHttpIstegi(base, yol, cerez, zamanAsimiMs) {
  const baslangic = performance.now();
  const res = await fetch(base + yol, {
    headers: cerez ? { Cookie: cerez } : undefined,
    redirect: 'manual',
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
  const isinmaHatalari = [];
  for (let i = 0; i < isinma; i++) {
    try {
      const sonuc = await tekHttpIstegi(base, yol, cerez, zamanAsimiMs);
      if (sonuc.status !== 200) isinmaHatalari.push(`HTTP ${sonuc.status}`);
    } catch (hata) {
      isinmaHatalari.push(hata.message);
    }
  }

  const sureler = [];
  const baytlar = [];
  const probelar = [];
  const durumlar = {};
  const hatalar = [];

  for (let i = 0; i < tekrar; i++) {
    if (kotaSifirla && i % 5 === 0) await kotaSifirla();
    const basariliProbelar = [];
    let bekleyenProbe;
    const probeGonder = () => {
      if (bekleyenProbe) return;
      bekleyenProbe = tekHttpIstegi(base, probeYolu, cerez, zamanAsimiMs)
        .then((probe) => { if (probe.status === 200) basariliProbelar.push(probe.sureMs); }, () => {})
        .finally(() => { bekleyenProbe = undefined; });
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

    await bekleyenProbe;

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
    isinmaHatalari,
    durumlar,
    hatalar,
    http: istatistik(sureler, { minTekrar: tekrar }),
    govdeBayt: istatistik(baytlar, { minTekrar: tekrar }),
    probe: istatistik(probelar, { minTekrar: tekrar })
  };
}

async function cocukOlusturCalistir() {
  const secenekler = JSON.parse(process.argv[3]);
  const { db, baseDb } = require('../server/db');
  // Gölge satış özeti satır satır tetikleyici yerine yükleme sonunda tek seferde doldurulur.
  const sonuc = require('../server/satisOzeti').topluYaz(db, () => sentetikVeriDoldur(db, secenekler));
  baseDb.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  baseDb.close();
  process.send({ tip: 'olusturuldu', ...sonuc }, () => process.disconnect());
}

function cocukAcilisCalistir() {
  // Gerçek giriş noktası çalışır. Test, kurulum ayarlarını ve ağ arayüzlerini devralmaz.
  require('../server/ortamDosyasi').yukle = () => [];
  const app = require('../server/app');
  const dinle = app.listen.bind(app);
  app.listen = (_port, geriCagir) => {
    const server = dinle(0, '127.0.0.1', (hata) => {
      if (hata) throw hata;
      geriCagir();
      process.send({ tip: 'dinliyor', adres: server.address() });
    });
    return server;
  };
  require('../server/index');
  process.once('disconnect', () => process.emit('SIGTERM'));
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
      body: JSON.stringify({ mevcut_sifre: 'admin123', yeni_sifre: randomUUID() })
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

  async function sorguPlaniniCikar(yol) {
    const plan = new Set();
    // İşçi de aynı SQL işlevini çağırır. Yalnızca EXPLAIN tanısında bu bağlantıda
    // yürüt: ana bağlantının prepare izleyicisi başka iş parçacığını göremez.
    const agirIs = require('../server/agirIs');
    const calistir = agirIs.calistir;
    agirIs.calistir = (isAdi, veri) => agirIs.isiYurut(isAdi, baseDb, veri);
    const { prepare } = baseDb;
    baseDb.prepare = function (sql) {
      const ifade = prepare.call(this, sql);
      if (/^\s*(SELECT|WITH)\b/i.test(sql)) {
        try {
          for (const { detail } of prepare.call(this, `EXPLAIN QUERY PLAN ${sql}`).all()) plan.add(detail);
        } catch {
          // Tanı sorgusu asıl isteğin çalışmasını etkilemesin.
        }
      }
      return ifade;
    };
    let hata;
    try {
      app.locals.apiSinirlayici.sifirla();
      const sonuc = await tekHttpIstegi(base, yol, cerez, 15000);
      if (sonuc.status !== 200) hata = `HTTP ${sonuc.status}`;
    } catch (err) {
      hata = err.message;
    } finally {
      delete baseDb.prepare;
      agirIs.calistir = calistir;
    }
    process.send({ tip: 'sorgu-plani', plan: [...plan], hata });
  }

  process.on('message', (msg) => {
    if (!msg) return;
    if (msg.tip === 'kota-sifirla') {
      app.locals.apiSinirlayici?.sifirla?.();
      process.send({ tip: 'kota-sifirlandi' });
    } else if (msg.tip === 'bellek') {
      // Ölçümden önce çöp toplanır: V8'in boş bellekten fazla ayırdığı eski nesil, gerçek tutulan belleği gizlemesin.
      global.gc?.();
      const m = process.memoryUsage();
      process.send({ tip: 'bellek', rss: m.rss, tepeRss: process.resourceUsage().maxRSS * 1024, heapUsed: m.heapUsed, heapTotal: m.heapTotal, external: m.external, arrayBuffers: m.arrayBuffers });
    } else if (msg.tip === 'kapat') {
      temizKapat();
    } else if (msg.tip === 'yedek') {
      // Günlük otomatik yedek: sunucu süreci kendi yedeğini alır, sonucu bildirir.
      require('../server/yedek').gunlukYedekAl().then(
        (sonuc) => process.send({ tip: 'yedek-bitti', sonuc }),
        (hata) => process.send({ tip: 'yedek-bitti', hata: hata.message })
      );
    } else if (msg.tip === 'sorgu-plani') {
      void sorguPlaniniCikar(msg.yol);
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
  } else if (process.argv[2] === '--acilis') {
    cocukAcilisCalistir();
  }
}

module.exports = {
  VARSAYILAN_SAYIMLAR,
  istatistik,
  sayimlariOku,
  sentetikVeriDoldur,
  bosDiskDbOlustur,
  testCocuguBaslat,
  diskFiksturuOlustur,
  ayriSunucuBaslat,
  ucOlc
};
