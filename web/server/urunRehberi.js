// Urun rehberi: bir urunun ne icin kullanildigi, nasil kullanilacagi, uyarilar, yan etkiler,
// etkilesimler, eczaci danismanlik onerileri ve birlikte onerilebilecek urunler.
// Bir kez yapay zekayla (panelde bagli saglayici) olusturulur, veritabaninda saklanir ve
// eczaci tarafindan duzeltilebilir. Resmi kaynak her zaman KUB / Kullanma Talimatidir.

const metin = (aciklama) => ({ anyOf: [{ type: 'string' }, { type: 'null' }], description: aciklama });
const liste = (aciklama) => ({ type: 'array', items: { type: 'string' }, description: aciklama });

const LISTE_ALANLARI = ['ne_icin', 'kullanim', 'dikkat', 'yan_etkiler_sik', 'yan_etkiler_ciddi', 'kimler_kullanmamali', 'etkilesimler', 'eczaci_onerileri', 'hastaya_sorun'];
const METIN_ALANLARI = ['ozet', 'nasil_etki_eder', 'ne_zaman', 'gebelik_emzirme', 'cocuk_yasli', 'saklama', 'ne_zaman_doktora'];

const SEMA = {
  type: 'object',
  additionalProperties: false,
  required: [...METIN_ALANLARI, ...LISTE_ALANLARI, 'birlikte_onerilebilir', 'sik_sorulan'],
  properties: {
    ozet: metin('Ürünün ne olduğu ve ne işe yaradığı, hastaya anlatır gibi 1-2 cümle'),
    nasil_etki_eder: metin('Etki mekanizması, sade dille 1-2 cümle'),
    ne_icin: liste('Kullanıldığı durumlar / endikasyonlar'),
    kullanim: liste('Nasıl kullanılır: uygulama şekli, genel doz aralığı (prospektüsteki), süre. Reçeteli ilaçta "hekimin önerdiği doz" de'),
    ne_zaman: metin('Aç/tok, günün hangi saati, yemekle ilişkisi'),
    dikkat: liste('Kullanırken dikkat edilecekler, önemli uyarılar'),
    yan_etkiler_sik: liste('Sık görülen, genellikle hafif yan etkiler'),
    yan_etkiler_ciddi: liste('Görülürse ilacı bırakıp hemen doktora başvurulması gereken ciddi belirtiler'),
    kimler_kullanmamali: liste('Kontrendikasyonlar / kimler kullanmamalı ya da hekime danışmalı'),
    etkilesimler: liste('Önemli ilaç, besin ve alkol etkileşimleri'),
    gebelik_emzirme: metin('Gebelik ve emzirmede kullanım'),
    cocuk_yasli: metin('Çocuklarda ve yaşlılarda kullanım'),
    saklama: metin('Saklama koşulları'),
    ne_zaman_doktora: metin('Hangi durumda / kaç gün içinde düzelmezse doktora gidilmeli'),
    eczaci_onerileri: liste('Eczacının hastaya vereceği pratik danışmanlık önerileri (yaşam tarzı, kullanım ipuçları)'),
    hastaya_sorun: liste('Satıştan önce eczacının hastaya sorması gereken sorular (alerji, gebelik, kullandığı ilaçlar vb.)'),
    birlikte_onerilebilir: {
      type: 'array',
      description: 'Eczanede bu ürünle birlikte mantıklı olarak önerilebilecek, reçetesiz destek ürün türleri (en fazla 5)',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['urun', 'neden', 'arama'],
        properties: {
          urun: { type: 'string', description: 'Ürün türü, ör. "Elastik bandaj", "Probiyotik"' },
          neden: { type: 'string', description: 'Neden önerildiği, kısa' },
          arama: { type: 'string', description: 'Eczane kataloğunda aramak için 1-2 kelimelik anahtar, ör. "bandaj", "probiyotik"' }
        }
      }
    },
    sik_sorulan: {
      type: 'array',
      description: 'Hastaların sık sorduğu 3-5 soru ve kısa cevapları',
      items: { type: 'object', additionalProperties: false, required: ['soru', 'cevap'], properties: { soru: { type: 'string' }, cevap: { type: 'string' } } }
    }
  }
};

