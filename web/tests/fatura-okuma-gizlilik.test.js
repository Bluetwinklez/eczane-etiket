// Yalnız sentetik kimlik ve belge verisi; ağ/gerçek sağlayıcı kullanılmaz.
process.env.ECZANEM_DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { db } = require('../server/db');
const OG = require('../server/faturaOgrenme');
const { belgeAdaylari } = require('../server/faturaKimligi');
const M = require('../server/faturaKisiselMaske');

const fatura = (mf) => ({ baslik: { tedarikci_vkn: '1112223399' }, kalemler: [{ miktar: 10, mf, tutar: 100 }] });

test('MF farkı kritik farktır; üç yanlış karşılaştırma depoyu öğrenildi yapmaz', () => {
  const yerel = fatura(0);
  const yz = fatura(2);
  assert.deepEqual(OG.kritikFarklar(yerel, yz), ['kalem_1']);
  assert.deepEqual(OG.kritikFarklar(yz, yerel), ['kalem_1']);
  for (let i = 0; i < 3; i++) {
    const sonuc = OG.yzIleKarsilastir(1, { sonuc: yerel, metin: '' }, yz);
    assert.equal(sonuc.durum, 'ogreniyor');
    assert.equal(sonuc.ardisik, 0);
  }
  assert.deepEqual(OG.kritikFarklar(fatura(null), fatura(0)), []);
  assert.deepEqual(OG.kritikFarklar(fatura('2'), fatura(2)), []);
  assert.deepEqual(OG.kritikFarklar(fatura(0.25), fatura(0.2501)), ['kalem_1']);
});

for (const [a, b] of [['e', 'f'], ['b', '8']]) {
  test(`geçerli UUID içinde ${a}/${b} farklıdır; aynı UUID harf büyüklüğünden etkilenmez`, () => {
    const ettn = `${a}2345678-1234-4567-8123-123456789abc`;
    const id = Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, ettn, tedarikci_vkn) VALUES (1, 'elle', ?, '1112223300')").run(ettn).lastInsertRowid);
    try {
      const yeni = { ettn: ettn.replace(a, b), tedarikci_vkn: '9998887700' };
      assert.equal(belgeAdaylari(1, yeni).kesin.length, 0);
      const ayni = belgeAdaylari(1, { ettn: ` ${ettn.toLocaleUpperCase('tr-TR')} ` }).kesin;
      assert.equal(ayni.length, 1);
      assert.equal(ayni[0].kayit.id, id);
    } finally {
      db.prepare('DELETE FROM faturalar WHERE id = ?').run(id);
    }
  });
}

test('QR alıcı kimliği biçim ve türden bağımsız çıkarılır; satıcı kimliği korunur', () => {
  for (const alici of ['9876543210', '987 654 32 10', '100-000-001-46', 'bozuk-kimlik', 9876543210, { no: '9876543210' }]) {
    for (const satici of ['1112223334', '10000000146']) {
      const qr = { alici_vkn: alici, tedarikci_vkn: satici, fatura_no: 'DNM2026000000999', toplam: 110 };
      const sonuc = M.qrMaskele(qr);
      assert.equal(sonuc.qr.alici_vkn, null);
      assert.equal(sonuc.qr.tedarikci_vkn, satici);
      assert.equal(sonuc.qr.fatura_no, qr.fatura_no);
      assert.equal(sonuc.qr.toplam, 110);
      assert.equal(qr.alici_vkn, alici, 'yerel özgün veri değişmez');
    }
  }
});

function pdfOrtami(toplam) {
  const kaynak = fs.readFileSync(path.join(__dirname, '../public/js/views/faturalar.js'), 'utf8');
  const bas = kaynak.indexOf('  let pdfKutuphanesi = null;');
  const son = kaynak.indexOf('  // 409', bas);
  let kapandi = false;
  let raster = 0;
  const belge = { numPages: toplam, getPage: async () => ({
    getViewport: () => ({ width: 100, height: 100 }),
    render: () => { raster++; return { promise: Promise.resolve() }; }
  }) };
  const baglam = vm.createContext({
    Uint8Array,
    sahtePdf: { getDocument: () => ({ promise: Promise.resolve(belge), destroy: async () => { kapandi = true; } }) },
    document: { createElement: () => ({ getContext: () => ({ fillRect() {} }), toDataURL: () => 'sentetik-sayfa' }) }
  });
  vm.runInContext(kaynak.slice(bas, son).replace('let pdfKutuphanesi = null;', 'let pdfKutuphanesi = sahtePdf;'), baglam);
  return { oku: (sinir) => baglam.pdfSayfalari({ arrayBuffer: async () => new ArrayBuffer(0) }, sinir), kapandi: () => kapandi, raster: () => raster };
}

test('PDF kalan sayfa sınırını aşarsa kısmi çıktı üretilmez ve belge kapatılır', async () => {
  for (const [toplam, sinir] of [[7, 6], [2, 1]]) {
    const ortam = pdfOrtami(toplam);
    await assert.rejects(ortam.oku(sinir), /sayfa.*eksik|eksik.*sayfa/i);
    assert.equal(ortam.raster(), 0);
    assert.equal(ortam.kapandi(), true);
  }
  const ortam = pdfOrtami(6);
  assert.equal((await ortam.oku(6)).sayfalar.length, 6);
  assert.equal(ortam.kapandi(), true);
});
