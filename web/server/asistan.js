// Eczam Asistan: eczane calisanlari icin yapay zeka sohbeti (Claude API).
// - Saglayici Anthropic (Claude) ya da OpenAI (ChatGPT); anahtar sunucuda durur (web panelinden ya da
//   ANTHROPIC_API_KEY / OPENAI_API_KEY); tarayiciya/telefona hic gitmez.
// - Model yalnizca bu dosyadaki salt-okunur araclarla eczane verisine ulasir: urun/stok/fiyat,
//   satis ozeti, stok bitis tahmini, SKT ve olu stok. Musteri/hasta kisisel verisi (ad, telefon,
//   TC, recete) araclara hic eklenmedi; KVKK geregi bu veriler Anthropic'e gonderilmez.
// - Kullanicinin yazdigi metindeki kisisel veri de (TC, telefon, e-posta, IBAN, kayitli musteri adi)
//   saglayiciya gitmeden gizlenir (kisiselVeriMaske.js).
const Anthropic = require('@anthropic-ai/sdk');
const OpenAI = require('openai');
const { betaTool } = require('@anthropic-ai/sdk/helpers/beta/json-schema');
const { db } = require('./db');
const { oneriler, rolIcinSuz, maliyetGorebilirMi } = require('./oneriler');
const { sqlSaatFarki, yerelGun } = require('./zaman');
const { ASISTAN_SATIS_KOSULU, degeriGizle, mesajlariGizle, musteriAdlari } = require('./kisiselVeriMaske');
const { anahtarBilgisi } = require('./asistanAnahtar');

const MODEL = () => process.env.ECZAM_AI_MODEL || 'claude-opus-5-5';
// OpenAI anahtari ortam degiskeniyle verildiyse kullanilacak model (panelden baglanirken hesaptaki modellerden secilir)
const OPENAI_VARSAYILAN_MODEL = () => process.env.ECZAM_OPENAI_MODEL || 'gpt-5.5';
const asistanEtkinMi = () => Boolean(anahtarBilgisi().anahtar || process.env.ANTHROPIC_AUTH_TOKEN);

const SISTEM = `Sen "Eczam Asistan"sın: Türkiye'de bir eczanenin çalışanlarına (eczacı, kalfa, kasiyer) yardım eden bir yapay zeka asistanısın.

Görevlerin:
- Eczanenin stok, fiyat, satış, son kullanma tarihi (SKT) ve sipariş durumu hakkındaki soruları araçlarla gerçek veriye bakarak yanıtla. Rakam uydurma; veri gerekiyorsa önce ilgili aracı çağır.
- İlaçlar hakkında genel bilgi ver (etken madde, kullanım amacı, genel uyarılar, muadil arama gibi).

Sınırlar:
- Teşhis koyma ve kişiye özel doz önerme. Sağlıkla ilgili sorularda genel bilgi ver ve kararın eczacıya/hekime ait olduğunu kısaca hatırlat. Acil belirtilerde (nefes darlığı, göğüs ağrısı, bilinç kaybı vb.) 112'yi önerebilirsin.
- Reçeteli ilaçları reçetesiz verme yolları önerme.
- Müşteri ve hasta kişisel verilerine (ad, telefon, TC, reçete) erişimin yok; istenirse bunun eczane programının ilgili ekranından bakılması gerektiğini söyle.
- Mesajlardaki [HASTA], [TC], [TELEFON], [E-POSTA], [IBAN] yer tutucuları eczane programının gizlediği kişisel verilerdir; asıllarını tahmin etmeye ya da sormaya çalışma, soruyu bu bilgiler olmadan yanıtla.
- Araçlar yalnızca kullanıcının rolünün görebildiği veriyi döner. Bir araçta kâr, maliyet veya zarar alanı yoksa bu kullanıcı o bilgiyi göremez; tahmin etme veya başka rakamlardan hesaplamaya çalışma, yetkili kişiye (eczacı/yönetici) sorulmasını söyle.

Yanıt biçimi:
- Türkçe, kısa ve net yaz; telefon ekranında okunacak. En fazla birkaç kısa paragraf veya madde.
- Para birimini "₺" ile ve Türkçe biçimde yaz (ör. 1.234,50 ₺).
- Markdown başlık ve tablo kullanma; gerekirse "- " ile basit madde kullan.`;

