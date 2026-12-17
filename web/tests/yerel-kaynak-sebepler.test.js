const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runInNewContext } = require('node:vm');

const Y = require('../server/yerelKaynak');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

test('klasorTara: olmayan klasör, izin hatası, boş program klasörü sebeplerini döner ve sistem klasörünü göstermez', (t) => {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sebep-'));
  const olmayan = path.join(kok, 'OlmayanKok');
  const yasakli = path.join(kok, 'YasakliKok');
  const bosProgram = path.join(kok, 'Deneme Eczane Programi');
  fs.mkdirSync(yasakli, { recursive: true });
  fs.mkdirSync(bosProgram, { recursive: true });
  t.after(() => fs.rmSync(kok, { recursive: true, force: true }));

  const gercekReaddir = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', (hedef, secenek) => {
    if (hedef === yasakli) {
      const e = new Error('izin yok');
      e.code = 'EACCES';
      throw e;
    }
    return gercekReaddir.call(fs, hedef, secenek);
  });

  const r = Y.klasorTara([olmayan, yasakli, kok, 'C:\\Windows']);
  assert.ok(r.sebepler.some((s) => s.kod === 'klasor_yok' && s.hedef === olmayan));
  assert.ok(r.sebepler.some((s) => s.kod === 'izin_yok' && s.hedef === yasakli));
  assert.ok(r.sebepler.some((s) => s.kod === 'dosya_yok' && s.hedef === 'Deneme Eczane Programi'));
  assert.ok(!r.sebepler.some((s) => /windows/i.test(`${s.hedef} ${s.neden}`)), 'Windows sistem klasörleri gösterilmez');
});

test('klasorTara: eczane klasörü yoksa program_klasoru_yok sebebi döner', (t) => {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-boskok-'));
  fs.mkdirSync(path.join(kok, 'Belgelerim'));
  t.after(() => fs.rmSync(kok, { recursive: true, force: true }));

  const r = Y.klasorTara([kok]);
  assert.equal(r.programlar.length, 0);
  assert.ok(r.sebepler.some((s) => s.kod === 'program_klasoru_yok'));
});

test('tara: SQL servisi bulunamadığında sql_servisi_yok sebebi döner', async (t) => {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sql-yok-'));
  const eskiKok = process.env.ECZAM_TARAMA_KOKLERI;
  process.env.ECZAM_TARAMA_KOKLERI = kok;
  t.after(() => {
    if (eskiKok === undefined) delete process.env.ECZAM_TARAMA_KOKLERI;
    else process.env.ECZAM_TARAMA_KOKLERI = eskiKok;
    Y.powershellAyarla(null);
    fs.rmSync(kok, { recursive: true, force: true });
  });

  Y.powershellAyarla(async (islem) => {
    if (islem === 'programlar') return { programlar: [], sql: [] };
    throw new Error('beklenmeyen ' + islem);
  });

  const r = await Y.tara();
  assert.equal(r.destek, true);
  assert.ok(r.sebepler.some((s) => s.bolum === 'sqlserver' && s.kod === 'sql_servisi_yok'));
});

