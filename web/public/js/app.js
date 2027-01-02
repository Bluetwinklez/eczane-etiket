/* exported SayfaIsleri */
// Menu gruplara ayrilir; grup basliklari yalnizca gorunur ogesi olan gruplar icin cizilir
const NAV = [
  { key: 'anasayfa', label: WebDil.t("Ana Sayfa"), grup: '' },
  { key: 'telefon-bagla', label: WebDil.t('Telefonu Bağla'), grup: '', roles: ['admin'] },
  { key: 'satis', label: WebDil.t("Satış (POS)"), grup: WebDil.t("Satış") },
  { key: 'recete-oku', label: WebDil.t("Reçete Oku"), grup: WebDil.t("Satış") },
  { key: 'recete-kontrol', label: WebDil.t("Reçete Kontrol"), grup: WebDil.t("Satış") },
  { key: 'iadeler', label: WebDil.t("Satış İadeleri"), grup: WebDil.t("Satış"), roles: ['admin', 'eczaci'] },
  { key: 'kasa-kapanisi', label: WebDil.t("Kasa Kapanışı"), grup: WebDil.t("Satış") },
  { key: 'hediye-cekleri', label: WebDil.t("Hediye Çekleri"), grup: WebDil.t("Satış") },
  { key: 'ozel-sigorta', label: WebDil.t("Özel Sigorta"), grup: WebDil.t("Satış"), roles: ['admin', 'eczaci'] },
  { key: 'kampanyalar', label: WebDil.t("Kampanyalar"), grup: WebDil.t("Satış") },
  { key: 'veresiye', label: WebDil.t("Veresiye Defteri"), grup: WebDil.t("Satış") },
  { key: 'ilaclar', label: WebDil.t("Stok ve Miat"), grup: WebDil.t("Stok") },
  { key: 'stok', label: WebDil.t("Stok Hareketleri"), grup: WebDil.t("Stok") },
  { key: 'stok-analizi', label: WebDil.t("Stok Analizi"), grup: WebDil.t("Stok"), roles: ['admin', 'eczaci'] },
  { key: 'zam-gunu', label: WebDil.t("Zam günü hazırlığı"), grup: WebDil.t("Stok"), roles: ['admin', 'eczaci'] },
  { key: 'mal-kabul', label: WebDil.t("Mal Kabul"), grup: WebDil.t("Stok"), roles: ['admin', 'eczaci'] },
  { key: 'alis-kokpiti', label: WebDil.t('Alış kokpiti'), grup: WebDil.t('Alış'), roles: ['admin', 'eczaci'] },
  { key: 'faturalar', label: WebDil.t("Alış Faturaları"), grup: WebDil.t("Stok"), roles: ['admin', 'eczaci'] },
  { key: 'siparisler', label: WebDil.t("Siparişler"), grup: WebDil.t("Stok"), roles: ['admin', 'eczaci'] },
  { key: 'tedarikciler', label: WebDil.t("Tedarikçiler"), grup: WebDil.t("Stok") },
  { key: 'sayim', label: WebDil.t("Stok Sayımı"), grup: WebDil.t("Stok"), roles: ['admin', 'eczaci'] },
  { key: 'transferler', label: WebDil.t("Şube Transferleri"), grup: WebDil.t("Stok"), roles: ['admin', 'eczaci'] },
  { key: 'etiketler', label: WebDil.t("Raf Etiketleri"), grup: WebDil.t("Stok") },
  { key: 'kalite', label: WebDil.t("Kalite & Soğuk Zincir"), grup: WebDil.t("Stok") },
  { key: 'depo-iade', label: WebDil.t("Depoya İade"), grup: WebDil.t("Stok"), roles: ['admin', 'eczaci'] },
  { key: 'ilac-karti', label: WebDil.t("İlaç Kartı"), grup: WebDil.t("Stok") },
  { key: 'gezgin', label: WebDil.t("Kategori Gezgini"), grup: WebDil.t("Stok") },
  { key: 'karsilastir', label: WebDil.t("Müstahzar Karşılaştırma"), grup: WebDil.t("Stok") },
  { key: 'musteriler', label: WebDil.t("Müşteriler"), grup: WebDil.t("Müşteri & Eczacılık") },
  { key: 'hatirlatmalar', label: WebDil.t("Kronik ilaç takvimi"), grup: WebDil.t("Hastalar") },
  { key: 'istekler', label: WebDil.t("İstek / Eksik Defteri"), grup: WebDil.t("Müşteri & Eczacılık") },
  { key: 'emanetler', label: WebDil.t("Emanet Defteri"), grup: WebDil.t("Müşteri & Eczacılık"), roles: ['admin', 'eczaci'] },
  { key: 'ilac-tespit', label: WebDil.t("İlaç Tespit"), grup: WebDil.t("Müşteri & Eczacılık") },
  { key: 'hesaplamalar', label: WebDil.t("Hesaplamalar"), grup: WebDil.t("Müşteri & Eczacılık") },
  { key: 'hasta-takip', label: WebDil.t("Hasta Takibi"), grup: WebDil.t("Müşteri & Eczacılık") },
  { key: 'sut', label: 'SUT / ICD-10', grup: WebDil.t("Müşteri & Eczacılık") },
  { key: 'its', label: WebDil.t("İTS Defteri"), grup: WebDil.t("Müşteri & Eczacılık"), roles: ['admin', 'eczaci'] },
  { key: 'uts', label: WebDil.t("ÜTS Defteri"), grup: WebDil.t("Müşteri & Eczacılık"), roles: ['admin', 'eczaci'] },
  { key: 'kamu-baglanti', label: WebDil.t("Medula & İTS Bağlantısı"), grup: WebDil.t("Müşteri & Eczacılık"), roles: ['admin', 'eczaci'] },
  { key: 'etkilesimler', label: WebDil.t("İlaç Etkileşimleri"), grup: WebDil.t("Müşteri & Eczacılık") },
  { key: 'bildirimler', label: WebDil.t("Bildirimler / SMS"), grup: WebDil.t("Müşteri & Eczacılık") },
  { key: 'sgk-donem', label: WebDil.t('SGK Dönem Kapanışı'), grup: WebDil.t('Rapor'), roles: ['admin', 'eczaci'] },
  { key: 'raporlar', label: WebDil.t("Raporlar"), grup: WebDil.t("Rapor"), roles: ['admin', 'eczaci'] },
  { key: 'analiz', label: WebDil.t("Satış Analizi & Hedef"), grup: WebDil.t("Rapor") },
  { key: 'sgk-mali', label: WebDil.t('SGK Alacakları'), grup: WebDil.t('Rapor'), roles: ['admin', 'eczaci'] },
  { key: 'muhasebe', label: WebDil.t("Muhasebe"), grup: WebDil.t("Rapor"), roles: ['admin', 'eczaci'] },
  { key: 'e-arsiv', label: WebDil.t("e-Arşiv Faturalar"), grup: WebDil.t("Rapor"), roles: ['admin', 'eczaci'] },
  { key: 'giderler', label: WebDil.t("Giderler"), grup: WebDil.t("Rapor"), roles: ['admin', 'eczaci'] },
  { key: 'cek-senet', label: WebDil.t("Çek / Senet"), grup: WebDil.t("Rapor"), roles: ['admin', 'eczaci'] },
  { key: 'banka-mutabakati', label: WebDil.t("Banka Mutabakatı"), grup: WebDil.t("Rapor"), roles: ['admin', 'eczaci'] },
  { key: 'gorevler', label: WebDil.t("Görevler"), grup: WebDil.t("Ekip") },
  { key: 'vardiya', label: WebDil.t("Vardiya Çizelgesi"), grup: WebDil.t("Ekip") },
  { key: 'nobetler', label: WebDil.t("Nöbetçi Takvimi"), grup: WebDil.t("Ekip") },
  { key: 'kullanicilar', label: WebDil.t("Kullanıcılar"), grup: WebDil.t("Yönetim"), roles: ['admin'] },
  { key: 'subeler', label: WebDil.t("Şubeler"), grup: WebDil.t("Yönetim"), roles: ['admin'] },
  { key: 'yedekleme', label: WebDil.t("Yedekleme"), grup: WebDil.t("Yönetim"), roles: ['admin'] },
  { key: 'veri-tasima', label: WebDil.t("Veri Taşıma"), grup: WebDil.t("Yönetim"), roles: ['admin'] },
  { key: 'islem-kaydi', label: WebDil.t("İşlem Kaydı"), grup: WebDil.t("Yönetim"), roles: ['admin'] },
  { key: 'sistem', label: WebDil.t("Sistem Durumu"), grup: WebDil.t("Yönetim"), roles: ['admin'] },
  { key: 'destek', label: WebDil.t("Destek / Hata Bildir"), grup: WebDil.t("Yönetim") }
];

const TITLES = {
  anasayfa: WebDil.t("Günün Özeti"),
  ilaclar: WebDil.t("Stok ve Miat Listesi"),
  stok: WebDil.t("Stok Hareketleri"),
  sayim: WebDil.t("Stok Sayımı"),
  transferler: WebDil.t("Şubeler Arası Transfer"),
  etiketler: WebDil.t("Raf / Fiyat Etiketleri"),
  kalite: WebDil.t("Kalite: Soğuk Zincir, Geri Çağırma, İmha"),
  'depo-iade': WebDil.t("Depoya İade (miadı yaklaşanlar)"),
  satis: WebDil.t("Satış (POS)"),
  'recete-oku': WebDil.t("Reçete Oku (fotoğraftan)"),
  'recete-kontrol': WebDil.t("Reçete Kontrol (rapor, tanı, doz)"),
  'stok-analizi': WebDil.t("Stok Analizi (çok satan, satmayan, SKT)"),
  'zam-gunu': WebDil.t("Zam günü hazırlığı"),
  iadeler: WebDil.t("Satış İadeleri"),
  musteriler: WebDil.t("Müşteriler"),
  hatirlatmalar: WebDil.t("Kronik ilaç takvimi"),
  istekler: WebDil.t("İstek / Eksik Defteri"),
  emanetler: WebDil.t("Emanet İlaç Defteri"),
  tedarikciler: WebDil.t("Tedarikçiler"),
  siparisler: WebDil.t("Siparişler"),
  'mal-kabul': WebDil.t("Mal Kabul (İrsaliye / Fatura)"),
  faturalar: WebDil.t("Alış Faturaları"),
  'alis-kokpiti': WebDil.t('Alış kokpiti'),
  'sgk-donem': WebDil.t('SGK Dönem Kapanışı'),
  raporlar: WebDil.t("Raporlar"),
  analiz: WebDil.t("Satış Analizi ve Hedef"),
  'kasa-kapanisi': WebDil.t("Kasa Kapanışı"),
  'hediye-cekleri': WebDil.t("Hediye Çekleri"),
  'banka-mutabakati': WebDil.t("Banka Mutabakatı"),
  'ozel-sigorta': WebDil.t("Özel Sigorta"),
  'ilac-karti': WebDil.t("İlaç Kartı"),
  gezgin: WebDil.t("Kategori Gezgini"),
  karsilastir: WebDil.t("Müstahzar Karşılaştırma"),
  'ilac-tespit': WebDil.t("İlaç Tespit"),
  hesaplamalar: WebDil.t("Hesaplamalar"),
  'hasta-takip': WebDil.t("Hasta Takibi (rapor ve ölçüm)"),
  sut: WebDil.t("SUT / ICD-10 muafiyet ve SGK listeleri"),
  its: WebDil.t("İTS / Karekod Defteri"),
  uts: WebDil.t("ÜTS Bildirim Defteri"),
  'sgk-mali': WebDil.t('SGK Alacakları'),
  muhasebe: WebDil.t("Muhasebe"),
  'e-arsiv': WebDil.t("e-Arşiv Faturalar"),
  giderler: WebDil.t("Giderler"),
  'cek-senet': WebDil.t("Çek / Senet Takibi"),
  'kamu-baglanti': WebDil.t("Medula & İTS Bağlantısı"),
  kampanyalar: WebDil.t("Kampanyalar"),
  veresiye: WebDil.t("Veresiye Defteri"),
  etkilesimler: WebDil.t("İlaç Etkileşimleri"),
  gorevler: WebDil.t("Görevler"),
  nobetler: WebDil.t("Nöbetçi Takvimi"),
  vardiya: WebDil.t("Personel Vardiya Çizelgesi"),
  bildirimler: WebDil.t("Bildirimler"),
  kullanicilar: WebDil.t("Kullanıcılar"),
  subeler: WebDil.t("Şubeler"),
  yedekleme: WebDil.t("Yedekleme"),
  'veri-tasima': WebDil.t("Veri Taşıma (başka programdan aktar)"),
  'islem-kaydi': WebDil.t("İşlem Kaydı"),
  'telefon-bagla': WebDil.t('Telefonu Bağla'),
  sistem: WebDil.t("Sistem Durumu"),
  destek: WebDil.t("Destek / Hata Bildir")
};