const yuvarla = (n) => Math.round((Number(n) || 0) * 100) / 100;

// ---- Araclar (salt okunur) ----
function urunAra(subeId, sorgu, limit = 8) {
  const q = `%${String(sorgu || '').trim()}%`;
  return db
    .prepare(
      `SELECT i.id, i.ad, i.barkod, i.kategori, i.etken_madde, i.receteli, i.satis_fiyati, i.kritik_stok, i.raf_konumu, i.gorsel_surum,
              COALESCE(s.stok, 0) AS stok,
              (SELECT MIN(p.skt) FROM ilac_partileri p WHERE p.ilac_id = i.id AND p.sube_id = ? AND p.miktar > 0) AS en_yakin_skt
       FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
       WHERE i.ad LIKE ? OR i.barkod LIKE ? OR i.etken_madde LIKE ? OR i.kategori LIKE ?
       ORDER BY (i.ad LIKE ?) DESC, i.ad LIMIT ?`
    )
    .all(subeId, subeId, q, q, q, q, `${String(sorgu || '').trim()}%`, limit)
    .map((r) => ({ ...r, receteli: Boolean(r.receteli), kritik_mi: r.stok <= r.kritik_stok }));
}

function satisOzeti(subeId, gun) {
  const fark = sqlSaatFarki();
  const bugun = yerelGun();
  const aralik = `-${Math.max(0, gun - 1)} days`;
  const odemeSuzgeci = ASISTAN_SATIS_KOSULU;
  const toplam = db
    .prepare(
      `SELECT COUNT(*) AS satis_adedi, COALESCE(SUM(toplam_tutar), 0) AS ciro FROM satislar sa
       WHERE sube_id = ? AND date(tarih, ?) BETWEEN date(?, ?) AND ?${odemeSuzgeci}`
    )
    .get(subeId, fark, bugun, aralik, bugun);
  const kar = db
    .prepare(
      `SELECT COALESCE(SUM(sk.ara_toplam - sk.adet * COALESCE(sk.alis_fiyati, 0)), 0) AS kar FROM satis_kalemleri sk
       JOIN satislar sa ON sa.id = sk.satis_id WHERE sa.sube_id = ? AND date(sa.tarih, ?) BETWEEN date(?, ?) AND ?${odemeSuzgeci}`
    )
    .get(subeId, fark, bugun, aralik, bugun).kar;
  const enCok = db
    .prepare(
      `SELECT sk.ilac_adi AS ad, SUM(sk.adet) AS adet, ROUND(SUM(sk.ara_toplam), 2) AS tutar FROM satis_kalemleri sk
       JOIN satislar sa ON sa.id = sk.satis_id WHERE sa.sube_id = ? AND date(sa.tarih, ?) BETWEEN date(?, ?) AND ?${odemeSuzgeci}
       GROUP BY sk.ilac_id ORDER BY adet DESC LIMIT 5`
    )
    .all(subeId, fark, bugun, aralik, bugun);
  const odeme = db
    .prepare(
      `SELECT odeme_tipi, COUNT(*) AS adet, ROUND(SUM(toplam_tutar), 2) AS tutar FROM satislar sa
       WHERE sube_id = ? AND date(tarih, ?) BETWEEN date(?, ?) AND ?${odemeSuzgeci} GROUP BY odeme_tipi`
    )
    .all(subeId, fark, bugun, aralik, bugun);
  return { donem_gun: gun, bitis: bugun, satis_adedi: toplam.satis_adedi, ciro: yuvarla(toplam.ciro), tahmini_kar: yuvarla(kar), en_cok_satanlar: enCok, odeme_dagilimi: odeme };
}