test('tara: SQL bağlantı reddedildi, izin yok, tablo eşiği altında ve boş veritabanı sebeplerini döner; iç hata sızdırmaz', async (t) => {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sql-sebep-'));
  const eskiKok = process.env.ECZAM_TARAMA_KOKLERI;
  process.env.ECZAM_TARAMA_KOKLERI = kok;
  t.after(() => {
    if (eskiKok === undefined) delete process.env.ECZAM_TARAMA_KOKLERI;
    else process.env.ECZAM_TARAMA_KOKLERI = eskiKok;
    Y.powershellAyarla(null);
    fs.rmSync(kok, { recursive: true, force: true });
  });

  const gizliParca = ['Server=localhost', 'test-test-test'].join(';');
  Y.powershellAyarla(async (islem, p) => {
    if (islem === 'programlar') return { programlar: [], sql: ['REDDEDILDI', 'IZINSIZ', 'ACIK'] };
    if (islem === 'sqlListele') {
      if (p.sunucu === 'localhost\\REDDEDILDI') {
        throw new Error('A network-related or instance-specific error occurred: ' + gizliParca);
      }
      if (p.sunucu === 'localhost\\IZINSIZ') {
        throw new Error('Login failed for user: ' + gizliParca);
      }
      if (p.sunucu === 'localhost\\ACIK') {
        return [
          { veritabani: 'DenemeEsikDB', sema: 'dbo', tablo: 'KAYIT', satir: 25, sutunlar: 'ID|Not' },
          { veritabani: 'DenemeBosDB', sema: 'dbo', tablo: 'URUN', satir: 0, sutunlar: 'ID|Barkod|UrunAdi|Fiyat|Stok' }
        ];
      }
    }
    throw new Error('beklenmeyen ' + islem);
  });

  const r = await Y.tara();
  assert.ok(r.sebepler.some((s) => s.kod === 'baglanti_reddedildi' && s.hedef.includes('REDDEDILDI')));
  assert.ok(r.sebepler.some((s) => s.kod === 'izin_yok' && s.hedef.includes('IZINSIZ')));
  assert.ok(r.sebepler.some((s) => s.kod === 'tablo_esigi_altinda' && s.hedef.includes('DenemeEsikDB')));
  assert.ok(r.sebepler.some((s) => s.kod === 'bos_veritabani' && s.hedef.includes('DenemeBosDB')));
  const tumMetin = JSON.stringify(r.sebepler);
  assert.ok(!tumMetin.includes('test-test-test'), 'bağlantı ayrıntısı ekrana sızmamalı');
  assert.ok(!tumMetin.includes('Login failed'), 'ham SQL hatası ekrana sızmamalı');
});

test('API /api/veri-tasima/yerel/tara tarama sebeplerini yöneticiye döner', async (t) => {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-api-sebep-'));
  const olmayan = path.join(kok, 'YokKlasor');
  const eskiKok = process.env.ECZAM_TARAMA_KOKLERI;
  process.env.ECZAM_TARAMA_KOKLERI = olmayan;
  Y.powershellAyarla(async (islem) => {
    if (islem === 'programlar') return { programlar: [], sql: [] };
    return [];
  });
  const s = await sunucuBaslat();
  t.after(async () => {
    await s.kapat();
    if (eskiKok === undefined) delete process.env.ECZAM_TARAMA_KOKLERI;
    else process.env.ECZAM_TARAMA_KOKLERI = eskiKok;
    Y.powershellAyarla(null);
    fs.rmSync(kok, { recursive: true, force: true });
  });

  const admin = await girisliIstemci(s.base, 'admin');
  const res = await admin.get('/api/veri-tasima/yerel/tara');
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.sebepler));
  assert.ok(res.data.sebepler.some((x) => x.kod === 'klasor_yok'));
  assert.ok(res.data.sebepler.some((x) => x.kod === 'sql_servisi_yok'));
});

test('arayüz: yerelTara tarama sebeplerini ekranda gösterir ve HTML kaçışı uygular', async () => {
  const kaynak = fs.readFileSync(require.resolve('../public/js/views/veriTasima.js'), 'utf8');
  const kutu = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
  const container = { querySelector: (s) => (s === '#vt-yerel' ? kutu : null) };
  const yerelTara = runInNewContext(
    kaynak.replace('  Views.veriTasima = view;', '  globalThis.yerelTara = yerelTara;') + '\nyerelTara;',
    {
      Api: {
        async get(rota) {
          assert.equal(rota, '/api/veri-tasima/yerel/tara');
          return {
            destek: true,
            programlar: [],
            kaynaklar: [],
            sebepler: [
              { bolum: 'klasor', kod: 'klasor_yok', hedef: 'D:\\<Deneme>', neden: 'Klasör bulunamadı.' },
              { bolum: 'sqlserver', kod: 'tablo_esigi_altinda', hedef: 'DenemeDB', neden: '2 dolu tablo incelendi ancak eşiğe ulaşamadı.' }
            ]
          };
        }
      },
      UI: {
        esc: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        tarih: (x) => String(x || ''),
        toast() {}
      },
      SayfaIsleri: {}
    }
  );

  await yerelTara(container);
  assert.match(kutu.innerHTML, /id="vt-tarama-sebepleri" open/);
  assert.match(kutu.innerHTML, /Klasör yok/);
  assert.match(kutu.innerHTML, /Eşik altında/);
  assert.match(kutu.innerHTML, /D:\\&lt;Deneme&gt;/);
  assert.ok(!kutu.innerHTML.includes('<Deneme>'), 'HTML kaçışı uygulanmalı');
});