let CURRENT_USER = null;

function menuIcinRolUygunMu(item) {
  if (item.key === 'telefon-bagla' && !CURRENT_USER.telefon_bagla) return false;
  return !item.roles || item.roles.includes(CURRENT_USER.rol);
}

// Üst kategori sekmeleri ve her kategorinin 2. satırdaki sayfa sırası
const KATEGORILER = [
  { key: 'anasayfa', label: WebDil.t('Ana Sayfa'), sayfalar: ['anasayfa'] },
  { key: 'satis', label: WebDil.t('Satış'), sayfalar: ['satis', 'kasa-kapanisi', 'veresiye', 'iadeler', 'recete-oku', 'recete-kontrol', 'kampanyalar', 'hediye-cekleri', 'ozel-sigorta'] },
  { key: 'stok', label: WebDil.t('Stok'), sayfalar: ['ilaclar', 'stok', 'sayim', 'stok-analizi', 'etiketler', 'zam-gunu', 'transferler', 'kalite', 'ilac-karti', 'gezgin', 'karsilastir'] },
  { key: 'alis', label: WebDil.t('Alış'), sayfalar: ['siparisler', 'tedarikciler', 'depo-iade'] },
  { key: 'hastalar', label: WebDil.t('Hastalar'), sayfalar: ['musteriler', 'hatirlatmalar', 'hasta-takip', 'istekler', 'emanetler', 'etkilesimler', 'ilac-tespit', 'hesaplamalar', 'sut', 'bildirimler'] },
  { key: 'fatura', label: WebDil.t('Fatura'), sayfalar: ['faturalar', 'mal-kabul', 'alis-kokpiti', 'e-arsiv'] },
  { key: 'para', label: WebDil.t('Para'), sayfalar: ['muhasebe', 'giderler', 'banka-mutabakati', 'cek-senet', 'sgk-mali', 'sgk-donem', 'raporlar', 'analiz'] },
  { key: 'yonetim', label: WebDil.t('Yönetim'), sayfalar: ['sistem', 'kullanicilar', 'subeler', 'yedekleme', 'veri-tasima', 'islem-kaydi', 'telefon-bagla', 'kamu-baglanti', 'its', 'uts', 'gorevler', 'vardiya', 'nobetler', 'destek'] }
];
const SEKME_KISAYOL = { satis: 'F2' };
const KATEGORI_SAYAC = { stok: 'ilaclar', fatura: 'faturalar' };
const KATEGORI_SON_SAYFA = new Map();
const sonSayaclar = {
  ilaclar: { sayi: 0, sinif: 'sekme-sayac--uyari' },
  faturalar: { sayi: 0, sinif: 'sekme-sayac--uyari' }
};
let aktifKategoriKey = 'anasayfa';
let altSekmeRaf = 0;