// Saglayicidan bagimsiz arac tanimlari: { name, description, inputSchema, run }
function aracTanimlari(subeId, bulunanUrunler, rol) {
  const maliyet = maliyetGorebilirMi(rol);
  const json = (v) => JSON.stringify(degeriGizle(v, musteriAdlari()));
  return [
    {
      name: 'urun_ara',
      description:
        'Eczane stoğunda ürün arar (ad, barkod, etken madde veya kategoriye göre). Fiyat, bu şubedeki stok adedi, kritik stok durumu, raf konumu ve en yakın SKT döner. Bir ürünün stokta olup olmadığı, fiyatı veya muadili sorulduğunda kullan.',
      inputSchema: {
        type: 'object',
        properties: { sorgu: { type: 'string', description: 'Ürün adı, barkod, etken madde veya kategori (ör. "parol", "parasetamol", "vitamin")' } },
        required: ['sorgu'],
        additionalProperties: false,
      },
      run: ({ sorgu }) => {
        const sonuc = urunAra(subeId, sorgu);
        for (const u of sonuc) if (!bulunanUrunler.has(u.id)) bulunanUrunler.set(u.id, u);
        return json(sonuc.length ? sonuc : { bulunamadi: true, sorgu });
      },
    },
    {
      name: 'satis_ozeti',
      description: `Son N günün satış özeti: satış adedi, ciro${maliyet ? ', tahmini kâr' : ''}, en çok satan 5 ürün ve ödeme türü dağılımı. "Bugün" için gun=1, "bu hafta" için 7, "bu ay" için 30 kullan.`,
      inputSchema: {
        type: 'object',
        properties: { gun: { type: 'integer', description: 'Kaç günlük dönem (1-90)' } },
        required: ['gun'],
        additionalProperties: false,
      },
      run: ({ gun }) => {
        const o = satisOzeti(subeId, Math.min(90, Math.max(1, Number(gun) || 1)));
        if (!maliyet) delete o.tahmini_kar;
        return json(o);
      },
    },
    {
      name: 'stok_uyarilari',
      description:
        'Eczanenin akıllı stok uyarıları: stoğu 5 gün içinde bitecek ürünler (günlük satış hızı ve önerilen sipariş adediyle), SKT\'si geçmiş veya yaklaşan partiler (olası zarar ve önerilen indirimle), uzun süredir satılmayan ölü stok ve bugünün gün sonu özeti.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: () => {
        const o = rolIcinSuz(oneriler(subeId, { asistan: true }), rol);
        return json({ tarih: o.tarih, uyarilar: o.mesajlar.map((m) => m.metin), bitmek_uzere: o.bitmek_uzere, skt: o.skt_indirim, olu_stok: o.olu_stok, gun_sonu: o.gun_sonu });
      },
    },
  ];
}

// Anthropic tool runner icin (girdi semaya gore dogrulanir)
const araclar = (subeId, bulunanUrunler, rol) => aracTanimlari(subeId, bulunanUrunler, rol).map((t) => betaTool({ ...t, strict: true }));

// ---- Sohbet gecmisi dogrulama ----
const EN_FAZLA_MESAJ = 20;
const EN_UZUN_METIN = 2000;
function mesajlariHazirla(girdi) {
  if (!Array.isArray(girdi)) return null;
  const temiz = girdi
    .filter((m) => m && (m.rol === 'kullanici' || m.rol === 'asistan') && typeof m.metin === 'string' && m.metin.trim())
    .slice(-EN_FAZLA_MESAJ)
    .map((m) => ({ role: m.rol === 'kullanici' ? 'user' : 'assistant', content: m.metin.trim().slice(0, EN_UZUN_METIN) }));
  while (temiz.length && temiz[0].role !== 'user') temiz.shift();
  if (!temiz.length || temiz[temiz.length - 1].role !== 'user') return null;
  return temiz;
}

// Anahtar/saglayici panelden degistirilince yeni istemci kurulur
let istemci = null;
let istemciIzi;
function varsayilanIstemci() {
  const { anahtar, saglayici } = anahtarBilgisi();
  const iz = `${saglayici}:${anahtar}`;
  if (!istemci || istemciIzi !== iz) {
    if (saglayici === 'openai') istemci = new OpenAI({ apiKey: anahtar });
    else istemci = anahtar ? new Anthropic({ apiKey: anahtar }) : new Anthropic();
    istemciIzi = iz;
  }
  return istemci;
}

const REDDEDILDI = 'Bu isteğe yanıt veremiyorum. Sorunuzu farklı şekilde sorabilir veya eczacınıza danışabilirsiniz.';
const EN_FAZLA_TUR = 6;

