const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { kartlariKur } = require('../public/js/views/faturaPanel');
const { netAlisNoktalari, alisFiyatNoktalari, donemler, grafikNoktalari, GECMIS_ETIKETI, BOS } =
  require('../public/js/views/faturaAnalizleri');

test('aynı dönem ve depo filtresindeki kart ve grafik 17.850 TL ve aynı belge kapsamını açar', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const istemci = await girisliIstemci(sunucu.base, 'eczaci');
  const filtre = { bas: '2026-03-01', bit: '2026-03-31', tedarikci: 'Deneme Depo 25' };
  const ekle = db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, durum, belge_tipi, belge_turu, tedarikci_ad, fatura_no, tarih, kdv_haric, kdv, toplam, para_birimi)
    VALUES (1, 'elle', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const fatura = (no, tip, matrah, kdv, toplam, secenek = {}) => ekle.run(secenek.durum || 'onaylandi', tip, tip,
    secenek.depo || filtre.tedarikci, 'Deneme ' + no, secenek.tarih || '2026-03-12', matrah, kdv, toplam, secenek.para || 'TRY');
  fatura(1, 'alis', 11000, 1100, 12100);
  fatura(2, 'alis', 5000, 1000, 6000);
  fatura(3, 'iade', 300, 60, 360);
  fatura(4, 'fiyat_farki', 100, 10, 110);
  fatura(5, 'alis', 900, 0, 900, { durum: 'okundu' });
  fatura(6, 'alis', 800, 0, 800, { depo: 'Deneme Başka Depo' });
  fatura(7, 'alis', 700, 0, 700, { tarih: '2026-02-28' });
  fatura(8, 'alis', 50, 0, 50, { para: 'EUR' });

  const r = await istemci.get('/api/faturalar/ozet?' + new URLSearchParams(filtre));
  assert.equal(r.status, 200);
  const kart = kartlariKur({ ayOzet: r.data, bugun: filtre.bit, admin: false }).oncelikli.find((k) => k.kod === 'bu_ay_net_alis');
  const noktalar = netAlisNoktalari(r.data, filtre);
  const tl = noktalar.find((n) => n.kod === 'TRY');
  assert.equal(kart.hamDeger, 17850);
  assert.equal(tl.deger, kart.hamDeger);
  assert.equal(tl.kdv, 2050);
  assert.equal(tl.adet, 4);
  assert.deepEqual(tl.filtre, filtre);
  assert.equal(noktalar.find((n) => n.kod === 'EUR').deger, 50);
});

test('geçmiş fiyat noktasının tarihi, depo ve fatura kimliği korunur ve etiket geçmiş alış der', () => {
  const baglanti = { fatura_id: 25, kalem_id: 1 };
  const grup = { noktalar: [
    { tarih: '2026-02-28', depo: 'Deneme Depo 1', birim_maliyet: 85 },
    { tarih: '2026-03-12', depo: 'Deneme Depo 1', birim_maliyet: 104, baglanti },
    { tarih: '2026-03-12', depo: 'Deneme Depo 2', birim_maliyet: 102 }
  ] };
  assert.deepEqual(alisFiyatNoktalari(grup, { bas: '2026-03-01', bit: '2026-03-31', depo: 'Deneme Depo 1' }), [
    { ...grup.noktalar[1], etiket: '12.03.2026 · Deneme Depo 1', deger: 104 }
  ]);
  assert.match(GECMIS_ETIKETI, /geçmiş alış maliyeti/);
  assert.doesNotMatch(GECMIS_ETIKETI, /güncel|teklif/);
});

test('boş ve eksik veriler grafik noktası üretmez, doğrulanmış sıfır korunur', () => {
  assert.deepEqual(netAlisNoktalari({ kesinlesmis_alis: { para_birimleri: [] } }, {}), []);
  assert.deepEqual(grafikNoktalari([{ deger: null }, { deger: undefined }, { deger: 0 }, { deger: -250 }]),
    [{ deger: 0 }, { deger: -250 }]);
  assert.match(BOS, /yeterli veri yok/);
});

test('grafikteki ay dilimleri istenen tarihler içinde kalır ve artık gün kaybolmaz', () => {
  assert.deepEqual(donemler('2024-02-28', '2024-03-03', false), [
    { bas: '2024-02-28', bit: '2024-02-29' },
    { bas: '2024-03-01', bit: '2024-03-03' }
  ]);
  assert.deepEqual(donemler('2024-02-29', '2024-03-01', true), [
    { bas: '2024-02-29', bit: '2024-02-29' },
    { bas: '2024-03-01', bit: '2024-03-01' }
  ]);
});