function trKatla(metin) {
  return String(metin || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function sayfaninKategorisi(key) {
  return KATEGORILER.find((kat) => kat.sayfalar.includes(key)) || KATEGORILER[0];
}

function kategoriSayfalari(kat) {
  return kat.sayfalar
    .map((k) => NAV.find((n) => n.key === k))
    .filter((n) => n && menuIcinRolUygunMu(n));
}

function kategoriHedefSayfasi(kat) {
  const uygun = kategoriSayfalari(kat);
  if (!uygun.length) return '';
  const son = KATEGORI_SON_SAYFA.get(kat.key);
  return uygun.some((n) => n.key === son) ? son : uygun[0].key;
}

// Kullanıcının 2. satırın başına sabitlediği sayfalar (en çok 6); bu bilgisayarda kullanıcı başına saklanır.
const EN_COK_SABIT = 6;
const ONTANIMLI_SABIT = [];
const SABITLENEMEZ = new Set(['anasayfa']);
const sabitAnahtari = () => 'eczam:sabit-sayfalar:' + (CURRENT_USER?.id ?? '');
function sabitSayfalar() {
  try {
    const liste = JSON.parse(localStorage.getItem(sabitAnahtari()));
    return Array.isArray(liste) ? liste.filter((k) => !SABITLENEMEZ.has(k)).slice(0, EN_COK_SABIT) : ONTANIMLI_SABIT;
  } catch {
    return ONTANIMLI_SABIT;
  }
}
function sabitDugmesiniGuncelle(key) {
  const dugme = document.getElementById('sabitle-btn');
  if (!dugme) return;
  dugme.hidden = SABITLENEMEZ.has(key) || !NAV.some((n) => n.key === key && menuIcinRolUygunMu(n));
  if (dugme.hidden) return;
  const sabit = sabitSayfalar().includes(key);
  dugme.dataset.sayfa = key;
  dugme.setAttribute('aria-pressed', String(sabit));
  dugme.textContent = WebDil.t(sabit ? 'Sabitlemeyi kaldır' : 'Üste sabitle');
}
function sabitDegistir(key) {
  const liste = sabitSayfalar().filter((k) => NAV.some((n) => n.key === k && menuIcinRolUygunMu(n)));
  if (!liste.includes(key) && liste.length >= EN_COK_SABIT) {
    UI.toast(WebDil.t('En çok {n} sayfa sabitlenebilir; önce birini kaldırın.', { n: EN_COK_SABIT }), 'error');
    return;
  }
  try {
    localStorage.setItem(sabitAnahtari(), JSON.stringify(liste.includes(key) ? liste.filter((k) => k !== key) : [...liste, key]));
  } catch {
    UI.toast(WebDil.t('Bu tarayıcıda saklama kapalı; sayfa sabitlenemedi.'), 'error');
    return;
  }
  navOlustur();
  aktifLinkiGuncelle(key);
}

function sayacSpanHtml(anahtar, ozellik) {
  const veri = sonSayaclar[anahtar] || { sayi: 0, sinif: 'sekme-sayac--uyari' };
  const metin = veri.sayi > 99 ? '99+' : (veri.sayi ? String(veri.sayi) : '');
  const baslik = anahtar === 'faturalar' ? ` title="${WebDil.t('Onay bekleyen faturaları göster')}"` : '';
  return `<span class="sekme-sayac ${veri.sinif}" ${ozellik}${baslik}${veri.sayi ? '' : ' hidden'}>${metin}</span>`;
}

function altSekmeBagHtml(item, sabit = false) {
  const tus = SEKME_KISAYOL[item.key] ? `<span class="sekme-tus">${SEKME_KISAYOL[item.key]}</span>` : '';
  const sayac = item.key === 'ilaclar' || item.key === 'faturalar'
    ? sayacSpanHtml(item.key, `data-sekme-sayac="${item.key}"`)
    : '';
  const ekSinif = sabit ? ' alt-sekme-sabit' : '';
  return `<a class="ust-sekme alt-sekme${ekSinif}" href="#${item.key}" data-key="${item.key}" title="${item.label}"><span>${item.label}</span>${tus}${sayac}</a>`;
}

function kategoriSatiriniCiz() {
  const katNav = document.getElementById('nav-kategoriler');
  if (!katNav) return;
  katNav.innerHTML = KATEGORILER.map((kat) => {
    const hedef = kategoriHedefSayfasi(kat);
    if (!hedef) return '';
    const sayacAnahtar = KATEGORI_SAYAC[kat.key];
    const sayac = sayacAnahtar ? sayacSpanHtml(sayacAnahtar, `data-kategori-sayac="${kat.key}"`) : '';
    return `<a class="ust-sekme kategori-sekme" href="#${hedef}" data-kategori="${kat.key}" data-key="${hedef}"><span>${kat.label}</span>${sayac}</a>`;
  }).join('');
}

function altSekmeSatiriniCiz(katKey) {
  const nav = document.getElementById('nav');
  if (!nav) return;
  const kat = KATEGORILER.find((k) => k.key === katKey) || KATEGORILER[0];
  const katOgeleri = kategoriSayfalari(kat);
  if (nav.dataset) nav.dataset.kategori = kat.key;
  if (katOgeleri.length <= 1) {
    nav.innerHTML = '';
    nav.hidden = true;
    return;
  }
  const sabitKeys = sabitSayfalar();
  const sabitOgeler = sabitKeys
    .map((k) => NAV.find((n) => n.key === k))
    .filter((n) => n && menuIcinRolUygunMu(n));
  const sabitSet = new Set(sabitOgeler.map((n) => n.key));
  const kalanOgeler = katOgeleri.filter((n) => !sabitSet.has(n.key));
  const ayrac = sabitOgeler.length && kalanOgeler.length
    ? '<span class="alt-sekme-ayrac" aria-hidden="true"></span>'
    : '';
  nav.innerHTML =
    sabitOgeler.map((item) => altSekmeBagHtml(item, true)).join('') +
    ayrac +
    kalanOgeler.map((item) => altSekmeBagHtml(item, false)).join('') +
    `<details class="alt-diger" id="nav-diger" hidden><summary class="ust-sekme alt-sekme">${WebDil.t('Diğer sayfalar')}<span class="diger-ok" aria-hidden="true">▾</span></summary><div class="diger-menu" role="group" aria-label="${WebDil.t('Diğer sayfalar')}"></div></details>`;
  nav.hidden = false;
}

function tamMenuCiz() {
  const govde = document.getElementById('tam-menu-govde');
  if (!govde) return;
  const bolumler = KATEGORILER.map((kat) => {
    const ogeler = kategoriSayfalari(kat);
    if (!ogeler.length) return '';
    const linkler = ogeler.map((item) => {
      const tus = SEKME_KISAYOL[item.key] ? `<span class="sekme-tus">${SEKME_KISAYOL[item.key]}</span>` : '';
      const sayac = item.key === 'ilaclar' || item.key === 'faturalar'
        ? sayacSpanHtml(item.key, `data-tam-sayac="${item.key}"`)
        : '';
      return `<a class="tam-menu-oge" href="#${item.key}" data-key="${item.key}" data-arama="${trKatla(item.label + ' ' + kat.label)}"><span>${item.label}</span>${tus}${sayac}</a>`;
    }).join('');
    return `<section class="tam-menu-kategori" data-tam-kategori="${kat.key}"><h2>${kat.label}</h2><div class="tam-menu-liste">${linkler}</div></section>`;
  }).join('');
  govde.innerHTML = bolumler +
    `<p class="tam-menu-bos" id="tam-menu-bos" hidden>${WebDil.t('Eşleşen sayfa yok')}</p>` +
    `<div class="tam-menu-eylem"><button type="button" class="tam-menu-hizli-satis" id="tam-menu-hizli-satis">${Ikon.svg('satis')}<span>${WebDil.t('Hızlı satış')}</span></button></div>`;
}

const ALT_SEKME_SINIRI = 8;
const altSekmeSirasi = new WeakMap();

function altSekmeTasmaAyarla() {
  const nav = document.getElementById('nav');
  if (!nav || nav.hidden) return;
  const diger = document.getElementById('nav-diger');
  const menu = diger?.querySelector('.diger-menu');
  if (!diger || !menu) return;
  const ayrac = nav.querySelector('.alt-sekme-ayrac');

  // Etkin bağlantı arada kalsa da ilk çizimdeki sırayı koru.
  if (!altSekmeSirasi.has(diger)) altSekmeSirasi.set(diger, [...nav.children]);
  const sira = altSekmeSirasi.get(diger);
  const odak = document.activeElement;
  const ozet = diger.querySelector('summary');
  const menuAcikti = diger.open;
  for (let i = sira.length - 2; i >= 0; i--) {
    const link = sira[i];
    if (link.parentElement !== menu) continue;
    link.classList.remove('diger-oge');
    link.classList.add('ust-sekme', 'alt-sekme');
    nav.insertBefore(link, sira[i + 1]);
  }
  diger.hidden = true;
  diger.open = false;
  if (ayrac) ayrac.hidden = false;

  const linkler = sira.filter((el) => el !== ayrac && el !== diger);
  let kalan = linkler.length;
  for (let i = kalan - 1; i >= 0; i--) {
    if (kalan <= ALT_SEKME_SINIRI && nav.scrollWidth <= nav.clientWidth) break;
    const link = linkler[i];
    if (link.classList.contains('active')) continue;
    diger.hidden = false;
    link.classList.remove('ust-sekme', 'alt-sekme');
    link.classList.add('diger-oge');
    menu.insertBefore(link, menu.firstElementChild);
    kalan--;
    if (ayrac) {
      ayrac.hidden = !nav.querySelector(':scope > a.alt-sekme-sabit') ||
        !nav.querySelector(':scope > a.alt-sekme:not(.alt-sekme-sabit)');
    }
  }
  if (menuAcikti && !diger.hidden) diger.open = true;
  if (odak === ozet && diger.hidden) nav.querySelector('a.active')?.focus();
  else if (linkler.includes(odak) && odak.parentElement === menu && !diger.open) ozet.focus();
  else if ((odak === ozet || linkler.includes(odak)) && document.activeElement !== odak) odak.focus();
}

function altSekmeTasmaPlanla() {
  if (altSekmeRaf || typeof requestAnimationFrame !== 'function') {
    altSekmeTasmaAyarla();
    return;
  }
  altSekmeRaf = requestAnimationFrame(() => {
    altSekmeRaf = 0;
    altSekmeTasmaAyarla();
  });
}

function navOlustur() {
  kategoriSatiriniCiz();
  altSekmeSatiriniCiz(aktifKategoriKey);
  tamMenuCiz();
  altSekmeTasmaAyarla();
  if (typeof SistemAraclari !== 'undefined') SistemAraclari.tasarimUygula();
}

function sayacElemaniniGuncelle(el, anahtar, sayi, sinif) {
  if (!el) return;
  el.hidden = !sayi;
  el.textContent = sayi > 99 ? '99+' : String(sayi);
  el.className = `sekme-sayac ${sinif}`;
  if (anahtar === 'faturalar') el.title = WebDil.t('Onay bekleyen faturaları göster');
}

function sekmeSayaciYaz(anahtar, sayi, sinif) {
  if (anahtar in sonSayaclar) {
    sonSayaclar[anahtar] = { sayi, sinif };
  }
  const el = document.querySelector(`[data-sekme-sayac="${anahtar}"]`);
  const once = el?.offsetWidth;
  sayacElemaniniGuncelle(el, anahtar, sayi, sinif);
  // Rozet sonradan gelince sekme genişler: sığmayan sayfa "Diğer sayfalar"a geçsin
  if (el && el.offsetWidth !== once) altSekmeTasmaPlanla();
  sayacElemaniniGuncelle(document.querySelector(`[data-tam-sayac="${anahtar}"]`), anahtar, sayi, sinif);
  const katKey = anahtar === 'ilaclar' ? 'stok' : (anahtar === 'faturalar' ? 'fatura' : '');
  if (katKey) {
    sayacElemaniniGuncelle(document.querySelector(`[data-kategori-sayac="${katKey}"]`), anahtar, sayi, sinif);
  }
}

function ustMenuRozetGuncelle(veri) {
  const ogeler = Array.isArray(veri?.ogeler) ? veri.ogeler : [];
  const stokKodlari = new Set(['kritik_stok', 'skt_gecmis', 'skt_yakin']);
  const adet = (deger) => Number.isSafeInteger(deger) && deger > 0 ? deger : 0;
  let stokSayi = 0;
  let stokKritik = false;
  for (const o of ogeler) {
    if (!stokKodlari.has(o.kod) || !adet(o.sayi)) continue;
    stokSayi += o.sayi;
    stokKritik ||= o.seviye === 'danger' || o.kod === 'kritik_stok';
  }
  sekmeSayaciYaz('ilaclar', stokSayi, stokKritik ? 'sekme-sayac--kritik' : 'sekme-sayac--uyari');
  // Fatura listesindeki "Onay bekleyen" ile aynı sayı; tıklanınca o faturalar açılır
  sekmeSayaciYaz('faturalar', adet(ogeler.find((o) => o.kod === 'fatura_onay_bekliyor')?.sayi), 'sekme-sayac--uyari');
}

// Telefondaki alt sekme cubugu: en sik kullanilan sayfalar + tum menuyu acan dugme
const ALT_CUBUK = ['anasayfa', 'satis', 'ilaclar', 'musteriler'];
function altCubukOlustur() {
  const cubuk = document.getElementById('alt-cubuk');
  cubuk.innerHTML =
    ALT_CUBUK.map((k) => NAV.find((n) => n.key === k))
      .filter((n) => n && menuIcinRolUygunMu(n))
      .map((n) => `<a href="#${n.key}" data-key="${n.key}" aria-label="${n.label}">${Ikon.svg(n.key)}<span>${n.label}</span></a>`)
      .join('') +
    `<button type="button" class="alt-menu" id="alt-menu-btn" aria-label="${WebDil.t('Tüm menü')}" aria-controls="tam-menu" aria-expanded="false">${Ikon.svg('menu')}</button>`;
  document.getElementById('alt-menu-btn').addEventListener('click', (e) => tamMenuAc(true, e.currentTarget));
}

let tamMenuyuAcan = null;
function tamMenuSuz(sorgu) {
  const aranan = trKatla(sorgu).trim();
  const bolumler = document.querySelectorAll('#tam-menu-govde .tam-menu-kategori');
  let gorunen = 0;
  for (const bolum of bolumler) {
    let katGorunen = 0;
    for (const link of bolum.querySelectorAll('a.tam-menu-oge')) {
      const eslesir = !aranan || (link.dataset.arama || '').includes(aranan);
      link.hidden = !eslesir;
      if (eslesir) katGorunen += 1;
    }
    bolum.hidden = katGorunen === 0;
    gorunen += katGorunen;
  }
  const bos = document.getElementById('tam-menu-bos');
  if (bos) bos.hidden = gorunen > 0;
}

function tamMenuAc(acik, acan = null) {
  const menu = document.getElementById('tam-menu');
  if (!menu) return;
  const onceAcik = !menu.hidden;
  if (onceAcik === acik) return;
  menu.hidden = !acik;
  document.body.classList.toggle('tam-menu-acik', acik);
  for (const id of ['menu-ac-btn', 'alt-menu-btn']) {
    document.getElementById(id)?.setAttribute('aria-expanded', String(acik));
  }
  if (acik) {
    tamMenuyuAcan = acan;
    const ara = document.getElementById('tam-menu-ara');
    if (ara) {
      ara.value = '';
      tamMenuSuz('');
      ara.focus();
    } else {
      (menu.querySelector('a.active') || menu.querySelector('a'))?.focus();
    }
  } else {
    if (menu.contains(document.activeElement) && tamMenuyuAcan?.getClientRects?.().length) tamMenuyuAcan.focus();
    tamMenuyuAcan = null;
  }
}

function aktifLinkiGuncelle(key) {
  const kat = sayfaninKategorisi(key);
  aktifKategoriKey = kat.key;
  if (kat.sayfalar.includes(key)) KATEGORI_SON_SAYFA.set(kat.key, key);

  document.querySelectorAll('#alt-cubuk a').forEach((a) => a.classList.toggle('aktif', a.dataset.key === key));

  // 1. satır: kategori bağlantısını son açılan sayfaya yönlendir ve etkin olanı işaretle
  document.querySelectorAll('#nav-kategoriler a.kategori-sekme').forEach((a) => {
    const k = KATEGORILER.find((item) => item.key === a.dataset.kategori);
    if (k) {
      const hedef = kategoriHedefSayfasi(k);
      if (hedef) {
        a.href = `#${hedef}`;
        a.dataset.key = hedef;
      }
    }
    const aktif = a.dataset.kategori === kat.key;
    a.classList.toggle('active', aktif);
    if (aktif) {
      a.setAttribute('aria-current', kategoriSayfalari(kat).length <= 1 ? 'page' : 'true');
    } else {
      a.removeAttribute('aria-current');
    }
  });

  // 2. satır: seçili kategorinin sayfalarını çiz (tek sayfalı kategoride gizli)
  // Aynı kategoride satır yeniden çizilmez: klavye odağı ve tıklanan sekme yerinde kalır
  const ayniKategori = document.getElementById('nav')?.dataset?.kategori === kat.key;
  if (!ayniKategori) altSekmeSatiriniCiz(kat.key);
  document.querySelectorAll('#nav a').forEach((a) => {
    const aktif = a.dataset.key === key;
    a.classList.toggle('active', aktif);
    if (aktif) {
      a.setAttribute('aria-current', 'page');
    } else {
      a.removeAttribute('aria-current');
    }
  });
  altSekmeTasmaAyarla();

  // Telefon tam ekran menüdeki etkin sayfa işareti
  document.querySelectorAll('#tam-menu a.tam-menu-oge').forEach((a) => {
    const aktif = a.dataset.key === key;
    a.classList.toggle('active', aktif);
    if (aktif) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  // Hızlı satış düğmesi satış sayfasında gizlenir
  const ustHs = document.getElementById('nav-hizli-satis');
  if (ustHs) ustHs.hidden = key === 'satis';
  const tamHs = document.getElementById('tam-menu-hizli-satis');
  if (tamHs) tamHs.hidden = key === 'satis';

  document.querySelectorAll('[data-sayfa-eylemi]').forEach((link) => {
    const hedef = link.hash.slice(1).split('?')[0];
    link.hidden = link.dataset.sayfaEylemi !== key || !NAV.some((oge) => oge.key === hedef && menuIcinRolUygunMu(oge));
  });
  // "Yeni satış" yalnız ana sayfanın ana işidir; diğer sayfalarda menüdeki Satış (F2) kullanılır
  const yeniSatis = document.getElementById('ez-yeni-satis-btn');
  if (yeniSatis) yeniSatis.hidden = key !== 'anasayfa';
  sabitDugmesiniGuncelle(key);
  const sayfaDiger = document.getElementById('sayfa-diger');
  if (sayfaDiger) {
    sayfaDiger.open = false;
    sayfaDiger.hidden = !sayfaDiger.querySelector('.satir-menu-liste > :not([hidden])');
  }
}

function asistanDugmesiniYerlestir() {
  const kok = document.getElementById('asistan-pencere');
  const dugme = document.getElementById('asistan-ac');
  const yuva = document.getElementById('ust-asistan-yuva');
  if (!kok || !dugme || !yuva) return;
  const dar = window.matchMedia('(max-width: 767px)').matches;
  if (dar) {
    if (dugme.parentElement !== kok) kok.insertBefore(dugme, kok.firstChild);
    yuva.hidden = true;
  } else {
    if (dugme.parentElement !== yuva) yuva.appendChild(dugme);
    yuva.hidden = kok.hidden;
  }
}

function sekmeOkGezintisi(kutu, e, secici) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  if (e.target.closest?.('.diger-menu')) return;
  const ogeler = [...kutu.querySelectorAll(secici)].filter((el) => !el.hidden && !el.closest('[hidden]') && el.getClientRects().length > 0);
  const i = ogeler.findIndex((el) => el.contains(e.target));
  if (i === -1 || !ogeler.length) return;
  let hedef = i;
  if (e.key === 'ArrowRight') hedef = (i + 1) % ogeler.length;
  else if (e.key === 'ArrowLeft') hedef = (i - 1 + ogeler.length) % ogeler.length;
  else if (e.key === 'Home') hedef = 0;
  else if (e.key === 'End') hedef = ogeler.length - 1;
  e.preventDefault();
  ogeler[hedef].focus();
}

function ustMenuOlaylariniBagla() {
  const katNav = document.getElementById('nav-kategoriler');
  const nav = document.getElementById('nav');
  const baglanti = document.getElementById('baglanti-durum');
  const menuyuAc = document.getElementById('menu-ac-btn');
  const tamMenu = document.getElementById('tam-menu');
  const tamAra = document.getElementById('tam-menu-ara');
  const tamKapat = document.getElementById('tam-menu-kapat');
  const ustHs = document.getElementById('nav-hizli-satis');
  const ustHsIkon = document.getElementById('ust-hs-ikon');
  const telefonEkrani = window.matchMedia('(max-width: 767px)');

  if (ustHsIkon) ustHsIkon.innerHTML = Ikon.svg('satis');

  function acilirlariKapat(disinda = null) {
    const diger = document.getElementById('nav-diger');
    for (const detay of [diger, baglanti]) {
      if (detay?.open && !detay.contains(disinda)) {
        if (detay.contains(document.activeElement)) detay.querySelector('summary')?.focus();
        detay.open = false;
      }
    }
  }

  menuyuAc.innerHTML = Ikon.svg('menu');
  menuyuAc.addEventListener('click', () => tamMenuAc(true, menuyuAc));
  tamKapat?.addEventListener('click', () => tamMenuAc(false));
  tamAra?.addEventListener('input', () => tamMenuSuz(tamAra.value));
  tamMenu?.addEventListener('click', (e) => {
    if (e.target.closest('#tam-menu-hizli-satis')) {
      tamMenuAc(false);
      window.EczamHizliSatis?.ac();
      return;
    }
    if (e.target.closest('a[data-key]')) tamMenuAc(false);
  });
  tamMenu?.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const odaklanabilir = [...tamMenu.querySelectorAll('input, button, a[href]')]
      .filter((el) => !el.hidden && !el.disabled && !el.closest('[hidden]') && el.getClientRects().length > 0);
    if (!odaklanabilir.length) return;
    const ilk = odaklanabilir[0];
    const son = odaklanabilir.at(-1);
    if (e.shiftKey && document.activeElement === ilk) {
      e.preventDefault();
      son.focus();
    } else if (!e.shiftKey && document.activeElement === son) {
      e.preventDefault();
      ilk.focus();
    }
  });

  ustHs?.addEventListener('click', () => window.EczamHizliSatis?.ac());

  katNav?.addEventListener('click', (e) => {
    if (e.target.closest('[data-kategori-sayac="alis"]') && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      location.hash = 'faturalar?durum=onay_bekleyen';
      return;
    }
    if (e.target.closest('a[data-kategori]')) acilirlariKapat();
  });
  katNav?.addEventListener('keydown', (e) => sekmeOkGezintisi(katNav, e, 'a.kategori-sekme'));

  nav.addEventListener('click', (e) => {
    if (!e.target.closest('a[data-key]')) return;
    if (e.target.closest('[data-sekme-sayac="faturalar"]') && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      location.hash = 'faturalar?durum=onay_bekleyen';
    }
    acilirlariKapat();
  });
  nav.addEventListener('keydown', (e) => {
    const diger = document.getElementById('nav-diger');
    if (diger?.open && e.target.closest('.diger-menu')) {
      const ogeler = [...diger.querySelectorAll('.diger-menu a.diger-oge')];
      const i = ogeler.indexOf(e.target.closest('a.diger-oge'));
      if (e.key === 'ArrowDown' && ogeler.length) {
        e.preventDefault();
        ogeler[(i + 1) % ogeler.length].focus();
      } else if (e.key === 'ArrowUp' && ogeler.length) {
        e.preventDefault();
        ogeler[(i - 1 + ogeler.length) % ogeler.length].focus();
      } else if (e.key === 'Home' && ogeler.length) {
        e.preventDefault();
        ogeler[0].focus();
      } else if (e.key === 'End' && ogeler.length) {
        e.preventDefault();
        ogeler.at(-1).focus();
      }
      return;
    }
    if (diger && e.target.matches('#nav-diger > summary') && e.key === 'ArrowDown') {
      e.preventDefault();
      diger.open = true;
      diger.querySelector('.diger-menu a.diger-oge')?.focus();
      return;
    }
    sekmeOkGezintisi(nav, e, ':scope > a.alt-sekme, #nav-diger > summary');
  });

  telefonEkrani.addEventListener('change', (e) => {
    if (!e.matches) tamMenuAc(false);
    acilirlariKapat();
    asistanDugmesiniYerlestir();
    altSekmeTasmaPlanla();
  });
  window.addEventListener('resize', altSekmeTasmaPlanla);
  document.fonts?.ready?.then(() => altSekmeTasmaPlanla());
  // "ready" yazı tipi istenmeden önce de dolabilir; sonradan yüklenen yazı tipi sekmeleri genişletir
  document.fonts?.addEventListener?.('loadingdone', altSekmeTasmaPlanla);

  const asistanKok = document.getElementById('asistan-pencere');
  if (asistanKok && typeof MutationObserver === 'function') {
    new MutationObserver(asistanDugmesiniYerlestir).observe(asistanKok, { attributes: true, attributeFilter: ['hidden'] });
  }
  asistanDugmesiniYerlestir();

  baglanti.addEventListener('toggle', () => {
    if (baglanti.open) window.EczamGosterge?.sistemDurumu().catch(() => {});
  });
  document.addEventListener('click', (e) => acilirlariKapat(e.target), true);
  window.addEventListener('hashchange', () => { acilirlariKapat(); tamMenuAc(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      acilirlariKapat();
      tamMenuAc(false);
    }
  });
}

// Varsa once bagimliliklar, gec yuklenen gorunumler icin en sonda Views kaydi.
const SAYFA_BETIKLERI = {
  ilaclar: ['ilaclar'],
  stok: ['stok'],
  sayim: ['sayim'],
  transferler: ['transferEksik', 'transferler'],
  etiketler: ['etiketler'],
  kalite: ['stokCikisiGeriAl', 'kalite'],
  'depo-iade': ['stokCikisiGeriAl', 'depoIade'],
  'recete-oku': ['receteOku'],
  'recete-kontrol': ['receteKontrol'],
  'stok-analizi': ['stokAnalizi'],
  'zam-gunu': ['zamGunu'],
  iadeler: ['hediyeCekleri', 'iadeler'],
  musteriler: ['musteriler'],
  hatirlatmalar: ['hatirlatmalar'],
  istekler: ['istekler'],
  emanetler: ['emanetler'],
  tedarikciler: ['tedarikciSecimi', 'tedarikciler'],
  siparisler: ['siparisler'],
  'mal-kabul': ['tedarikciSecimi', 'malKabul'],
  faturalar: ['tedarikciSecimi', 'kaynakFatura', 'faturaPanel', 'faturaTopluOnay', 'faturalar'],
  'alis-kokpiti': ['alisKokpiti'],
  'sgk-donem': ['sgkDonem'],
  raporlar: ['tedarikciSecimi', 'faturaPanel', 'raporlar'],
  analiz: ['analiz'],
  'kasa-kapanisi': ['kasaKapanisi'],
  'hediye-cekleri': ['hediyeCekleri'],
  'banka-mutabakati': ['sgkOdeme', 'giderler', 'bankaMutabakati'],
  'ozel-sigorta': ['ozelSigorta'],
  'ilac-karti': ['urunRehberi', 'sut'],
  gezgin: ['gezgin'],
  karsilastir: ['karsilastir'],
  'ilac-tespit': ['ilacTespit'],
  hesaplamalar: ['hesaplamalar'],
  'hasta-takip': ['hastaTakip'],
  sut: ['sut'],
  its: ['its'],
  uts: ['utsDefteri'],
  'sgk-mali': ['sgkMali', 'sgkOdeme', 'medulaYardim', 'sgkAktar', 'sgkAlacak'],
  muhasebe: ['muhasebe'],
  giderler: ['giderler'],
  'cek-senet': ['cekSenet'],
  'kamu-baglanti': ['medulaYardim', 'medulaDurum', 'kamuBaglanti'],
  kampanyalar: ['kampanyalar'],
  veresiye: ['veresiye'],
  etkilesimler: ['etkilesimler'],
  gorevler: ['gorevler'],
  nobetler: ['nobetler'],
  vardiya: ['vardiya'],
  bildirimler: ['bildirimler'],
  kullanicilar: ['kullanicilar'],
  subeler: ['subeler'],
  yedekleme: ['yedekleme'],
  'veri-tasima': ['veriTasima'],
  'islem-kaydi': ['islemKaydi'],
  'telefon-bagla': ['telefonBagla'],
  sistem: ['sistem'],
  destek: ['destek']
};

// Yalnızca bu görünümlerin kullandığı hesap dosyaları açılışta değil, görünümle birlikte ve ondan önce yüklenir.
const GORUNUM_YARDIMCILARI = { hesaplamalar: '../hesap', etiketler: '../barkod', hediyeCekleri: '../barkod' };
const SAYFA_BETIK_ISTEKLERI = new Map();
const SAYFA_BETIK_SURUMU = document.currentScript ? new URL(document.currentScript.src).search : '';

function sayfaBetiginiYukle(ad) {
  if (SAYFA_BETIK_ISTEKLERI.has(ad)) return SAYFA_BETIK_ISTEKLERI.get(ad);
  const yardimci = GORUNUM_YARDIMCILARI[ad];
  const istek = Promise.all([yardimci && sayfaBetiginiYukle(yardimci), new Promise((resolve, reject) => {
    const betik = document.createElement('script');
    betik.src = `js/views/${ad}.js${SAYFA_BETIK_SURUMU}`;
    betik.async = false;
    betik.onload = resolve;
    betik.onerror = () => {
      betik.remove();
      reject(new Error(WebDil.t('Sayfa betiği yüklenemedi.')));
    };
    document.head.appendChild(betik);
  })]).catch((err) => {
    SAYFA_BETIK_ISTEKLERI.delete(ad);
    throw err;
  });
  SAYFA_BETIK_ISTEKLERI.set(ad, istek);
  return istek;
}

// --- Yarim kalan is baska sayfaya gecince kaybolmasin -----------------------
// Her sayfa icin bir kayit tutulur. Sayfadan cikilirken islem suruyorsa (mesgul),
// forma bir sey yazilmissa (kirli) ya da kullanici yokken bir islem bittiyse (bitti)
// sayfanin icerigi ve acik pencereleri bellekte saklanir; geri donulunce aynen gosterilir.
// Yarim isi olmayan sayfa eskisi gibi bastan cizilir (guncel veri gorunur, bellek sismez).
const SAKLI_SAYFALAR = new Map();
const SAYFA_KAYITLARI = new WeakMap();
const BELGEDEN_YENILENEN_SAYFALAR = new Set(['giderler', 'ilaclar', 'mal-kabul', 'sayim', 'siparisler']);
const SAKLI_SINIR = 6;
const kabukPencereAc = UI.openModal;
let aktifSayfa = null;
let istekSayfasi = null;
let sayfasizIstek = false;

// suzgecsiz: liste süzgeci (data-suzgec) sorgulu bağlantıyı durduracak bir taslak sayılmaz
function taslakVar(sayfa, suzgecsiz = false) {
  if (sayfa.taslak?.()) return true;
  for (const [alan, ilk] of sayfa.alanlar) {
    if (alan.isConnected && alanDegeri(alan) !== ilk && !(suzgecsiz && alan.dataset.suzgec !== undefined)) return true;
  }
  return false;
}

function saklamaYeriAc(hedef) {
  if (SAKLI_SAYFALAR.size < SAKLI_SINIR || SAKLI_SAYFALAR.has(hedef)) return true;
  for (const [key, sayfa] of SAKLI_SAYFALAR) {
    if (sayfa.mesgul || taslakVar(sayfa)) continue;
    sakliyiSil(key);
    return true;
  }
  return false;
}

// Gorunumun belgeye bagladigi dinleyiciler (Escape, "/" gibi) yalniz sayfa ekrandayken bagli kalir.
// Sayfadan cikinca hemen kaldirilir: kapanisin tuttugu eski DOM sonraki tus olayini beklemeden serbest kalir.
// Saklanan sayfa geri gelince ayni dinleyiciler yeniden baglanir.
function belgeDinleyicileriniAc(sayfa, acik) {
  for (const { tur, dinleyici } of sayfa.belgeDinleyicileri || []) {
    if (acik) document.addEventListener(tur, dinleyici);
    else document.removeEventListener(tur, dinleyici);
  }
}

function sakliyiSil(key) {
  const s = SAKLI_SAYFALAR.get(key);
  if (!s) return;
  SAKLI_SAYFALAR.delete(key);
  s.belgeDinleyicileri = [];
  s.content.remove();
  s.pencereler.forEach((m) => m.remove());
  s.sakliKok?.host.remove();
  s.sakliKok = null;
}

function sakliKutu() {
  let kutu = document.getElementById('sakli-sayfalar');
  if (!kutu) {
    kutu = document.createElement('div');
    kutu.id = 'sakli-sayfalar';
    kutu.hidden = true;
    kutu.inert = true;
    document.body.appendChild(kutu);
  }
  return kutu;
}

// Bağlantı yarım iş yüzünden açılmadıysa kullanıcı nedenini görür
const baglantiAcilmadi = (adres) => {
  if (/[?&]fatura=/.test(adres)) UI.toast(WebDil.t('Bu sayfada kaydedilmemiş bilgi ya da süren iş var; fatura açılmadı. Önce kaydedin ya da vazgeçin.'), 'warning');
  else if (adres.includes('?')) UI.toast(WebDil.t('Bu sayfada kaydedilmemiş bilgi, seçim ya da süren iş var; bağlantı açılmadı. Önce tamamlayın ya da vazgeçin.'), 'warning');
};

function sayfayiBirak(hedef, adres) {
  const sayfa = aktifSayfa;
  if (!sayfa) return true;
  sayfa.pencereler = sayfa.pencereler.filter((m) => m.isConnected);
  // Sorgulu baglanti ayni sayfadaki canli isi veya taslagi silemez.
  if (sayfa.key === hedef && (sayfa.mesgul || (sayfa.adres !== adres && taslakVar(sayfa, true)))) {
    history.replaceState(null, '', sayfa.adres);
    baglantiAcilmadi(adres);
    return false;
  }
  const pencereler = sayfa.pencereler.filter((m) => {
    if (m.hasAttribute('data-sayfada-sakla')) return true;
    if (sayfa.mesgul && m.querySelector('form, input:not([readonly]), textarea')) return true;
    return [...sayfa.alanlar].some(([alan, ilk]) => m.contains(alan) && alanDegeri(alan) !== ilk);
  });
  const sakla = sayfa.key !== hedef && (sayfa.mesgul || taslakVar(sayfa) || sayfa.bitti || pencereler.length);
  if (sakla && !saklamaYeriAc(hedef)) {
    history.replaceState(null, '', sayfa.adres);
    UI.toast(WebDil.t('Altı sayfada yarım iş var. Birini tamamlayın veya taslağını kapatın.'), 'error');
    return false;
  }
  aktifSayfa = null;
  belgeDinleyicileriniAc(sayfa, false);
  if (!sakla) sayfa.belgeDinleyicileri = [];
  for (const m of document.querySelectorAll('body > .modal-backdrop')) {
    if (!sakla || !pencereler.includes(m)) m.remove();
  }
  if (!sakla) {
    sayfa.pencereler.forEach((m) => m.remove());
    return true;
  }
  // Sakli dugumler belge secicilerine karismadan calismayi surdurur.
  const yuva = document.createElement('div');
  yuva.dataset.sakliSayfa = sayfa.key;
  sayfa.sakliKok = yuva.attachShadow({ mode: 'closed' });
  sakliKutu().appendChild(yuva);
  sayfa.content.replaceWith(sayfa.content.cloneNode(false));
  sayfa.pencereler = pencereler;
  // Eski yenilemeler kendi sayfalarina ozgu kimlikleri belgeden okur.
  if (BELGEDEN_YENILENEN_SAYFALAR.has(sayfa.key)) {
    sayfa.content.removeAttribute('id');
    yuva.appendChild(sayfa.content);
  } else {
    sayfa.sakliKok.appendChild(sayfa.content);
  }
  sayfa.sakliKok.append(...pencereler);
  SAKLI_SAYFALAR.set(sayfa.key, sayfa);
  return true;
}

function sayfaIsiBitti(sayfa, bildir, basarili) {
  sayfa.mesgul -= 1;
  if (bildir && basarili && sayfa !== aktifSayfa) {
    sayfa.bitti = true;
    sayfa.bildir = true;
  }
  if (sayfa === aktifSayfa || SAKLI_SAYFALAR.get(sayfa.key) !== sayfa) return;
  if (sayfa.mesgul) return;
  if (sayfa.bildir) {
    sayfa.bildir = false;
    UI.toast(`${TITLES[sayfa.key] || ''}: ${WebDil.t('işlem tamamlandı, sayfaya dönünce sonucu görürsünüz')}`, 'success');
  }
  if (!sayfa.bitti && !taslakVar(sayfa) && !sayfa.pencereler.some((m) => m.isConnected)) sakliyiSil(sayfa.key);
}

function alanDegeri(alan) {
  if (alan.type === 'checkbox' || alan.type === 'radio') return alan.checked;
  if (alan.type === 'file') return alan.files.length;
  if (alan.multiple) return [...alan.selectedOptions].map((s) => s.value).join('\n');
  if (SayiAlani.hatali(alan)) return null; // okunamayan sayı da taslaktır, sayfa atılmaz
  return alan.value;
}

function alanIlkDegeri(alan) {
  if (alan.type === 'checkbox' || alan.type === 'radio') return alan.defaultChecked;
  if (alan.type === 'file') return 0;
  if (alan.tagName === 'SELECT') {
    const secenekler = [...alan.options];
    const secili = secenekler.filter((s) => s.defaultSelected);
    if (alan.multiple) return secili.map((s) => s.value).join('\n');
    return (secili.at(-1) || secenekler.find((s) => !s.matches(':disabled')))?.value ?? '';
  }
  return alan.defaultValue;
}

function sayfaPenceresiAc(sayfa, html, secenek) {
  const odak = document.activeElement;
  const modal = kabukPencereAc(html, secenek);
  if (sayfa) sayfaPenceresiniBagla(sayfa, modal);
  if (sayfa && sayfa !== aktifSayfa && odak?.isConnected) odak.focus();
  return modal;
}

function sayfaPenceresiniBagla(sayfa, modal) {
  if (sayfa !== aktifSayfa && !sayfa.sakliKok) {
    modal.remove();
    return;
  }
  sayfa.pencereler = sayfa.pencereler.filter((m) => m.isConnected);
  sayfa.pencereler.push(modal);
  if (sayfa !== aktifSayfa) {
    modal.dataset.sayfadaSakla = '';
    sayfa.sakliKok.appendChild(modal);
  }
}

const SEKME_OLAYI = 'eczam:sekme';
let sekmeKanaliNesnesi;
function sekmeKanali() {
  if (sekmeKanaliNesnesi !== undefined) return sekmeKanaliNesnesi;
  sekmeKanaliNesnesi = typeof BroadcastChannel === 'function' ? new BroadcastChannel('eczam-sekmeler') : null;
  sekmeKanaliNesnesi?.addEventListener('message', (e) => {
    if (e.data && typeof e.data === 'object') document.dispatchEvent(new CustomEvent(SEKME_OLAYI, { detail: e.data }));
  });
  return sekmeKanaliNesnesi;
}

function ustEylemleriGoster(sayfa) {
  document.getElementById('sayfa-ozel')?.replaceChildren(...(sayfa.ustEylem ? [sayfa.ustEylem] : []));
}

const SayfaIsleri = {
  istek(content, is) {
    const onceki = istekSayfasi;
    istekSayfasi = SAYFA_KAYITLARI.get(content) || null;
    try {
      return is();
    } finally {
      istekSayfasi = onceki;
    }
  },
  // Sayfanın işi sayılmayan arka plan isteği (ör. gecikmiş bildirim): sonraki sayfaya bağlanıp onu saklatmaz.
  baglantisiz(is) {
    const onceki = sayfasizIstek;
    sayfasizIstek = true;
    try {
      return is();
    } finally {
      sayfasizIstek = onceki;
    }
  },
  // Sayfanın kendi düğmeleri ("Diğer" menüsü, ana düğme) başlık satırındaki yuvaya taşınır; olay bağları korunur.
  // Sayfa saklanınca düğmeleri de onunla saklanır. Alanda düğme yoksa yuva boşaltılır.
  ustEylem(content, alan = content) {
    const sayfa = SAYFA_KAYITLARI.get(content);
    const oge = alan.querySelector('.sayfa-ustu-eylem');
    if (!sayfa) return oge;
    sayfa.ustEylem = oge;
    if (sayfa === aktifSayfa) ustEylemleriGoster(sayfa);
    else oge?.remove();
    return oge;
  },
  taslak(content, denetle) {
    const sayfa = SAYFA_KAYITLARI.get(content);
    if (sayfa) sayfa.taslak = denetle;
  },
  pencereAc(content, html, secenek) {
    return sayfaPenceresiAc(SAYFA_KAYITLARI.get(content), html, secenek);
  },
  // Belgeye sayfa omru boyunca dinleyici baglar; donen islev dinleyiciyi erkenden kaldirir.
  belgeDinleyicisi(content, tur, dinleyici) {
    const sayfa = SAYFA_KAYITLARI.get(content);
    if (!sayfa) {
      document.addEventListener(tur, dinleyici);
      return () => document.removeEventListener(tur, dinleyici);
    }
    const kayit = { tur, dinleyici };
    (sayfa.belgeDinleyicileri ||= []).push(kayit);
    if (sayfa === aktifSayfa) document.addEventListener(tur, dinleyici);
    return () => {
      document.removeEventListener(tur, dinleyici);
      sayfa.belgeDinleyicileri = sayfa.belgeDinleyicileri.filter((d) => d !== kayit);
    };
  },
  // Aynı tarayıcıdaki diğer sekmelere kısa bildirim (ör. ürün kaydedildi); kendi sekmesine gelmez.
  yayinla(ileti) {
    try {
      sekmeKanali()?.postMessage(ileti);
    } catch { /* Kanal kapalıysa diğer sekmeler kendi yenilemesiyle güncellenir. */ }
  },
  // Diğer sekmeden gelen bildirim, sayfa ekrandayken dinlenir (belge dinleyicisiyle aynı yaşam döngüsü).
  sekmeDinle(content, dinleyici) {
    sekmeKanali();
    return SayfaIsleri.belgeDinleyicisi(content, SEKME_OLAYI, (e) => dinleyici(e.detail));
  },
  // Yoklama aralığı: sekme arkadayken seyrek sorulur (istek bütçesi), öne gelince beklemeden sorulur.
  yoklamaBekle(gorunurMs, gizliMs = gorunurMs * 5) {
    return new Promise((coz) => {
      let zaman = null;
      const degisti = () => {
        if (document.visibilityState === 'visible') bitir();
      };
      const bitir = () => {
        clearTimeout(zaman);
        document.removeEventListener('visibilitychange', degisti);
        coz();
      };
      zaman = setTimeout(bitir, document.visibilityState === 'hidden' ? gizliMs : gorunurMs);
      document.addEventListener('visibilitychange', degisti);
    });
  },
  pencereBagla(content, modal) {
    const sayfa = SAYFA_KAYITLARI.get(content);
    if (sayfa) {
      modal.dataset.sayfadaSakla = '';
      sayfaPenceresiniBagla(sayfa, modal);
    }
  },
  async izle(content, is, bildir = true) {
    const sayfa = SAYFA_KAYITLARI.get(content);
    if (!sayfa) return is();
    sayfa.mesgul += 1;
    if (bildir) sayfa.izlenen += 1;
    let basarili = false;
    try {
      const sonuc = await SayfaIsleri.istek(content, is);
      basarili = sonuc !== false;
      return sonuc;
    } finally {
      if (bildir) sayfa.izlenen -= 1;
      sayfaIsiBitti(sayfa, bildir, basarili);
    }
  }
};

function sayfaIsleriniIzle() {
  // Seçenekler (ilk odak, kapanınca) korunur: eskiden burada düşüyordu
  UI.openModal = (html, secenek) => {
    // Mal kabulun gec gelen fiyat onerisi, o islemin sayfasinda kalir.
    if (html.includes('id="fo-uygula"') && aktifSayfa?.key !== 'mal-kabul') {
      const sayfa = SAKLI_SAYFALAR.get('mal-kabul');
      if (sayfa) return sayfaPenceresiAc(sayfa, html, secenek);
      const modal = kabukPencereAc(html);
      UI.closeModal(modal);
      return modal;
    }
    return sayfaPenceresiAc(aktifSayfa, html, secenek);
  };
  const asilFetch = window.fetch.bind(window);
  window.fetch = function (girdi, secenek) {
    const sayfa = sayfasizIstek ? null : istekSayfasi || aktifSayfa;
    if (!sayfa) return asilFetch(girdi, secenek);
    const yontem = String(secenek?.method || girdi?.method || 'GET').toUpperCase();
    const bildir = sayfa.izlenen === 0 && !['GET', 'HEAD'].includes(yontem);
    sayfa.mesgul += 1;
    const istek = asilFetch(girdi, secenek);
    const bitir = (yanit) => setTimeout(() => sayfaIsiBitti(sayfa, bildir, yanit?.ok), 0);
    istek.then(bitir, () => bitir(null));
    return istek;
  };
  // Fatura yukleme ilerleme gosterebilmek icin XMLHttpRequest kullanir
  const asilSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...a) {
    const sayfa = istekSayfasi || aktifSayfa;
    if (sayfa) {
      sayfa.mesgul += 1;
      const bildir = sayfa.izlenen === 0;
      this.addEventListener('loadend', () => {
        setTimeout(() => sayfaIsiBitti(sayfa, bildir, this.status >= 200 && this.status < 300), 0);
      }, { once: true });
    }
    return asilSend.apply(this, a);
  };
  const kirlet = (e) => {
    const sayfa = aktifSayfa;
    const hedef = e.target;
    if (!sayfa || !e.isTrusted || !hedef.matches?.('input, select, textarea') || hedef.dataset.sayfaGecisi !== undefined) return;
    if (!sayfa.content.contains(hedef) && !sayfa.ustEylem?.contains(hedef) && !sayfa.pencereler.some((m) => m.contains(hedef))) return;
    for (const alan of sayfa.alanlar.keys()) if (!alan.isConnected) sayfa.alanlar.delete(alan);
    const ilk = sayfa.alanlar.has(hedef) ? sayfa.alanlar.get(hedef) : alanIlkDegeri(hedef);
    if (alanDegeri(hedef) === ilk) sayfa.alanlar.delete(hedef);
    else sayfa.alanlar.set(hedef, ilk);
  };
  document.addEventListener('input', kirlet, true);
  document.addEventListener('change', kirlet, true);
}

