const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-mukerrer-vkn-'));
process.env.ECZANEM_DB_PATH = ':memory:';
process.env.ECZAM_FATURA_KLASORU = klasor;
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(klasor, 'olmayan-ayar');
// Dış bağlantı ve anahtar kullanmadan yapay zekâ okuma yolunu sınar.
test.mock.method(require('../server/asistan'), 'asistanEtkinMi', () => true);
const { sunucuBaslat, girisliIstemci, sahteSayfaOcr } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const { belgeAdaylari } = require('../server/faturaKimligi');
const { normalize } = require('../server/faturaOku');
app.locals.faturaSayfaOcr = sahteSayfaOcr();
app.locals.faturaOkuyucu = async () => { throw new Error('Sentetik okuyucu kurulmadı'); };

const VKN = '1234567890';
const baslik = {
  fatura_no: 'IS02026017373767', tedarikci_vkn: VKN, tedarikci_ad: 'Sentetik Depo',
  tarih: '2026-12-05', toplam: 110, para_birimi: 'TRY'
};
function eskiKayit(ek = {}) {
  const b = { ...baslik, fatura_no: 'ISQ2026017373767', tedarikci_vkn: null, ...ek };
  return Number(db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, durum, fatura_no, tedarikci_vkn, tarih, toplam, para_birimi)
    VALUES (1, 'foto', 'okundu', ?, ?, ?, ?, ?)`)
    .run(b.fatura_no, b.tedarikci_vkn, b.tarih, b.toplam, b.para_birimi).lastInsertRowid);
}

test.after(() => fs.rmSync(klasor, { recursive: true, force: true }));

test('tek tarafta eksik VKN, OCR katlanmış e-fatura no, tarih ve tutarla kesin eşleşir', () => {
  for (const [eskiVkn, yeniVkn] of [[null, VKN], [VKN, null], ['', VKN], [VKN, '']]) {
    const id = eskiKayit({ tedarikci_vkn: eskiVkn });
    try {
      assert.deepEqual(belgeAdaylari(1, { ...baslik, tedarikci_vkn: yeniVkn }).kesin
        .map(({ kayit, neden }) => [kayit.id, neden]), [[id, 'belge_bilgileri']]);
    } finally {
      db.prepare('DELETE FROM faturalar WHERE id = ?').run(id);
    }
  }
});

test('eksik VKN ile eşleşme tam e-fatura no, aynı tarih, kuruş tutarı ve para birimi ister', () => {
  const id = eskiKayit();
  try {
    for (const ek of [
      { fatura_no: 'IS02026017373768' }, { tarih: '2026-12-06' }, { tarih: null },
      { toplam: 110.01 }, { toplam: null }, { para_birimi: 'EUR' }, { para_birimi: null }
    ]) {
      assert.equal(belgeAdaylari(1, { ...baslik, ...ek }).kesin.length, 0, JSON.stringify(ek));
    }
    db.prepare('UPDATE faturalar SET fatura_no = ? WHERE id = ?').run('KISA-1', id);
    assert.equal(belgeAdaylari(1, { ...baslik, fatura_no: 'KISA-1' }).kesin.length, 0);
  } finally {
    db.prepare('DELETE FROM faturalar WHERE id = ?').run(id);
  }
});

test('iki dolu ve farklı VKN, aynı OCR numarası, tarih ve tutara rağmen eşleşmez', () => {
  const id = eskiKayit({ tedarikci_vkn: '9876543210' });
  try {
    const adaylar = belgeAdaylari(1, baslik);
    assert.deepEqual(adaylar.kesin, []);
    assert.deepEqual(adaylar.olasi, []);
  } finally {
    db.prepare('DELETE FROM faturalar WHERE id = ?').run(id);
  }
});

for (const [ad, eskiVkn, tekrar] of [['eksik VKN', null, true], ['farklı VKN', '9876543210', false]]) {
  test(`yapay zekâ okumasından sonra mükerrer kontrolü: ${ad}`, async (t) => {
    const id = eskiKayit({ tedarikci_vkn: eskiVkn });
    let okumaSayisi = 0;
    t.mock.method(app.locals, 'faturaOkuyucu', async () => {
      okumaSayisi++;
      return { okuyan: 'sentetik-test', veri: normalize({
        ...baslik, kdv_haric: 100, kdv: 10,
        kalemler: [{ urun_adi: 'Sentetik Ürün', miktar: 1, birim_fiyat: 100, tutar: 100, kdv_orani: 10, kdv_tutari: 10 }]
      }) };
    });
    const s = await sunucuBaslat();
    t.after(async () => {
      await s.kapat();
      db.prepare('DELETE FROM faturalar WHERE id = ?').run(id);
    });
    const e = await girisliIstemci(s.base, 'eczaci');
    const sayfa = 'data:image/jpeg;base64,' + Buffer.from([255, 216, 255, 224, tekrar ? 1 : 2, 255, 217]).toString('base64');
    const r = await e.post('/api/faturalar', { sayfalar: [sayfa], dis_aktarim_onayi: true });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    t.after(() => db.prepare('DELETE FROM faturalar WHERE id = ?').run(r.data.id));
    let f;
    for (let i = 0; i < 200; i++) {
      f = (await e.get(`/api/faturalar/${r.data.id}`)).data;
      if (f.durum !== 'okunuyor') break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(okumaSayisi, 1);
    if (tekrar) {
      assert.equal(f.durum, 'hata');
      assert.equal(f.hata, `Bu belge #${id} numaralı faturayla eşleşiyor.`);
      assert.equal(f.kalemler.length, 0);
    } else {
      assert.ok(['okundu', 'kontrol'].includes(f.durum), JSON.stringify(f));
      assert.equal(f.hata, null);
      assert.equal(f.tedarikci_vkn, VKN);
      assert.equal(f.kalemler.length, 1);
    }
  });
}
