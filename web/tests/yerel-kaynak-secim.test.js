const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { runInNewContext } = require('node:vm');
const Y = require('../server/yerelKaynak');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

const API = '/api/veri-tasima/yerel';
const CSV = 'Barkod,UrunAdi,Fiyat,Stok\n8690000000001,Deneme Urun 1,12,3\n';

function ortamAyarla(t, ad, deger) {
  const onceki = process.env[ad];
  process.env[ad] = deger;
  t.after(() => {
    if (onceki === undefined) delete process.env[ad];
    else process.env[ad] = onceki;
  });
}

async function yerelOrtam(t) {
  const kok = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-bakis-')));
  ortamAyarla(t, 'ECZAM_TARAMA_KOKLERI', kok);
  const s = await sunucuBaslat();
  t.after(async () => {
    Y.powershellAyarla(null);
    await s.kapat();
    fs.rmSync(kok, { recursive: true, force: true });
  });
  return { kok, base: s.base, admin: await girisliIstemci(s.base, 'admin') };
}

test('gezgin izinli köklerde yalnız adları listeler, Windows dizinlerini ve bağlantıları gizler', async (t) => {
  const { kok, admin } = await yerelOrtam(t);
  const klasor = path.join(kok, 'Arsiv 2026');
  const sistem = path.join(kok, 'Windows');
  const baglanti = path.join(kok, 'Deneme Baglanti');
  fs.mkdirSync(klasor);
  fs.mkdirSync(sistem);
  fs.symlinkSync(sistem, baglanti, 'junction');
  fs.writeFileSync(path.join(klasor, 'stok.csv'), CSV);

  const secenekler = await admin.get(`${API}/secenekler`);
  assert.equal(secenekler.status, 200);
  assert.deepEqual(secenekler.data.kokler.map((k) => k.yol), [kok]);
  const kokListe = await admin.post(`${API}/klasor`, { yol: kok });
  assert.deepEqual(kokListe.data.girdiler, [{ ad: 'Arsiv 2026', klasor: true, yol: klasor }]);
  const dosyalar = await admin.post(`${API}/klasor`, { yol: klasor });
  assert.deepEqual(dosyalar.data.girdiler, [{ ad: 'stok.csv', klasor: false }]);
  for (const yol of [sistem, baglanti, path.dirname(kok), path.join(klasor, 'stok.csv')]) {
    assert.equal((await admin.post(`${API}/klasor`, { yol })).status, 400);
  }
});

test('seçilen klasör adı bağımsız taranır; derinlik ve hariç tutma uygulanır; dosya mevcut analizde açılır', async (t) => {
  const { kok, admin, base } = await yerelOrtam(t);
  const secilen = path.join(kok, 'Arsiv');
  const derin = path.join(secilen, 'Bir');
  const haric = path.join(secilen, 'Iki');
  const disarida = path.join(kok, 'Uc');
  for (const [dizin, dosya] of [[secilen, 'dogrudan.csv'], [derin, 'alt.csv'], [haric, 'haric.csv'], [disarida, 'baska.csv']]) {
    fs.mkdirSync(dizin, { recursive: true });
    fs.writeFileSync(path.join(dizin, dosya), CSV);
  }
  Y.powershellAyarla(async () => assert.fail('Klasör seçildiğinde SQL keşfi çalışmamalı'));
  const tara = (derinlik, klasorler = [secilen]) => admin.post(`${API}/tara`, { klasorler, haric: [haric], derinlik });
  assert.deepEqual((await tara(0)).data.kaynaklar.map((k) => k.ad), ['dogrudan.csv']);
  const sonuc = await tara(1, [secilen, haric]);
  assert.deepEqual(sonuc.data.kaynaklar.map((k) => k.ad).sort(), ['alt.csv', 'dogrudan.csv']);
  assert.equal((await tara(9)).status, 400);
  const kaynaklar = [sonuc.data.kaynaklar.find((k) => k.ad === 'dogrudan.csv').id];
  const baskaOturum = await girisliIstemci(base, 'admin');
  assert.equal((await baskaOturum.post(`${API}/oku`, { kaynaklar })).status, 400);
  const analiz = await admin.post(`${API}/oku`, { kaynaklar });
  assert.equal(analiz.status, 200);
  assert.equal(analiz.data.tablolar[0].satir_sayisi, 1);
});

