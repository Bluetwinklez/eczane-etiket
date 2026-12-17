const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const Y = require('../server/yerelKaynak');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

const API = '/api/veri-tasima/yerel';
const SAHTE_SIFRE = ['test', 'test', 'test'].join('-');

function ortamAyarla(t, ad, deger) {
  const onceki = process.env[ad];
  process.env[ad] = deger;
  t.after(() => {
    if (onceki === undefined) delete process.env[ad];
    else process.env[ad] = onceki;
  });
}

test('ini ayar dosyasından sunucu ve veritabanı ipucu çıkarılır; mail/dosya yolu atlanır ve şifre dönmez', () => {
  const ini = [
    '; Yorum satiri',
    '[Mail]',
    'Server=smtp.deneme.invalid',
    '[Baglanti]',
    'Sunucu=.\\SQLEXPRESS',
    'Veritabani=DenemeEczaneDB',
    `Sifre=${SAHTE_SIFRE}`,
    '[Eski]',
    `ConnStr=Data Source=localhost\\ECZANE;Initial Catalog=DenemeStokDB;User ID=deneme;Password=${SAHTE_SIFRE};`,
    '[Access]',
    'DataSource=C:\\Deneme\\veri.mdb',
    '[Sistem]',
    'Server=(local)',
    'Database=master'
  ].join('\r\n');

  const ipuclari = Y.ayarMetnindenIpucuCikar(ini, 'ini');
  assert.deepEqual(ipuclari, [
    { sunucu: '.\\SQLEXPRESS', veritabani: 'DenemeEczaneDB' },
    { sunucu: 'localhost\\ECZANE', veritabani: 'DenemeStokDB' },
    { sunucu: '(local)', veritabani: null }
  ]);
  assert.ok(!JSON.stringify(ipuclari).includes(SAHTE_SIFRE));
  assert.ok(!JSON.stringify(ipuclari).includes('smtp.deneme.invalid'));
  assert.ok(!JSON.stringify(ipuclari).includes('veri.mdb'));
});

test('config ve xml dosyalarından connectionStrings, appSettings, setting ve öğe ipuçları çıkarılır; yorum ve şifre dışlanır', () => {
  const config = `<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <!-- <add name="Eski" connectionString="Server=eski\\SQL;Database=EskiDB;Password=${SAHTE_SIFRE}" /> -->
  <connectionStrings>
    <add name="Ana" connectionString="Data Source=(localdb)\\MSSQLLocalDB;Initial Catalog=DenemeHastaDB;User ID=deneme;Pwd=${SAHTE_SIFRE};" providerName="System.Data.SqlClient" />
  </connectionStrings>
  <appSettings>
    <add key="SqlServer" value="127.0.0.1,1433" />
    <add key="VeritabaniAdi" value="DenemeStok2026" />
    <add key="SqlSifre" value="${SAHTE_SIFRE}" />
  </appSettings>
</configuration>`;

  const configIpuclari = Y.ayarMetnindenIpucuCikar(config, 'config');
  assert.deepEqual(configIpuclari, [
    { sunucu: '(localdb)\\MSSQLLocalDB', veritabani: 'DenemeHastaDB' },
    { sunucu: '127.0.0.1,1433', veritabani: 'DenemeStok2026' }
  ]);
  assert.ok(!JSON.stringify(configIpuclari).includes(SAHTE_SIFRE));
  assert.ok(!JSON.stringify(configIpuclari).includes('EskiDB'));

  const xml = `<?xml version="1.0" encoding="utf-8"?>
<Ayarlar>
  <Veritabani>
    <Sunucu>tcp:localhost\\DENEME</Sunucu>
    <Veritabani>[Deneme Arsiv]</Veritabani>
    <Parola>${SAHTE_SIFRE}</Parola>
  </Veritabani>
  <Baglanti>jdbc:sqlserver://localhost\\JDBC:1433;databaseName=DenemeJdbcDB;password=${SAHTE_SIFRE}</Baglanti>
</Ayarlar>`;

  const xmlIpuclari = Y.ayarMetnindenIpucuCikar(xml, 'xml');
  assert.deepEqual(xmlIpuclari, [
    { sunucu: 'localhost\\JDBC,1433', veritabani: 'DenemeJdbcDB' },
    { sunucu: 'localhost\\DENEME', veritabani: 'Deneme Arsiv' }
  ]);
  assert.ok(!JSON.stringify(xmlIpuclari).includes(SAHTE_SIFRE));
});

