const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-stok-'));
const { sunucuBaslat, girisliIstemci, sahteSayfaOcr } = require('./helpers');
const app = require('../server/app');
// Sahte sayfa baytları gerçek OCR'la okunamaz; maskeleme sahte OCR konumlarıyla çalışır
app.locals.faturaSayfaOcr = sahteSayfaOcr('HDF1');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 7)]);
const SAYFA = `data:image/jpeg;base64,${JPEG.toString('base64')}`;
const bekle = async (fn) => {
  for (let i = 0; i < 50; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('zaman asimi');
};

test('taranan fatura stoga alinir, fiyat degisimi onerilir, depo karsilastirmasi yapilir', async () => {
  process.env.ANTHROPIC_API_KEY = 'test';
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const parol = (await e.get('/api/ilaclar')).data.find((i) => i.ad.startsWith('Parol'));
    const eskiStok = parol.stok;
    // Parol katalogda alis 15.5, satis 24.9; bu faturada 10+2 MF, KDV haric 18, %10 KDV -> dahil 19.8, MF dahil maliyet 16.5
    app.locals.faturaOkuyucu = async () => ({
      okuyan: 'test',
      veri: {
        baslik: { tedarikci_ad: 'Hedef Ecza Deposu', tedarikci_vkn: '1111111111', fatura_no: 'HDF1', tarih: '2026-12-01', ettn: null, para_birimi: 'TRY', kdv_haric: 180, iskonto: null, kdv: 18, toplam: 198, notlar: null },
        kalemler: [{ urun_adi: 'PAROL 500MG 20 TB', barkod: parol.barkod, miktar: 10, mf: 2, birim: 'ADET', birim_fiyat: 18, iskonto_orani: null, kdv_orani: 10, kdv_tutari: 18, tutar: 180 }]
      }
    });
    const r = await e.post('/api/faturalar', { sayfalar: [SAYFA], dis_aktarim_onayi: true });
    const f = await bekle(async () => {
      const d = (await e.get(`/api/faturalar/${r.data.id}`)).data;
      return d.durum !== 'okunuyor' && d;
    });
    assert.equal(f.kalemler[0].ilac_id, parol.id);
    assert.equal(f.kalemler[0].birim_maliyet, 16.5);
    assert.ok(f.kalemler[0].alis_degisim > 6, 'alis degisimi hesaplanir');

    // Depo karsilastirmasi: stoga alinmadan da fatura gorunur
    let dk = (await e.get('/api/faturalar/depo-karsilastirma')).data;
    assert.ok(dk.urunler.find((u) => u.ilac_id === parol.id).depolar.some((d) => d.tedarikci === 'Hedef Ecza Deposu' && d.ort_maliyet === 16.5));

    const o = (await e.get(`/api/faturalar/${f.id}/mal-kabul-onizleme`)).data;
    assert.equal(o.fatura_id, f.id);
    assert.equal(o.satirlar[0].ilac_id, parol.id);
    assert.equal(o.satirlar[0].adet, 10);
    assert.equal(o.satirlar[0].mf, 2);
    assert.equal(o.satirlar[0].birim_fiyat_kdv_dahil, 19.8);
    assert.equal(o.fatura.no, 'HDF1');

    const kontrol = (await e.get(`/api/faturalar/${f.id}/kontrol`)).data;
    assert.equal((await e.put(`/api/faturalar/${f.id}`, { onayla: true, kontrol_onay: kontrol.maddeler.filter((m) => m.sorun).map((m) => m.kod) })).status, 200);
    const ted = (await e.post('/api/tedarikciler', { firma_adi: 'Hedef Ecza Deposu' })).data;
    const mk = await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_no: 'HDF1', fatura_tarihi: '2026-12-01', fatura_id: f.id, kalemler: [{ ilac_id: parol.id, adet: 10, mf: 2, alis_fiyati: 19.8 }] });
    assert.equal(mk.status, 201, JSON.stringify(mk.data));
    const oneri = mk.data.fiyat_onerileri[0];
    assert.equal(oneri.ilac_id, parol.id);
    assert.equal(oneri.eski_alis, 15.5);
    assert.equal(oneri.yeni_alis, 16.5);
    assert.ok(oneri.onerilen_satis > 24.9 && oneri.onerilen_satis % 0.5 === 0, 'marj korunur, 0,5e yuvarlanir');
    assert.equal((await e.get(`/api/faturalar/${f.id}`)).data.mal_kabul_id, mk.data.id);
    assert.equal((await e.get('/api/ilaclar')).data.find((i) => i.id === parol.id).stok, eskiStok + 12);

    // Ayni fatura ikinci kez stoga alinamaz
    const tekrar = await e.post('/api/mal-kabul', { fatura_id: f.id, kalemler: [{ ilac_id: parol.id, adet: 1, alis_fiyati: 1 }] });
    assert.equal(tekrar.status, 409);

    const g = await e.post('/api/mal-kabul/satis-fiyatlari', { fiyatlar: [{ ilac_id: parol.id, satis_fiyati: oneri.onerilen_satis }] });
    assert.equal(g.data.guncellenen, 1);
    assert.equal((await e.get(`/api/ilaclar/${parol.id}`)).data.satis_fiyati, oneri.onerilen_satis);
    assert.equal((await e.post('/api/mal-kabul/satis-fiyatlari', { fiyatlar: [{ ilac_id: parol.id, satis_fiyati: -1 }] })).status, 400);

    // Ikinci depodan daha pahali alim -> karsilastirma ve tasarruf
    const ted2 = (await e.post('/api/tedarikciler', { firma_adi: 'Pahalı Depo' })).data;
    await e.post('/api/mal-kabul', { tedarikci_id: ted2.id, fatura_tarihi: '2026-12-02', kalemler: [{ ilac_id: parol.id, adet: 10, alis_fiyati: 20 }] });
    dk = (await e.get('/api/faturalar/depo-karsilastirma?bas=2026-11-01')).data;
    const u = dk.urunler.find((x) => x.ilac_id === parol.id);
    assert.equal(u.depo_sayisi, 2);
    assert.equal(u.en_iyi_depo, 'Hedef Ecza Deposu');
    assert.ok(u.olasi_tasarruf > 0);
    assert.ok(dk.toplam_tasarruf >= u.olasi_tasarruf);
    const x = await fetch(`${s.base}/api/faturalar/depo-karsilastirma/excel`, { headers: { Cookie: e.cerez() } });
    assert.equal(x.status, 200);
    assert.match(x.headers.get('content-type'), /spreadsheetml/);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    await s.kapat();
  }
});

