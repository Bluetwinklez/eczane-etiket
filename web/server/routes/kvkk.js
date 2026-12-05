const express = require('express');
const { db, ayarYaz } = require('../db');
const { sendPdf } = require('../export');
const KVKK = require('../kvkk');
const eArsiv = require('../eArsiv');

const router = express.Router();

router.get('/saklama', (req, res) => {
  const satirlar = KVKK.saklamaAdaylari(101);
  res.json({ yil: KVKK.saklamaYili(), satirlar: satirlar.slice(0, 100), devam: satirlar.length > 100 });
});

router.put('/saklama', (req, res) => {
  const { yil } = req.body;
  if (!Number.isInteger(yil) || yil < 0 || yil > 100) return res.status(400).json({ error: 'Saklama süresi 0–100 yıl arasında olmalı.' });
  ayarYaz('kvkk_saklama_yili', String(yil));
  res.json({ yil });
});

router.post('/saklama/anonimlestir', (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'JSON isteği gerekli' });
  const { idler } = req.body;
  if (!Array.isArray(idler) || !idler.length || idler.length > 100 || idler.some((id) => !Number.isSafeInteger(id) || id < 1)) {
    return res.status(400).json({ error: '1 ile 100 arasında geçerli kayıt seçin.' });
  }
  const uygun = new Set(KVKK.saklamaAdaylari().map(({ id }) => id));
  if (idler.some((id) => !uygun.has(id))) return res.status(409).json({ error: 'Bazı kayıtlar artık saklama ölçütüne uymuyor. Listeyi yeniden açın.' });
  res.json({ anonimlestirilen: KVKK.anonimlestir([...new Set(idler)]) });
});

router.post('/:id/anonimlestir', (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'JSON isteği gerekli' });
  const musteri = db.prepare('SELECT id FROM musteriler WHERE id = ?').get(req.params.id);
  if (!musteri) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  res.json({ anonimlestirilen: KVKK.anonimlestir([musteri.id]) });
});

router.post('/:id/disa-aktar/:bicim', (req, res) => {
  const { bicim } = req.params;
  if (!['json', 'pdf'].includes(bicim)) return res.status(400).json({ error: 'Geçersiz dışa aktarım biçimi' });
  const musteri = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(req.params.id);
  if (!musteri) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  res.set('Cache-Control', 'no-store');
  const veri = KVKK.musteriVerisi(musteri);
  const dosya = `musteri-veri-talebi-${musteri.id}.${bicim}`;
  if (bicim === 'json') return res.attachment(dosya).json(veri);
  const satirlar = [];
  for (const [bolum, kayitlar] of Object.entries(veri)) {
    for (const kayit of [kayitlar].flat()) {
      for (const [alan, deger] of Object.entries(kayit)) {
        if (deger == null) continue;
        const parcalar = String(deger).match(/[\s\S]{1,500}/gu) || [''];
        for (const parca of parcalar) satirlar.push({ alan: `${bolum} #${kayit.id} · ${alan}`, deger: parca });
      }
    }
  }
  return sendPdf(res, dosya, 'Kişisel Veri Kopyası', satirlar, [{ alan: 'alan', baslik: 'Kayıt / alan' }, { alan: 'deger', baslik: 'Değer' }]);
});

function aydinlatma(req, res) {
  const ayar = eArsiv.ayarlar();
  const sube = db.prepare('SELECT ad, adres, telefon FROM subeler ORDER BY id LIMIT 1').get() || {};
  const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const kimlik = esc(ayar.unvan || sube.ad || 'Eczane');
  const iletisim = [ayar.adres || sube.adres, ayar.telefon || sube.telefon, ayar.eposta].filter(Boolean).map(esc).join(' · ');
  res.set('Cache-Control', 'no-store');
  res.type('html').send(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Kişisel Verilerin İşlenmesine İlişkin Aydınlatma</title><style>@page{size:A4;margin:20mm}body{max-width:720px;margin:28px auto;padding:0 20px;font:16px/1.55 system-ui}h1{font-size:1.5rem}</style></head>
    <body><main><h1>Kişisel Verilerin İşlenmesine İlişkin Aydınlatma</h1>
    <p><strong>Veri sorumlusu</strong> ${kimlik}${iletisim ? ' · ' + iletisim : ''}</p>
    <h2>Veriler ve işleme amacı</h2><p>Kimlik ve iletişim bilgileri, alışveriş ve reçete kayıtları eczane hizmeti, mevzuattan doğan yükümlülükler ve ilgili taleplerin yanıtlanması için işlenir. Eczane tarafından isteğe bağlı olarak tutulan sağlık notları ve kampanya tercihleri için rıza ayrı kaydedilir.</p>
    <h2>Toplama yöntemi ve hukuki sebep</h2><p>Veriler eczanede fiziki veya elektronik ortamda, müşteriden, reçeteden ve işlem kayıtlarından alınır. İşleme amacına göre yasal yükümlülükler, hizmetin yürütülmesi, sağlık hizmetlerine ilişkin işleme şartları veya açık rıza esas alınır.</p>
    <h2>Aktarım ve saklama</h2><p>Eczane, gerekli durumlarda mevzuatın öngördüğü bilgilerle sınırlı olarak yetkili kamu kurumlarına ve hizmetin yürütülmesi için gerekli hizmet sağlayıcılarına veri aktarabilir. Kayıtlar işleme amacı ve geçerli saklama süreleri boyunca tutulur.</p>
    <h2>Başvuru</h2><p>6698 sayılı Kanun’un 11. maddesi kapsamındaki bilgi alma, düzeltme ve silme gibi haklarınız için ${kimlik} ile iletişim kurabilirsiniz.</p></main></body></html>`);
}

module.exports = { router, aydinlatma };
