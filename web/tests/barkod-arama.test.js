// Barkodsuz fatura satırı için barkod arama: barkodu model değil kanıt belirler. Ağa çıkılmaz; adlar ve barkodlar uydurmadır.
const test = require('node:test');
const assert = require('node:assert');

process.env.ECZANEM_DB_PATH = ':memory:';
process.env.ANTHROPIC_API_KEY = ['deneme', 'deneme'].join('-');
const { barkodAra } = require('../server/barkodArama');
const { ean13KontrolHanesi, gtinGecerli } = require('../public/js/barkod');

const ean = (n) => { const g = `869${String(n).padStart(9, '0')}`; return g + ean13KontrolHanesi(g); };
const [A, B, C] = [ean(1), ean(2), ean(3)];
const AD = 'DENEMEKS 500 MG 20 TABLET';
const SAYFA = 'https://ornek.test/denemeks';
const usage = (arama) => ({ input_tokens: 100, output_tokens: 10, ...(arama ? { server_tool_use: { web_search_requests: arama, web_fetch_requests: 0 } } : {}) });
const yanit = (content, ek = {}) => ({ model: 'sentetik', stop_reason: 'end_turn', content, usage: usage(), ...ek });
const secim = (...s) => yanit([{ type: 'text', text: JSON.stringify({ secimler: s.map(([urun, barkod]) => ({ urun, barkod })) }) }]);
const metin = (text, citations) => ({ type: 'text', text, ...(citations ? { citations } : {}) });
const aramaSonucu = (title = 'Denemeks 500 mg 20 Tablet', url = SAYFA) => [
  { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: `${AD} barkod` } },
  { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url, title, encrypted_content: 'c2lmcmVsaQ==', page_age: null }] }
];
const sayfa = (data, title = null, url = SAYFA) => [
  { type: 'server_tool_use', id: 'srvtoolu_2', name: 'web_fetch', input: { url } },
  { type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu_2', content: { type: 'web_fetch_result', url, retrieved_at: null, content: { type: 'document', title, citations: null, source: { type: 'text', media_type: 'text/plain', data } } } }
];
const alinti = (cited_text, title = 'Denemeks 500 mg 20 Tablet') => [{ type: 'web_search_result_location', url: SAYFA, title, encrypted_index: 'x', cited_text }];
const web = (...parcalar) => yanit(parcalar.flat(), { usage: usage(1) });

// liste / web: isteğe yanıt veren işlevler ya da sabit yanıt
function sahte({ liste, web: w }) {
  const istekler = [];
  const create = async (istek, secenek) => {
    istekler.push({ ...istek, secenek });
    const y = istek.tools ? w : liste;
    if (y === undefined) throw new Error('beklenmeyen çağrı');
    return typeof y === 'function' ? y(istek, secenek) : y;
  };
  return { istekler, client: { beta: { messages: { create } } } };
}
const YOK = web(aramaSonucu(), metin('BARKOD: YOK'));
const urun = (ek = {}) => ({ anahtar: 'k1', ad: AD, adaylar: [], ...ek });
const webAra = async (w, ad = AD) => (await barkodAra({ urunler: [urun({ ad })], client: sahte({ web: w }).client })).sonuclar.get('k1');

test('listeden seçim: barkod adaylarda varsa kabul edilir, internete çıkılmaz', async () => {
  const s = sahte({ liste: secim(['U1', A]) });
  const r = await barkodAra({ urunler: [urun({ adaylar: [{ barkod: A, ad: 'DENEMEKS 500 MG FİLM TABLET (20 TABLET)' }, { barkod: B, ad: 'DENEMEKS 1000 MG 20 TABLET' }] })], client: s.client });
  assert.deepStrictEqual(r.sonuclar.get('k1'), { barkod: A, ad: 'DENEMEKS 500 MG FİLM TABLET (20 TABLET)', kaynak: 'liste', kaynak_url: null });
  assert.strictEqual(s.istekler.length, 1);
  assert.strictEqual(s.istekler[0].tools, undefined);
  assert.strictEqual(r.kullanimlar.length, 1);
  assert.strictEqual(r.kullanimlar[0].giris, 100);
});

test('listede olmayan, dozu çelişen ya da başka ürünün adayı olan seçim kabul edilmez', async () => {
  const urunler = [
    urun({ adaylar: [{ barkod: A, ad: 'DENEMEKS 500 MG 20 TABLET' }] }),
    urun({ anahtar: 'k2', adaylar: [{ barkod: B, ad: 'DENEMEKS 1000 MG 20 TABLET' }] }),
    urun({ anahtar: 'k3', adaylar: [{ barkod: B, ad: 'DENEMEKS 1000 MG 20 TABLET' }] })
  ];
  const r = await barkodAra({ urunler, client: sahte({ liste: secim(['U1', C], ['U2', B], ['U3', A], ['U9', A]), web: YOK }).client });
  assert.deepStrictEqual([...r.sonuclar.values()], [null, null, null]);
  assert.strictEqual(r.kullanimlar.length, 4);
  assert.deepStrictEqual(r.tamamlanmayan, []);
});

test('internet: açılan ürün sayfasındaki barkod kabul edilir, arama sayısı kullanımda yazar', async () => {
  const s = sahte({ web: web(aramaSonucu(), sayfa(`Denemeks\nBarkod: ${A}\nFiyat 45,00 TL`, 'Denemeks 500 mg 20 Tablet | Örnek'), metin(`BARKOD: ${A}`)) });
  const r = await barkodAra({ urunler: [urun()], client: s.client });
  assert.deepStrictEqual(r.sonuclar.get('k1'), { barkod: A, ad: 'Denemeks 500 mg 20 Tablet | Örnek', kaynak: 'internet', kaynak_url: SAYFA });
  assert.strictEqual(r.kullanimlar[0].web_arama, 1);
  const [istek] = s.istekler;
  assert.strictEqual(istek.output_config.format, undefined, 'alıntı yapılandırılmış çıktıyla gelmez');
  assert.ok(istek.tools.every((t) => t.max_uses <= 2 && t.allowed_callers[0] === 'direct'));
  assert.ok(istek.secenek.signal instanceof AbortSignal);
});

test('internet: alıntıdaki barkod ad ya da "barkod" etiketi ve başlıkla kanıtlanır', async () => {
  assert.strictEqual((await webAra(web(aramaSonucu(), metin('Barkodu bulundu. ', alinti(`Denemeks 500 mg 20 Tablet ${A}`, 'Liste')), metin(`\nBARKOD: ${A}`)))).barkod, A);
  assert.strictEqual((await webAra(web(aramaSonucu(), metin(`BARKOD: ${A}`, alinti(`Barkod No: ${A} Stokta var`))))).barkod, A);
  assert.strictEqual(await webAra(web(aramaSonucu(), metin(`BARKOD: ${A}`, alinti(`Benzer ürünler ${A}`)))), null, 'etiketsiz numara');
});

test('internet: yalnız modelin metninde ya da aramasında geçen barkod kabul edilmez', async () => {
  const sorgu = [{ type: 'server_tool_use', id: 's', name: 'web_search', input: { query: A } }];
  assert.strictEqual(await webAra(web(sorgu, aramaSonucu(), sayfa('Barkod bilgisi yok', 'Denemeks 500 mg 20 Tablet'), metin(`Denemeks 500 mg 20 Tablet barkod: ${A}\nBARKOD: ${A}`, alinti('Denemeks 500 mg 20 Tablet')))), null);
});

test('internet: kontrol hanesi bozuk, mağaza içi ve koli barkodu kabul edilmez', async () => {
  const bozuk = A.slice(0, 12) + ((Number(A[12]) + 1) % 10);
  const ic = '200000000001' + ean13KontrolHanesi('200000000001');
  const koli = Array.from({ length: 10 }, (_, i) => `1${A.slice(0, 12)}${i}`).find(gtinGecerli);
  for (const b of [bozuk, ic, koli]) {
    assert.strictEqual(await webAra(web(sayfa(`Denemeks 500 mg 20 Tablet ${b}`, 'Denemeks 500 mg 20 Tablet'), metin(`BARKOD: ${b}`))), null, b);
  }
});

test('internet: sayfadaki ad çelişiyorsa, eksikse ya da barkod başka ürünün satırındaysa kabul edilmez', async () => {
  for (const baslik of ['Denemeks 1000 mg 20 Tablet', 'Denemeks 500 mg 30 Tablet', 'Denemeks 500 mg 20 Kapsül', 'Başkaks 500 mg 20 Tablet', 'Denemeks Plus 500 mg 20 Tablet', 'Denemeks']) {
    assert.strictEqual(await webAra(web(sayfa(`Barkod: ${A}`, baslik), metin(`BARKOD: ${A}`))), null, baslik);
  }
  const liste = `| Denemeks 500 mg 20 Tablet | ${A} |\n| Denemeks 1000 mg 20 Tablet | ${B} |`;
  assert.strictEqual((await webAra(web(sayfa(liste, 'Denemeks 500 mg 20 Tablet'), metin(`BARKOD: ${A}`)))).ad, 'Denemeks 500 mg 20 Tablet');
  assert.strictEqual(await webAra(web(sayfa(liste, 'Denemeks 500 mg 20 Tablet'), metin(`BARKOD: ${B}`))), null);
  assert.strictEqual(await webAra(web(sayfa(liste), metin(`BARKOD: ${A}\nBARKOD: ${B}`))), null, 'iki ayrı iddia');
});

test('arama aracı hatası ve bozuk içerik çökertmez', async () => {
  const hata = { type: 'web_search_tool_result', tool_use_id: 's', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } };
  const hata2 = { type: 'web_fetch_tool_result', tool_use_id: 's', content: { type: 'web_fetch_tool_result_error', error_code: 'url_not_accessible' } };
  assert.strictEqual(await webAra(web([hata, hata2, null], metin(`BARKOD: ${A}`))), null);
});

