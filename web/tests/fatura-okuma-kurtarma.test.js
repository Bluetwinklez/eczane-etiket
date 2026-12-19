const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-okuma-kurtarma-'));
process.env.ECZAM_FATURA_KLASORU = path.join(kok, 'sayfalar');
const { sunucuBaslat, girisliIstemci, sahteSayfaOcr } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const UYARI = 'Okuma yarıda kaldı; yeniden okutun.';

test.after(() => {
  assert.equal(path.dirname(path.resolve(kok)), path.resolve(os.tmpdir()));
  assert.ok(path.basename(kok).startsWith('eczam-okuma-kurtarma-'));
  fs.rmSync(kok, { recursive: true, force: true });
});

function altSurec(kod) {
  const sonuc = execFileSync(process.execPath, ['--no-warnings', '-e', kod], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 20000,
    env: { ...process.env, ECZANEM_DB_PATH: path.join(kok, 'sentetik.db'), ECZAM_DEMO: '0', ANTHROPIC_API_KEY: 'sentetik-test', ECZANEM_HATA_GUNLUGU: path.join(kok, 'sentetik.log') }
  });
  return JSON.parse(sonuc.trim().split('\n').findLast((satir) => satir.startsWith('{')));
}

test('yeniden açılış AI ve yerel okumayı kontrol durumuna alır; taslaklar ve sayfalar korunur, AI çağrılmaz', () => {
  const onceki = altSurec(`
    const { db } = require('./server/db');
    require('./server/faturaYzIzni').kaliciIzinYaz(1, true, null);
    for (const [sira, durum, okuyan] of [[1, 'okunuyor', 'yapay_zeka'], [2, 'okunuyor', 'yerel-ocr'], [3, 'bekliyor', null], [4, 'okundu', 'yerel-ocr'], [5, 'kontrol', 'test'], [6, 'hata', null], [7, 'onaylandi', 'test']]) {
      const id = Number(db.prepare(
        'INSERT INTO faturalar (sube_id, kaynak, durum, okuyan, fatura_no, notlar, ocr_metin, qr_veri, sayfa_sayisi, uyarilar, hata) VALUES (1, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)'
      ).run('foto', durum, okuyan, 'SENTETIK-' + sira, 'Taslak notu', 'SENTETİK OCR', '{}', JSON.stringify(['Mevcut uyarı']), 'Önceki hata').lastInsertRowid);
      db.prepare('INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar) VALUES (?, 0, ?, 2)').run(id, 'Sentetik ürün');
    }
    console.log(JSON.stringify({ faturalar: db.prepare('SELECT * FROM faturalar ORDER BY id').all(), kalemler: db.prepare('SELECT * FROM fatura_kalemleri ORDER BY id').all() }));
    db.close();
  `);
  const sayfa = Buffer.from('Yalnızca sentetik test sayfası');
  for (const f of onceki.faturalar) {
    const klasor = path.join(process.env.ECZAM_FATURA_KLASORU, String(f.id));
    fs.mkdirSync(klasor, { recursive: true });
    fs.writeFileSync(path.join(klasor, '1.jpg'), sayfa);
  }
  const ac = () => altSurec(`
    const { db } = require('./server/db');
    let cagri = 0;
    require('./server/faturaOku').yapayZekaIleOku = async () => { cagri++; throw new Error('Sentetik testte dış gönderim yasak'); };
    const app = require('./server/app');
    app.locals.faturaOkuyucu = async () => { cagri++; throw new Error('Sentetik testte dış gönderim yasak'); };
    setTimeout(() => {
      console.log(JSON.stringify({ cagri, faturalar: db.prepare('SELECT * FROM faturalar ORDER BY id').all(), kalemler: db.prepare('SELECT * FROM fatura_kalemleri ORDER BY id').all() }));
      db.close();
    }, 30);
  `);
  const sonraki = ac();
  assert.equal(sonraki.cagri, 0, 'açılış hiçbir faturayı AI hizmetine yeniden göndermez');
  assert.deepEqual(sonraki.kalemler, onceki.kalemler);
  for (const [i, f] of onceki.faturalar.entries()) {
    assert.deepEqual(sonraki.faturalar[i], f.durum === 'okunuyor'
      ? { ...f, durum: 'kontrol', hata: UYARI, uyarilar: JSON.stringify(['Mevcut uyarı', UYARI]) } : f);
    assert.deepEqual(fs.readFileSync(path.join(process.env.ECZAM_FATURA_KLASORU, String(f.id), '1.jpg')), sayfa);
  }
  assert.deepEqual(ac(), sonraki, 'ikinci açılış uyarıları çoğaltmaz ve taslakları değiştirmez');
});