test('ayarDosyasiOku UTF-16LE BOM dosyasını okur ve hata durumunda sessizce boş dizi döner', (t) => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ayar-bom-'));
  t.after(() => fs.rmSync(dizin, { recursive: true, force: true }));
  const dosya = path.join(dizin, 'ayar.ini');
  const metin = `[SQL]\r\nServer=.\\SQLEXPRESS\r\nDatabase=DenemeUtf16\r\nPassword=${SAHTE_SIFRE}\r\n`;
  fs.writeFileSync(dosya, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(metin, 'utf16le')]));

  assert.deepEqual(Y.ayarDosyasiOku(dosya, 'ini'), [{ sunucu: '.\\SQLEXPRESS', veritabani: 'DenemeUtf16' }]);
  assert.deepEqual(Y.ayarDosyasiOku(path.join(dizin, 'yok.ini'), 'ini'), []);
});

test('seçilen klasör taramasında .ini/.config/.xml ipuçları önerilir; şifre, tam yol ve bağlantı dizesi sızmaz; yetki ve bulut kilidi korunur', async (t) => {
  const kok = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ayar-api-')));
  ortamAyarla(t, 'ECZAM_TARAMA_KOKLERI', kok);
  const s = await sunucuBaslat();
  const gunlukler = [];
  t.mock.method(console, 'log', (...args) => gunlukler.push(args.join(' ')));
  t.mock.method(console, 'error', (...args) => gunlukler.push(args.join(' ')));
  t.after(async () => {
    Y.powershellAyarla(null);
    await s.kapat();
    fs.rmSync(kok, { recursive: true, force: true });
  });

  const programKlasor = path.join(kok, 'Deneme Program');
  const altKlasor = path.join(programKlasor, 'Ayarlar');
  const haricKlasor = path.join(programKlasor, 'Haric');
  const sistemKlasor = path.join(programKlasor, 'Windows');
  for (const d of [altKlasor, haricKlasor, sistemKlasor]) fs.mkdirSync(d, { recursive: true });

  const hamBaglanti = ['Server=.\\SQLEXPRESS', 'Database=DenemeProgramDB', 'User ID=deneme', `Password=${SAHTE_SIFRE}`].join(';');
  fs.writeFileSync(path.join(programKlasor, 'program.ini'), `[DB]\nConn=${hamBaglanti}\n`);
  fs.writeFileSync(
    path.join(altKlasor, 'Deneme.exe.config'),
    `<configuration><connectionStrings><add name="C" connectionString="Data Source=localhost\\ALT;Initial Catalog=DenemeAltDB;Pwd=${SAHTE_SIFRE}" /></connectionStrings></configuration>`
  );
  fs.writeFileSync(
    path.join(haricKlasor, 'haric.xml'),
    `<Db><Server>localhost\\HARIC</Server><Database>HaricDB</Database><Password>${SAHTE_SIFRE}</Password></Db>`
  );
  fs.writeFileSync(
    path.join(sistemKlasor, 'sistem.ini'),
    `[DB]\nServer=localhost\\SISTEM\nDatabase=SistemDB\nPassword=${SAHTE_SIFRE}\n`
  );

  Y.powershellAyarla(async () => assert.fail('Klasör seçildiğinde PowerShell çalışmamalı'));

  const admin = await girisliIstemci(s.base, 'admin');
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  assert.equal((await eczaci.post(`${API}/tara`, { klasorler: [programKlasor], haric: [], derinlik: 1 })).status, 403);

  const yanit0 = await admin.post(`${API}/tara`, { klasorler: [programKlasor], haric: [haricKlasor], derinlik: 0 });
  assert.equal(yanit0.status, 200);
  assert.deepEqual(yanit0.data.sql_ipuclari, [
    { sunucu: '.\\SQLEXPRESS', veritabani: 'DenemeProgramDB', dosya: 'program.ini', program: 'Deneme Program' }
  ]);

  const yanit1 = await admin.post(`${API}/tara`, { klasorler: [programKlasor], haric: [haricKlasor], derinlik: 1 });
  assert.equal(yanit1.status, 200);
  assert.deepEqual(
    yanit1.data.sql_ipuclari.map((x) => [x.sunucu, x.veritabani, x.dosya]),
    [
      ['.\\SQLEXPRESS', 'DenemeProgramDB', 'program.ini'],
      ['localhost\\ALT', 'DenemeAltDB', 'Deneme.exe.config']
    ]
  );

  const tumMetin = JSON.stringify([yanit0.data, yanit1.data, gunlukler]);
  assert.ok(!tumMetin.includes(SAHTE_SIFRE), 'Şifre yanıt veya günlükte görünmemeli');
  assert.ok(!tumMetin.includes(hamBaglanti), 'Ham bağlantı dizesi yanıt veya günlükte görünmemeli');
  assert.ok(!tumMetin.includes(programKlasor), 'Tam dosya yolu istemciye dönmemeli');
  assert.ok(!tumMetin.includes('HaricDB'), 'Hariç tutulan klasör taranmamalı');
  assert.ok(!tumMetin.includes('SistemDB'), 'Windows sistem klasörü taranmamalı');

  ortamAyarla(t, 'ECZAM_BULUT', '1');
  assert.equal((await admin.post(`${API}/tara`, { klasorler: [programKlasor], haric: [], derinlik: 1 })).status, 403);
});