test('yerel seçenekler ve okuma yöneticiyle sınırlıdır; bulut modunda yükleme kullanılabilir', async (t) => {
  const { admin, base } = await yerelOrtam(t);
  const eczaci = await girisliIstemci(base, 'eczaci');
  assert.equal((await eczaci.get(`${API}/secenekler`)).status, 403);
  ortamAyarla(t, 'ECZAM_BULUT', '1');
  assert.equal((await admin.get(`${API}/secenekler`)).data.destek, false);
  for (const rota of ['/klasor', '/tara', '/oku', '/sql/dene', '/sql/oku', '/sql/hazirla']) {
    assert.equal((await eczaci.post(`${API}${rota}`)).status, 403);
    assert.equal((await admin.post(`${API}${rota}`)).status, 403);
  }
  assert.equal((await admin.get(`${API}/sql/sunucular`)).status, 403);
  const yanit = await fetch(`${base}/api/veri-tasima/analiz?ad=deneme.csv`, {
    method: 'POST', headers: { Cookie: admin.cerez(), 'Content-Type': 'application/octet-stream' }, body: CSV
  });
  assert.equal(yanit.status, 200);
  assert.equal((await yanit.json()).tablolar[0].satir_sayisi, 1);
});

test('SQL sunucuları, bağlantı durumları, boş ve erişilemeyen veritabanları ile satır sayıları gösterilir', async (t) => {
  const { admin } = await yerelOrtam(t);
  const durumlar = { '.\\SQLEXPRESS': 'baglandi', 'localhost\\BULUNAMADI': 'sunucu_yok', 'localhost\\IZINSIZ': 'izin_yok', '(localdb)\\MSSQLLocalDB': 'kimlik_gecersiz' };
  Y.powershellAyarla(async (islem, ayar) => {
    if (islem === 'programlar') return { sql: ['MSSQLSERVER', 'SQLEXPRESS'], localdb: ['MSSQLLocalDB'] };
    assert.equal(islem, 'sqlDene');
    const durum = durumlar[ayar.sunucu];
    if (durum !== 'baglandi') return { durum };
    assert.equal(ayar.sqlGiris, undefined);
    return { durum, veritabanlari: [
      { ad: 'Deneme Bos', satir: 0, durum },
      { ad: 'Deneme Arsiv', satir: 23, durum },
      { ad: 'Deneme Kapali', satir: null, durum: 'izin_yok', ayrinti: 'test-test-test' }
    ] };
  });
  const sunucular = await admin.get(`${API}/sql/sunucular`);
  assert.deepEqual(sunucular.data.sunucular, ['localhost', 'localhost\\SQLEXPRESS', '(localdb)\\MSSQLLocalDB']);
  for (const [sunucu, durum] of Object.entries(durumlar)) {
    const cevap = await admin.post(`${API}/sql/dene`, { sunucu, giris: 'windows' });
    assert.equal(cevap.data.durum, durum);
    assert.ok(cevap.data.mesaj);
    if (durum === 'baglandi') {
      assert.deepEqual(cevap.data.veritabanlari.map((d) => [d.ad, d.satir, d.durum]), [
        ['Deneme Bos', 0, 'baglandi'], ['Deneme Arsiv', 23, 'baglandi'], ['Deneme Kapali', null, 'izin_yok']
      ]);
      assert.doesNotMatch(JSON.stringify(cevap.data), /test-test-test/);
      assert.equal(cevap.headers.get('cache-control'), 'no-store');
    }
  }
  const uzak = await admin.post(`${API}/sql/dene`, { sunucu: 'deneme.example', giris: 'windows' });
  assert.equal(uzak.status, 400);
});

