const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat } = require('./helpers');
const { db, ayarOku, ayarYaz } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const kamuXml = require('../server/kamu/xml');
const medula = require('../server/kamu/medula');

let sunucu;
let barkod;

function ornekXml(receteNo, tarih) {
  const g = tarih.split('-').reverse().join('.');
  return `<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>
    <ns2:gunlukStokBilgisiSorgulamaResponse xmlns:ns2="http://servisler.ws.eczane.gss.sgk.gov.tr">
      <gunlukStokBilgisiSorgulamaReturn><sonucKodu>0</sonucKodu><sonucMesaji>Tamam</sonucMesaji>
        <receteListesi><receteNo>${receteNo}</receteNo><receteTarihi>${g}</receteTarihi><ilacAlimTarihi>${g}</ilacAlimTarihi>
          <kapsamTuru>1</kapsamTuru><receteTuru>1</receteTuru><eczaneIndirimTutari>0</eczaneIndirimTutari>
          <ilacKatilimPayiTutari>5</ilacKatilimPayiTutari><toplamTutar>50</toplamTutar><odenecekTutar>45</odenecekTutar>
        </receteListesi>
        <receteIlacListesi><receteNo>${receteNo}</receteNo><barkod>${barkod}</barkod><adet>1</adet><raporlu>H</raporlu><toplamTutar>50</toplamTutar><ilacAdi>Test Ilac</ilacAdi></receteIlacListesi>
      </gunlukStokBilgisiSorgulamaReturn>
    </ns2:gunlukStokBilgisiSorgulamaResponse>
  </S:Body></S:Envelope>`;
}

before(async () => {
  sunucu = await sunucuBaslat();
  process.env.MEDULA_KULLANICI = 'testkul';
  process.env.MEDULA_SIFRE = 'testsif';
  barkod = db.prepare("SELECT barkod FROM ilaclar WHERE barkod IS NOT NULL AND barkod <> '' LIMIT 1").get().barkod;
});

after(async () => {
  delete process.env.MEDULA_KULLANICI;
  delete process.env.MEDULA_SIFRE;
  await sunucu.kapat();
});

test('Medula: test sorgusu havadayken mod canliya gecerse test yaniti canli veriye yazilmaz', async () => {
  const bugun = yerelGun();
  medula.ayarKaydet(1, { mod: 'test', eczane_kodu: '11111111', otomatik: false });
  kamuXml.ayarla({
    fetch: async () => {
      // Istek test sunucusuna gittikten sonra yonetici modu canliya aliyor
      medula.ayarKaydet(1, { mod: 'canli', eczane_kodu: '11111111' });
      return { ok: true, status: 200, text: async () => ornekXml('TEST_SIZMA_001', bugun) };
    }
  });

  await assert.rejects(
    () => medula.esitle(1, null, bugun),
    (err) => err instanceof kamuXml.KamuHatasi && /değişti/i.test(err.message)
  );
  const kayit = db.prepare('SELECT id FROM medula_receteler WHERE sube_id = 1 AND recete_no = ?').get('TEST_SIZMA_001');
  assert.equal(kayit, undefined, 'test yaniti canli recete olarak kaydedilmemeli');
});

test('Medula: canli sorgu havadayken eczane kodu degisirse eski yanit reddedilir', async () => {
  const bugun = yerelGun();
  medula.ayarKaydet(1, { mod: 'canli', eczane_kodu: '11111111', otomatik: false });
  kamuXml.ayarla({
    fetch: async () => {
      medula.ayarKaydet(1, { mod: 'canli', eczane_kodu: '22222222' });
      return { ok: true, status: 200, text: async () => ornekXml('KOD_DEGISIM_001', bugun) };
    }
  });

  await assert.rejects(
    () => medula.esitle(1, null, bugun),
    (err) => err instanceof kamuXml.KamuHatasi && /değişti/i.test(err.message)
  );
  const kayit = db.prepare('SELECT id FROM medula_receteler WHERE sube_id = 1 AND recete_no = ?').get('KOD_DEGISIM_001');
  assert.equal(kayit, undefined);
});

test('Medula: canli sorgu havadayken mod kapali/test olursa eski yanit reddedilir', async () => {
  const bugun = yerelGun();
  medula.ayarKaydet(1, { mod: 'canli', eczane_kodu: '11111111', otomatik: false });
  kamuXml.ayarla({
    fetch: async () => {
      medula.ayarKaydet(1, { mod: 'kapali' });
      return { ok: true, status: 200, text: async () => ornekXml('KAPALI_YARIS_001', bugun) };
    }
  });

  await assert.rejects(
    () => medula.esitle(1, null, bugun),
    (err) => err instanceof kamuXml.KamuHatasi && /değişti/i.test(err.message)
  );
  const kayit = db.prepare('SELECT id FROM medula_receteler WHERE sube_id = 1 AND recete_no = ?').get('KAPALI_YARIS_001');
  assert.equal(kayit, undefined);
});

test('Medula: otomatikEsitle ilerlemesi yalniz canli aktarim tamamlaninca ilerler', async () => {
  const bugun = yerelGun();
  const dunAnahtari = 'kamu:medula-dun:1';
  ayarYaz(dunAnahtari, '');

  // 1. Deneme modunda ilerleme kaydi yazilmamali
  medula.ayarKaydet(1, { mod: 'deneme', eczane_kodu: '11111111', otomatik: true });
  await medula.otomatikEsitle(1);
  assert.equal(ayarOku(dunAnahtari), '', 'deneme modunda ilerleme ilerlememeli');

  // 2. Test modunda ilerleme kaydi yazilmamali
  medula.ayarKaydet(1, { mod: 'test', eczane_kodu: '11111111', otomatik: true });
  kamuXml.ayarla({
    fetch: async () => ({ ok: true, status: 200, text: async () => ornekXml('TEST_OTO_001', bugun) })
  });
  await medula.otomatikEsitle(1);
  assert.equal(ayarOku(dunAnahtari), '', 'test modunda ilerleme ilerlememeli');

  // 3. Canli modda tamamlaninca ilerleme bugune ilerlemeli
  medula.ayarKaydet(1, { mod: 'canli', eczane_kodu: '11111111', otomatik: true });
  kamuXml.ayarla({
    fetch: async () => ({ ok: true, status: 200, text: async () => ornekXml('CANLI_OTO_001', bugun) })
  });
  await medula.otomatikEsitle(1);
  assert.equal(ayarOku(dunAnahtari), bugun, 'canli aktarim tamamlaninca ilerleme bugune gelmeli');
});
