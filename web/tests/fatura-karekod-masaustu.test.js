// Masaüstü "Fotoğraf / PDF yükle" ve "Yerel OCR ile oku" yollarında tarayıcının çözdüğü e-Fatura karekodu.
// Yalnız sentetik karekod metni ve sentetik sayfa; sunucu karekodu her durumda yeniden doğrular.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { sunucuBaslat, girisliIstemci, bilgisizSayfaOcr, okumaBitince } = require('./helpers');
require('../server/app').locals.faturaSayfaOcr = bilgisizSayfaOcr();
const { db } = require('../server/db');

const sayfaYap = (dolgu) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, dolgu), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
const karekod = (alan = {}) => JSON.stringify({
  vkntckn: '1234567890', avkntckn: '9876543210', no: 'QRM2026000000701', tarih: '05.12.2026',
  ettn: 'dddddddd-1111-4222-8333-eeeeeeeeeeee', parabirimi: 'TRY', malhizmettoplam: '500,00',
  'kdvmatrah(10)': '500,00', 'hesaplanankdv(10)': '50,00', vergidahil: '550,00', odenecek: '550,00', ...alan
});

test('masaüstü yükleme: karekod başlık ve toplamları "qr" kaynağıyla doldurur, ETTN mükerreri engeller, geçersiz karekod yok sayılır', async () => {
  const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-karekod-'));
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(klasor, 'olmayan-test-anahtari');
  process.env.ECZAM_FATURA_KLASORU = klasor;
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    // Masaüstü gövdesi: sayfalar + otomatik_stok + qr (yerel OCR metni yok)
    const r = await eczaci.post('/api/faturalar', { sayfalar: [sayfaYap(31)], otomatik_stok: true, qr: karekod() });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.qr, true);
    const d = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
    assert.deepEqual(
      [d.tedarikci_vkn, d.fatura_no, d.tarih, d.ettn, d.para_birimi, d.kdv_haric, d.kdv, d.toplam, d.qr],
      ['1234567890', 'QRM2026000000701', '2026-12-05', 'dddddddd-1111-4222-8333-eeeeeeeeeeee', 'TRY', 500, 50, 550, true]
    );
    assert.equal(d.qr_veri, undefined, 'ham karekod istemciye geri dönmez');
    const k = (await eczaci.get(`/api/faturalar/${r.data.id}/kaynaklar`)).data;
    for (const alan of ['tedarikci_vkn', 'fatura_no', 'tarih', 'ettn', 'toplam']) assert.equal(k.guncel.baslik[alan].yol, 'qr', alan);

    // Aynı ETTN (büyük harf, boşluklu) başka numarayla ikinci kez yüklenemez
    const tekrar = await eczaci.post('/api/faturalar', {
      sayfalar: [sayfaYap(32)], qr: karekod({ no: 'QRM2026000000702', ettn: '  DDDDDDDD-1111-4222-8333-EEEEEEEEEEEE ' })
    });
    assert.equal(tekrar.status, 409, JSON.stringify(tekrar.data));

    // Fatura olmayan karekod (adres) ve bozuk JSON doğrulanmadan kabul edilmez
    for (const [i, qr] of ['https://ornek.test/kampanya', '{"no":', JSON.stringify({ tarih: '2026-12-05' })].entries()) {
      const g = await eczaci.post('/api/faturalar', { sayfalar: [sayfaYap(33 + i)], qr });
      assert.equal(g.status, 201, JSON.stringify(g.data));
      assert.equal(g.data.qr, false, qr);
      const gd = (await eczaci.get(`/api/faturalar/${g.data.id}`)).data;
      assert.equal(gd.fatura_no, null);
      assert.equal(db.prepare('SELECT qr_veri FROM faturalar WHERE id = ?').get(g.data.id).qr_veri, null);
    }
  } finally {
    await s.kapat();
    fs.rmSync(klasor, { recursive: true, force: true });
  }
});