test('pause_turn: yanıt değişmeden geri gönderilir, kanıt bütün parçalardan toplanır, devam sınırlıdır', async () => {
  const ilk = web(aramaSonucu(), sayfa(`Barkod: ${A}`));
  ilk.stop_reason = 'pause_turn';
  let n = 0;
  const s = sahte({ web: () => (n++ ? web(metin(`BARKOD: ${A}`)) : ilk) });
  const r = await barkodAra({ urunler: [urun()], client: s.client });
  assert.strictEqual(r.sonuclar.get('k1').barkod, A);
  assert.strictEqual(r.kullanimlar.length, 2);
  assert.deepStrictEqual(s.istekler[1].messages.slice(1), [{ role: 'assistant', content: ilk.content }]);

  const sonsuz = sahte({ web: ilk });
  const r2 = await barkodAra({ urunler: [urun()], client: sonsuz.client });
  assert.strictEqual(sonsuz.istekler.length, 4);
  assert.deepStrictEqual(r2.tamamlanmayan, ['k1']);
});

test('ret, yarım ve bozuk yanıt: hiçbir çağrı başarılı değilse kullanım bilgisiyle hata', async () => {
  for (const stop_reason of ['refusal', 'max_tokens']) {
    await assert.rejects(barkodAra({ urunler: [urun()], client: sahte({ web: yanit([], { stop_reason }) }).client }), (e) => {
      assert.strictEqual(e.kullanici, true);
      assert.strictEqual(e.yzKullanimi.giris, 100);
      assert.strictEqual(e.yzKullanimlari.length, 1);
      return true;
    });
  }
  // Liste yanıtı bozuksa internet araması yine yapılır
  const r = await barkodAra({
    urunler: [urun({ adaylar: [{ barkod: B, ad: AD }] })],
    client: sahte({ liste: yanit([metin('{"secimler": [')]), web: web(sayfa(`${AD} ${A}`), metin(`BARKOD: ${A}`)) }).client
  });
  assert.strictEqual(r.sonuclar.get('k1').barkod, A);
  assert.deepStrictEqual(r.tamamlanmayan, []);
});