test('XML fatura satırının parti ve SKT bilgisi düzenleme sonrası mal kabule taşınır', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'eczaci');
  const xml = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'));
  const yanit = await fetch(s.base + '/api/faturalar/xml', {
    method: 'POST', headers: { Cookie: e.cerez(), 'Content-Type': 'application/xml' }, body: xml
  });
  assert.equal(yanit.status, 201);
  const { id } = await yanit.json();
  const fatura = (await e.get(`/api/faturalar/${id}`)).data;
  const [parol] = fatura.kalemler;
  assert.deepEqual([parol.parti_no, parol.skt], ['L2610A', '2028-06-30']);
  const ilkOnizleme = await e.get(`/api/faturalar/${id}/mal-kabul-onizleme`);
  assert.equal(ilkOnizleme.status, 200);
  assert.deepEqual([ilkOnizleme.data.satirlar[0].parti_no, ilkOnizleme.data.satirlar[0].skt], ['L2610A', '2028-06-30']);

  assert.equal((await e.put(`/api/faturalar/${id}`, { kalemler: fatura.kalemler.map((kalem) => ({ ...kalem, parti_no: undefined, skt: undefined })) })).status, 200);
  const kontrol = (await e.get(`/api/faturalar/${id}/kontrol`)).data;
  assert.equal((await e.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: kontrol.maddeler.filter((m) => m.sorun).map((m) => m.kod) })).status, 200);
  const { data: onizleme } = await e.get(`/api/faturalar/${id}/mal-kabul-onizleme`);
  const satir = onizleme.satirlar.find((kalem) => kalem.ilac_id === parol.ilac_id);
  assert.deepEqual([satir.parti_no, satir.skt], ['L2610A', '2028-06-30']);
  const depo = (await e.post('/api/tedarikciler', { firma_adi: 'Parti Deposu' })).data;
  const malKabul = await e.post('/api/mal-kabul', { fatura_id: id, tedarikci_id: depo.id, kalemler: [{
    ilac_id: satir.ilac_id, adet: satir.adet, mf: satir.mf, alis_fiyati: satir.birim_fiyat_kdv_dahil,
    parti_no: satir.parti_no, skt: satir.skt
  }] });
  assert.equal(malKabul.status, 201, JSON.stringify(malKabul.data));
  const { db } = require('../server/db');
  const stok = db.prepare('SELECT parti_no, skt FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?').get(malKabul.data.id);
  assert.deepEqual([stok.parti_no, stok.skt], ['L2610A', '2028-06-30']);
  const parti = db.prepare('SELECT miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1 AND parti_no = ? AND skt = ?').get(satir.ilac_id, 'L2610A', '2028-06-30');
  assert.equal(parti.miktar, satir.adet + satir.mf);
});
