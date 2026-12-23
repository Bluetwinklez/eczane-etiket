const test = require('node:test');
const assert = require('node:assert/strict');
process.env.ECZANEM_DB_PATH = ':memory:';
const { sqlOku, dosyadanTablolar } = require('../server/veriOkuyucu');
const Y = require('../server/yerelKaynak');

test('SQL Server dökümünde şema, Türkçe Unicode metin, sıra ve kimlik korunur', () => {
  const kod = '90071992547409931';
  const sonuc = dosyadanTablolar(Buffer.from(`
    -- INSERT INTO Stok (kod) VALUES (0);
    INSERT [dbo].[İlaç Stok] ([Barkod], [Ürün Adı]) VALUES ('00123', N'Çocuk''s, örnek');
    GO
    INSERT INTO [dbo].[İlaç Stok] ([Ürün Adı], [Barkod]) VALUES (N'Ürün', ${kod});
    /* INSERT INTO Stok (kod) VALUES (9); */
    INSERT INTO [arsiv].[İlaç Stok] ([Barkod], [Ürün Adı]) VALUES ('00456', N'İkinci');
  `), 'stok.sql');
  assert.equal(sonuc.tablolar.length, 2);
  assert.equal(sonuc.tablolar[0].kaynak, 'stok.sql › dbo.İlaç Stok');
  assert.deepEqual(sonuc.tablolar[0].satirlar, [['00123', "Çocuk's, örnek"], [kod, 'Ürün']]);
});

test('SQL içindeki açıklama, kaçış ve çoklu kayıt birbirine karışmaz', () => {
  const t = sqlOku("INSERT INTO Stok(kod,ad) VALUES (1, N'İlaç'), (2, 'a, b (c)'); INSERT INTO Stok(ad,kod) VALUES ('A',3)");
  assert.deepEqual(t[0].satirlar, [['kod','ad'], [1,'İlaç'], [2,'a, b (c)'], [3,'A']]);
  assert.equal(sqlOku("-- INSERT INTO Stok VALUES (5)\n/* INSERT INTO Stok VALUES (6) */").length, 0);
});

test('SQL yarım satır veya değişmiş sütun kümesiyle kısmi aktarım yapmaz', () => {
  const once = "INSERT INTO Stok(kod,ad) VALUES (1,'A'); ";
  for (const satir of ["(2,'yarım", "(2)", "(2, GETDATE())", "(2, 'B'),", "(2,'B',3)"]) {
    const sonuc = dosyadanTablolar(Buffer.from(once + "INSERT INTO Stok(kod,ad) VALUES " + satir), 'stok.sql');
    assert.equal(sonuc.tablolar.length, 0);
    assert.match(sonuc.uyarilar[0], /SQL/);
    assert.ok(!sonuc.uyarilar[0].includes('yarım'));
  }
  assert.throws(() => sqlOku(once + 'INSERT INTO Stok(kod,fiyat) VALUES (1,2)'), /SQL/);
});

test('SQL giriş adı temizlenir, LocalDB örnek adı ister, sistem veritabanları önerilmez', () => {
  assert.equal(Y.sqlAyarlari({ sunucu: '(localdb)', giris: 'windows' }), null);
  assert.equal(Y.sqlAyarlari({ sunucu: '.', giris: 'sql', kullanici: ' oku ', sifre: ' a ' }).sqlGiris.kullanici, 'oku');
  assert.match(Y.BETIKLER.sqlDene({ sunucu: '.' }), /WHERE database_id > 4 AND state = 0/);
  assert.match(Y.BETIKLER.sqlListele({ sunucu: '.', veritabani: 'Test' }), /yyyy-MM-dd/);
  assert.match(Y.BETIKLER.sqlAktar({ sunucu: '.', veritabani: 'Test', sema: 'dbo', tablo: 'Stok' }), /InvariantCulture/);
});

test('Yalnız yerel LocalDB ve Windows oturumunda TLS istenmez', () => {
  const sunucu = '(LocalDB)\\MSSQLLocalDB';
  for (const islem of ['sqlDene', 'sqlListele', 'sqlAktar']) {
    const betik = ayar => Y.BETIKLER[islem]({ veritabani: 'Test', sema: 'dbo', tablo: 'Stok', ...ayar });
    assert.match(betik({ sunucu }), /set_Encrypt\(\$false\)/);
    for (const ayar of [{ sunucu: 'localhost' }, { sunucu: '.\\SQLEXPRESS' }, { sunucu, sqlGiris: true }]) {
      assert.match(betik(ayar), /set_Encrypt\(\$true\)/);
      assert.doesNotMatch(betik(ayar), /set_Encrypt\(\$false\)/);
    }
  }
});

