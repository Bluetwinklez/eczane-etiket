const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db } = require('../server/db');
const OG = require('../server/faturaOgrenme');
const YK = require('../server/faturaYzKullanimi');
const { yapayZekaIleOku } = require('../server/faturaOku');
const VKN = '1234567890';
const fatura = (sube = 1) => Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, fatura_no) VALUES (?, 'elle', 'SENTETIK')").run(sube).lastInsertRowid);
const kural = () => db.prepare('SELECT * FROM fatura_ogrenme_kurallari WHERE sube_id = 1 AND vkn = ?').get(VKN);
function ogren(id, sube = 1) {
  const yerel = { vkn: VKN, sonuc: { baslik: { tedarikci_vkn: VKN }, kalemler: [{ urun_adi: 'DENEME 20NG', miktar: 1 }] } };
  const yz = structuredClone(yerel.sonuc);
  yz.kalemler[0].urun_adi = 'DENEME 20MG';
  return OG.yzIleKarsilastir(sube, yerel, yz, null, id);
}
test('kaynak faturalar tekilleşir, öğrenilme tarihi saklanır, eski kayıtta tarih uydurulmaz', () => {
  const a = fatura(), b = fatura();
  ogren(a); ogren(a); ogren(b);
  assert.equal(OG.depoGetir(1, VKN).durum, 'ogrenildi');
  assert.match(OG.depoGetir(1, VKN).ogrenilme_tarihi, /^\d{4}-/);
  assert.deepEqual(OG.gecmis(1, VKN)[0].faturalar.map((f) => f.id), [a, b]);
  db.prepare("INSERT OR IGNORE INTO fatura_ogrenme_depolari (sube_id, vkn, durum) VALUES (1, '9876543210', 'ogrenildi')").run();
  assert.equal(OG.depoGetir(1, '9876543210').ogrenilme_tarihi, null);
});
test('tek kural kapatılır, yeniden öğrenmede kapalı kalır ve diğer şube etkilenmez', () => {
  const id = kural().id;
  assert.equal(OG.kuralKapat(2, VKN, id), false);
  assert.equal(OG.kuralKapat(1, VKN, id), true);
  assert.equal(OG.depoGetir(1, VKN).durum, 'ogreniyor');
  ogren(fatura());
  const sonuc = { baslik: { tedarikci_vkn: VKN }, kalemler: [{ urun_adi: 'DENEME 20NG' }] };
  assert.equal(OG.kurallariUygula(1, sonuc), 0);
  assert.equal(sonuc.kalemler[0].urun_adi, 'DENEME 20NG');
  assert.equal(kural().kapali, 1);
});
test('sıfırlama tüm durumu saklar, başarısız sıfırlama yedeği ezmez, geri alma bir kez yapılır', () => {
  const onceki = { ...OG.depoGetir(1, VKN) };
  const kaynaklar = kural().faturalar;
  assert.equal(OG.sifirla(1, VKN), true);
  assert.equal(OG.sifirla(1, VKN), false);
  assert.equal(OG.depoGetir(1, VKN), null);
  ogren(fatura()); // Sıfırlamadan sonraki öğrenmenin yerini eski durum alır.
  assert.equal(OG.geriAl(2), false);
  assert.equal(OG.geriAl(1), true);
  assert.deepEqual({ ...OG.depoGetir(1, VKN) }, onceki);
  assert.equal(kural().kapali, 1);
  assert.equal(kural().faturalar, kaynaklar);
  assert.equal(OG.geriAl(1), false);
});
test('kaynak bağlantısında başka şubenin faturası gösterilmez', () => {
  db.prepare("INSERT OR IGNORE INTO subeler (id, ad) VALUES (2, 'Sentetik şube')").run();
  const diger = fatura(2);
  ogren(diger);
  assert.ok(!OG.gecmis(1, VKN)[0].faturalar.some((f) => f.id === diger));
  assert.deepEqual(OG.gecmis(2, VKN), []);
});
test('iki sağlayıcının gerçek yanıt alanları ve önbellek tokenları ayrılır; eksikler null kalır', () => {
  assert.deepEqual(YK.saglayiciKullanimi({ model: 'sentetik-model', usage: { prompt_tokens: 20, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 5 } } }, 'openai'),
    { saglayici: 'openai', model: 'sentetik-model', giris: 15, cikis: 4, onbellek_okuma: 5, onbellek_yazma: null });
  const a = YK.saglayiciKullanimi({ model: 'sentetik-model', usage: { input_tokens: 3, output_tokens: 7, cache_read_input_tokens: 2, cache_creation_input_tokens: 8 } }, 'anthropic');
  assert.deepEqual([a.giris, a.cikis, a.onbellek_okuma, a.onbellek_yazma], [3, 7, 2, 8]);
  assert.equal(YK.saglayiciKullanimi({}, 'anthropic').giris, null);
});
test('yanıt bozuk, reddedilmiş veya kesilmiş olsa da sağlayıcı kullanımı hatada korunur', async () => {
  const gorseller = [{ maskeli: true, veri: Buffer.from('sentetik'), tur: 'image/png' }];
  for (const stop_reason of ['end_turn', 'refusal', 'max_tokens']) {
    await assert.rejects(yapayZekaIleOku({ gorseller, client: { beta: { messages: { create: async () => ({ model: 'sentetik-model', usage: { input_tokens: 17, output_tokens: 9 }, stop_reason, content: [{ type: 'text', text: 'bozuk JSON' }] }) } } } }), (e) => {
      assert.equal(e.yzKullanimi.giris, 17);
      assert.equal(e.yzKullanimi.cikis, 9);
      assert.equal(e.yzKullanimi.model, 'sentetik-model');
      return true;
    });
  }
  const cevap = await yapayZekaIleOku({ gorseller, client: { beta: { messages: { create: async () => ({ model: 'sentetik-model', usage: { input_tokens: 7, output_tokens: 2 }, content: [{ type: 'text', text: '{}' }] }) } } } });
  assert.equal(cevap.kullanim.giris, 7);
});
test('OpenAI yanıtında başarı, ret ve uzunluk hatası model ve kullanımı korur', async (t) => {
  const onceki = { anthropic: process.env.ANTHROPIC_API_KEY, openai: process.env.OPENAI_API_KEY };
  delete process.env.ANTHROPIC_API_KEY;
  process.env.OPENAI_API_KEY = 'sentetik-istemci';
  t.after(() => {
    for (const [ad, deger] of [['ANTHROPIC_API_KEY', onceki.anthropic], ['OPENAI_API_KEY', onceki.openai]]) {
      if (deger === undefined) delete process.env[ad]; else process.env[ad] = deger;
    }
  });
  const gorseller = [{ maskeli: true, veri: Buffer.from('sentetik'), tur: 'image/png' }];
  for (const durum of ['basari', 'ret', 'uzun', 'bozuk', 'http']) {
    const yanit = { model: 'sentetik-openai', usage: { prompt_tokens: 40, completion_tokens: 8 }, choices: [{ message: { content: durum === 'bozuk' ? 'bozuk' : '{}', refusal: durum === 'ret' ? 'ret' : null }, finish_reason: durum === 'uzun' ? 'length' : 'stop' }] };
    const is = yapayZekaIleOku({ gorseller, client: { chat: { completions: { create: async () => {
      if (durum === 'http') throw Object.assign(new Error('sentetik'), { error: yanit });
      return yanit;
    } } } } });
    if (durum === 'basari') assert.equal((await is).kullanim.model, 'sentetik-openai');
    else await assert.rejects(is, (e) => { assert.equal(e.yzKullanimi.giris, 40); assert.equal(e.yzKullanimi.cikis, 8); return true; });
  }
});
test('TL fiyatları boş başlar, model başına ayarlanır, eksik kullanımda tutar uydurulmaz', () => {
  const r = { model: 'sentetik-hesap', giris: 3, cikis: 2, onbellek_okuma: 0, onbellek_yazma: 0, basarili: 0 };
  assert.equal(YK.ozetle([r], {}).maliyet_kurus, null);
  // Bunlar piyasa fiyatı değildir; ondalık tam sayı hesabı için sentetik test girdisidir.
  YK.fiyatYaz(1, { model: 'sentetik-hesap', giris: '0,0025', cikis: '0.0025', onbellek_okuma: '', onbellek_yazma: '' });
  assert.equal(YK.ozetle([r, r], YK.fiyatlar(1)).maliyet_kurus, '3');
  assert.equal(YK.ozetle([{ ...r, giris: null }], YK.fiyatlar(1)).maliyet_kurus, null);
  assert.equal(YK.ozetle([{ ...r, onbellek_okuma: 2 }], YK.fiyatlar(1)).maliyet_kurus, null);
  assert.throws(() => YK.fiyatYaz(1, { model: 'x', giris: '-1', cikis: '', onbellek_okuma: '', onbellek_yazma: '' }), { status: 400 });
  YK.fiyatYaz(1, { model: 'sentetik-hesap', giris: '', cikis: '', onbellek_okuma: '', onbellek_yazma: '' });
  assert.equal(YK.ozetle([r], YK.fiyatlar(1)).maliyet_kurus, null);
});
test('fatura ve aylık kullanım şube ile sınırlıdır; başarısız tokenlu çağrılar toplama dahildir', () => {
  const id = fatura();
  const u = YK.saglayiciKullanimi({ model: 'sentetik-model', usage: { input_tokens: 19, output_tokens: 3 } }, 'anthropic');
  YK.kaydet(id, 1, u, true); YK.kaydet(id, 1, u, false);
  assert.equal(YK.belge(id, 1).giris, 38);
  assert.equal(YK.belge(id, 1).basarisiz_tokenlu, 1);
  assert.equal(YK.belge(id, 2).cagri, 0);
  db.prepare("UPDATE fatura_yz_kullanimi SET olusturma = '2000-01-01' WHERE fatura_id = ? AND basarili = 1").run(id);
  assert.equal(YK.aylik(1).cagri, 1);
  assert.equal(YK.aylik(2).cagri, 0);
});
test('silinen veya yanıt sırasında kaybolan belgede kullanım aylık toplamdan kaybolmaz', () => {
  const id = fatura();
  const u = YK.saglayiciKullanimi({ model: 'sentetik-model', usage: { input_tokens: 5, output_tokens: 2 } }, 'anthropic');
  const onceki = YK.aylik(1).cagri;
  YK.kaydet(id, 1, u, true);
  db.prepare('DELETE FROM faturalar WHERE id = ?').run(id);
  YK.kaydet(id, 1, u, false);
  assert.equal(YK.aylik(1).cagri, onceki + 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_yz_kullanimi WHERE fatura_id IS NULL').get().n, 2);
});
test('yeni yollar oturum, rol ve şubeyi korur; yönetici eylemleri denetim günlüğündedir', async (t) => {
  const s = await sunucuBaslat(); t.after(() => s.kapat());
  const admin = await girisliIstemci(s.base, 'admin');
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  const id = fatura(2);
  assert.equal((await istemci(s.base).get('/api/faturalar/yz-kullanim')).status, 401);
  for (const url of ['/api/faturalar/yz-kullanim', `/api/faturalar/ogrenme/${VKN}`, `/api/faturalar/${id}/yz-kullanim`]) {
    assert.equal((await kasiyer.get(url)).status, 403);
  }
  assert.equal((await admin.get(`/api/faturalar/${id}/yz-kullanim`)).status, 404);
  assert.equal((await eczaci.put('/api/faturalar/yz-kullanim/fiyat', {})).status, 403);
  assert.equal((await eczaci.post('/api/faturalar/ogrenme-geri-al')).status, 403);
  assert.equal((await eczaci.del(`/api/faturalar/ogrenme/${VKN}/kural/${kural().id}`)).status, 403);
  db.prepare('UPDATE fatura_ogrenme_kurallari SET kapali = 0 WHERE id = ?').run(kural().id);
  assert.equal((await admin.del(`/api/faturalar/ogrenme/${VKN}/kural/${kural().id}`)).status, 204);
  assert.equal((await admin.del(`/api/faturalar/ogrenme/${VKN}`)).status, 204);
  assert.equal((await admin.post('/api/faturalar/ogrenme-geri-al')).status, 204);
  const log = db.prepare("SELECT yol FROM islem_kayitlari WHERE durum_kodu = 204 AND kullanici_adi = 'admin'").all();
  assert.ok(log.some((r) => r.yol.includes('/kural/')));
  assert.ok(log.some((r) => r.yol === `/api/faturalar/ogrenme/${VKN}`));
  assert.ok(log.some((r) => r.yol === '/api/faturalar/ogrenme-geri-al'));
});
