const { test } = require('node:test');
const assert = require('node:assert/strict');
const WA = require('../public/js/whatsapp');

test('WhatsApp numarası: Türkiye biçimleri uluslararası koda çevrilir', () => {
  assert.equal(WA.numara('0532 111 22 33'), '905321112233');
  assert.equal(WA.numara('(0532) 111-22-33'), '905321112233');
  assert.equal(WA.numara('5321112233'), '905321112233');
  assert.equal(WA.numara('+90 532 111 22 33'), '905321112233');
  assert.equal(WA.numara('0090 532 111 22 33'), '905321112233');
  assert.equal(WA.numara('+49 151 23456789'), '4915123456789', 'yabancı numara korunur');
  assert.equal(WA.numara('0212 12'), null);
  assert.equal(WA.numara('90532111'), null);
  assert.equal(WA.numara(''), null);
  assert.equal(WA.numara(null), null);
});

test('WhatsApp bağlantısı ve hazır mesajlar', () => {
  const m = WA.SABLONLAR.raporBitis({ ad: 'Ayşe Yılmaz', ilac: 'Ramipril', tarih: '2026-10-14' });
  assert.equal(m, 'Merhaba Ayşe Yılmaz, ilaç raporunuzun süresi 14.10.2026 tarihinde doluyor. Yenileme için doktorunuza başvurmanızı hatırlatırız. Sağlıklı günler dileriz.');
  const u = WA.link('05321112233', m);
  assert.ok(u.startsWith('https://wa.me/905321112233?text='));
  assert.equal(decodeURIComponent(u.split('text=')[1]), m);
  assert.equal(WA.link('05321112233', ''), 'https://wa.me/905321112233');
  assert.equal(WA.link('123', 'x'), null);
  const bitis = WA.SABLONLAR.ilacBitis({ ad: 'A', ilac: 'Beloc', tarih: '2026-10-01', gecti: true });
  assert.match(bitis, /bitmiş olabilir/);
  assert.doesNotMatch(bitis, /Beloc/, 'hastaya giden metinde ilaç adı yazmaz');
  assert.match(WA.SABLONLAR.urunGeldi({ ad: 'A', urun: 'Parol' }), /istediğiniz ürün eczanemize geldi/);

  // Dugme HTML'i kacislidir; gecersiz numarada bos doner
  const d = WA.dugme('05321112233', 'a"b<c>&');
  assert.match(d, /href="https:\/\/wa\.me\/905321112233\?text=a%22b%3Cc%3E%26"/);
  assert.match(d, /rel="noopener noreferrer"/);
  assert.equal(WA.dugme('', 'x'), '');
});

test('emanet iletisi: yone gore hazir metin, WhatsApp ve SMS bağlantısı; geçersiz numarada düğme yok', () => {
  const WA = require('../public/js/whatsapp');
  const verilen = WA.SABLONLAR.emanet({ ad: 'Deniz Eczanesi', ilac: 'Augmentin BID', adet: 2, tarih: '2026-12-01 10:00:00', yon: 'verilen' });
  assert.match(verilen, /eczanemizden emanet aldığınız 2 adet Augmentin BID/);
  assert.match(verilen, /01\.12\.2026/);
  const alinan = WA.SABLONLAR.emanet({ ad: 'Deniz Eczanesi', ilac: 'X', adet: 1, tarih: '2026-12-01', yon: 'alinan' });
  assert.match(alinan, /eczanenizden emanet aldığımız/);
  assert.equal(WA.smsLink('0532 111 22 33', 'a b'), 'sms:+905321112233?body=a%20b');
  assert.equal(WA.smsLink('123', 'x'), null);
  assert.equal(WA.smsDugme('123', 'x'), '');
  assert.match(WA.smsDugme('05321112233', 'x'), /href="sms:\+905321112233/);
});
