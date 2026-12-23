// Büyük eczanede yedek hiç alınamıyordu: bütün yedek tek metin/tampon olarak kuruluyordu ve bunun üst sınırı var (512 MB).
// Burada sınır 8 MB'a indirilir, veritabanı bundan büyüktür; yine de her yedek yolu tamamlanmalıdır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SINIR = 8 * 1024 * 1024;
for (const [baslik, sifre] of [['düz', ''], ['şifreli', 'sentetik-yerel-sifre']]) {
  test(`${baslik} yedek: hiçbir yol yedeğin tamamını tek parça olarak kurmaz`, { timeout: 180000 }, (t) => {
    const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-yedek-sinir-'));
    t.after(() => fs.rmSync(kok, { recursive: true, force: true }));
    const ortam = { ...process.env, ECZANEM_DB_PATH: path.join(kok, 'test.db'), ECZANEM_YEDEK_DIZINI: path.join(kok, 'yedekler'),
      ECZAM_TEST_KOK: kok, ECZAM_TEST_PARCA_SINIRI: String(SINIR), ECZAM_YEDEK_SIFRESI: sifre };
    delete ortam.NODE_TEST_CONTEXT;
    const s = spawnSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-r', path.join(__dirname, 'yedekSinirKancasi.js'), path.join(__dirname, 'yedekSinirSenaryo.js')],
      { cwd: path.join(__dirname, '..'), env: ortam, encoding: 'utf8' });
    const satir = s.stdout.split('\n').find((x) => x.startsWith('SONUC:'));
    assert.ok(satir, s.stderr + s.stdout);
    const sonuc = JSON.parse(satir.slice(6));
    t.diagnostic(JSON.stringify(sonuc));
    const { sinama, ...yollar } = sonuc;
    assert.deepEqual(Object.entries(yollar).filter(([, x]) => !x.alindi || x.hata), []);
    for (const ad of ['gunluk', 'aktarimOncesi', 'eszamanli']) assert.equal(yollar[ad].bulut, 'tamam', `${ad}: ${yollar[ad].bulutHata}`);
    assert.ok(sinama.basarili, sinama.hata);
    const dizin = path.join(kok, 'yedekler');
    for (const ad of fs.readdirSync(dizin)) assert.ok(fs.statSync(path.join(dizin, ad)).size > (sifre ? 1000 : SINIR), ad);
  });
}