function malKabulGorunumu() {
  const view = Views.malKabul;
  if (view === izlenenMalKabul) return view;
  const render = view.render.bind(view);
  view.render = (content, ctx) => ctx
    ? render(content, ctx)
    : SayfaIsleri.izle(content, () => render(content), true);
  izlenenMalKabul = view;
  return view;
}

let izlenenMalKabul;

function sayfaHatasiniGoster(content, err) {
  content.innerHTML = `<div class="empty-state hata">${WebDil.t("Hata:")} ${UI.esc(err.message)}<br /><button type="button" class="secondary" id="sayfa-yeniden">${WebDil.t("Yeniden dene")}</button></div>`;
  // Sayfadan cikilmis olabilir; dugme kendi kutusunda aranir.
  content.querySelector("#sayfa-yeniden").addEventListener("click", rotayiRenderEt);
}

let rotaUyarisi = null;

async function rotayiRenderEt() {
  // Önceki adresin "yetkiniz yok" bildirimi, açılan sayfanın üstünde kalmaz
  rotaUyarisi?.remove();
  rotaUyarisi = null;
  // Adres "#sayfa?alan=deger" olabilir (ornek: bildirimden suzgecli liste); sorgu sayfaya ctx.sorgu olarak gecer
  const [hashKey, hashSorgu = ''] = (location.hash || '#anasayfa').slice(1).split('?');
  const navItem = NAV.find((n) => n.key === (hashKey || 'anasayfa'));
  let rotaHatasi = '';
  if (!navItem) rotaHatasi = 'Sayfa bulunamadı';
  else if (!menuIcinRolUygunMu(navItem)) rotaHatasi = 'Bu sayfaya yetkiniz yok';
  const key = rotaHatasi ? 'anasayfa' : navItem.key;
  const sorgu = new URLSearchParams(rotaHatasi ? '' : hashSorgu);
  const adres = '#' + key + (!rotaHatasi && hashSorgu ? '?' + hashSorgu : '');
  if (rotaHatasi) rotaUyarisi = UI.toast(WebDil.t(rotaHatasi), 'warning');
  if (key === 'anasayfa' && aktifSayfa?.key === key && aktifSayfa.adres !== adres && AnaSayfaView.panoDegistir(aktifSayfa.content, sorgu)) {
    aktifSayfa.adres = adres;
    aktifLinkiGuncelle(key);
    return;
  }
  if (!sayfayiBirak(key, adres)) return;
  if (rotaHatasi) history.replaceState(history.state, '', adres);
  aktifLinkiGuncelle(key);
  document.getElementById('page-title').textContent = TITLES[key] || '';

  // Icerik alani her sayfa gecisinde yenisiyle degistirilir: gorunumlerin
  // container'a ekledigi olay dinleyicileri sayfalar arasi birikmesin
  // (aksi halde bir sayfadaki 'Sil' dugmesi onceki sayfanin kodunu da tetikler).
  // Yarim isi olan sayfa (suren islem ya da doldurulmus form) silinmez, saklanir:
  // kullanici geri dondugunde kaldigi yerden devam eder (bkz. sayfayiBirak).
  const eskiContent = document.getElementById('content');
  const sakli = SAKLI_SAYFALAR.get(key);
  if (sakli && (!hashSorgu || adres === sakli.adres || sakli.mesgul || taslakVar(sakli, true))) {
    SAKLI_SAYFALAR.delete(key);
    if (key === 'anasayfa' && AnaSayfaView.panoDegistir(sakli.content, sorgu)) sakli.adres = adres;
    if (hashSorgu && adres !== sakli.adres) {
      history.replaceState(null, '', sakli.adres);
      baglantiAcilmadi(adres);
    }
    eskiContent.replaceWith(sakli.content);
    sakli.content.id = 'content';
    // Pencereler acildiklari sirayla govdeye doner (gizli kutu govdenin sonunda kalir)
    const kutu = document.getElementById('sakli-sayfalar');
    for (const m of sakli.pencereler) if (m.isConnected) document.body.insertBefore(m, kutu);
    sakli.sakliKok.host.remove();
    sakli.sakliKok = null;
    sakli.bitti = false;
    sakli.bildir = false;
    aktifSayfa = sakli;
    ustEylemleriGoster(sakli);
    belgeDinleyicileriniAc(sakli, true);
    sakli.content.dispatchEvent(new CustomEvent('eczam:sayfa-gosterildi'));
    return;
  }
  sakliyiSil(key);
  const content = eskiContent.cloneNode(false);
  eskiContent.replaceWith(content);
  const sayfa = { key, adres, content, mesgul: 0, izlenen: 0, bitti: false, bildir: false, alanlar: new Map(), pencereler: [], belgeDinleyicileri: [] };
  aktifSayfa = sayfa;
  ustEylemleriGoster(sayfa);
  SAYFA_KAYITLARI.set(content, sayfa);
  const betikler = SAYFA_BETIKLERI[key];
  if (betikler) {
    try {
      await Promise.all(betikler.map(sayfaBetiginiYukle));
    } catch (err) {
      if (aktifSayfa !== sayfa) return;
      UI.toast(err.message, 'error');
      sayfaHatasiniGoster(content, err);
      return;
    }
    // Beklerken sayfa degistiyse eski gorunumu cizme.
    if (aktifSayfa !== sayfa) return;
  }
  let view;
  if (key === 'anasayfa') view = AnaSayfaView;
  else if (key === 'satis') view = Views.satis;
  else if (key === 'e-arsiv') view = Views.eArsiv;
  else if (key === 'ilac-karti') view = Views.ilacKarti;
  else if (key === 'mal-kabul') view = malKabulGorunumu();
  else if (betikler) view = Views[betikler.at(-1)];
  if (!view) {
    content.innerHTML = `<div class="empty-state">${WebDil.t("Bu sayfa henüz hazır değil.")}</div>`;
    return;
  }
  try {
    const cizimHash = location.hash;
    const cizim = SayfaIsleri.izle(content, () => view.render(content, { user: CURRENT_USER, sorgu }), false);
    // Gorunumun eszamanli adres duzeltmesini al; beklerken adres bir sonraki sayfaya ait olabilir.
    if (location.hash && location.hash !== cizimHash) sayfa.adres = location.hash;
    await cizim;
  } catch (err) {
    sayfaHatasiniGoster(content, err);
  }
}

