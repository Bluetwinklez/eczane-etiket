const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dosya = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ai-')), 'anahtar');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = dosya;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.OPENAI_API_KEY;
const Anthropic = require('@anthropic-ai/sdk');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');

const GECERLI = 'sk-ant-api03-' + 'a'.repeat(40) + 'WXYZ';
const yetkisiz = () => {
  throw new Anthropic.AuthenticationError(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'invalid x-api-key', new Headers());
};

test('baglanti: yalnizca yonetici gorur ve degistirir', async () => {
  const s = await sunucuBaslat();
  try {
    for (const rol of ['kasiyer', 'eczaci']) {
      const c = await girisliIstemci(s.base, rol);
      assert.equal((await c.get('/api/asistan/baglanti')).status, 403, rol);
      assert.equal((await c.put('/api/asistan/baglanti', { anahtar: GECERLI })).status, 403, rol);
    }
    const admin = await girisliIstemci(s.base, 'admin');
    const b = (await admin.get('/api/asistan/baglanti')).data;
    assert.deepEqual(b, { bagli: false, saglayici: null, kaynak: null, iz: null, model: null, degistirilebilir: true });
  } finally {
    await s.kapat();
  }
});

test('baglanti: gecersiz bicim ve Anthropic tarafindan reddedilen anahtar kaydedilmez', async () => {
  const s = await sunucuBaslat();
  app.locals.anahtarDogrulayici = yetkisiz;
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    assert.equal((await admin.put('/api/asistan/baglanti', { anahtar: 'merhaba' })).status, 400);
    const r = await admin.put('/api/asistan/baglanti', { anahtar: GECERLI });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /kabul etmedi/);
    assert.equal(fs.existsSync(dosya), false);
    assert.equal((await admin.get('/api/asistan/durum')).data.etkin, false);
  } finally {
    delete app.locals.anahtarDogrulayici;
    await s.kapat();
  }
});

test('baglanti: dogrulanan anahtar dosyaya yazilir, yanitlarda ve islem kaydinda anahtar yok, kaldirilabilir', async () => {
  const s = await sunucuBaslat();
  let dogrulanan = null;
  app.locals.anahtarDogrulayici = async (saglayici, a) => {
    dogrulanan = `${saglayici}:${a}`;
    return [];
  };
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const r = await admin.put('/api/asistan/baglanti', { anahtar: '  ' + GECERLI + '  ' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(dogrulanan, 'anthropic:' + GECERLI);
    assert.deepEqual(r.data, { bagli: true, saglayici: 'anthropic', kaynak: 'panel', iz: 'sk-ant-…WXYZ', model: null, degistirilebilir: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(dosya, 'utf8')), { saglayici: 'anthropic', anahtar: GECERLI, model: null });
    if (process.platform !== 'win32') assert.equal(fs.statSync(dosya).mode & 0o777, 0o600);
    assert.equal((await admin.get('/api/asistan/durum')).data.etkin, true);
    const tumu = JSON.stringify([(await admin.get('/api/asistan/baglanti')).data, db.prepare("SELECT * FROM islem_kayitlari WHERE yol LIKE '/api/asistan/baglanti%'").all()]);
    assert.ok(!tumu.includes(GECERLI), 'anahtar hicbir yerde gorunmemeli');
    assert.ok(db.prepare("SELECT COUNT(*) AS c FROM islem_kayitlari WHERE yol = '/api/asistan/baglanti' AND yontem = 'PUT'").get().c >= 1, 'baglama islemi kayda girer');
    // Anahtar veritabanina (dolayisiyla yedeklere) yazilmaz
    assert.ok(!JSON.stringify((await admin.get('/api/yedekleme/export')).data).includes(GECERLI));
    assert.equal((await admin.del('/api/asistan/baglanti')).status, 204);
    assert.equal(fs.existsSync(dosya), false);
    assert.equal((await admin.get('/api/asistan/durum')).data.etkin, false);
  } finally {
    delete app.locals.anahtarDogrulayici;
    await s.kapat();
  }
});

test('baglanti: ortam degiskeni varsa panelden degistirilemez', async () => {
  const s = await sunucuBaslat();
  process.env.ANTHROPIC_API_KEY = 'sk-ant-ortam-' + 'b'.repeat(30) + 'QRST';
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const b = (await admin.get('/api/asistan/baglanti')).data;
    assert.deepEqual(b, { bagli: true, saglayici: 'anthropic', kaynak: 'ortam', iz: 'sk-ant-…QRST', model: null, degistirilebilir: false });
    assert.equal((await admin.put('/api/asistan/baglanti', { anahtar: GECERLI })).status, 409);
    assert.equal((await admin.del('/api/asistan/baglanti')).status, 409);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    await s.kapat();
  }
});

test('asistan: kredi bitince anlasilir mesaj (402)', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-ant-ortam-' + 'c'.repeat(30);
  const s = await sunucuBaslat();
  app.locals.asistanIstemcisi = {
    beta: {
      messages: {
        toolRunner: async () => {
          throw new Anthropic.BadRequestError(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }, 'Your credit balance is too low to access the Anthropic API.', new Headers());
        }
      }
    }
  };
  try {
    const c = await girisliIstemci(s.base, 'eczaci');
    const r = await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: 'merhaba' }] });
    assert.equal(r.status, 402);
    assert.match(r.data.error, /kredi/);
  } finally {
    delete app.locals.asistanIstemcisi;
    delete process.env.ANTHROPIC_API_KEY;
    await s.kapat();
  }
});