test('SQL seçilen veritabanındaki tüm nesneleri sayar, beş satır gösterir ve aktarımı açık seçime bırakır', async (t) => {
  const { admin, base } = await yerelOrtam(t);
  const sifre = 'test-test-test';
  const ad = 'Deneme;Arsiv';
  const baglanti = ['Server=localhost', 'Database=Deneme Arsiv'].join(';');
  const basliklar = ['Barkod', 'UrunAdi', 'Fiyat', 'Stok', 'SQL Şifre', 'Not'];
  const satirlar = Array.from({ length: 7 }, (_, i) => ['8690000000001', `Deneme Urun ${i + 1}`, '12', '3', sifre, baglanti]);
  const islemler = [];
  Y.powershellAyarla(async (islem, ayar) => {
    assert.deepEqual(ayar.sqlGiris, { kullanici: 'deneme', sifre });
    islemler.push([islem, ayar.veritabani]);
    if (islem === 'sqlDene') return { durum: 'baglandi', veritabanlari: [{ ad, satir: 1, durum: 'baglandi' }, { ad: 'Deneme Diger', satir: 1, durum: 'baglandi' }] };
    if (islem === 'sqlListele') return [
      ...Array.from({ length: 101 }, (_, i) => ({
        veritabani: ad, sema: 'dbo', tablo: `Deneme Kayit ${i + 1}`, nesne_turu: 'U',
        satir: 0, basliklar: ['Deneme Kod'], satirlar: []
      })),
      { veritabani: ad, sema: 'arsiv', tablo: 'Urunler', nesne_turu: 'V', satir: 7, basliklar, satirlar },
      { veritabani: ad, sema: 'arsiv', tablo: 'Deneme Kapali', nesne_turu: 'V', satir: null, basliklar: ['Deneme Kod'], satirlar: [], onizleme_hatasi: true }
    ];
    assert.equal(islem, 'sqlAktar');
    assert.equal(ayar.sema, 'arsiv');
    assert.equal(ayar.tablo, 'Urunler');
    return { basliklar, satirlar, satir: 7 };
  });
  const giris = { sunucu: '.\\SQLEXPRESS', giris: 'sql', kullanici: 'deneme', sifre };
  assert.equal((await admin.post(`${API}/sql/dene`, giris)).data.durum, 'baglandi');
  const sonuc = await admin.post(`${API}/sql/oku`, { ...giris, veritabanlari: [ad] });
  assert.equal(sonuc.status, 200);
  assert.equal(sonuc.data.tablolar.length, 103);
  assert.deepEqual(sonuc.data.otomatik, []);
  assert.equal(sonuc.data.tablolar[0].toplam_satir, 0);
  assert.deepEqual(sonuc.data.tablolar[0].ornek, []);
  const gorunum = sonuc.data.tablolar[101];
  assert.equal(gorunum.nesne_turu, 'gorunum');
  assert.equal(gorunum.toplam_satir, 7);
  assert.equal(gorunum.oneri_turu, 'urun');
  assert.equal(gorunum.tur, null);
  assert.deepEqual(gorunum.ornek, satirlar.slice(0, 5).map((s) => [...s.slice(0, 4), null, null]));
  assert.equal(sonuc.data.tablolar[102].toplam_satir, null);
  assert.equal(sonuc.data.tablolar[102].onizleme_hatasi, true);
  const token = sonuc.data.token;
  const islem = { token, id: gorunum.id, tur: 'tedarikci', eslestirme: { 1: 'firma_adi' } };
  assert.equal((await admin.post('/api/veri-tasima/onizle', islem)).status, 400);
  assert.deepEqual(islemler, [['sqlDene', undefined], ['sqlListele', ad]]);
  const eczaci = await girisliIstemci(base, 'eczaci');
  assert.equal((await eczaci.post(`${API}/sql/hazirla`, { token, id: gorunum.id, kullanici: 'deneme', sifre })).status, 403);
  assert.equal((await admin.post(`${API}/sql/hazirla`, { token, id: gorunum.id })).status, 400);
  const hazir = await admin.post(`${API}/sql/hazirla`, { token, id: gorunum.id, kullanici: 'deneme', sifre, tablo: 'Deneme Diger' });
  assert.equal(hazir.status, 200);
  assert.equal(hazir.data.tablo.yalniz_onizleme, false);
  assert.equal(hazir.data.tablo.satir_sayisi, 7);
  assert.equal((await admin.post('/api/veri-tasima/onizle', islem)).status, 200);
  assert.deepEqual(islemler, [['sqlDene', undefined], ['sqlListele', ad], ['sqlAktar', ad]]);
  assert.ok(!JSON.stringify([sonuc.data, hazir.data]).includes(sifre));
  assert.ok(!JSON.stringify([sonuc.data, hazir.data]).includes(baglanti));
});