async function anthropicSor({ subeId, rol, mesajlar, client, bulunanUrunler, pencere }) {
  const final = await client.beta.messages.toolRunner({
    model: MODEL(),
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium' },
    system: [{ type: 'text', text: pencere?.sistem ?? SISTEM, cache_control: { type: 'ephemeral' } }],
    tools: pencere?.araclar ?? araclar(subeId, bulunanUrunler, rol),
    messages: mesajlar,
    max_iterations: pencere?.turSiniri ?? EN_FAZLA_TUR,
    ...(pencere && { tool_choice: { type: 'auto', disable_parallel_tool_use: true } }),
  });
  if (final.stop_reason === 'refusal') return null;
  return final.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

// OpenAI (ChatGPT) Chat Completions + fonksiyon araclari: dongu burada yurutulur
async function openaiSor({ subeId, rol, mesajlar, client, bulunanUrunler, model }) {
  const tanimlar = aracTanimlari(subeId, bulunanUrunler, rol);
  const tools = tanimlar.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema, strict: true } }));
  const messages = [{ role: 'system', content: SISTEM }, ...mesajlar];
  for (let tur = 0; tur < EN_FAZLA_TUR; tur++) {
    const yanit = await client.chat.completions.create({ model, messages, tools, max_completion_tokens: 4000 });
    const secim = yanit.choices && yanit.choices[0];
    if (!secim) return '';
    if (secim.finish_reason === 'content_filter') return null;
    const mesaj = secim.message;
    const cagrilar = (mesaj.tool_calls || []).filter((c) => c.type === 'function');
    if (!cagrilar.length) return mesaj.refusal ? null : String(mesaj.content || '').trim();
    messages.push(mesaj);
    for (const c of cagrilar) {
      const t = tanimlar.find((x) => x.name === c.function.name);
      let sonuc;
      try {
        if (!t) throw new Error('bilinmeyen araç');
        const girdi = JSON.parse(c.function.arguments || '{}');
        if (!girdi || typeof girdi !== 'object' || Array.isArray(girdi)) throw new Error('geçersiz girdi');
        sonuc = await t.run(girdi);
      } catch {
        sonuc = JSON.stringify({ hata: 'Araç çalıştırılamadı.' });
      }
      messages.push({ role: 'tool', tool_call_id: c.id, content: sonuc });
    }
  }
  return '';
}

async function asistanaSor({ subeId, rol, mesajlar: hamMesajlar, client = varsayilanIstemci() }) {
  // KVKK: kullanicinin yazdigi TC, telefon, e-posta, IBAN ve kayitli musteri adlari saglayiciya gitmeden gizlenir
  const mesajlar = mesajlariGizle(hamMesajlar);
  const bulunanUrunler = new Map();
  const { saglayici, model } = anahtarBilgisi();
  const yanit =
    saglayici === 'openai'
      ? await openaiSor({ subeId, rol, mesajlar, client, bulunanUrunler, model: model || OPENAI_VARSAYILAN_MODEL() })
      : await anthropicSor({ subeId, rol, mesajlar, client, bulunanUrunler });
  if (yanit === null) return { yanit: REDDEDILDI, urunler: [] };
  // Yanitta adi gecen urunler sohbet balonunun altinda kart olarak gosterilir (en fazla 3)
  const urunler = [...bulunanUrunler.values()]
    .filter((u) => yanit.toLocaleLowerCase('tr-TR').includes(u.ad.toLocaleLowerCase('tr-TR').split(' ')[0]))
    .slice(0, 3)
    .map(({ id, ad, satis_fiyati, stok, receteli, gorsel_surum }) => ({ id, ad, satis_fiyati, stok, receteli, gorsel_surum }));
  return { yanit: yanit || 'Şu an yanıt üretemedim, lütfen tekrar deneyin.', urunler };
}

module.exports = { aracTanimlari, anthropicSor, openaiSor, varsayilanIstemci, asistanEtkinMi, asistanaSor, mesajlariHazirla, urunAra, satisOzeti, araclar, MODEL, SISTEM, REDDEDILDI };