// ---- OpenAI (ChatGPT) ----
const OpenAI = require('openai');
const OPENAI_ANAHTAR = 'sk-proj-' + 'd'.repeat(40) + 'LMNO';

test('openai: baglanirken hesaptaki modellerden genel GPT modeli secilir; uygun model yoksa 400', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    app.locals.anahtarDogrulayici = async () => ['whisper-1', 'gpt-4o'];
    const yok = await admin.put('/api/asistan/baglanti', { saglayici: 'openai', anahtar: OPENAI_ANAHTAR });
    assert.equal(yok.status, 400);
    assert.match(yok.data.error, /Model/);
    assert.equal((await admin.put('/api/asistan/baglanti', { saglayici: 'openai', anahtar: GECERLI })).status, 400, 'Anthropic anahtari OpenAI icin kabul edilmez');
    const elle = await admin.put('/api/asistan/baglanti', { saglayici: 'openai', anahtar: OPENAI_ANAHTAR, model: 'gpt-4o' });
    assert.equal(elle.status, 200, JSON.stringify(elle.data));
    assert.equal(elle.data.model, 'gpt-4o');
    app.locals.anahtarDogrulayici = async () => ['gpt-5.4', 'gpt-4o'];
    const r = await admin.put('/api/asistan/baglanti', { saglayici: 'openai', anahtar: OPENAI_ANAHTAR });
    assert.deepEqual(r.data, { bagli: true, saglayici: 'openai', kaynak: 'panel', iz: 'sk-…LMNO', model: 'gpt-5.4', degistirilebilir: true });
    assert.deepEqual((await admin.get('/api/asistan/durum')).data, { etkin: true, saglayici: 'openai' });
  } finally {
    delete app.locals.anahtarDogrulayici;
    fs.rmSync(dosya, { force: true });
    await s.kapat();
  }
});

test('openai: sohbet fonksiyon araclariyla calisir, rol suzgeci gecerli, sistem mesaji gider', async () => {
  const s = await sunucuBaslat();
  app.locals.anahtarDogrulayici = async () => ['gpt-5.4'];
  const cagrilar = [];
  app.locals.asistanIstemcisi = {
    chat: {
      completions: {
        create: async (params) => {
          cagrilar.push(JSON.parse(JSON.stringify(params)));
          if (cagrilar.length === 1) {
            return { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [
              { id: 'c1', type: 'function', function: { name: 'urun_ara', arguments: '{"sorgu":"Parol"}' } },
              { id: 'c2', type: 'function', function: { name: 'satis_ozeti', arguments: '{"gun":7}' } }
            ] } }] };
          }
          return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Parol stokta var.' } }] };
        }
      }
    }
  };
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    assert.equal((await admin.put('/api/asistan/baglanti', { saglayici: 'openai', anahtar: OPENAI_ANAHTAR })).status, 200);
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const r = await kasiyer.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: 'Parol var mı?' }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.yanit, 'Parol stokta var.');
    assert.equal(r.data.urunler.length, 1);
    const [ilk, ikinci] = cagrilar;
    assert.equal(ilk.model, 'gpt-5.4');
    assert.equal(ilk.messages[0].role, 'system');
    assert.deepEqual(ilk.tools.map((t) => t.function.name), ['urun_ara', 'satis_ozeti', 'stok_uyarilari']);
    assert.ok(ilk.tools.every((t) => t.type === 'function' && t.function.strict === true));
    const araclar = ikinci.messages.filter((m) => m.role === 'tool');
    assert.deepEqual(araclar.map((m) => m.tool_call_id), ['c1', 'c2']);
    assert.ok(!araclar[1].content.includes('tahmini_kar'), 'kasiyer kâr görmez');
  } finally {
    delete app.locals.anahtarDogrulayici;
    delete app.locals.asistanIstemcisi;
    fs.rmSync(dosya, { force: true });
    await s.kapat();
  }
});

test('openai: kota bitince 402', async () => {
  process.env.OPENAI_API_KEY = OPENAI_ANAHTAR;
  const s = await sunucuBaslat();
  app.locals.asistanIstemcisi = {
    chat: { completions: { create: async () => {
      throw new OpenAI.RateLimitError(429, { message: 'You exceeded your current quota', type: 'insufficient_quota', code: 'insufficient_quota' }, 'You exceeded your current quota', new Headers());
    } } }
  };
  try {
    const c = await girisliIstemci(s.base, 'eczaci');
    const r = await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: 'merhaba' }] });
    assert.equal(r.status, 402, JSON.stringify(r.data));
    assert.match(r.data.error, /platform\.openai\.com/);
  } finally {
    delete app.locals.asistanIstemcisi;
    delete process.env.OPENAI_API_KEY;
    await s.kapat();
  }
});