const TALIMAT = `Sen Türkiye'de çalışan deneyimli bir eczacısın ve eczane çalışanları için ürün rehberi hazırlıyorsun.
- Yalnızca ürünün Türkiye'deki Kısa Ürün Bilgisi (KÜB) / Kullanma Talimatı ile tutarlı, genel kabul görmüş bilgileri yaz. Emin olmadığın alanı null ya da boş liste bırak; uydurma.
- Sade, anlaşılır Türkçe kullan; maddeler kısa ve net olsun (her biri en fazla 1-2 cümle).
- Reçeteli ilaçlarda kesin doz verme: "hekimin önerdiği dozda" de; genel kullanım şeklini ve dikkat noktalarını yaz.
- Reçetesiz ürünlerde prospektüsteki genel yetişkin kullanımını ve en yüksek günlük dozu yazabilirsin.
- İlaç dışı ürünlerde (kozmetik, medikal, takviye) kullanım şekli ve önerilere odaklan; ilgisiz alanları boş bırak.
- birlikte_onerilebilir alanında yalnızca gerçekten faydalı, reçetesiz tamamlayıcı ürün türleri öner; başka ilaç etken maddesi önerme.`;

const temizMetin = (v, sinir = 600) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, sinir) : null);
const temizListe = (v, adet = 12) => (Array.isArray(v) ? v.map((x) => temizMetin(x, 400)).filter(Boolean).slice(0, adet) : []);

// Modelden ya da eczacidan gelen veriyi saklanabilir bicime getirir
function normalize(v) {
  const r = {};
  for (const a of METIN_ALANLARI) r[a] = temizMetin(v && v[a]);
  for (const a of LISTE_ALANLARI) r[a] = temizListe(v && v[a]);
  r.birlikte_onerilebilir = (Array.isArray(v && v.birlikte_onerilebilir) ? v.birlikte_onerilebilir : [])
    .map((b) => ({ urun: temizMetin(b && b.urun, 80), neden: temizMetin(b && b.neden, 200), arama: temizMetin(b && b.arama, 40) }))
    .filter((b) => b.urun)
    .slice(0, 6);
  r.sik_sorulan = (Array.isArray(v && v.sik_sorulan) ? v.sik_sorulan : [])
    .map((s) => ({ soru: temizMetin(s && s.soru, 200), cevap: temizMetin(s && s.cevap, 600) }))
    .filter((s) => s.soru && s.cevap)
    .slice(0, 8);
  return r;
}
const bosMu = (r) => !r.ozet && LISTE_ALANLARI.every((a) => !r[a].length);

function urunTanimi(ilac) {
  return [
    `Ürün: ${ilac.ad}`,
    ilac.etken_madde && `Etken madde: ${ilac.etken_madde}`,
    ilac.kategori && `Kategori: ${ilac.kategori}`,
    ilac.uretici && `Üretici: ${ilac.uretici}`,
    ilac.urun_tipi && `Ürün tipi: ${ilac.urun_tipi}`,
    `Reçete: ${ilac.receteli ? `reçeteli${ilac.recete_turu ? ` (${ilac.recete_turu})` : ''}` : 'reçetesiz'}`,
    ilac.endikasyon && `Kayıtlı endikasyon: ${ilac.endikasyon}`,
    ilac.atc_kodu && `ATC: ${ilac.atc_kodu}`
  ]
    .filter(Boolean)
    .join('\n');
}

const hata = (m) => Object.assign(new Error(m), { kullanici: true });