test('SqlClient salt okunur açılır, şifre yalnız stdin üzerinden iletilir ve süreç hatası temizlenir', async (t) => {
  const sifre = ['test', 'test', 'test'].join(';');
  let argumanlar;
  let giris;
  t.mock.method(childProcess, 'execFile', (_exe, args, _secenekler, bitir) => {
    argumanlar = args;
    const hata = Object.assign(new Error(`Bağlantı ayrıntısı ${sifre}`), { code: 1 });
    queueMicrotask(() => bitir(hata, '', sifre));
    return { stdin: { on() {}, end(metin) { giris = JSON.parse(metin); } } };
  });
  const r = await Y.sqlDene({ sunucu: '.\\SQLEXPRESS', sqlGiris: { kullanici: 'deneme', sifre } });
  assert.equal(r.durum, 'sunucu_yok');
  assert.equal(giris.sifre, sifre);
  assert.ok(!argumanlar.some((a) => a.includes(sifre)));
  assert.ok(!JSON.stringify(r).includes(sifre));
  for (const islem of ['sqlDene', 'sqlListele', 'sqlAktar']) {
    const betik = Y.BETIKLER[islem]({ sunucu: 'localhost', veritabani: 'Deneme', sema: 'dbo', tablo: 'Urunler', cikti: 'deneme.csv', sqlGiris: giris });
    assert.match(betik, /ApplicationIntent\]::ReadOnly/);
    const komutlar = [...betik.matchAll(/CommandText = (["'])(\w+)/g)];
    assert.ok(komutlar.length);
    assert.ok(komutlar.every((komut) => komut[2] === 'SELECT'));
    assert.ok(!betik.includes(sifre));
  }
});

test('SQL listeleme betiği tabloları ve görünümleri sayar ve önizlemeyi beş satırla sınırlar', () => {
  const betik = Y.BETIKLER.sqlListele({ sunucu: 'localhost', veritabani: "Deneme 'Arsiv'" });
  assert.match(betik, /o\.type IN \('U', 'V'\)/);
  assert.match(betik, /SELECT COUNT_BIG\(\*\) FROM/);
  assert.match(betik, /SELECT TOP 5 \* FROM/);
  assert.match(betik, /\.Replace\('\]', '\]\]'\)/);
  assert.match(betik, /'Deneme ''Arsiv'''/);
});

test('veritabanı kartı tür seçilmeden ve atlandığında önizlemeyi gösterir', () => {
  const kaynak = fs.readFileSync(require.resolve('../public/js/views/veriTasima.js'), 'utf8');
  const tabloKarti = runInNewContext(kaynak.replace('  Views.veriTasima = view;', '  globalThis.tabloKarti = tabloKarti;') + '\ntabloKarti;', {
    UI: { esc: (s) => String(s ?? '').replace(/</g, '&lt;').replace(/"/g, '&quot;') }
  });
  const tablo = {
    id: 9, kaynak: 'Deneme › dbo.<Gorunum>', nesne_turu: 'gorunum', tur: 'musteri', oneri_turu: 'musteri',
    yalniz_onizleme: true, toplam_satir: 12, satir_sayisi: 5, basliklar: ['Ad Soyad'], eslestirme: {},
    ornek: Array.from({ length: 6 }, (_, i) => [`Deneme Musteri ${i + 1}`])
  };
  const html = tabloKarti(tablo);
  assert.match(html, /Görünüm · 12 satır/);
  assert.match(html, /&lt;Gorunum>/);
  assert.match(html, /Müşteri olabilir/);
  assert.match(html, /value="" disabled selected/);
  for (const tur of ['urun', 'musteri', 'tedarikci', 'atla']) assert.match(html, new RegExp(`value="${tur}"`));
  assert.equal((html.match(/<tr data-satir=/g) || []).length, 5);
  assert.doesNotMatch(html, /Musteri 6|data-sql-hazirla/);
  assert.match(html, /max-width:100%;overflow-x:auto/);
  assert.match(tabloKarti({ ...tablo, secilen_tur: 'atla' }), /Deneme Musteri 5/);
});

test('arayüz taramadan önce seçenekleri çizer, dar düzen ve sürükle-bırak girişi korunur', async () => {
  const kaynak = fs.readFileSync(require.resolve('../public/js/views/veriTasima.js'), 'utf8');
  const istekler = [];
  const alan = { innerHTML: '', textContent: '' };
  const container = { querySelector: () => alan };
  const yukle = runInNewContext(kaynak.replace('  Views.veriTasima = view;', `
    klasorSecimi = () => {};
    sqlSecimi = () => {};
    globalThis.yukle = yerelSecenekleriYukle;`) + '\nyukle;', {
    Api: { get: async (rota) => { istekler.push(rota); return { destek: true, kokler: [] }; } }
  });
  alan.addEventListener = () => {};
  await yukle(container);
  assert.deepEqual(istekler, [`${API}/secenekler`]);
  assert.match(kaynak, /<h3[^>]*>Nereye bakılsın\?<\/h3>/);
  assert.match(alan.innerHTML, /Klasör seç[\s\S]*SQL Server seç[\s\S]*Bilgisayarı tara/);
  assert.match(alan.innerHTML, /min-width:0;overflow-wrap:anywhere/);
  assert.match(alan.innerHTML, /type="password"/);
  assert.match(kaynak, /id="vt-dosya"[^>]*accept="[^"]*\.xlsx[^"]*\.csv,\.txt/);
  assert.match(kaynak, /birak\.addEventListener\('drop'/);
});
