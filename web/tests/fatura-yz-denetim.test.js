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

test('hesabı kuruşu kuruşuna tutan faturada net olmayan tutar, numara ve vergi numarası bekletmez; kanıtsız tarih ve mal fazlası bekletir', () => {
  const b = { tedarikci_ad: 'YENİ DEPO', tedarikci_vkn: DOGRU, fatura_no: 'DNT2026000000009', tarih: '2026-12-01', vade_tarihi: '2027-01-30', kdv_haric: 180, kdv: 18, toplam: 198 };
  const k = [{ miktar: 2, birim_fiyat: 100, iskonto_orani: 10, tutar: 180, kdv_orani: 10 }];
  const hepsi = ['tedarikci_vkn', 'fatura_no', 'vade_tarihi', 'kdv_haric', 'kdv', 'toplam', 'kalemler'];
  assert.deepEqual(YD.netlikUyarilari(b, k, hepsi), []);
  assert.match(YD.netlikNotu(b, k, hepsi), /^Bilgi: fatura numarası, tedarikçi vergi numarası, vade tarihi .*kâğıttan kontrol/);
  assert.equal(YD.netlikNotu(b, k, ['toplam']), null);
  const bekler = (bas, kal, alan) => { assert.match(YD.netlikUyarilari(bas, kal, [alan]).join(), /kâğıtla karşılaştırın/, alan); assert.equal(YD.netlikNotu(bas, kal, [alan]), null); };
  const { yerelGun } = require('../server/zaman');
  const gunlu = (gun) => ({ ...b, tarih: yerelGun(gun), fatura_no: `DNT${yerelGun(gun).slice(0, 4)}000000009` });
  for (const gun of [0, -60]) {
    assert.deepEqual(YD.netlikUyarilari(gunlu(gun), k, ['tarih', 'kdv']), []);
    assert.match(YD.netlikNotu(gunlu(gun), k, ['tarih']), /^Bilgi: fatura tarihi .*kâğıttan kontrol/);
  }
  bekler(gunlu(1), k, 'tarih');
  bekler(gunlu(-61), k, 'tarih');
  bekler({ ...gunlu(-5), fatura_no: 'DNT2019000000009' }, k, 'tarih');
  assert.equal(YD.netlikUyarilari(gunlu(-5), k, ['tarih', 'fatura_no']).length, 1, 'numara da silikse yıla tanıklık edemez');
  bekler({ ...b, toplam: 199 }, k, 'toplam');
  bekler(b, [{ ...k[0], mf: 1 }], 'kalemler');
  bekler(b, [{ ...k[0], miktar: 3 }], 'kalemler');
  bekler({ ...b, tedarikci_vkn: TERS }, k, 'tedarikci_vkn');
  bekler({ ...b, fatura_no: 'DNT2025000000009' }, k, 'fatura_no');
  bekler(b, k, 'tedarikci_ad');
});

test('adı birebir aynı tek kart varsa yanlış okunan vergi numarası karttan alınır', () => {
  const ekle = () => Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('ADAŞ DEPO', ?)").run(DOGRU).lastInsertRowid);
  const idler = [ekle()];
  try {
    const b = { tedarikci_ad: 'Adaş Depo', tedarikci_vkn: '9999999991' };
    assert.equal(YD.vknDenetle(b), null);
    assert.equal(b.tedarikci_vkn, DOGRU);
    idler.push(ekle());
    const iki = { tedarikci_ad: 'Adaş Depo', tedarikci_vkn: '9999999991' };
    assert.match(YD.vknDenetle(iki), /yanlış okundu/);
    assert.equal(iki.tedarikci_vkn, null);
  } finally {
    for (const id of idler) db.prepare('DELETE FROM tedarikciler WHERE id = ?').run(id);
  }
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
  assert.ok(f.uyarilar.includes('Bilgi: vade tarihi fotoğrafta tam net değildi; kâğıttan kontrol edin.'), JSON.stringify(f.uyarilar));
  assert.ok(f.uyarilar.some((u) => /vergi numarası yanlış okundu/.test(u)), JSON.stringify(f.uyarilar));
});
