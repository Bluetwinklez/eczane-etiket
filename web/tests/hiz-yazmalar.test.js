// Hız paketi 13: CSV aktarımı kabulü, tamamlanması ve aktarım sürerken kasa satışı.
// Gerçek disk fikstürü ayrı sunucu sürecinde açılır; HTTP istemcisi bu süreçtir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: bekle } = require('node:timers/promises');

const { istatistik, bosDiskDbOlustur, testCocuguBaslat } = require('./hiz-fiksturu');

const TEKRAR = Math.max(20, Number.parseInt(process.env.ECZAM_HIZ_TEKRAR, 10) || 20);
const MUTLAK_ESIK = process.env.ECZAM_HIZ_MUTLAK === '1';
const SATIR = 500;
// Mutlak değerler Bölüm 5 hedefidir. PR sınırı paylaşılan/yüklü makinede eski
// eşzamanlı yedek yolunu (kabul 4,4 sn, kasa saniyelerce bekler) yine yakalar.
// Tamamlama 37 MiB dosyanın JSON yedeğini içerir; işçideki yazma ayrıca ölçülür.
const BUTCE = {
  kabul: { mutlak: 500, pr: 1500 },
  tamamlama: { mutlak: 3000, pr: 15000 },
  yazma: { mutlak: 3000, pr: 3000 },
  satis: { mutlak: 150, pr: 600 }
};

async function fiksturOlustur(secenekler = {}) {
  const { dizin, dbYolu, temizle } = bosDiskDbOlustur('eczam-p13-');
  const { cikis, mesajBekle, sonlandir } = testCocuguBaslat('--olustur', dbYolu, JSON.stringify(secenekler));
  try {
    await mesajBekle('olusturuldu', null, 180000);
    const [kod] = await cikis;
    if (kod !== 0) throw new Error(`Fikstür oluşturucu hata kodu: ${kod}`);
    return { dizin, dbYolu, temizle };
  } catch (err) {
    await sonlandir();
    temizle();
    throw err;
  }
}

// Ayrı sunucu süreci; çökerse hata iletisine stderr kuyruğu eklenir.
async function sunucuBaslat(dbYolu) {
  const cocuk = testCocuguBaslat('--sunucu', dbYolu);
  let hazir;
  try {
    hazir = await cocuk.mesajBekle('hazir');
  } catch (err) {
    await cocuk.sonlandir();
    throw err;
  }
  return {
    base: hazir.base,
    cerez: hazir.cerez,
    pid: cocuk.cocuk.pid,
    stderr: cocuk.stderrOku,
    sonlandir: cocuk.sonlandir,
    kotaSifirla: () => cocuk.mesajBekle('kota-sifirlandi', { tip: 'kota-sifirla' }, 5000),
    async kapat() {
      if (cocuk.cocuk.connected) cocuk.cocuk.send({ tip: 'kapat' }, () => {});
      const zaman = setTimeout(() => cocuk.cocuk.kill(), 4000);
      try {
        await cocuk.cikis;
      } finally {
        clearTimeout(zaman);
      }
    }
  };
}