// Oturum başka sekmede kapatıldı ya da süresi doldu (401). Yarım iş yoksa doğrudan giriş sayfasına gidilir;
// doldurulmuş form veya süren iş varsa sayfa yerinde kalır, giriş onun üzerinde yapılır (sistemAraclari.js yenidenGiris).
let oturumUyarisiAcik = false;
function yarimIsVar() {
  return [aktifSayfa, ...SAKLI_SAYFALAR.values()].some((s) => s && taslakVar(s));
}
async function oturumKapandi() {
  if (!yarimIsVar()) return Api.girisSayfasinaGit();
  if (oturumUyarisiAcik) return;
  oturumUyarisiAcik = true;
  const sonuc = await SistemAraclari.yenidenGiris();
  oturumUyarisiAcik = false;
  // Hiçbir kayıt kendiliğinden yeniden gönderilmez; kullanıcı yeniden Kaydet'e basar
  if (sonuc === 'devam') return UI.toast(WebDil.t('Giriş yapıldı, yazdıklarınız duruyor. Kaydetmek için yeniden Kaydet’e basın.'), 'success');
  taslaklariSil();
  if (sonuc === 'baska') window.location.reload();
  else Api.girisSayfasinaGit();
}
// Başka kullanıcı girdi ya da kullanıcı taslağı bıraktı: sayfa ve saklı sayfalar bellekten atılır (geri tuşuyla da dönmez)
function taslaklariSil() {
  for (const key of [...SAKLI_SAYFALAR.keys()]) sakliyiSil(key);
  aktifSayfa = null;
  document.body.replaceChildren();
  window.addEventListener('pageshow', (e) => { if (e.persisted) window.location.reload(); });
}

