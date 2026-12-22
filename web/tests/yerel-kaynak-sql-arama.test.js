const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const Y = require('../server/yerelKaynak');

const API = '/api/veri-tasima/yerel';

function ortamAyarla(t, ad, deger) {
  const onceki = process.env[ad];
  process.env[ad] = deger;
  t.after(() => {
    if (onceki === undefined) delete process.env[ad];
    else process.env[ad] = onceki;
  });
}

test('programlar betiği 64 bit ve 32 bit (WOW6432Node) SQL kayıtlarını, çalışan SQL servislerini ve LocalDB örneklerini arar', () => {
  const betik = Y.BETIKLER.programlar();
  assert.match(betik, /HKLM:\\SOFTWARE\\Microsoft\\Microsoft SQL Server\\Instance Names\\SQL/);
  assert.match(betik, /HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Microsoft SQL Server\\Instance Names\\SQL/);
  assert.match(betik, /InstalledInstances/);
  assert.match(betik, /Get-Service \*SQL\*/);
  assert.match(betik, /Status -eq 'Running'/);
  assert.match(betik, /Microsoft SQL Server Local DB\\Instances/);
  assert.match(betik, /sqllocaldb info/);
});

test('sqlSunuculari ve API 64/32 bit, çalışan servis ve LocalDB örneklerini tekilleştirip listeler; noktalı LocalDB adı kabul edilir', async (t) => {
  const kok = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sql-arama-')));
  ortamAyarla(t, 'ECZAM_TARAMA_KOKLERI', kok);
  const s = await sunucuBaslat();
  t.after(async () => {
    Y.powershellAyarla(null);
    await s.kapat();
    fs.rmSync(kok, { recursive: true, force: true });
  });

  Y.powershellAyarla(async (islem) => {
    assert.equal(islem, 'programlar');
    return {
      programlar: [],
      sql: ['MSSQLSERVER', 'SQLEXPRESS', 'sqlexpress', 'MSSQL$ECZANE32'],
      localdb: ['MSSQLLocalDB', 'v11.0', '(localdb)\\mssqllocaldb']
    };
  });

  const admin = await girisliIstemci(s.base, 'admin');
  const yanit = await admin.get(`${API}/sql/sunucular`);
  assert.equal(yanit.status, 200);
  assert.deepEqual(yanit.data.sunucular, [
    'localhost',
    'localhost\\SQLEXPRESS',
    'localhost\\ECZANE32',
    '(localdb)\\MSSQLLocalDB',
    '(localdb)\\v11.0'
  ]);

  assert.deepEqual(Y.sqlAyarlari({ sunucu: '(localdb)\\v11.0', giris: 'windows' }), { sunucu: '(localdb)\\v11.0' });
  assert.equal(Y.sqlAyarlari({ sunucu: '(localdb)\\..', giris: 'windows' }), null);
});

test('otomatik tarama (tara) LocalDB örneklerini de tarar ve kaynak olarak döner', async (t) => {
  const kok = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-localdb-tara-')));
  ortamAyarla(t, 'ECZAM_TARAMA_KOKLERI', kok);
  t.after(() => {
    Y.powershellAyarla(null);
    fs.rmSync(kok, { recursive: true, force: true });
  });

  const denenenSunucular = [];
  Y.powershellAyarla(async (islem, p) => {
    if (islem === 'programlar') {
      return { programlar: [], sql: ['ECZANE32'], localdb: ['MSSQLLocalDB'] };
    }
    if (islem === 'sqlListele') {
      denenenSunucular.push(p.sunucu);
      if (p.sunucu === '(localdb)\\MSSQLLocalDB') {
        return [{ veritabani: 'DenemeLocalDB', sema: 'dbo', tablo: 'URUNLER', satir: 5, sutunlar: 'Barkod|UrunAdi|Fiyat|Stok' }];
      }
      return [];
    }
    throw new Error('beklenmeyen islem ' + islem);
  });

  const r = await Y.tara();
  assert.equal(r.destek, true);
  assert.deepEqual(denenenSunucular, ['localhost\\ECZANE32', '(localdb)\\MSSQLLocalDB']);
  assert.ok(r.kaynaklar.some((k) => k.tur === 'sqlserver' && k.sunucu === '(localdb)\\MSSQLLocalDB' && k.veritabani === 'DenemeLocalDB'));
});

test('arayüzde SQL Server seç açıldığında 64/32 bit, servis ve LocalDB sunucularının hepsi listeye gelir', async () => {
  const kaynak = fs.readFileSync(require.resolve('../public/js/views/veriTasima.js'), 'utf8');
  const secenekler = {
    options: [{ textContent: 'Sunucu seçin veya elle yazın' }],
    add(opt) { this.options.push(opt); },
    addEventListener() {}
  };
  const dinleyiciler = {};
  const bosEleman = () => ({ value: '', hidden: false, disabled: false, textContent: '', innerHTML: '', addEventListener() {} });
  const form = {
    querySelector: () => bosEleman(),
    addEventListener() {}
  };
  const kutu = {
    open: true,
    querySelector(sec) {
      if (sec === 'form') return form;
      if (sec === '#vt-sql-sunucular') return secenekler;
      return bosEleman();
    },
    addEventListener(olay, fn) { dinleyiciler[olay] = fn; }
  };
  const container = { querySelector: (sec) => (sec === '#vt-sql' ? kutu : bosEleman()) };
  const beklenen = ['localhost', 'localhost\\SQLEXPRESS', 'localhost\\ECZANE32', '(localdb)\\MSSQLLocalDB', '(localdb)\\v11.0'];

  const sqlSecimi = runInNewContext(
    kaynak.replace('  Views.veriTasima = view;', '  globalThis.sqlSecimi = sqlSecimi;') + '\nsqlSecimi;',
    {
      Api: { get: async (rota) => { assert.equal(rota, `${API}/sql/sunucular`); return { sunucular: beklenen }; } },
      Option: function Option(text, value) { return { text, value }; },
      clearTimeout() {},
      UI: { kilitli: (f) => f }
    }
  );

  sqlSecimi(container);
  await dinleyiciler.toggle();
  assert.deepEqual(secenekler.options.slice(1).map((o) => o.value), beklenen);
});