// Her istek yeni bağlantıyla gider: bekleyen keep-alive soketinin sunucu
// tarafında kapanma yarışı satışı belirsiz bırakmasın (yeniden deneme yok).
function istemci(base, cerez, stderr = () => '') {
  const istek = (method, yol, govde, tur = 'application/json') => new Promise((resolve, reject) => {
    const baslangic = performance.now();
    const govdeBayt = govde === undefined ? null : Buffer.isBuffer(govde) ? govde : Buffer.from(JSON.stringify(govde));
    const req = http.request(base + yol, {
      method,
      agent: false,
      headers: { Cookie: cerez, ...(govdeBayt ? { 'Content-Type': tur, 'Content-Length': govdeBayt.length } : {}) },
      timeout: 60000
    }, (res) => {
      const parcalar = [];
      res.on('data', (p) => parcalar.push(p));
      res.on('end', () => {
        const metin = Buffer.concat(parcalar).toString('utf8');
        let data = metin;
        try { data = JSON.parse(metin); } catch { /* metin kalır */ }
        resolve({ status: res.statusCode, data, sureMs: performance.now() - baslangic });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('zaman aşımı')));
    req.on('error', (err) => reject(new Error(`${method} ${yol}: ${err.message}; sunucu: ${stderr()}`, { cause: err })));
    req.end(govdeBayt || undefined);
  });
  return {
    get: (yol) => istek('GET', yol),
    post: (yol, govde = {}) => istek('POST', yol, govde),
    analiz: (ad, icerik) => istek('POST', `/api/veri-tasima/analiz?ad=${encodeURIComponent(ad)}`, Buffer.from(icerik, 'utf8'), 'application/octet-stream')
  };
}

const barkod = (paket, satir) => `99013${String(paket).padStart(2, '0')}${String(satir).padStart(6, '0')}`;
function paketCsv(paket) {
  const satirlar = ['Barkod;Ürün Adı;Alış Fiyatı;Satış Fiyatı;Stok'];
  for (let i = 0; i < SATIR; i++) {
    satirlar.push(`${barkod(paket, i)};Deneme Aktarim ${paket}-${i};${10 + (i % 7)};${20 + (i % 11)};${1 + (i % 9)}`);
  }
  return satirlar.join('\n');
}

function sinir(ad, olcek) {
  return MUTLAK_ESIK ? BUTCE[ad].mutlak : BUTCE[ad].pr * olcek;
}
const sureOzeti = (o) => (o.olculmedi ? `ölçülmedi (n=${o.n})` : `${o.ortanca.toFixed(1)} / ${o.p95.toFixed(1)} ms (n=${o.n})`);

test('500 satırlık CSV aktarımı: 20 yeni paket, kabul/tamamlama ve iki kasa satış bütçesi, satır başına sonuç', { timeout: 900000 }, async (t) => {
  const fikstur = await fiksturOlustur();
  let sunucu = null;
  t.after(async () => {
    try {
      if (sunucu) await sunucu.kapat();
    } finally {
      fikstur.temizle();
    }
  });
  sunucu = await sunucuBaslat(fikstur.dbYolu);
  const api = istemci(sunucu.base, sunucu.cerez, sunucu.stderr);
  const yedekDizini = path.join(fikstur.dizin, 'yedekler');

  // Temel yoklama: paylaşılan makinedeki yükü PR sınırına yansıtır.
  const temel = [];
  for (let i = 0; i < 20; i++) temel.push((await api.get('/api/auth/me')).sureMs);
  const olcek = Math.min(3, Math.max(1, istatistik(temel).ortanca / 5));

  // Kasa ürünü: yeterli stokla, aktarım dosyalarından bağımsız.
  await sunucu.kotaSifirla();
  const urun = await api.post('/api/ilaclar', { ad: 'Deneme Kasa Urunu P13', satis_fiyati: 10, alis_fiyati: 5 });
  assert.equal(urun.status, 201, JSON.stringify(urun.data));
  const kabul = await api.post('/api/mal-kabul', { kalemler: [{ ilac_id: urun.data.id, adet: 5000, alis_fiyati: 5, parti_no: 'P13KASA', skt: '2099-01-01' }] });
  assert.equal(kabul.status, 201, JSON.stringify(kabul.data));

  const kabulSureleri = [];
  const tamamlamaSureleri = [];
  const satisSureleri = [];
  const yedekSureleri = [];
  const aktarimSureleri = [];
  const satisHatalari = [];
  let satilan = 0;

  for (let paket = 0; paket < TEKRAR; paket++) {
    await sunucu.kotaSifirla();
    const analiz = await api.analiz(`p13-paket-${paket}.csv`, paketCsv(paket));
    assert.equal(analiz.status, 200, JSON.stringify(analiz.data));
    const tablo = analiz.data.tablolar[0];
    assert.equal(tablo.satir_sayisi, SATIR);
    const isId = randomBytes(18).toString('hex');

    // İki kasa aktarım boyunca 250 ms aralıkla satış yapar (yazma kotası dakikada 120).
    let devam = true;
    const kasa = async () => {
      while (devam) {
        const r = await api.post('/api/satislar', { kalemler: [{ ilac_id: urun.data.id, adet: 1 }] });
        if (r.status === 201) {
          satilan++;
          if (devam) satisSureleri.push(r.sureMs);
        } else {
          satisHatalari.push(`${r.status} ${JSON.stringify(r.data)}`);
        }
        await bekle(250);
      }
    };
    const baslangic = performance.now();
    const kasalar = [kasa(), kasa()];
    const bas = await api.post('/api/veri-tasima/aktarim', {
      is_id: isId, token: analiz.data.token,
      islemler: [{ id: tablo.id, tur: 'urun', eslestirme: tablo.eslestirme }]
    });
    assert.equal(bas.status, 202, JSON.stringify(bas.data));
    kabulSureleri.push(bas.sureMs);
    let durum;
    let kotaZamani = performance.now();
    for (;;) {
      durum = await api.get('/api/veri-tasima/aktarim/' + isId);
      assert.equal(durum.status, 200, JSON.stringify(durum.data));
      if (durum.data.durum !== 'suruyor') break;
      assert.ok(performance.now() - baslangic < 120000, 'aktarım 120 sn içinde bitmedi');
      // Haftalık yedek doğrulaması uzun sürebilir; test kasaları dakikalık kotaya takılmasın.
      if (performance.now() - kotaZamani > 2000) {
        await sunucu.kotaSifirla();
        kotaZamani = performance.now();
      }
      await bekle(25);
    }
    tamamlamaSureleri.push(performance.now() - baslangic);
    devam = false;
    await Promise.all(kasalar);

    const r = durum.data;
    assert.equal(r.durum, 'tamamlandi', JSON.stringify(r));
    assert.equal(r.islenen, SATIR);
    assert.equal(r.sonuclar.length, 1);
    assert.equal(r.sonuclar[0].hata, undefined);
    assert.equal(r.sonuclar[0].eklendi, SATIR);
    assert.equal(r.sonuclar[0].hata_sayisi, 0);
    assert.ok(r.yedek_dosyasi, 'aktarım öncesi yedek dosyası bildirilir');
    assert.ok(fs.existsSync(path.join(yedekDizini, r.yedek_dosyasi)), 'yedek dosyası diskte olmalı');
    if (r.sureler) {
      yedekSureleri.push(r.sureler.yedek_ms);
      aktarimSureleri.push(r.sureler.aktarim_ms);
    }
    // Disk dolmasın: yalnızca bu fikstür dizinindeki yedekler silinir.
    for (const ad of fs.readdirSync(yedekDizini)) fs.rmSync(path.join(yedekDizini, ad), { force: true });
  }

  // Satır başına sonuç: her paketteki her satır tam bir kez ve doğru değerle yazıldı.
  const ref = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  try {
    const satirOku = ref.prepare(`SELECT i.ad, i.alis_fiyati, i.satis_fiyati, COALESCE(s.stok, 0) AS stok, COUNT(*) OVER () AS adet
      FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = (SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin')
      WHERE i.barkod = ?`);
    for (let paket = 0; paket < TEKRAR; paket++) {
      for (let i = 0; i < SATIR; i++) {
        const s = satirOku.get(barkod(paket, i));
        assert.ok(s, `paket ${paket} satır ${i} yazılmadı`);
        assert.deepEqual({ ...s }, {
          ad: `Deneme Aktarim ${paket}-${i}`, alis_fiyati: 10 + (i % 7), satis_fiyati: 20 + (i % 11), stok: 1 + (i % 9), adet: 1
        }, `paket ${paket} satır ${i}`);
      }
    }
    const aktarimlar = ref.prepare("SELECT durum, yedek_dosyasi FROM veri_aktarimlari WHERE dosya_adi LIKE 'p13-paket-%'").all();
    assert.equal(aktarimlar.length, TEKRAR);
    assert.ok(aktarimlar.every((a) => a.durum === 'tamamlandi' && a.yedek_dosyasi), JSON.stringify(aktarimlar));
    const stok = ref.prepare('SELECT COALESCE(SUM(miktar), 0) AS m FROM ilac_partileri WHERE ilac_id = ?').get(urun.data.id).m;
    assert.equal(stok, 5000 - satilan, 'kasa stoğu satılan adet kadar azalır');
    assert.equal(ref.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally {
    ref.close();
  }

  const kabulOzet = istatistik(kabulSureleri);
  const tamamOzet = istatistik(tamamlamaSureleri);
  const satisOzet = istatistik(satisSureleri);
  t.diagnostic(`Aktarım kabulü (${SATIR}): ${sureOzeti(kabulOzet)}`);
  t.diagnostic(`Aktarım tamamlanması (${SATIR}): ${sureOzeti(tamamOzet)}`);
  t.diagnostic(`Aktarım sürerken satış (iki kasa): ${sureOzeti(satisOzet)}, en uzun ${satisOzet.max?.toFixed(1)} ms, hata ${satisHatalari.length}`);
  const yazmaOzet = istatistik(aktarimSureleri);
  t.diagnostic(`İşçide yedek: ${sureOzeti(istatistik(yedekSureleri))}; işçide yazma: ${sureOzeti(yazmaOzet)}`);
  t.diagnostic(`Ölçek ${olcek.toFixed(2)}, mutlak eşik ${MUTLAK_ESIK ? 'açık' : 'kapalı'}`);

  assert.deepEqual(satisHatalari, []);
  const asilan = [];
  for (const [ad, ozet] of [['kabul', kabulOzet], ['tamamlama', tamamOzet], ['yazma', yazmaOzet], ['satis', satisOzet]]) {
    assert.equal(ozet.olculmedi, false, `${ad} için yeterli örnek yok (${ozet.n})`);
    const s = sinir(ad, olcek);
    if (ozet.p95 > s) asilan.push(`${ad} p95 ${ozet.p95.toFixed(1)} ms > ${s.toFixed(1)} ms`);
  }
  assert.deepEqual(asilan, []);
});

// ---- Kesinti, sıra ve geri alma (sentetik veri) ----

// Bellek veritabanının dosya kopyasında, aynı süreçte çalışan sunucu.
// Roller önce bellek veritabanında bir kez giriş yapar (ilk şifre değişimi);
// kopyalar aynı şifreleri taşır.
let rollerHazir;
function rolleriHazirla() {
  rollerHazir ??= (async () => {
    const { sunucuBaslat: bellekSunucusu, girisliIstemci } = require('./helpers');
    const s = await bellekSunucusu();
    try {
      for (const rol of ['admin', 'eczaci', 'kasiyer']) await girisliIstemci(s.base, rol);
    } finally {
      await s.kapat();
    }
  })();
  return rollerHazir;
}

async function dosyaSunucusu(t) {
  const { girisliIstemci } = require('./helpers');
  const app = require('../server/app');
  const { db, dbContext } = require('../server/db');
  await rolleriHazirla();
  const dizin = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'eczam-p13-'));
  const dosya = path.join(dizin, 'eczane.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const baglanti = new DatabaseSync(dosya);
  baglanti.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const onceki = process.env.ECZANEM_YEDEK_DIZINI;
  const yedekDizini = path.join(dizin, 'yedekler');
  process.env.ECZANEM_YEDEK_DIZINI = yedekDizini;
  const server = http.createServer((req, res) => dbContext.run(baglanti, () => app(req, res)));
  server.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    baglanti.close();
    if (onceki === undefined) delete process.env.ECZANEM_YEDEK_DIZINI;
    else process.env.ECZANEM_YEDEK_DIZINI = onceki;
    fs.rmSync(dizin, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const giris = async (rol) => {
    const c = await girisliIstemci(base, rol);
    return istemci(base, c.cerez());
  };
  return { base, baglanti, dizin, yedekDizini, giris };
}

function urunCsv(onek, adet) {
  const satirlar = ['Barkod;Ürün Adı;Alış Fiyatı;Satış Fiyatı;Stok'];
  for (let i = 0; i < adet; i++) satirlar.push(`${onek}${String(i).padStart(6, '0')};Deneme Kesinti ${onek}-${i};10;20;2`);
  return satirlar.join('\n');
}

async function aktarimBaslat(api, ad, icerik, ek = {}) {
  const analiz = await api.analiz(ad, icerik);
  assert.equal(analiz.status, 200, JSON.stringify(analiz.data));
  const tablo = analiz.data.tablolar[0];
  const govde = { is_id: randomBytes(18).toString('hex'), token: analiz.data.token, islemler: [{ id: tablo.id, tur: 'urun', eslestirme: tablo.eslestirme }], ...ek };
  return { govde, cevap: await api.post('/api/veri-tasima/aktarim', govde) };
}

async function aktarimBekle(api, isId, kosul = (d) => d.durum !== 'suruyor', zamanAsimiMs = 120000) {
  const bas = performance.now();
  // Yoklama artan aralıkla yapılır: yükte uzayan aktarım dakikalık okuma ve
  // IP bütçesini (apiSinirlayici) tüketip 429 almasın.
  let aralik = 20;
  for (;;) {
    const r = await api.get('/api/veri-tasima/aktarim/' + isId);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    if (kosul(r.data)) return r.data;
    assert.ok(performance.now() - bas < zamanAsimiMs, 'aktarım beklenen duruma gelmedi: ' + JSON.stringify(r.data));
    await bekle(aralik);
    aralik = Math.min(aralik * 2, 400);
  }
}

test('kabul yedeği beklemez; yedek işçide yazmadan önce tutarlı görüntüden alınır; süren işe ikinci aktarım ve geri alma girmez', async (t) => {
  const s = await dosyaSunucusu(t);
  const admin = await s.giris('admin');
  const kasa = await s.giris('eczaci');
  const urun = (await admin.post('/api/ilaclar', { ad: 'Deneme Sira Urunu', satis_fiyati: 10, alis_fiyati: 5 })).data;
  assert.equal((await admin.post('/api/mal-kabul', { kalemler: [{ ilac_id: urun.id, adet: 50, alis_fiyati: 5, parti_no: 'SIRA1', skt: '2099-01-01' }] })).status, 201);
  const onceSatis = await kasa.post('/api/satislar', { kalemler: [{ ilac_id: urun.id, adet: 1 }] });
  assert.equal(onceSatis.status, 201);

  const { govde, cevap } = await aktarimBaslat(admin, 'sira.csv', urunCsv('9902', 3000));
  assert.equal(cevap.status, 202, JSON.stringify(cevap.data));
  assert.equal(cevap.data.yedek_dosyasi, null, 'kabul yedeği beklemeden döner');
  // Aynı iş kimliği tekrar gönderilirse aynı işe bağlanır; başka iş ve geri alma reddedilir.
  assert.equal((await admin.post('/api/veri-tasima/aktarim', govde)).status, 202);
  const ikinci = await aktarimBaslat(admin, 'sira-2.csv', urunCsv('9903', 5));
  assert.equal(ikinci.cevap.status, 409);
  assert.equal((await admin.post(`/api/veri-tasima/aktarimlar/${cevap.data.aktarim_id}/geri-al`, {})).status, 409);
  const sonuc = await aktarimBekle(admin, govde.is_id);
  assert.equal(sonuc.durum, 'tamamlandi', JSON.stringify(sonuc));
  assert.equal(sonuc.asama, 'bitti');
  assert.equal(sonuc.sonuclar[0].eklendi, 3000);
  assert.ok(sonuc.sureler.yedek_ms >= 0 && sonuc.sureler.aktarim_ms >= 0, JSON.stringify(sonuc.sureler));
  assert.ok(sonuc.yedek_dosyasi);

  // Yedek aktarım kaydına yazılmış ve aktarım öncesi hâli taşıyor.
  const kayit = s.baglanti.prepare('SELECT durum, yedek_dosyasi FROM veri_aktarimlari WHERE id = ?').get(cevap.data.aktarim_id);
  assert.deepEqual({ ...kayit }, { durum: 'tamamlandi', yedek_dosyasi: sonuc.yedek_dosyasi });
  const yedekMetni = fs.readFileSync(path.join(s.yedekDizini, sonuc.yedek_dosyasi), 'utf8');
  const yedekVeri = JSON.parse(yedekMetni);
  assert.ok(yedekVeri.tablolar.satislar.some((x) => x.id === onceSatis.data.id), 'aktarım öncesi satış yedekte');
  assert.equal(yedekMetni.includes('Deneme Kesinti 9902-'), false, 'aktarılan satırlar yedekte olmamalı');
  assert.deepEqual(fs.readdirSync(s.yedekDizini).filter((f) => f.endsWith('.tmp')), []);

  const geri = await admin.post(`/api/veri-tasima/aktarimlar/${cevap.data.aktarim_id}/geri-al`, {});
  assert.equal(geri.status, 200, JSON.stringify(geri.data));
  assert.equal(geri.data.silinen, 3000);
  assert.equal(s.baglanti.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod LIKE '9902%'").get().n, 0);
  assert.equal(s.baglanti.prepare('SELECT COUNT(*) AS n FROM satislar WHERE id = ?').get(onceSatis.data.id).n, 1, 'satış geri almadan etkilenmez');
  assert.equal(s.baglanti.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
});

test('işçide yedek alınamazsa hiçbir satır yazılmaz, neden görünür; düzelince aynı dosya aktarılır', async (t) => {
  const s = await dosyaSunucusu(t);
  const admin = await s.giris('admin');
  const engel = path.join(s.dizin, 'klasor-olamaz');
  fs.writeFileSync(engel, 'engel');
  process.env.ECZANEM_YEDEK_DIZINI = engel;
  const icerik = urunCsv('9904', 200);
  const { govde, cevap } = await aktarimBaslat(admin, 'yedeksiz.csv', icerik);
  assert.equal(cevap.status, 202, JSON.stringify(cevap.data));
  const sonuc = await aktarimBekle(admin, govde.is_id);
  assert.equal(sonuc.durum, 'kesildi');
  assert.equal(sonuc.kod, 'yedek_alinamadi');
  assert.match(sonuc.hata, /yedek alınamadı/i);
  assert.match(sonuc.sonuclar[0].hata, /hiçbir kayıt değiştirilmedi/);
  assert.equal(sonuc.yedek_dosyasi, null);
  assert.equal(s.baglanti.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod LIKE '9904%'").get().n, 0);
  const kayit = s.baglanti.prepare('SELECT durum, yedek_dosyasi FROM veri_aktarimlari WHERE id = ?').get(cevap.data.aktarim_id);
  assert.deepEqual({ ...kayit }, { durum: 'hatali', yedek_dosyasi: null });

  process.env.ECZANEM_YEDEK_DIZINI = s.yedekDizini;
  const tekrar = await aktarimBaslat(admin, 'yedeksiz.csv', icerik);
  assert.equal(tekrar.cevap.status, 202, 'yarım kalan aktarım çift kayıt sayılmaz');
  const tamam = await aktarimBekle(admin, tekrar.govde.is_id);
  assert.equal(tamam.durum, 'tamamlandi');
  assert.equal(s.baglanti.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod LIKE '9904%'").get().n, 200);
});

test('aktarım yazarken süreç çökerse yarım kayıt kalmaz; yeniden açılışta tekrar aktarım ve geri alma çalışır', { timeout: 300000 }, async (t) => {
  const fikstur = await fiksturOlustur({ urun: 300, musteri: 20, satis: 40, satisKalemi: 120, fatura: 4, faturaKalemi: 12 });
  let sunucu = null;
  t.after(async () => {
    try {
      if (sunucu) await sunucu.kapat();
    } finally {
      fikstur.temizle();
    }
  });
  const ADET = 6000;
  const icerik = urunCsv('9905', ADET);
  // Test sunucusu ilk girişte yönetici şifresini rastgele değiştirir; yeniden
  // açılışta aynı girişin çalışması için ilk kimlik bilgisi geri yazılır.
  const kimlikOku = () => {
    const d = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
    try {
      return { ...d.prepare("SELECT sifre_hash, sifre_salt, sifre_degistirilmeli FROM kullanicilar WHERE kullanici_adi = 'admin'").get() };
    } finally {
      d.close();
    }
  };
  const ilkKimlik = kimlikOku();
  sunucu = await sunucuBaslat(fikstur.dbYolu);
  let api = istemci(sunucu.base, sunucu.cerez, sunucu.stderr);
  const { govde, cevap } = await aktarimBaslat(api, 'cokme.csv', icerik);
  assert.equal(cevap.status, 202, JSON.stringify(cevap.data));
  await aktarimBekle(api, govde.is_id, (d) => d.asama !== 'yedek');
  await sunucu.sonlandir(); // Windows'ta TerminateProcess: işçi işlem ortasında ölür.
  sunucu = null;

  const say = (db) => db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod LIKE '9905%'").get().n;
  const ref = new DatabaseSync(fikstur.dbYolu);
  let yarida;
  try {
    assert.equal(ref.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    const n = say(ref);
    assert.ok(n === 0 || n === ADET, `tablo işlemi bölünmemeli: ${n}`);
    yarida = n === 0;
    const kayit = ref.prepare('SELECT durum, yedek_dosyasi FROM veri_aktarimlari WHERE id = ?').get(cevap.data.aktarim_id);
    assert.ok(kayit.yedek_dosyasi, 'yazmadan önce yedek kaydedilmiş olmalı');
    if (yarida) assert.equal(kayit.durum, 'hatali');
    ref.prepare("UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = ? WHERE kullanici_adi = 'admin'")
      .run(ilkKimlik.sifre_hash, ilkKimlik.sifre_salt, ilkKimlik.sifre_degistirilmeli);
  } finally {
    ref.close();
  }
  t.diagnostic(yarida ? 'Çökme yazma işleminin ortasında: işlem geri alındı.' : 'Çökme yazma bittikten sonra geldi.');

  sunucu = await sunucuBaslat(fikstur.dbYolu);
  api = istemci(sunucu.base, sunucu.cerez, sunucu.stderr);
  const tekrar = await aktarimBaslat(api, 'cokme.csv', icerik, { yine_de_aktar: true });
  assert.equal(tekrar.cevap.status, 202, JSON.stringify(tekrar.cevap.data));
  const tamam = await aktarimBekle(api, tekrar.govde.is_id);
  assert.equal(tamam.durum, 'tamamlandi', JSON.stringify(tamam));
  const geri = await api.post(`/api/veri-tasima/aktarimlar/${tekrar.cevap.data.aktarim_id}/geri-al`, {});
  assert.equal(geri.status, 200, JSON.stringify(geri.data));
  await sunucu.kapat();
  sunucu = null;
  const son = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  try {
    // Yarıda kalan işlemde hiç satır yoktu; geri alma tekrar aktarımın eklediklerini siler.
    assert.equal(say(son), yarida ? 0 : ADET);
    assert.equal(son.prepare("SELECT COUNT(*) AS n FROM (SELECT barkod FROM ilaclar WHERE barkod LIKE '9905%' GROUP BY barkod HAVING COUNT(*) > 1)").get().n, 0, 'çift kayıt yok');
    assert.equal(son.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally {
    son.close();
  }
});