test('bir ürünün hatası bulunmuş barkodu düşürmez; kalıcı hatada istek yinelenmez', async () => {
  const urunler = Array.from({ length: 12 }, (_, i) => urun({ anahtar: i, adaylar: i ? [] : [{ barkod: A, ad: AD }] }));
  const s = sahte({ liste: secim(['U1', A]), web: () => { throw Object.assign(new Error('web search is not enabled'), { status: 400 }); } });
  const r = await barkodAra({ urunler, client: s.client });
  assert.strictEqual(r.sonuclar.get(0).barkod, A);
  assert.strictEqual(r.tamamlanmayan.length, 11);
  assert.strictEqual(r.hata.status, 400);
  assert.ok(s.istekler.length <= 6);
});

test('zaman aşımı: sinyali dinlemeyen istemci beklenmez; bulunan korunur, çağıran durdurabilir', async () => {
  const asili = () => new Promise(() => {});
  await assert.rejects(barkodAra({ urunler: [urun()], client: sahte({ web: asili }).client, sureMs: 30 }), (e) => e.kod === 'zaman_asimi' && !!e.yzKullanimi);
  const r = await barkodAra({
    urunler: [urun({ adaylar: [{ barkod: A, ad: AD }] }), urun({ anahtar: 'k2' })],
    client: sahte({ liste: secim(['U1', A]), web: asili }).client, sureMs: 50
  });
  assert.strictEqual(r.sonuclar.get('k1').barkod, A);
  assert.deepStrictEqual(r.tamamlanmayan, ['k2']);
  const d = new AbortController();
  setTimeout(() => d.abort(), 20);
  await assert.rejects(barkodAra({ urunler: [urun()], client: sahte({ web: asili }).client, signal: d.signal }), (e) => e.kod === 'iptal' && !!e.yzKullanimi);
});

