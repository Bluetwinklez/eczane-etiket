// Yapay zekânın yanlış okuduğu vergi numarası faturaya girmez; net seçilemeyen alanlar kullanıcıya sorulur.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-dnt-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
process.env.ECZAM_FATURA_KUYRUK_DIZINI = path.join(GECICI, 'kuyruk');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(GECICI, 'olmayan-ayar');
delete process.env.OPENAI_API_KEY;

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const { vknGecerli } = require('../server/faturaMetinCoz');
const { SEMA } = require('../server/faturaOku');
const YD = require('../server/faturaYzDenetim');

const DOGRU = '1234567890';
const TERS = '1324567890'; // yan yana iki hane yer değişti
const vknli = (v, qr) => { const b = { tedarikci_vkn: v }; const uyari = YD.vknDenetle(b, qr); return { vkn: b.tedarikci_vkn, uyari }; };

test('sağlaması tutmayan vergi numarası kayıtlı tedarikçiye uyuyorsa düzelir, uymuyorsa boş kalır', () => {
  assert.equal(vknGecerli(DOGRU), true);
  assert.equal(vknGecerli(TERS), false);
  assert.deepEqual(vknli(DOGRU), { vkn: DOGRU, uyari: null });
  const bos = vknli(TERS);
  assert.equal(bos.vkn, null);
  assert.match(bos.uyari, /kâğıttan yazın/);
  assert.equal(vknli(null).uyari, null);
  assert.equal(vknli(TERS, { tedarikci_vkn: TERS }).vkn, TERS, 'karekoddaki numara kesindir');

  const id = db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Denetim Deposu', ?)").run(DOGRU).lastInsertRowid;
  try {
    assert.deepEqual(vknli(TERS), { vkn: DOGRU, uyari: null });
    assert.deepEqual(vknli('1234567891'), { vkn: DOGRU, uyari: null }, 'tek hane yanlış');
    assert.equal(vknli('1324567891').vkn, null, 'üç hanesi farklı numara tahmin edilmez');
    const benzer = vknli('1235467890');
    assert.equal(benzer.vkn, '1235467890', 'sağlaması tutan numara değiştirilmez');
    assert.match(benzer.uyari, /karşılaştırın/);
    db.prepare('UPDATE tedarikciler SET vergi_no = ? WHERE id = ?').run(TERS, id);
    assert.equal(vknli(TERS).vkn, TERS, 'kartta yazan numaraya dokunulmaz');
  } finally {
    db.prepare('DELETE FROM tedarikciler WHERE id = ?').run(id);
  }
});

test('net olmayan dolu alanlar sorulur; fatura tarihi yoksa vade de sorulur', () => {
  const b = { tarih: '2026-12-01', vade_tarihi: '2027-01-30', toplam: 110, fatura_no: null };
  assert.deepEqual(YD.netlikUyarilari(b, [], []), []);
  assert.deepEqual(YD.netlikUyarilari(b, [], ['toplam', 'fatura_no', 'kalemler', 'constructor', 7]), ['Fotoğrafta net değil, kâğıtla karşılaştırın: genel toplam.']);
  assert.deepEqual(YD.netlikUyarilari({ ...b, tarih: null }, [], undefined), ['Fotoğrafta net değil, kâğıtla karşılaştırın: vade tarihi.']);
  assert.deepEqual(YD.netlikUyarilari({ ...b, kdv: 10 }, [{}], ['kalemler', 'kdv', 'tarih']), ['Fotoğrafta net değil, kâğıtla karşılaştırın: fatura tarihi, KDV tutarı, ürün satırları.']);
  assert.deepEqual(SEMA.properties.emin_olunmayan.items.enum, YD.ALANLAR);
});

test('yanlış numara ve net olmayan vade kaydedilen faturada görünür, fatura kontrol bekler', async (t) => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  const yanit = {
    tedarikci_ad: 'DENETİM ECZA DEPOSU', tedarikci_vkn: TERS, fatura_no: 'DNT2026000000001', tarih: '2026-12-01', vade_tarihi: '2027-01-30', vade_gunu: null,
    ettn: '', para_birimi: 'TRY', belge_tipi: 'alis', mal_hizmet_toplam: 100, kdv_haric: 100, iskonto: null, kdv_dilimleri: [], kdv: 10, toplam: 110, notlar: '',
    odeme_sekli: 'vadeli', odeme_dayanak: 'Vade', odendi_notu: false, emin_olunmayan: ['vade_tarihi'],
    kalemler: [{ urun_adi: 'DENEME URUN 20 TABLET', barkod: '', miktar: 1, mf: null, birim: 'KUTU', birim_fiyat: 100, psf: null, iskonto_orani: null, kdv_orani: 10, kdv_tutari: 10, tutar: 100 }]
  };
  app.locals.faturaYzIstemcisi = { beta: { messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(yanit) }], usage: {} }) } } };
  const s = await sunucuBaslat();
  t.after(async () => { delete process.env.ANTHROPIC_API_KEY; delete app.locals.faturaYzIstemcisi; await s.kapat(); });
  const ist = await girisliIstemci(s.base, 'eczaci');
  const sayfa = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 5), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
  const y = await ist.post('/api/faturalar', { sayfalar: [sayfa] });
  assert.equal(y.status, 201, JSON.stringify(y.data));
  let f;
  for (let i = 0; i < 400; i++) {
    f = (await ist.get(`/api/faturalar/${y.data.id}`)).data;
    if (f.durum !== 'okunuyor') break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(f.durum, 'kontrol');
  assert.equal(f.tedarikci_vkn, null);
  assert.equal(f.vade_tarihi, '2027-01-30');
  assert.ok(f.uyarilar.includes('Fotoğrafta net değil, kâğıtla karşılaştırın: vade tarihi.'), JSON.stringify(f.uyarilar));
  assert.ok(f.uyarilar.some((u) => /vergi numarası yanlış okundu/.test(u)), JSON.stringify(f.uyarilar));
});
