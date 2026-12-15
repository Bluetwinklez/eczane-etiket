const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: bekle } = require('node:timers/promises');

const {
  istatistik,
  sayimlariOku,
  diskFiksturuOlustur,
  ayriSunucuBaslat,
  ucOlc
} = require('./hiz-fiksturu');

const TEKRAR = Math.max(20, Number.parseInt(process.env.ECZAM_HIZ_TEKRAR, 10) || 20);
const MUTLAK_ESIK = process.env.ECZAM_HIZ_MUTLAK === '1';

const BUTCE_UCLARI = [
  { yol: '/api/auth/me', mutlakP95Ms: 35, prP95Ms: 250 },
  { yol: '/api/ilaclar/ara?q=Deneme&limit=30', mutlakP95Ms: 120, prP95Ms: 400 },
  // Planın mevcut panel p95 ölçümü 736 ms. 180 ms hedefi Paket 02'ye bağlı.
  { yol: '/api/satislar/panel-ozet', mutlakP95Ms: 180, prP95Ms: 1200 },
  { yol: '/api/ilaclar?limit=50&sayfa=1', mutlakP95Ms: 180, prP95Ms: 400 },
  { yol: '/api/musteriler?limit=50&sayfa=1', mutlakP95Ms: 180, prP95Ms: 400 },
  { yol: '/api/satislar?limit=50&sayfa=1', mutlakP95Ms: 180, prP95Ms: 400 },
  { yol: '/api/faturalar?limit=50&sayfa=1', mutlakP95Ms: 180, prP95Ms: 450 }
];
const EN_COK_BAYT = 100 * 1024;

test('istatistik hesabi ortanca, p95 ve yetersiz tekrar kurallarini korur', () => {
  const cift = Array.from({ length: 20 }, (_, i) => i + 1);
  const ciftSonuc = istatistik(cift);
  assert.equal(ciftSonuc.olculmedi, false);
  assert.equal(ciftSonuc.n, 20);
  assert.equal(ciftSonuc.ortanca, 10.5);
  assert.equal(ciftSonuc.p95, 19); // ceil(0.95 * 20) = 19. sira

  const tek = Array.from({ length: 21 }, (_, i) => (21 - i) * 10);
  const tekSonuc = istatistik(tek);
  assert.equal(tekSonuc.olculmedi, false);
  assert.equal(tekSonuc.ortanca, 110);
  assert.equal(tekSonuc.p95, 200); // ceil(0.95 * 21) = 20. sira

  const eksik = istatistik(Array.from({ length: 19 }, (_, i) => i + 1));
  assert.equal(eksik.olculmedi, true);
  assert.equal(eksik.ortanca, null);
  assert.equal(eksik.p95, null);
  assert.equal(eksik.n, 19);

  const bos = istatistik([NaN, Infinity, -Infinity]);
  assert.equal(bos.olculmedi, true);
  assert.equal(bos.n, 0);
});

test('HTTP ölçümü yönlendirmeyi başarı saymaz', async (t) => {
  const sunucu = createServer((req, res) => {
    if (req.url === '/yonlendir') res.writeHead(302, { Location: '/sonuc' }).end();
    else res.end('deneme');
  }).listen(0, '127.0.0.1');
  t.after(() => {
    sunucu.closeAllConnections();
    return new Promise((resolve) => sunucu.close(resolve));
  });
  await once(sunucu, 'listening');
  const base = `http://127.0.0.1:${sunucu.address().port}`;
  const olcum = await ucOlc({ base, yol: '/yonlendir', probeYolu: '/sonuc', tekrar: 2, isinma: 0 });
  assert.deepEqual(olcum.durumlar, { 302: 2 });
  assert.equal(olcum.basari, 0);
  assert.equal(olcum.http.olculmedi, true);
  assert.equal(olcum.govdeBayt.n, 0);
});

