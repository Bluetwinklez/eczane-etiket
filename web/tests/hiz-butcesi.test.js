const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  istatistik,
  diskFiksturuOlustur,
  ayriSunucuBaslat,
  ucOlc
} = require('./hiz-fiksturu');

const TEKRAR = Math.max(20, Number(process.env.ECZAM_HIZ_TEKRAR) || 20);
const MUTLAK_ESIK = process.env.ECZAM_HIZ_MUTLAK === '1';

const BUTCE_UCLARI = [
  { yol: '/api/auth/me', mutlakP95Ms: 35, prCarpani: 30, enCokBayt: 100 * 1024 },
  { yol: '/api/ilaclar/ara?q=Deneme&limit=30', mutlakP95Ms: 120, prCarpani: 20, enCokBayt: 100 * 1024 },
  { yol: '/api/satislar/panel-ozet', mutlakP95Ms: 180, prCarpani: 25, enCokBayt: 100 * 1024 },
  { yol: '/api/ilaclar?limit=50&sayfa=1', mutlakP95Ms: 180, prCarpani: 20, enCokBayt: 100 * 1024 },
  { yol: '/api/musteriler?limit=50&sayfa=1', mutlakP95Ms: 180, prCarpani: 20, enCokBayt: 100 * 1024 },
  { yol: '/api/satislar?limit=50&sayfa=1', mutlakP95Ms: 180, prCarpani: 20, enCokBayt: 100 * 1024 },
  { yol: '/api/faturalar?limit=50&sayfa=1', mutlakP95Ms: 180, prCarpani: 20, enCokBayt: 100 * 1024 }
];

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

test('20.000+ urunluk gercek disk fiksturu sayimlari ve ayri istemciyle 20 tekrarli hiz butcesi', { timeout: 120000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur();
  let sunucu = null;
  t.after(async () => {
    if (sunucu) await sunucu.kapat();
    fikstur.temizle();
    assert.equal(fs.existsSync(fikstur.dizin), false, 'Gecici fikstur dizini temizlenmeli');
  });

  // Gercek dosya ve sayim denetimi
  assert.equal(fs.existsSync(fikstur.dbYolu), true, 'Gercek SQLite dosyasi diskte olusmali');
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
  let temelYoklamaMs = 5;

  for (const hedef of BUTCE_UCLARI) {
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
      `HTTP ${olcum.http.ortanca?.toFixed(1)} / ${olcum.http.p95?.toFixed(1)} ms | ` +
      `govde ${(olcum.govdeBayt.p95 / 1024).toFixed(1)} KiB | ` +
      `probe ${olcum.probe.ortanca?.toFixed(1)} / ${olcum.probe.p95?.toFixed(1)} ms | v${sunucu.surum}`;
    t.diagnostic(ozetSatir);

    assert.equal(
      olcum.basari,
      TEKRAR,
      `${hedef.yol} icin 20 basarili tekrar bekleniyordu (basari=${olcum.basari}, hata=${olcum.hataSayisi}, hatalar=${JSON.stringify(olcum.hatalar)}, v${sunucu.surum})`
    );
    assert.equal(olcum.hataSayisi, 0, `${hedef.yol} hata verdi: ${JSON.stringify(olcum.hatalar)}`);
    assert.equal(olcum.http.olculmedi, false, `${hedef.yol} HTTP suresi olculmedi`);
    assert.equal(olcum.probe.olculmedi, false, `${hedef.yol} eszamanli yoklama olculmedi`);
    assert.ok(
      olcum.govdeBayt.p95 <= hedef.enCokBayt,
      `${hedef.yol} govde p95 ${(olcum.govdeBayt.p95 / 1024).toFixed(1)} KiB > ${(hedef.enCokBayt / 1024).toFixed(0)} KiB (v${sunucu.surum})`
    );

    if (MUTLAK_ESIK) {
      assert.ok(
        olcum.http.p95 <= hedef.mutlakP95Ms,
        `${hedef.yol} mutlak p95 asildi: ${olcum.http.p95.toFixed(1)} ms > ${hedef.mutlakP95Ms} ms (${ozetSatir})`
      );
      assert.ok(
        olcum.probe.p95 <= 100,
        `${hedef.yol} eszamanli probe p95 asildi: ${olcum.probe.p95.toFixed(1)} ms > 100 ms (${ozetSatir})`
      );
    } else {
      const normalizeOlcek = Math.max(1, temelYoklamaMs / 5);
      const prSiniriMs = Math.max(hedef.mutlakP95Ms * hedef.prCarpani, hedef.mutlakP95Ms * normalizeOlcek * 6);
      assert.ok(
        olcum.http.p95 <= prSiniriMs,
        `${hedef.yol} PR guvenlik siniri asildi: ${olcum.http.p95.toFixed(1)} ms > ${prSiniriMs.toFixed(0)} ms (${ozetSatir})`
      );
    }
  }

  const raporYolu = process.env.ECZAM_HIZ_RAPOR_DOSYASI;
  if (raporYolu) {
    fs.mkdirSync(path.dirname(raporYolu), { recursive: true });
    fs.writeFileSync(raporYolu, JSON.stringify({
      tarih: new Date().toISOString(),
      surum: sunucu.surum,
      mutlakEsik: MUTLAK_ESIK,
      tekrar: TEKRAR,
      fikstur: {
        sayimlar: fikstur.sayimlar,
        dosyaBayt: fikstur.dosyaBayt,
        olusturmaMs: Number(fikstur.sureMs.toFixed(1))
      },
      uclar: sonuclar.map(({ hedef, olcum }) => ({
        yol: hedef.yol,
        mutlakP95Ms: hedef.mutlakP95Ms,
        enCokBayt: hedef.enCokBayt,
        basari: olcum.basari,
        hataSayisi: olcum.hataSayisi,
        http: olcum.http,
        govdeBayt: olcum.govdeBayt,
        probe: olcum.probe
      }))
    }, null, 2));
  }
});