test('dışarı yalnız ürün adı gider: kimlik/telefon içeren ad hiç, fazlalık ve çağıranın anahtarı gönderilmez', async () => {
  const s = sahte({ web: YOK, liste: secim() });
  const urunler = [
    ['DENEMEKS 12345678901', 'a'], ['DENEMEKS 1234567890', 'b'], ['DENEMEKS 0532 000 00 00', 'c'], ['SENTETİK ECZANESİ KREM', 'd'],
    [`${AD} Fatura No: GIZ2026`, 'e'], [`${AD}\nGIZLI DEPO`, 'f'], [`${AD} 45,50 TL`, 'g'], ['UZUNAD '.repeat(40), 'h']
  ].map(([ad, anahtar]) => ({ anahtar: `GIZLI-${anahtar}`, ad, adaylar: [] }));
  urunler[4].adaylar = [{ barkod: A, ad: AD }, { barkod: B, ad: 'KISI 12345678901' }];
  const r = await barkodAra({ urunler, client: s.client });
  assert.strictEqual(r.sonuclar.size, 8);
  const giden = JSON.stringify(s.istekler.map((i) => i.messages));
  assert.doesNotMatch(giden, /GIZ|12345678901|1234567890|0532|ECZANES|45,50/);
  const adlar = s.istekler.filter((i) => i.tools).map((i) => JSON.parse(i.messages[0].content).urun_adi);
  assert.deepStrictEqual(adlar.slice(0, 3), [AD, AD, AD]);
  assert.strictEqual(adlar.length, 4);
  assert.ok(adlar[3].length <= 120);
  const bos = await barkodAra({ urunler: urunler.slice(0, 2), client: null });
  assert.deepStrictEqual(bos.kullanimlar, []);
});

test('15 üründen fazlası parçalara bölünür', async () => {
  const urunler = Array.from({ length: 32 }, (_, i) => urun({ anahtar: i, adaylar: [{ barkod: ean(100 + i), ad: AD }] }));
  const s = sahte({ liste: (istek) => secim(...JSON.parse(istek.messages[0].content).map((u) => [u.urun, u.adaylar[0].barkod])) });
  const r = await barkodAra({ urunler, client: s.client });
  assert.deepStrictEqual(s.istekler.map((i) => JSON.parse(i.messages[0].content).length), [15, 15, 2]);
  assert.ok(urunler.every((u) => r.sonuclar.get(u.anahtar).barkod === u.adaylar[0].barkod));
  assert.strictEqual(r.kullanimlar.length, 3);
});

test('openai: yalnız listeden seçim yapılır, internet araması atlanır', async () => {
  const eski = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  process.env.OPENAI_API_KEY = 'sk-sentetik-anahtar-deneme-000000';
  try {
    let n = 0;
    const create = async () => { n++; return { model: 'sentetik', usage: { prompt_tokens: 5, completion_tokens: 1 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ secimler: [{ urun: 'U1', barkod: A }] }) } }] }; };
    const r = await barkodAra({ urunler: [urun({ adaylar: [{ barkod: A, ad: AD }] }), urun({ anahtar: 'k2' })], client: { chat: { completions: { create } } } });
    assert.strictEqual(r.sonuclar.get('k1').kaynak, 'liste');
    assert.strictEqual(r.sonuclar.get('k2'), null);
    assert.strictEqual(n, 1);
    assert.strictEqual(r.kullanimlar[0].saglayici, 'openai');
  } finally {
    delete process.env.OPENAI_API_KEY;
    process.env.ANTHROPIC_API_KEY = eski;
  }
});

test('listede birden çok ürün uyuyorsa internet aranmaz: hangi kutunun geldiği addan bilinemez', async () => {
  let arama = 0;
  const client = { beta: { messages: { create: async (istek) => {
    if (istek.tools) arama++;
    return { model: 'sentetik', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify({ secimler: [{ urun: 'U1', barkod: null }] }) }] };
  } } } };
  const r = await barkodAra({ urunler: [urun({ ad: 'DENEMEKS 500 MG', adaylar: [{ barkod: A, ad: 'DENEMEKS 500 MG 10 TABLET' }, { barkod: B, ad: 'DENEMEKS 500 MG 14 TABLET' }] })], client });
  assert.deepStrictEqual([r.sonuclar.get('k1'), arama], [null, 0]);
});