async function yapayZekaIleOlustur(ilac, client) {
  const { anahtarBilgisi } = require('./asistanAnahtar');
  const { MODEL } = require('./asistan');
  const { varsayilanIstemci } = require('./yzIstemci');
  const istemci = client || varsayilanIstemci();
  const { saglayici, model } = anahtarBilgisi();
  const istem = `${urunTanimi(ilac)}\n\nBu ürün için eczane ürün rehberini hazırla.`;
  let ham;
  let kullanilan;
  if (saglayici === 'openai') {
    kullanilan = model || process.env.ECZAM_OPENAI_MODEL || 'gpt-5.5';
    const y = await istemci.chat.completions.create({
      model: kullanilan,
      max_completion_tokens: 8000,
      response_format: { type: 'json_schema', json_schema: { name: 'urun_rehberi', schema: SEMA, strict: true } },
      messages: [
        { role: 'system', content: TALIMAT },
        { role: 'user', content: istem }
      ]
    });
    const m = y.choices && y.choices[0] && y.choices[0].message;
    if (!m || m.refusal) throw hata('Yapay zeka bu ürün için bilgi vermedi.');
    ham = m.content;
  } else {
    kullanilan = MODEL();
    const y = await istemci.beta.messages.create({
      model: kullanilan,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SEMA } },
      system: TALIMAT,
      messages: [{ role: 'user', content: istem }]
    });
    if (y.stop_reason === 'refusal') throw hata('Yapay zeka bu ürün için bilgi vermedi.');
    if (y.stop_reason === 'max_tokens') throw hata('Yanıt yarım kaldı; yeniden deneyin.');
    ham = y.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  let v;
  try {
    v = JSON.parse(ham);
  } catch {
    throw hata('Yapay zeka yanıtı okunamadı; yeniden deneyin.');
  }
  const r = normalize(v);
  if (bosMu(r)) throw hata('Bu ürün hakkında yeterli bilgi bulunamadı; bilgileri elle girebilirsiniz.');
  return { veri: r, olusturan: `${saglayici || 'anthropic'}` };
}

// Birlikte onerilebilecek urun turlerini katalogdaki (subede stoklu) urunlerle eslestir
function katalogEslestir(rehber, ilacId, subeId) {
  const { db } = require('./db');
  const sorgu = db.prepare(
    `SELECT i.id, i.ad, i.satis_fiyati, i.raf_konumu, i.gorsel_surum, COALESCE(s.stok, 0) AS stok
     FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
     WHERE i.id <> ? AND i.receteli = 0 AND (i.ad LIKE ? OR i.kategori LIKE ? OR i.etken_madde LIKE ?)
     ORDER BY (COALESCE(s.stok, 0) > 0) DESC, i.ad LIMIT 3`
  );
  return (rehber.birlikte_onerilebilir || []).map((b) => {
    const k = b.arama && b.arama.length >= 3 ? `%${b.arama}%` : null;
    return { ...b, urunler: k ? sorgu.all(subeId, ilacId, k, k, k) : [] };
  });
}