async function bekle(kosul) {
  for (let i = 0; i < 100; i++) {
    if (await kosul()) return;
    await new Promise((coz) => setTimeout(coz, 10));
  }
  assert.fail('Okuma beklenen sürede tamamlanmadı');
}

test('yükleme ve yeniden okuma aynı faturada tek işçi çalıştırır; hata sonrası yeniden okunabilir', async (t) => {
  process.env.ECZAM_FATURA_KLASORU = path.join(kok, 'es-zamanli-sayfalar');
  const s = await sunucuBaslat();
  const eskiAnahtar = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sentetik-test';
  app.locals.faturaSayfaOcr = sahteSayfaOcr();
  let cagri = 0;
  let bitir;
  let hataVer;
  app.locals.faturaOkuyucu = () => {
    cagri++;
    return new Promise((coz, reddet) => {
      bitir = () => coz({ okuyan: 'test', veri: { baslik: { fatura_no: 'SENTETIK-OKUMA', tarih: '2026-12-19' }, kalemler: [] } });
      hataVer = () => reddet(new Error('Sentetik okuma kesintisi'));
    });
  };
  let pushBitir;
  const push = require('../server/push');
  t.mock.method(push, 'pushGonder', () => new Promise((coz) => { pushBitir = coz; }));
  let id;
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const sayfa = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 8), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
    const yukle = await e.post('/api/faturalar', { sayfalar: [sayfa], dis_aktarim_onayi: true });
    assert.equal(yukle.status, 201, JSON.stringify(yukle.data));
    id = yukle.data.id;
    await bekle(() => cagri === 1);
    const tekrar = () => e.post(`/api/faturalar/${id}/yeniden-oku`, { dis_aktarim_onayi: true });
    assert.equal((await tekrar()).status, 409, 'yükleme işçisi sürerken yeniden okuma reddedilir');
    bitir();
    await bekle(() => pushBitir);
    assert.notEqual(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum, 'okunuyor');
    const bildirimSurerken = await tekrar();
    assert.equal(bildirimSurerken.status, 409, 'durum yazılsa bile önceki işçinin bitmesi beklenir');
    assert.equal(bildirimSurerken.data.error, 'Fatura şu anda okunuyor; bitmesini bekleyin.');
    assert.equal(cagri, 1);
    pushBitir();
    t.mock.restoreAll();
    await new Promise((coz) => setImmediate(coz));

    const yanitlar = await Promise.all([tekrar(), tekrar()]);
    assert.deepEqual(yanitlar.map((r) => r.status).sort(), [202, 409]);
    assert.equal(yanitlar.find((r) => r.status === 409).data.error, 'Fatura şu anda okunuyor; bitmesini bekleyin.');
    await bekle(() => cagri === 2);
    hataVer();
    await bekle(() => db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum === 'hata');
    await new Promise((coz) => setImmediate(coz));
    assert.equal((await tekrar()).status, 202, 'hata sonrası işçi kilidi bırakılır');
    await bekle(() => cagri === 3);
    bitir();
    await bekle(() => db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum !== 'okunuyor');
  } finally {
    bitir?.();
    pushBitir?.();
    if (eskiAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = eskiAnahtar;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    await s.kapat();
  }
});