test('yerel OCR ile yeniden okuma: sayfada çözülen karekod OCR\'a üstün gelir, saklanır, ETTN mükerreri ve bozuk girdi reddedilir', async () => {
  const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-karekod-yerel-'));
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(klasor, 'olmayan-test-anahtari');
  process.env.ECZAM_FATURA_KLASORU = klasor;
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const metin = ['--- SAYFA 1 ---', 'DENEME ECZA DEPOSU A.S.', 'VKN: 1111111111', 'Fatura No: OCR2026000000801', 'Fatura Tarihi: 06.12.2026',
      '1 DENEME URUN BIR 20 TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00', 'Ödenecek Tutar: 999,00 TL'].join('\n');
    const yukle = async (dolgu) => {
      const r = await eczaci.post('/api/faturalar', { sayfalar: [sayfaYap(dolgu)] });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      assert.equal(r.data.qr, false);
      await okumaBitince(eczaci, r.data.id);
      return r.data.id;
    };
    const id = await yukle(41);
    assert.equal((await eczaci.post(`/api/faturalar/${id}/yerel-oku`, { metin, qr: { no: 'X' } })).status, 400);

    const qr = karekod({ no: 'QRM2026000000801', ettn: 'ffffffff-1111-4222-8333-aaaaaaaaaaaa' });
    const r = await eczaci.post(`/api/faturalar/${id}/yerel-oku`, { metin, qr });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const d = (await eczaci.get(`/api/faturalar/${id}`)).data;
    assert.deepEqual([d.fatura_no, d.tedarikci_vkn, d.tarih, d.toplam, d.ettn, d.qr], ['QRM2026000000801', '1234567890', '2026-12-05', 550, 'ffffffff-1111-4222-8333-aaaaaaaaaaaa', true]);
    assert.equal(d.kalemler.length, 1, 'kalemler OCR metninden gelir');
    assert.equal(db.prepare('SELECT qr_veri FROM faturalar WHERE id = ?').get(id).qr_veri, qr);
    const k = (await eczaci.get(`/api/faturalar/${id}/kaynaklar`)).data;
    assert.equal(k.guncel.baslik.fatura_no.yol, 'qr');
    assert.equal(k.guncel.baslik.toplam.yol, 'qr');

    // Kayıtlı karekod varken istemcinin gönderdiği başka karekod onu değiştirmez
    const d2 = (await eczaci.get(`/api/faturalar/${id}`)).data;
    const yine = await eczaci.post(`/api/faturalar/${id}/yerel-oku`, { metin, revizyon: d2.revizyon, qr: karekod({ no: 'BASKA2026000000001', ettn: 'bbbbbbbb-1111-4222-8333-aaaaaaaaaaaa' }) });
    assert.equal(yine.status, 200, JSON.stringify(yine.data));
    assert.equal((await eczaci.get(`/api/faturalar/${id}`)).data.fatura_no, 'QRM2026000000801');
    assert.equal(db.prepare('SELECT qr_veri FROM faturalar WHERE id = ?').get(id).qr_veri, qr);

    // Başka faturada aynı ETTN'li karekod mükerrer sayılır; karekod saklanmaz
    const ikinci = await yukle(42);
    const cakisma = await eczaci.post(`/api/faturalar/${ikinci}/yerel-oku`, { metin, qr: karekod({ no: 'QRM2026000000802', ettn: 'FFFFFFFF-1111-4222-8333-AAAAAAAAAAAA' }) });
    assert.equal(cakisma.status, 409, JSON.stringify(cakisma.data));
    assert.equal(db.prepare('SELECT qr_veri FROM faturalar WHERE id = ?').get(ikinci).qr_veri, null);

    // Geçersiz karekod yok sayılır; okuma OCR metniyle sürer
    const ocrIle = await eczaci.post(`/api/faturalar/${ikinci}/yerel-oku`, { metin, qr: 'https://ornek.test/a' });
    assert.equal(ocrIle.status, 200, JSON.stringify(ocrIle.data));
    const d3 = (await eczaci.get(`/api/faturalar/${ikinci}`)).data;
    assert.equal(d3.fatura_no, 'OCR2026000000801');
    assert.equal(d3.qr, false);
  } finally {
    await s.kapat();
    fs.rmSync(klasor, { recursive: true, force: true });
  }
});