async function init() {
  try {
    const { user } = await Api.get('/api/auth/me');
    Api.oturumAcildi(true);
    if (user.sifre_degistirilmeli || user.iki_adim_kurulum_gerekli) {
      window.location.href = 'login.html';
      return;
    }
    CURRENT_USER = user;
  } catch {
    return; // Api.get zaten login sayfasina yonlendirir
  }
  Api.oturumKapandi = oturumKapandi;
  // Sepet yalnız bellektedir: doluyken sayfa yenilenir ya da kapanırsa tarayıcı önce sorar (çıkış yapıldıysa sormaz)
  window.addEventListener('beforeunload', (e) => {
    const satis = aktifSayfa?.key === 'satis' ? aktifSayfa : SAKLI_SAYFALAR.get('satis');
    if (!satis?.taslak?.() || !Api.oturumAcikMi()) return;
    e.preventDefault();
    e.returnValue = '';
  });

  document.getElementById('user-name').textContent = CURRENT_USER.ad_soyad;
  const roller = { admin: WebDil.t('Yönetici'), eczaci: WebDil.t('Eczacı'), kasiyer: WebDil.t('Kasiyer') };
  document.getElementById('user-rol').textContent = roller[CURRENT_USER.rol];
  const markaAlt = document.getElementById('marka-alt');
  markaAlt.textContent = WebDil.t('Eczane Paneli');
  if (!CURRENT_USER.kilitli && CURRENT_USER.sube_id) {
    Api.get('/api/subeler/' + CURRENT_USER.sube_id).then((sube) => {
      if (sube?.ad) markaAlt.textContent = markaAlt.title = sube.ad;
    }).catch(() => {});
  }
  document.querySelectorAll('[data-web-dil]').forEach((o) => { o.textContent = WebDil.t(o.dataset.webDil); });
  for (const id of ['menu-ac-btn', 'zil-btn', 'alt-cubuk', 'ez-top-search', 'nav-kategoriler', 'nav', 'nav-hizli-satis', 'tam-menu', 'tam-menu-ara', 'tam-menu-kapat']) {
    const eleman = document.getElementById(id);
    if (!eleman) continue;
    for (const attr of ['title', 'aria-label', 'placeholder']) if (eleman.hasAttribute(attr)) eleman.setAttribute(attr, WebDil.t(eleman.getAttribute(attr)));
  }
  const dilBtn = document.getElementById('dil-btn');
  dilBtn.textContent = WebDil.dil === 'en' ? 'Language · Türkçe' : 'Dil · English';
  dilBtn.addEventListener('click', () => WebDil.ayarla(WebDil.dil === 'en' ? 'tr' : 'en'));
  document.getElementById('user-avatar').textContent = AnaSayfaView.basHarfler(CURRENT_USER.ad_soyad);
  document.getElementById('logo-yer').innerHTML = Ikon.logo();
  document.getElementById('zil-ikon').innerHTML = Ikon.svg('zil');
  navOlustur();
  const gec = document.querySelector('.icerige-gec');
  gec.textContent = WebDil.dil === 'en' ? 'Skip to main content' : 'Ana içeriğe geç';
  gec.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('content').focus();
  });
  altCubukOlustur();
  ustMenuOlaylariniBagla();
  // Kendi "Diğer" menüsü olan sayfalarda sabitleme o menünün son satırıdır
  document.addEventListener('toggle', (e) => {
    const dugme = e.target.open && e.target.querySelector?.('[data-sabitle]');
    if (dugme) dugme.textContent = document.getElementById('sabitle-btn').textContent;
  }, true);
  document.addEventListener('click', (e) => {
    if (e.target.closest?.('[data-sabitle]')) sabitDegistir(document.getElementById('sabitle-btn').dataset.sayfa);
  });
  document.getElementById('sabitle-btn').addEventListener('click', (e) => sabitDegistir(e.currentTarget.dataset.sayfa));
  document.querySelector('.sayfa-eylemler').addEventListener('click', (e) => {
    const komut = e.target.closest('[data-sayfa-komutu]');
    if (komut) document.querySelector(`#content #${komut.dataset.sayfaKomutu}`)?.click();
  });
  // Üst şeritteki sistem durumu (Medula/İTS modu, son soğuk zincir ölçümü) her sayfada görünür
  if (window.EczamGosterge) window.EczamGosterge.sistemDurumu().catch(() => {});

  // Kullanici menusu (tema, sifre, cikis): disari tiklayinca ve sayfa degisince kapanir
  const kullaniciBtn = document.getElementById('kullanici-btn');
  const kullaniciMenu = document.getElementById('kullanici-menu');
  const menuKapat = () => {
    kullaniciMenu.hidden = true;
    kullaniciBtn.setAttribute('aria-expanded', 'false');
  };
  kullaniciBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    kullaniciMenu.hidden = !kullaniciMenu.hidden;
    kullaniciBtn.setAttribute('aria-expanded', String(!kullaniciMenu.hidden));
  });
  document.addEventListener('click', (e) => {
    if (!kullaniciMenu.hidden && !kullaniciMenu.contains(e.target)) menuKapat();
  });
  window.addEventListener('hashchange', menuKapat);

  const temaBtn = document.getElementById('tema-btn');
  const temaButonMetniGuncelle = () => {
    temaBtn.innerHTML = UI.temaAktifMi() ? `${Ikon.svg('gunes')} ${WebDil.t('Aydınlık Tema')}` : `${Ikon.svg('ay')} ${WebDil.t('Karanlık Tema')}`;
  };
  temaButonMetniGuncelle();
  temaBtn.addEventListener('click', () => {
    UI.temaDegistir();
    temaButonMetniGuncelle();
  });
  document.getElementById('sifre-btn').insertAdjacentHTML('afterbegin', Ikon.svg('anahtar') + ' ');
  document.getElementById('gorunum-btn').insertAdjacentHTML('afterbegin', Ikon.svg('gorunum') + ' ');
  document.getElementById('kisayol-btn').insertAdjacentHTML('afterbegin', Ikon.svg('klavye') + ' ');
  document.getElementById('kilitle-btn').insertAdjacentHTML('afterbegin', Ikon.svg('kilit') + ' ');
  document.getElementById('gorunum-btn').addEventListener('click', () => {
    menuKapat();
    SistemAraclari.gorunumAc();
  });
  document.getElementById('kisayol-btn').addEventListener('click', () => {
    menuKapat();
    SistemAraclari.kisayollariGoster();
  });
  document.getElementById('kilitle-btn').addEventListener('click', () => {
    menuKapat();
    SistemAraclari.kilitle();
  });
  window.addEventListener('eczanem:tema', temaButonMetniGuncelle);
  document.getElementById('logout-btn').insertAdjacentHTML('afterbegin', Ikon.svg('cikis') + ' ');

  document.getElementById('ez-top-search')?.addEventListener('click', () => CommandPalette.ac());

  document.getElementById('sifre-btn').addEventListener('click', UI.kilitli(() => {
    menuKapat();
    const modal = kabukPencereAc(`
      <h3>${WebDil.t("Şifremi Değiştir")}</h3>
      <form id="sifre-degistir-form">
        <div><label>${WebDil.t("Mevcut şifre")}</label><input name="mevcut" type="password" autocomplete="current-password" required /></div>
        <div style="margin-top:10px"><label>${WebDil.t("Yeni şifre")}</label><input name="yeni" type="password" autocomplete="new-password" minlength="8" required /></div>
        <div style="margin-top:10px"><label>${WebDil.t("Yeni şifre (tekrar)")}</label><input name="yeni2" type="password" autocomplete="new-password" minlength="8" required /></div>
        <p class="sifre-kural">En az 8 karakter, en az bir harf ve bir rakam. Diğer cihazlardaki oturumlarınız kapatılır.</p>
        <div class="modal-actions">
          <button type="button" class="secondary" data-action="kapat">${WebDil.t("Vazgeç")}</button>
          <button type="submit">${WebDil.t("Değiştir")}</button>
        </div>
      </form>
    `);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('#sifre-degistir-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (fd.get('yeni') !== fd.get('yeni2')) {
        UI.toast(WebDil.t("Yeni şifreler eşleşmiyor"), 'error');
        return;
      }
      try {
        await Api.post('/api/auth/sifre-degistir', { mevcut_sifre: fd.get('mevcut'), yeni_sifre: fd.get('yeni') });
        UI.toast(WebDil.t("Şifreniz değiştirildi"), 'success');
        UI.closeModal(modal);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }));

  document.getElementById('oturumlar-btn').addEventListener('click', UI.kilitli(async () => {
    menuKapat();
    try {
      const liste = await Api.get('/api/auth/oturumlar');
      const modal = kabukPencereAc(`
        <h3>Açık oturumlarım</h3>
        <table><thead><tr><th>Cihaz / tarayıcı</th><th>IP</th><th>Son etkinlik</th><th></th></tr></thead>
        <tbody>${liste.map((o) => `<tr>
          <td>${UI.esc(o.tarayici || 'Bilinmiyor')}${o.mevcut ? ' · Bu cihaz' : ''}</td>
          <td>${UI.esc(o.ip || 'Bilinmiyor')}</td>
          <td>${o.son_etkinlik ? new Date(o.son_etkinlik).toLocaleString('tr-TR') : 'Bilinmiyor'}</td>
          <td><button type="button" class="secondary" data-oturum="${UI.esc(o.kod)}">Kapat</button></td>
        </tr>`).join('')}</tbody></table>
        <div class="modal-actions"><button type="button" class="danger" data-oturum="tumu">Tüm oturumları kapat</button></div>
        <div id="bagli-telefonlar">${await TelefonEslesme.cihazTablosu()}</div>
      `);
      modal.addEventListener('click', UI.kilitli(async (e) => {
        const telefon = e.target.closest('[data-telefon]');
        if (telefon) return TelefonEslesme.cihazKaldir(telefon);
        const dugme = e.target.closest('[data-oturum]');
        if (!dugme) return;
        const kod = dugme.dataset.oturum;
        const tumu = kod === 'tumu';
        if (tumu && !(await UI.onay('Bu cihaz dahil tüm oturumlarınız ve bağlı telefonlarınız kapatılsın mı?', { onayMetni: 'Oturumları kapat', tehlikeli: true }))) return;
        try {
          await Api.del('/api/auth/oturumlar' + (tumu ? '' : '/' + encodeURIComponent(kod)));
          if (tumu || liste.some((o) => o.kod === kod && o.mevcut)) window.location.href = 'login.html';
          else dugme.closest('tr').remove();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }));

  // Iki adimli dogrulama: Google/Microsoft Authenticator ile 6 haneli kod
  document.getElementById('iki-adim-btn').insertAdjacentHTML('afterbegin', Ikon.svg('kilit') + ' ');
  document.getElementById('iki-adim-btn').addEventListener('click', UI.kilitli(async () => {
    menuKapat();
    let d;
    try {
      d = await Api.get('/api/auth/iki-adim');
    } catch (err) {
      return UI.toast(err.message, 'error');
    }
    if (d.aktif) {
      const m = kabukPencereAc(`<h3>İki adımlı giriş açık</h3>
        <p>Girişte şifrenizden sonra doğrulama uygulamasındaki kod istenir. Kalan yedek kod: <b>${d.yedek_kalan}</b>.</p>
        <form id="ia-kapat-form"><label>Kapatmak için şifreniz</label><input name="sifre" type="password" autocomplete="current-password" required />
        <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t("Vazgeç")}</button><button type="submit" class="danger">${WebDil.t("İki adımlı girişi kapat")}</button></div></form>`);
      m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
      m.querySelector('#ia-kapat-form').addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        try {
          await Api.post('/api/auth/iki-adim/kapat', { sifre: new FormData(e.target).get('sifre') });
          UI.toast(WebDil.t("İki adımlı giriş kapatıldı"), 'success');
          UI.closeModal(m);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      return;
    }
    let k;
    try {
      k = await Api.post('/api/auth/iki-adim/baslat');
    } catch (err) {
      if (!/şifrenizi girin/.test(err.message)) return UI.toast(err.message, 'error');
      // Sifre yakin zamanda girilmediyse sunucu yeniden ister
      const sifre = await new Promise((coz) => {
        const sm = kabukPencereAc(`<h3>Şifrenizi girin</h3><form id="ia-sifre-form"><input type="password" name="sifre" autocomplete="current-password" required />
          <div class="modal-actions"><button type="button" class="secondary" data-action="vazgec">Vazgeç</button><button type="submit">Devam</button></div></form>`);
        sm.querySelector('[data-action="vazgec"]').addEventListener('click', () => { UI.closeModal(sm); coz(null); });
        sm.querySelector('#ia-sifre-form').addEventListener('submit', (e) => { e.preventDefault(); const s = e.target.sifre.value; UI.closeModal(sm); coz(s); });
      });
      if (!sifre) return;
      try {
        k = await Api.post('/api/auth/iki-adim/baslat', { sifre });
      } catch (err2) {
        return UI.toast(/şifrenizi girin/.test(err2.message) ? 'Şifre hatalı' : err2.message, 'error');
      }
    }
    const m = kabukPencereAc(`<h3 class="modal-genis">İki adımlı giriş kur</h3>
      <ol style="padding-left:18px;line-height:1.7;margin-top:0">
        <li>Telefona <b>Google Authenticator</b> ya da <b>Microsoft Authenticator</b> uygulamasını kurun.</li>
        <li>Uygulamada "+" → <b>QR kodu tara</b> ile aşağıdaki kodu okutun (ya da "kurulum anahtarı gir" ile anahtarı yazın).</li>
        <li>Uygulamanın gösterdiği 6 haneli kodu girip onaylayın.</li></ol>
      <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
        <div id="ia-qr" style="width:200px;height:200px;background:#fff;border-radius:12px;display:grid;place-items:center;padding:8px"><small class="form-ipucu">QR hazırlanıyor…</small></div>
        <div style="flex:1;min-width:200px"><label>Kurulum anahtarı</label><code style="display:block;font-size:15px;letter-spacing:1px;word-break:break-all;padding:8px;background:var(--surface-2);border-radius:8px">${k.sir.replace(/(.{4})/g, '$1 ').trim()}</code>
          <form id="ia-form" style="margin-top:10px"><label>${WebDil.t("Uygulamadaki kod")}</label><input name="kod" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456" required style="font-size:20px;letter-spacing:4px" />
          <div class="modal-actions" style="justify-content:flex-start"><button type="submit">${WebDil.t("Etkinleştir")}</button><button type="button" class="secondary" data-action="kapat">${WebDil.t("Vazgeç")}</button></div></form></div>
      </div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
    // QR: mobil arayuzdeki ZXing kutuphanesiyle (sunucuya istek gitmez)
    const qrCiz = () => {
      try {
        const svg = new ZXing.BrowserQRCodeSvgWriter().write(k.otpauth, 184, 184);
        const kutu = m.querySelector('#ia-qr');
        kutu.innerHTML = '';
        kutu.appendChild(svg);
      } catch {
        m.querySelector('#ia-qr').innerHTML = '<small class="form-ipucu">QR çizilemedi; anahtarı elle girin.</small>';
      }
    };
    if (window.ZXing) qrCiz();
    else {
      const sc = document.createElement('script');
      sc.src = 'mobil/vendor/zxing.min.js';
      sc.onload = qrCiz;
      sc.onerror = qrCiz;
      document.head.appendChild(sc);
    }
    m.querySelector('#ia-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      try {
        const r = await Api.post('/api/auth/iki-adim/etkinlestir', { kod: new FormData(e.target).get('kod') });
        m.querySelector('.modal').innerHTML = `<h3>İki adımlı giriş açıldı</h3>
          <p>Telefonunuzu kaybederseniz bu <b>yedek kodlarla</b> girebilirsiniz (her biri bir kez). Yazdırıp güvenli bir yerde saklayın; bir daha gösterilmez.</p>
          <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:6px;font-family:monospace;font-size:16px;padding:10px;background:var(--surface-2);border-radius:10px">${r.yedek_kodlar.map((x) => `<span>${x}</span>`).join('')}</div>
          <div class="modal-actions"><button class="secondary" id="ia-yazdir">${WebDil.t("Yazdır")}</button><button data-action="tamam">${WebDil.t("Kaydettim")}</button></div>`;
        m.querySelector('[data-action="tamam"]').addEventListener('click', () => UI.closeModal(m));
        m.querySelector('#ia-yazdir').addEventListener('click', () => window.print());
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }));

  document.getElementById('logout-btn').addEventListener('click', UI.kilitli(async () => {
    await Api.post('/api/auth/logout');
    Api.oturumAcildi(false);
    window.location.href = 'login.html';
  }));

  sayfaIsleriniIzle();
  window.addEventListener('hashchange', rotayiRenderEt);
  BildirimMerkezi.baslat(ustMenuRozetGuncelle);
  document.addEventListener('eczam:onay-bekleyen', (e) => sekmeSayaciYaz('faturalar', e.detail, 'sekme-sayac--uyari'));
  TelefonEslesme.baslat(CURRENT_USER);
  SistemAraclari.baslat(CURRENT_USER);
  window.AsistanPenceresi.baslat(NAV.filter(menuIcinRolUygunMu).map(({ key }) => key));
  asistanDugmesiniYerlestir();
  rotayiRenderEt();
  SurumNotlari.baslat(CURRENT_USER);
  Guncelleme.baslat(CURRENT_USER);
}

init();