test('arayüz ayar dosyası ipuçlarını dar ekrana uygun gösterir ve seçilince SQL Server alanını doldurur', () => {
  const kaynak = fs.readFileSync(require.resolve('../public/js/views/veriTasima.js'), 'utf8');
  const secenekler = {
    options: [{ value: '', textContent: 'Sunucu seçin veya elle yazın' }],
    value: '',
    add(opt) { this.options.push(opt); }
  };
  const sunucu = { value: '' };
  const durumKutu = { textContent: '' };
  const liste = { innerHTML: 'eski' };
  const kutu = {
    open: false,
    querySelector(sec) {
      if (sec === '#vt-sql-sunucu') return sunucu;
      if (sec === '#vt-sql-sunucular') return secenekler;
      if (sec === '#vt-sql-durum') return durumKutu;
      if (sec === '#vt-sql-veritabanlari') return liste;
      return null;
    }
  };
  const container = { querySelector: (sec) => (sec === '#vt-sql' ? kutu : null) };

  const yardimcilar = runInNewContext(
    kaynak.replace('  Views.veriTasima = view;', '  globalThis.yardimcilar = { sqlIpuclariHtml, sqlIpucuUygula };') + '\nyardimcilar;',
    {
      UI: { esc: (s) => String(s ?? '').replace(/</g, '&lt;').replace(/"/g, '&quot;') },
      Option: function Option(text, value) { return { text, value }; }
    }
  );

  const ipucu = { sunucu: '.\\SQLEXPRESS', veritabani: 'DenemeEczaneDB', dosya: '<ayar>.ini' };
  const html = yardimcilar.sqlIpuclariHtml([ipucu]);
  assert.match(html, /id="vt-sql-ipuclari"/);
  assert.match(html, /min-width:0;overflow-wrap:anywhere/);
  assert.match(html, /\.\\SQLEXPRESS/);
  assert.match(html, /DenemeEczaneDB/);
  assert.match(html, /&lt;ayar>\.ini/);
  assert.match(html, /data-sql-ipucu="0"/);

  yardimcilar.sqlIpucuUygula(container, ipucu);
  assert.equal(kutu.open, true);
  assert.equal(sunucu.value, '.\\SQLEXPRESS');
  assert.equal(secenekler.value, '.\\SQLEXPRESS');
  assert.equal(liste.innerHTML, '');
  assert.match(durumKutu.textContent, /DenemeEczaneDB/);
});