test('Yavaş HTTP uçlarında aynı anda yalnız bir kasa yoklaması bekler', async (t) => {
  let etkinYoklama = 0;
  let enCokEtkinYoklama = 0;
  const sunucu = createServer(async (req, res) => {
    const probe = req.url === '/probe';
    if (probe) enCokEtkinYoklama = Math.max(enCokEtkinYoklama, ++etkinYoklama);
    await bekle(probe ? 25 : 70);
    if (probe) etkinYoklama--;
    res.end('deneme');
  }).listen(0, '127.0.0.1');
  t.after(() => {
    sunucu.closeAllConnections();
    return new Promise((resolve) => sunucu.close(resolve));
  });
  await once(sunucu, 'listening');
  const base = `http://127.0.0.1:${sunucu.address().port}`;
  const olcum = await ucOlc({ base, yol: '/sonuc', probeYolu: '/probe', tekrar: 2, isinma: 0, probeAraligiMs: 2 });
  assert.equal(olcum.probe.n, 2);
  assert.equal(olcum.govdeBayt.p95, 6);
  assert.equal(enCokEtkinYoklama, 1);
});

test('20.000+ urunluk gercek disk fiksturu sayimlari ve ayri istemciyle 20 tekrarli hiz butcesi', { timeout: 240000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur();
  let sunucu = null;
  t.after(async () => {
    try {
      if (sunucu) await sunucu.kapat();
    } finally {
      fikstur.temizle();
    }
    assert.equal(fs.existsSync(fikstur.dizin), false, 'Gecici fikstur dizini temizlenmeli');
  });

  // Gercek dosya ve sayim denetimi
  assert.equal(fs.existsSync(fikstur.dbYolu), true, 'Gercek SQLite dosyasi diskte olusmali');
  const diskDb = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  try {
    assert.deepEqual({ ...sayimlariOku(diskDb) }, fikstur.sayimlar);
    assert.equal(diskDb.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE ad GLOB 'Deneme Urun *'").get().n, 20000);
    assert.equal(diskDb.prepare('SELECT COUNT(*) AS n FROM satis_kalemleri').get().n, 180000);
  } finally {
    diskDb.close();
  }
  assert.ok(fikstur.dosyaBayt > 10 * 1024 * 1024, `Dosya boyutu beklenenden kucuk: ${fikstur.dosyaBayt} bayt`);
  assert.ok(fikstur.sayimlar.urun >= 20000, `Urun sayisi yetersiz: ${fikstur.sayimlar.urun}`);
  assert.ok(fikstur.sayimlar.musteri >= 8000, `Musteri sayisi yetersiz: ${fikstur.sayimlar.musteri}`);
  assert.ok(fikstur.sayimlar.satis >= 60000, `Satis sayisi yetersiz: ${fikstur.sayimlar.satis}`);
  assert.ok(fikstur.sayimlar.satisKalemi >= 180000, `Satis kalemi yetersiz: ${fikstur.sayimlar.satisKalemi}`);
  assert.ok(fikstur.sayimlar.fatura >= 4000, `Fatura sayisi yetersiz: ${fikstur.sayimlar.fatura}`);
  assert.ok(fikstur.sayimlar.faturaKalemi >= 40000, `Fatura kalemi yetersiz: ${fikstur.sayimlar.faturaKalemi}`);
  assert.ok(fikstur.sayimlar.tedarikci >= 32, `Tedarikci sayisi yetersiz: ${fikstur.sayimlar.tedarikci}`);
  assert.ok(fikstur.sayimlar.parti >= 15000, `Parti sayisi yetersiz: ${fikstur.sayimlar.parti}`);

  t.diagnostic(
    `Fikstur: ${fikstur.sayimlar.urun} urun, ${fikstur.sayimlar.musteri} musteri, ` +
    `${fikstur.sayimlar.satis} satis, ${fikstur.sayimlar.satisKalemi} kalem, ` +
    `${fikstur.sayimlar.fatura} fatura, ${fikstur.sayimlar.faturaKalemi} fatura kalemi, ` +
    `${fikstur.sayimlar.parti} parti (${(fikstur.dosyaBayt / 1048576).toFixed(1)} MiB, ${fikstur.sureMs.toFixed(0)} ms)`
  );

  sunucu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });
  assert.notEqual(sunucu.pid, process.pid, 'HTTP istemcisi sunucudan ayri surecte olmali');

  const sonuclar = [];
  const asilanEsikler = [];
  let temelYoklamaMs = 5;

  for (const hedef of BUTCE_UCLARI) {
    const oncekiAsimSayisi = asilanEsikler.length;
    const olcum = await ucOlc({
      base: sunucu.base,
      cerez: sunucu.cerez,
      yol: hedef.yol,
      tekrar: TEKRAR,
      isinma: 1,
      kotaSifirla: sunucu.kotaSifirla
    });
    sonuclar.push({ hedef, olcum });

    if (hedef.yol === '/api/auth/me' && !olcum.http.olculmedi) {
      temelYoklamaMs = Math.max(1, olcum.http.ortanca);
    }

    const ozetSatir =
      `${hedef.yol} | n=${olcum.basari}/${olcum.tekrar} hata=${olcum.hataSayisi} | ` +
      `HTTP ${sureOzeti(olcum.http)} | ` +
      `gövde ${olcum.govdeBayt.olculmedi ? 'ölçülmedi' : `${(olcum.govdeBayt.p95 / 1024).toFixed(1)} KiB`} | ` +
      `yoklama ${sureOzeti(olcum.probe)} | v${sunucu.surum}`;
    t.diagnostic(ozetSatir);

    if (olcum.basari !== TEKRAR) asilanEsikler.push(`${hedef.yol} ${olcum.basari}/${TEKRAR} başarı: ${JSON.stringify(olcum.hatalar)}`);
    if (olcum.probe.olculmedi) asilanEsikler.push(`${hedef.yol} yoklama ${olcum.probe.n}/${TEKRAR} ölçüm`);
    if (olcum.govdeBayt.p95 > EN_COK_BAYT) asilanEsikler.push(`${hedef.yol} gövde p95 ${olcum.govdeBayt.p95} > ${EN_COK_BAYT} bayt`);

    const normalizeOlcek = Math.min(3, Math.max(1, temelYoklamaMs / 5));
    const httpSiniri = MUTLAK_ESIK ? hedef.mutlakP95Ms : hedef.prP95Ms * normalizeOlcek;
    const probeSiniri = MUTLAK_ESIK ? 100 : hedef.prP95Ms * normalizeOlcek;
    for (const [ad, ozet, sinir] of [['HTTP', olcum.http, httpSiniri], ['Yoklama', olcum.probe, probeSiniri]]) {
      if (ozet.p95 > sinir) asilanEsikler.push(`${hedef.yol} ${ad} p95 ${ozet.p95.toFixed(1)} ms > ${sinir.toFixed(1)} ms`);
    }
    olcum.basarisiz = asilanEsikler.length > oncekiAsimSayisi;
  }

  const raporYolu = process.env.ECZAM_HIZ_RAPOR_DOSYASI;
  if (raporYolu) {
    for (const { hedef, olcum } of sonuclar.filter(({ olcum }) => olcum.basarisiz)) {
      try {
        olcum.sorguPlani = await sunucu.sorguPlaniniAl(hedef.yol);
      } catch (hata) {
        olcum.sorguPlani = { hata: hata.message };
      }
    }
    fs.mkdirSync(path.dirname(raporYolu), { recursive: true });
    fs.writeFileSync(raporYolu, JSON.stringify({
      tarih: new Date().toISOString(),
      surum: sunucu.surum,
      mutlakEsik: MUTLAK_ESIK,
      tekrar: TEKRAR,
      asilanEsikler,
      fikstur: {
        sayimlar: fikstur.sayimlar,
        dosyaBayt: fikstur.dosyaBayt,
        olusturmaMs: Number(fikstur.sureMs.toFixed(1))
      },
      uclar: sonuclar.map(({ hedef, olcum }) => ({
        yol: hedef.yol,
        mutlakP95Ms: hedef.mutlakP95Ms,
        enCokBayt: EN_COK_BAYT,
        basari: olcum.basari,
        hataSayisi: olcum.hataSayisi,
        hatalar: olcum.hatalar,
        isinmaHatalari: olcum.isinmaHatalari,
        durumlar: olcum.durumlar,
        sorguPlani: olcum.sorguPlani,
        http: olcum.http,
        govdeBayt: olcum.govdeBayt,
        probe: olcum.probe
      }))
    }, null, 2));
  }
  assert.deepEqual(asilanEsikler, []);
});

function sureOzeti(ozet) {
  return ozet.olculmedi ? 'ölçülmedi' : `${ozet.ortanca.toFixed(1)} / ${ozet.p95.toFixed(1)} ms`;
}
