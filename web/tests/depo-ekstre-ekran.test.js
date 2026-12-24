const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const kaynak = readFileSync(require.resolve('../public/js/views/faturalar.js'), 'utf8');
const tarih = '2026-01-12';
const ekstre = { tarih, belge_no: 'DENEME-1', borc: 120, alacak: 0, kaynak: { satir_no: 2 } };
const fatura = { tarih, id: 17, fatura_no: 'DENEME-1', toplam: 110, belge_turu: 'alis' };
const hareket = { tarih, id: 18, fatura_no: 'DENEME-2', toplam: 110, belge_turu: 'odeme' };
const odeme = { tarih, belge_no: 'DENEME-2', borc: 0, alacak: 120 };
const temizMesaj = 'Ekstre ile faturalar birbirini tutuyor.';

async function ekstreSonucunuCiz(alanlar) {
  const Views = {};
  const sonuc = { querySelectorAll: () => [], addEventListener() {} };
  let gonder;
  const alan = {
    '#ek-sonuc': sonuc,
    '#ek-form': { addEventListener: (_olay, dinleyici) => { gonder = dinleyici; } },
    '#ek-dosya': { files: [{ name: 'deneme.csv', size: 1, arrayBuffer: async () => Uint8Array.of(65).buffer }] },
    '#ek-ted': { value: 'Deneme Depo' },
    '#ek-takip-liste': { isConnected: true },
    '#ek-takip-suzgec': { addEventListener() {} }
  };
  const govde = { isConnected: true, querySelector: (secici) => alan[secici], addEventListener() {} };
  runInNewContext(kaynak, {
    Views, TextDecoder, SayfaIsleri: {},
    UI: { esc: (deger) => String(deger).replaceAll('<', '&lt;').replaceAll('>', '&gt;'), tarih: String, tl: (deger) => `${deger} TL`, kilitli: (f) => f },
    Api: {
      get: async (url) => url === '/api/faturalar/ekstre-uyusmazliklari'
        ? { kayitlar: [] }
        : { tedarikciler: [{ ad: 'Deneme Depo', adet: 1 }] },
      post: async (url) => {
        assert.equal(url, '/api/faturalar/ekstre-karsilastir');
        return {
          donem: { bas: tarih, bit: tarih }, satir: 1, eslesen: [], farkli: [], sadece_ekstrede: [], sadece_bizde: [],
          hareket_farki: [], eksik_odeme: [], eksik_iade: [], mukerrer: [], mukerrer_bizde: [], belirsiz: [],
          odeme: { adet: 0, toplam: 0 }, ...alanlar
        };
      }
    }
  });
  Views.faturalar.sekme = 'ekstre';
  await Views.faturalar.render({ querySelectorAll: () => [], querySelector: () => govde });
  await gonder({ preventDefault() {} });
  return sonuc.innerHTML;
}

test('ekstre ekranı uyuşmazlık yoksa temiz sonucu gösterir', async () => {
  assert.ok((await ekstreSonucunuCiz({})).includes(temizMesaj));
});

const senaryolar = [
  ['ekstredeki mükerrer satırları', 'mukerrer', [{ satirlar: [ekstre, { ...ekstre, kaynak: { satir_no: 3 } }] }], /Ekstrede mükerrer kayıt.*DENEME-1.*>2<.*DENEME-1.*>3</s],
  ['sistemdeki mükerrer faturaları', 'mukerrer_bizde', [{ faturalar: [fatura, { ...fatura, id: 19 }] }], /Sistemde mükerrer fatura.*DENEME-1.*#17.*DENEME-1.*#19/s],
  ['onay bekleyen adayı', 'belirsiz', [{ ekstre: { ...ekstre, belge_no: '<DENEME>' }, adaylar: [fatura], neden: 'onay_bekliyor' }], /Belirsiz eşleşme.*&lt;DENEME&gt;.*DENEME-1.*#17.*Onay bekliyor/s],
  ['adayı bulunamayan belirsiz satırı', 'belirsiz', [{ ekstre, adaylar: [] }], /Belirsiz eşleşme.*DENEME-1.*Aday bulunamadı/s],
  ['cari hareket farkını', 'hareket_farki', [{ ekstre: odeme, hareket, ekstre_tutari: -120, sistem_tutari: -110, fark: 10 }], /Cari hareket tutarı farklı.*DENEME-2.*-120 TL.*-110 TL.*10 TL/s],
  ['sistemde bulunmayan ödemeyi', 'eksik_odeme', [{ eksik_taraf: 'sistem', ekstre: odeme }], /Eşleşmeyen ödeme.*DENEME-2.*Sistemde yok/s],
  ['ekstrede bulunmayan iadeyi', 'eksik_iade', [{ eksik_taraf: 'ekstre', fatura: { ...fatura, belge_turu: 'iade' } }], /Eşleşmeyen iade.*DENEME-1.*Ekstrede yok/s]
];

for (const [baslik, alan, satirlar, detay] of senaryolar) {
  test(`ekstre ekranı ${baslik} gösterir`, async () => {
    const html = await ekstreSonucunuCiz({ [alan]: satirlar });
    assert.ok(!html.includes(temizMesaj), 'Uyuşmazlık varken temiz sonuç gösterildi');
    assert.match(html, detay);
  });
}