// ---- Demo / ornek veritabani icin hazir rehberler (yapay zeka bagli olmadan da gorulebilsin) ----
const ORNEKLER = {
  'Parol 500mg 20 Tablet': {
    ozet: 'Parasetamol içeren, hafif ve orta şiddetli ağrıları gideren ve ateşi düşüren bir ilaçtır.',
    nasil_etki_eder: 'Beyinde ağrı ve ateşe yol açan maddelerin (prostaglandinlerin) yapımını azaltır; mideyi tahriş etmez.',
    ne_icin: ['Baş ağrısı, diş ağrısı, kas ağrıları', 'Adet sancısı', 'Soğuk algınlığı ve gripte ateş ve ağrı'],
    kullanim: ['Yetişkinler: 1-2 tablet, en az 4 saat arayla', 'Günde en fazla 8 tablet (4 gram) aşılmamalı', 'Tablet bir bardak su ile yutulur'],
    ne_zaman: 'Aç ya da tok alınabilir; mide hassasiyeti olanlar yemekle alabilir.',
    dikkat: ['Parasetamol içeren başka ilaçlarla (soğuk algınlığı ilaçları vb.) birlikte kullanılmamalı; toplam doz aşılabilir', 'Düzenli alkol kullananlarda ve karaciğer hastalarında karaciğer hasarı riski artar', 'Önerilen dozdan fazla alındıysa belirti olmasa bile hemen doktora başvurulmalı'],
    yan_etkiler_sik: ['Önerilen dozda yan etki nadirdir'],
    yan_etkiler_ciddi: ['Deride kızarıklık, kabarma, yüzde/boğazda şişme (alerjik reaksiyon)', 'Gözlerde ve ciltte sararma, koyu idrar'],
    kimler_kullanmamali: ['Parasetamole alerjisi olanlar', 'Ağır karaciğer yetmezliği olanlar', 'Böbrek hastalığı, düşük kilo veya uzun süreli kullanım durumunda hekime danışılmalı'],
    etkilesimler: ['Varfarin gibi kan sulandırıcılarla düzenli kullanımda kanama riski artabilir', 'Alkol karaciğer üzerindeki zararı artırır'],
    gebelik_emzirme: 'Gerektiğinde en düşük etkili dozda ve en kısa süre kullanılabilir; yine de hekime danışılmalıdır.',
    cocuk_yasli: 'Tablet formu genellikle 12 yaş üstü içindir; küçük çocuklarda kiloya uygun şurup tercih edilir.',
    saklama: '25°C altındaki oda sıcaklığında, çocukların göremeyeceği yerde saklayın.',
    ne_zaman_doktora: 'Ağrı 5 günden, ateş 3 günden uzun sürerse ya da şikâyetler artarsa doktora başvurun.',
    eczaci_onerileri: ['Hastanın aynı anda kullandığı grip/soğuk algınlığı ilaçlarını sorun; çoğu parasetamol içerir', 'Ateşte bol sıvı alımını ve dinlenmeyi önerin', 'Dozlar arasında en az 4 saat bırakılması gerektiğini vurgulayın'],
    hastaya_sorun: ['Başka ağrı kesici ya da grip ilacı kullanıyor musunuz?', 'Karaciğer hastalığınız var mı, düzenli alkol kullanıyor musunuz?', 'Kan sulandırıcı kullanıyor musunuz?'],
    birlikte_onerilebilir: [
      { urun: 'Dijital ateş ölçer', neden: 'Ateşin takibi için', arama: 'termometre' },
      { urun: 'C vitamini / çinko', neden: 'Soğuk algınlığı döneminde destek', arama: 'vitamin' },
      { urun: 'Boğaz pastili', neden: 'Eşlik eden boğaz ağrısı için', arama: 'pastil' }
    ],
    sik_sorulan: [
      { soru: 'Aç karnına alınabilir mi?', cevap: 'Evet, parasetamol mideyi tahriş etmez; aç ya da tok alınabilir.' },
      { soru: 'Ne kadar sürede etki eder?', cevap: 'Genellikle 30-60 dakika içinde etkisi başlar.' },
      { soru: 'İbuprofen ile birlikte alınabilir mi?', cevap: 'Bazı durumlarda dönüşümlü kullanılabilir ama bunun için hekime veya eczacıya danışılmalıdır.' }
    ]
  },
  'Voltaren Emulgel 50g': {
    ozet: 'Diklofenak içeren, kas ve eklem ağrılarında ağrılı bölgeye sürülerek kullanılan ağrı kesici ve iltihap giderici jeldir.',
    nasil_etki_eder: 'Deriden emilerek uygulandığı bölgede ağrı ve iltihaba yol açan maddelerin yapımını azaltır.',
    ne_icin: ['Burkulma, incinme, ezilme gibi spor yaralanmaları', 'Bel, sırt ve boyun ağrıları, kas tutulmaları', 'Tendon iltihabı', 'Diz ve el parmaklarındaki hafif eklem kireçlenmesi ağrısı'],
    kullanim: ['Günde 3-4 kez ağrılı bölgeye ince bir tabaka sürülür ve hafifçe ovulur', 'Uygulamadan sonra eller yıkanır (tedavi edilen bölge eller değilse)', 'Doktor önermedikçe 1 haftadan uzun kullanılmaz'],
    ne_zaman: 'Günün herhangi bir saatinde, düzenli aralıklarla uygulanabilir.',
    dikkat: ['Yaralı, tahriş olmuş veya egzamalı deriye ve gözlere, ağız içine sürülmemeli', 'Hava geçirmeyen (kapalı) bandaj altında kullanılmamalı', 'Uygulanan bölge doğrudan güneş ışığına ve solaryuma maruz bırakılmamalı'],
    yan_etkiler_sik: ['Uygulama yerinde kızarıklık, kaşıntı, yanma'],
    yan_etkiler_ciddi: ['Nefes darlığı, hırıltı (özellikle astımı olanlarda)', 'Yaygın döküntü, yüzde ya da dudaklarda şişme'],
    kimler_kullanmamali: ['Diklofenak, aspirin veya diğer ağrı kesicilere (NSAİİ) alerjisi olanlar', 'Bu ilaçları alınca astım krizi, ürtiker veya burun akıntısı olanlar', '14 yaş altındaki çocuklar (doktor önermedikçe)'],
    etkilesimler: ['Deriden az emildiği için etkileşim riski düşüktür; ağızdan ağrı kesici kullananlar eczacıya danışmalı'],
    gebelik_emzirme: 'Gebeliğin son 3 ayında kullanılmamalıdır; ilk 6 ayda ve emzirmede yalnızca hekim önerisiyle kullanılır. Emziren anneler göğüs bölgesine sürmemelidir.',
    cocuk_yasli: '14 yaş altında önerilmez. Yaşlılarda olağan şekilde kullanılabilir.',
    saklama: '30°C altındaki oda sıcaklığında, kapağı kapalı saklayın.',
    ne_zaman_doktora: 'Ağrı 1 hafta içinde geçmezse ya da kötüleşirse doktora başvurun.',
    eczaci_onerileri: ['Yeni burkulmalarda ilk 48 saatte soğuk uygulama ve dinlenmeyi önerin', 'Jeli sürdükten sonra bölgeyi kapatmadan kurumasını bekleyin', 'Ağızdan ağrı kesiciyle aynı anda yoğun kullanımdan kaçının'],
    hastaya_sorun: ['Ağrı kesicilere karşı alerjiniz ya da astımınız var mı?', 'Hamile misiniz ya da emziriyor musunuz?', 'Ağrı ne zaman başladı, şişlik veya morarma var mı?'],
    birlikte_onerilebilir: [
      { urun: 'Elastik bandaj', neden: 'Burkulmada bölgeyi desteklemek için', arama: 'bandaj' },
      { urun: 'Soğuk / sıcak jel paket', neden: 'Yeni yaralanmada soğuk, kas tutulmasında sıcak uygulama', arama: 'jel paket' },
      { urun: 'Dizlik / bileklik', neden: 'Eklem desteği için', arama: 'dizlik' }
    ],
    sik_sorulan: [
      { soru: 'Masaj yapınca daha mı iyi etki eder?', cevap: 'Hafifçe ovmak yeterlidir; sert masaj gerekmez.' },
      { soru: 'Ağızdan ağrı kesiciyle birlikte kullanılabilir mi?', cevap: 'Kısa süreli kullanımda genellikle sorun olmaz, ancak eczacıya veya hekime danışılmalıdır.' },
      { soru: 'Üstüne sıcak su torbası koyabilir miyim?', cevap: 'Önerilmez; ısı ve kapatma emilimi artırır ve cildi tahriş edebilir.' }
    ]
  },
  'Talcid 500mg 20 Tablet': {
    ozet: 'Hidrotalsit içeren, mide asidini nötralize ederek mide yanması ve ekşimeyi hızla rahatlatan çiğneme tabletidir.',
    nasil_etki_eder: 'Midedeki fazla asidi bağlayarak etkisizleştirir ve mide zarını korur.',
    ne_icin: ['Mide yanması, ekşime', 'Asit kaynaklı hazımsızlık ve mide ağrısı', 'Reflü belirtilerinin kısa süreli rahatlatılması'],
    kullanim: ['Tablet iyice çiğnenerek ya da ağızda dağıtılarak alınır', 'Yetişkinlerde genellikle 1-2 tablet', 'Prospektüsteki günlük en yüksek doz aşılmamalı'],
    ne_zaman: 'Yemeklerden 1-2 saat sonra ve yatmadan önce ya da şikâyet olduğunda alınır.',
    dikkat: ['Diğer ilaçlarla arasında 1-2 saat bırakılmalı; emilimlerini azaltabilir', 'Meyve suyu, şarap gibi asitli içeceklerle aynı anda alınmamalı', 'Uzun süreli ve yüksek dozda kullanımda hekime danışılmalı'],
    yan_etkiler_sik: ['Yumuşak dışkı veya ishal'],
    yan_etkiler_ciddi: ['Siyah veya kanlı dışkı, kanlı kusma (ilaçtan değil, altta yatan hastalıktan olabilir)'],
    kimler_kullanmamali: ['Ağır böbrek yetmezliği olanlar', 'Kanda fosfat düşüklüğü olanlar', 'Alüminyum veya magnezyuma alerjisi olanlar'],
    etkilesimler: ['Tetrasiklin ve kinolon grubu antibiyotikler, demir, digoksin gibi ilaçların emilimini azaltır', 'Asitli içecekler alüminyum emilimini artırabilir'],
    gebelik_emzirme: 'Kısa süreli ve önerilen dozda kullanılabilir; uzun süreli kullanım için hekime danışılmalıdır.',
    cocuk_yasli: '12 yaş altında hekim önerisi olmadan kullanılmamalıdır.',
    saklama: '25°C altındaki oda sıcaklığında saklayın.',
    ne_zaman_doktora: 'Şikâyetler 2 haftadan uzun sürerse, kilo kaybı, yutma güçlüğü ya da siyah dışkı olursa doktora başvurun.',
    eczaci_onerileri: ['Yatmadan 2-3 saat önce yemek yemeyi bırakmayı önerin', 'Yağlı, baharatlı yiyecek, kahve ve sigaranın şikâyetleri artırdığını hatırlatın', 'Sık tekrarlayan şikâyetlerde doktor kontrolü önerin'],
    hastaya_sorun: ['Şikâyetiniz ne kadar zamandır var, ne sıklıkla oluyor?', 'Başka hangi ilaçları kullanıyorsunuz (özellikle antibiyotik, demir)?', 'Böbrek hastalığınız var mı?'],
    birlikte_onerilebilir: [
      { urun: 'Probiyotik', neden: 'Sindirim sistemini desteklemek için', arama: 'probiyotik' },
      { urun: 'Sindirim enzimi', neden: 'Hazımsızlık ve şişkinlikte', arama: 'enzim' }
    ],
    sik_sorulan: [
      { soru: 'Ne kadar sürede etki eder?', cevap: 'Genellikle birkaç dakika içinde rahatlama sağlar.' },
      { soru: 'Diğer ilaçlarımla aynı anda alabilir miyim?', cevap: 'Diğer ilaçlarınızla arasında 1-2 saat bırakmanız önerilir.' }
    ]
  }
};

function ornekleriYukle(baglam) {
  const { db, ayarOku, ayarYaz } = baglam || require('./db');
  if (ayarOku('urun_rehberi_ornek_v1')) return;
  const ekle = db.prepare(`INSERT OR IGNORE INTO urun_rehberi (ilac_id, veri, kaynak, olusturan) SELECT id, ?, 'ornek', 'Eczam örnek içerik' FROM ilaclar WHERE ad = ?`);
  for (const [ad, veri] of Object.entries(ORNEKLER)) ekle.run(JSON.stringify(normalize(veri)), ad);
  ayarYaz('urun_rehberi_ornek_v1', '1');
}

module.exports = { SEMA, TALIMAT, normalize, bosMu, yapayZekaIleOlustur, katalogEslestir, ornekleriYukle, LISTE_ALANLARI, METIN_ALANLARI, ORNEKLER };
