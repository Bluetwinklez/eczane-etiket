// Netgsm REST v2: sifre adres satirinda degil Basic baslikta gider; Turkce kodlama; hata kodlari
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
require('./helpers');
const bildirim = require('../server/bildirim');

let istekler = [];
let cevap = () => ({ status: 200, govde: '{"code":"00","jobid":"17377215342605050417149344","description":"queued"}' });
bildirim.smsAyarla({
  fetch: async (url, secenek) => {
    istekler.push({ url: String(url), ...secenek });
    const c = cevap();
    return { ok: c.status < 400, status: c.status, text: async () => c.govde };
  }
});
const ORTAM = { SMS_SAGLAYICI: 'netgsm', NETGSM_KULLANICI: '8501112233', NETGSM_SIFRE: 'cok gizli&şifre', NETGSM_BASLIK: 'ECZANE' };
const kur = (ek = {}) => Object.assign(process.env, ORTAM, ek);
afterEach(() => {
  for (const k of [...Object.keys(ORTAM), 'NETGSM_YONTEM']) delete process.env[k];
  istekler = [];
  cevap = () => ({ status: 200, govde: '{"code":"00","jobid":"17377215342605050417149344","description":"queued"}' });
});

test('varsayilan yontem REST v2: sifre adreste yok, Basic baslikta; govde resmi alan adlariyla', async () => {
  kur();
  const r = await bildirim.smsGonder('0555 111 22 33', 'İlacınız geldi, şifa olsun');
  assert.deepEqual(r, { saglayici: 'netgsm', kimlik: '17377215342605050417149344' });
  const i = istekler[0];
  assert.equal(i.url, 'https://api.netgsm.com.tr/sms/rest/v2/send');
  assert.equal(i.method, 'POST');
  assert.equal(i.redirect, 'error');
  assert.ok(!i.url.includes('gizli') && !i.url.includes('8501112233'), 'kimlik adres satirinda olmamali');
  assert.equal(i.headers.Authorization, 'Basic ' + Buffer.from('8501112233:cok gizli&şifre').toString('base64'));
  assert.equal(i.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(i.body), { msgheader: 'ECZANE', encoding: 'TR', messages: [{ msg: 'İlacınız geldi, şifa olsun', no: '5551112233' }] });
  assert.ok(!i.body.includes('gizli'), 'sifre govdede de olmamali');
});

test('REST v2 hata kodu anlasilir mesaja cevrilir; taninmayan yanit basari sayilmaz', async () => {
  kur();
  cevap = () => ({ status: 406, govde: '{"code":"30","description":"credentialError"}' });
  await assert.rejects(bildirim.smsGonder('05551112233', 'x'), /şifre hatalı/);
  cevap = () => ({ status: 406, govde: '{"code":"40","description":"senderIdError"}' });
  await assert.rejects(bildirim.smsGonder('05551112233', 'x'), /başlığı sistemde tanımlı değil/);
  cevap = () => ({ status: 502, govde: '<html>Bad Gateway</html>' });
  await assert.rejects(bildirim.smsGonder('05551112233', 'x'), /gönderilemedi \(HTTP 502\)/);
  cevap = () => ({ status: 200, govde: '{}' });
  await assert.rejects(bildirim.smsGonder('05551112233', 'x'), /gönderilemedi/);
  // Hata mesajinda sifre gecmez
  cevap = () => ({ status: 406, govde: '{"code":"30"}' });
  const h = await bildirim.smsGonder('05551112233', 'x').catch((e) => e);
  assert.ok(!h.message.includes('gizli'));
});

test('uzun mesaj TR kodlama sinirina kisaltilir; NETGSM_YONTEM=get eski yontemi kullanir', async () => {
  kur();
  await bildirim.smsGonder('05551112233', 'ş'.repeat(2000));
  assert.equal(JSON.parse(istekler[0].body).messages[0].msg.length, 880);
  istekler = [];
  kur({ NETGSM_YONTEM: 'get' });
  cevap = () => ({ status: 200, govde: '00 987' });
  const r = await bildirim.smsGonder('05551112233', 'merhaba');
  assert.equal(r.kimlik, '987');
  assert.ok(istekler[0].url.startsWith('https://api.netgsm.com.tr/sms/send/get?'));
  assert.equal(istekler[0].redirect, 'error');
});