test('Kaynak sunucusu değişince önceki profilin veritabanları ve parolası taşınmaz', () => {
  const fs = require('node:fs');
  const { runInNewContext } = require('node:vm');
  const js = fs.readFileSync(require.resolve('../public/js/views/veriTasima.js'), 'utf8');
  const alanlar = new Map();
  function alan(ad) {
    if (!alanlar.has(ad)) alanlar.set(ad, {
      value: '', querySelector: alan, querySelectorAll: () => [],
      addEventListener(olay, fn) { this[olay] = fn; }
    });
    return alanlar.get(ad);
  }
  const sec = runInNewContext(js.replace('  Views.veriTasima = view;', '  globalThis.sec = sqlSecimi;') + '\nsec;', { clearTimeout, UI: { kilitli: (f) => f } });
  const kontrol = sec(alan('sayfa'));
  kontrol.uygula({ sql: { sunucu: 'localhost', giris: 'sql', kullanici: 'oku', veritabanlari: ['Ornek'] } });
  assert.equal(kontrol.oku().veritabanlari.length, 1);
  alan('#vt-sql-sifre').value = 'gecici';
  const sunucu = alan('#vt-sql-sunucu');
  sunucu.value = '.\\TEST';
  alan('form').input({ target: sunucu });
  assert.equal(kontrol.oku().veritabanlari.length, 0);
  assert.equal(alan('#vt-sql-sifre').value, '');
});

test('SQL önizleme ile tam okuma aynı şemayı gerektirir, hassas sütunları ayıklar', async t => {
  const tablo = { sema: 'dbo', tablo: 'Urun', satir: 6, basliklar: ['Ad', 'PWD'], satirlar: Array.from({ length: 6 }, (_, i) => ['Ürün ' + i, 'örnek']) };
  const ayar = { sunucu: 'localhost' };
  Y.powershellAyarla(islem => islem === 'sqlListele' ? [tablo] : tablo);
  t.after(() => Y.powershellAyarla(null));
  const { tablolar: [onizleme] } = await Y.sqlSecileniOku(ayar, 'Deneme');
  assert.equal(onizleme.satirlar.length, 5);
  assert.equal(onizleme.satirlar[0][1], null);
  const tam = await Y.sqlTabloHazirla(onizleme, ayar);
  assert.equal(tam.satirlar.length, 6);
  assert.equal(tam.satirlar[5][1], null);
  tablo.basliklar = ['PWD', 'Ad'];
  assert.equal(await Y.sqlTabloHazirla(onizleme, ayar), null);
});

// Yalnız Windows CI'da yeni, rastgele adlı LocalDB örneğiyle çalışır. Kullanıcının SQL sunucusu kullanılmaz.
if (process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true') {
  test('Windows LocalDB ile bağlantı, önizleme ve tam okuma', { timeout: 150000 }, async t => {
    const { execFileSync } = require('node:child_process');
    const calistir = (program, ...args) => execFileSync(program, args, { timeout: 45000, encoding: 'utf8' });
    const local = (...args) => calistir('SqlLocalDB.exe', ...args);
    try { local('versions'); } catch (e) {
      if (e.code === 'ENOENT') return t.skip('Bu çalıştırıcıda LocalDB yok.');
      throw e;
    }
    const ad = 'EczamCI' + require('node:crypto').randomBytes(6).toString('hex');
    const sunucu = '(localdb)\\' + ad;
    local('create', ad);
    t.after(() => { try { local('stop', ad, '-k'); } finally { local('delete', ad); } });
    local('start', ad);
    calistir('powershell.exe', '-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      $db = New-Object System.Data.SqlClient.SqlConnection
      $db.ConnectionString = 'Data Source=${sunucu};Initial Catalog=master;Integrated Security=True;Pooling=False'
      $db.Open()
      try {
        $cmd = $db.CreateCommand()
        $cmd.CommandText = 'CREATE DATABASE [${ad}]'
        [void]$cmd.ExecuteNonQuery()
        $db.ChangeDatabase('${ad}')
        $cmd.CommandText = 'CREATE TABLE dbo.Ornek (Ad nvarchar(40), Fiyat decimal(10,2), Tarih date); INSERT dbo.Ornek VALUES (N''Ürün'', 12.75, ''20261218'')'
        [void]$cmd.ExecuteNonQuery()
      } finally { $db.Dispose() }
    `);
    const ayar = Y.sqlAyarlari({ sunucu, giris: 'windows' });
    const deneme = await Y.sqlDene(ayar);
    // Yalnız bu üretilmiş, kimlik bilgisi içermeyen denemede PowerShell hatasını ayrıntılı göster.
    function tani(islem) {
      const betik = Y.BETIKLER[islem]({ ...ayar, veritabani: ad });
      const ham = betik.replace('function Hata-Kodu($e) {', 'function Hata-Kodu($e) { throw $e');
      t.diagnostic(calistir('powershell.exe', '-NoProfile', '-NonInteractive', '-Command', ham));
    }
    if (deneme.durum !== 'baglandi' || deneme.veritabanlari[0]?.durum !== 'baglandi') tani('sqlDene');
    assert.equal(deneme.durum, 'baglandi');
    assert.equal(deneme.veritabanlari.find(v => v.ad === ad)?.satir, 1);
    const onizleme = await Y.sqlSecileniOku(ayar, ad);
    if (onizleme.uyarilar.length) tani('sqlListele');
    assert.deepEqual(onizleme.uyarilar, []);
    const tablo = onizleme.tablolar.find(v => v.sql_kaynak.tablo === 'Ornek');
    assert.deepEqual(tablo.satirlar[0].slice(0, 2), ['Ürün', '12.75']);
    assert.match(tablo.satirlar[0][2], /^2026-12-18/);
    assert.deepEqual((await Y.sqlTabloHazirla(tablo, ayar)).satirlar, tablo.satirlar);
  });
}
