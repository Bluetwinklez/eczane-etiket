/* exported UI */
window.Views = window.Views || {};

const UI = (function () {
  const RECETE_TURLERI = {
    beyaz: WebDil.t("Beyaz"),
    kirmizi: WebDil.t("Kırmızı"),
    yesil: WebDil.t("Yeşil"),
    mor: WebDil.t("Mor"),
    turuncu: WebDil.t("Turuncu")
  };
  const URUN_TIPLERI = {
    ilac: WebDil.t("İlaç"),
    dermokozmetik: WebDil.t("Dermokozmetik"),
    takviye: WebDil.t("Gıda Takviyesi"),
    medikal: WebDil.t("Medikal Ürün"),
    diger: WebDil.t("Diğer")
  };

  // Bildirim balonu düğme, bağlantı, kutu, tablo ve toplam bulunmayan bir yere konur: ekranın altından yukarı doğru
  // aranır. Sayfa kayar, yeniden çizilir ya da pencere açılırsa balon görünürken yeri yeniden denetlenir.
  const BALON_DOLU = 'a, button, input, select, textarea, summary, label, td, th, [role="button"], [role="tab"], .stat-tile, .fa-sabit-toplam, .fa-kaydet-cubuk, .modal';
  let balonNobeti = null;
  function balonBos(x, y, en, boy) {
    const noktalar = (bas, uzunluk, adim) => Array.from({ length: Math.ceil(uzunluk / adim) + 1 }, (_, i) => bas + Math.min(i * adim, uzunluk));
    // elementFromPoint tıklamayı geçiren balonun altındaki öğeyi verir
    return noktalar(y, boy, 10).every((py) => noktalar(x, en, 16).every((px) => !document.elementFromPoint(px, py)?.closest(BALON_DOLU)));
  }
  function balonYeri(wrap) {
    const simdiki = wrap.getBoundingClientRect();
    if (wrap.style.top && simdiki.right <= window.innerWidth && balonBos(simdiki.left, simdiki.top, simdiki.width, simdiki.height)) return;
    Object.assign(wrap.style, { left: '0px', top: '0px', bottom: 'auto' });
    const { width: en, height: boy } = wrap.getBoundingClientRect();
    const genislik = document.documentElement.clientWidth;
    const enAlt = window.innerHeight - boy - 4;
    for (let y = enAlt; y >= Math.min(150, enAlt); y -= 10) {
      for (const x of [(genislik - en) / 2, 12, genislik - en - 12]) {
        if (balonBos(x, y, en, boy)) return void Object.assign(wrap.style, { left: `${x}px`, top: `${y}px` });
      }
    }
    Object.assign(wrap.style, { left: '', top: '', bottom: '' }); // boş yer yok: CSS'teki alt köşe
  }

  function toast(mesaj, tip = 'info') {
    const wrap = document.getElementById('toast-wrap');
    // Aynı ileti üst üste yığılmaz: eskisi kalkar, yenisi süresini baştan sayar
    [...(wrap.children || [])].find((c) => c.ileti === String(mesaj) && c.classList.contains(tip))?.remove();
    const el = document.createElement('div');
    el.className = 'toast ' + tip;
    el.ileti = String(mesaj);
    el.textContent = mesaj;
    wrap.appendChild(el);
    if (wrap.style) { // ekransız birim testinde yer ölçülmez
      wrap.style.top = '';
      balonYeri(wrap);
      balonNobeti ??= setInterval(() => {
        if (wrap.childElementCount) return balonYeri(wrap);
        clearInterval(balonNobeti);
        balonNobeti = null;
      }, 200);
    }
    setTimeout(() => el.remove(), 3500);
    return el;
  }

  function esc(str) {
    if (str == null) return '';
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  // Bugunun tarihi (YYYY-MM-DD) bilgisayarin yerel saatine gore. toISOString UTC verir:
  // Turkiye'de gece 00:00-03:00 arasi bir onceki gunu gosterir (nobetci eczanede yanlis gun).
  function bugun(simdi = new Date()) {
    return new Date(simdi.getTime() - simdi.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }

  function tl(sayi) {
    const n = Number(sayi) || 0;
    return WebDil.para(Math.abs(n) < 0.005 ? 0 : n); // "-0,00" yazılmaz
  }

  // Yüzde her yerde aynı biçimde: Türkçe "%-1.087,83", İngilizce "-1,087.83%"
  function yuzde(sayi) {
    const metin = (Number(sayi) || 0).toLocaleString(WebDil.yerel, { maximumFractionDigits: 2 });
    return WebDil.dil === 'en' ? metin + '%' : '%' + metin;
  }

  // Sunucu zaman damgalarini UTC tutar (SQLite datetime('now') ve toISOString).
  // Saat iceren degerler kullanicinin yerel saatine cevrilerek gosterilir;
  // yalnizca tarih olan degerler (YYYY-MM-DD) oldugu gibi kalir.
  function tarih(str) {
    if (!str) return '-';
    const s = String(str);
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s)) {
      const d = new Date(s.replace(' ', 'T') + (/Z|[+-]\d{2}:?\d{2}$/.test(s) ? '' : 'Z'));
      if (!Number.isNaN(d.getTime())) {
        if (WebDil.dil === 'en') return WebDil.tarih(d, true);
        // Turkce gosterim: GG.AA.YYYY SS:DD (uzunluk eski bicimle ayni: tarih ilk 10, saat son 5 karakter)
        const p = (n) => String(n).padStart(2, '0');
        return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
      }
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      if (WebDil.dil === 'en') {
        const gun = new Date(s + 'T00:00:00Z');
        if (!Number.isNaN(gun.getTime())) return WebDil.tarih(gun);
      }
      // Yalnizca tarih (SKT, vade, fatura tarihi): GG.AA.YYYY
      return `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`;
    }
    // Ay donemi (YYYY-AA) ve diger metinler oldugu gibi kalir
    return esc(s.replace('T', ' ').slice(0, 16));
  }

  function pencereOdagi(pencere, baslangic = null) {
    const onceki = document.activeElement;
    const dugmeler = () => [...pencere.querySelectorAll(
      'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]'
    )].filter((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
    pencere.tabIndex = -1;
    const tab = (e) => {
      if (e.key !== 'Tab') return;
      const uygun = dugmeler();
      const ilk = uygun[0];
      const son = uygun.at(-1);
      if (!ilk || e.shiftKey && (document.activeElement === ilk || document.activeElement === pencere) || !e.shiftKey && document.activeElement === son) {
        e.preventDefault();
        (e.shiftKey ? son || pencere : ilk || pencere).focus();
      }
    };
    pencere.addEventListener('keydown', tab);
    (baslangic || dugmeler()[0] || pencere).focus();
    return () => {
      pencere.removeEventListener('keydown', tab);
      // Kapanan bir menüden açılan pencere, odağı menünün düğmesine geri verir
      if (onceki?.isConnected) (onceki.checkVisibility?.() === false && onceki.closest('details')?.querySelector('summary') || onceki).focus();
    };
  }

  const pencereKapanislari = new WeakMap();
  function openModal(html, { rol = 'dialog', aciklamaId, ilkOdak, kapaninca } = {}) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `<div class="modal" aria-modal="true">${html}</div>`;
    // Metin seçerken fare dışarıda bırakılırsa pencere kapanmaz; bir şey yazılmışsa dışarı tıklamak da kapatmaz.
    let perdedeBasladi = true;
    backdrop.addEventListener('mousedown', (e) => { perdedeBasladi = e.target === backdrop; });
    backdrop.addEventListener('click', (e) => {
      // e.detail > 1: pencereyi açan düğmeye çift tıklamanın ikinci tıklaması perdeye düşer, kapatma sayılmaz
      if (e.target === backdrop && perdedeBasladi && !backdrop.dataset.yazildi && e.detail <= 1) closeModal(backdrop);
    });
    const yazildi = (e) => {
      if (e.target.type !== 'search') backdrop.dataset.yazildi = '1';
    };
    backdrop.addEventListener('input', yazildi);
    backdrop.addEventListener('change', yazildi);
    // "Kapat" / × düğmesi yazılanı sormadan atmaz ("Vazgeç" açık bir vazgeçmedir, sorulmaz)
    backdrop.addEventListener('click', (e) => {
      const dugme = e.target.closest?.('button[type="button"]');
      if (!dugme || !backdrop.dataset.yazildi || !['Kapat', WebDil.t('Kapat'), '×', '✕'].includes(dugme.textContent.trim())) return;
      e.preventDefault();
      e.stopPropagation();
      vazgecSor(backdrop, () => dugme.click());
    }, true);
    document.body.appendChild(backdrop);
    const pencere = backdrop.firstElementChild;
    const baslik = pencere.querySelector('h1, h2, h3, h4');
    pencere.setAttribute('role', rol);
    pencere.setAttribute('aria-label', baslik?.textContent.trim() || (WebDil.dil === 'en' ? 'Dialog' : 'İşlem penceresi'));
    if (aciklamaId) pencere.setAttribute('aria-describedby', aciklamaId);
    const odagiGeriVer = pencereOdagi(pencere, ilkOdak ? pencere.querySelector(ilkOdak) : null);
    pencereKapanislari.set(backdrop, () => {
      odagiGeriVer();
      kapaninca?.();
    });
    return backdrop;
  }

  function closeModal(el) {
    el.remove();
    const kapanis = pencereKapanislari.get(el);
    pencereKapanislari.delete(el);
    kapanis?.();
  }

  // Yazılmış bir pencere kapatılmadan önce sorulur; boş pencere hemen kapanır.
  async function vazgecSor(el, kapat = () => closeModal(el)) {
    if (!el.dataset.yazildi) return kapat();
    if (el.dataset.soruluyor) return undefined;
    el.dataset.soruluyor = '1';
    const evet = await onay(WebDil.t('Yazdıklarınız silinecek. Pencere kapatılsın mı?'), { onayMetni: 'Kapat', vazgecMetni: 'Yazmaya devam et', tehlikeli: true });
    delete el.dataset.soruluyor;
    if (!evet || !el.isConnected) return undefined;
    delete el.dataset.yazildi;
    return kapat();
  }

  let uyariNo = 0;
  function uyariPenceresi(mesaj, { baslik, onayMetni, vazgecMetni, tehlikeli, varsayilan, yerTutucu, iptal, tamam }) {
    return new Promise((coz) => {
      let sonuc = iptal;
      const mesajId = `uyari-mesaji-${++uyariNo}`;
      const cokSatirli = varsayilan?.includes('\n');
      const alanNitelikleri = `aria-label="${esc(WebDil.t('Yanıt'))}" aria-describedby="${mesajId}" placeholder="${esc(WebDil.t(yerTutucu))}"`;
      const alanHtml = varsayilan === undefined ? '' : cokSatirli
        ? `<textarea ${alanNitelikleri} rows="4"></textarea>`
        : `<input type="text" ${alanNitelikleri}>`;
      const kapaninca = () => {
        gozlemci.disconnect();
        coz(sonuc);
      };
      // Sayfa değişimi veya ekran kilidi, perdeleri doğrudan kaldırabilir.
      const gozlemci = new MutationObserver(() => {
        if (perde.parentNode === document.body) return;
        pencereKapanislari.delete(perde);
        perde.remove();
        kapaninca();
      });
      const perde = openModal(`
        <h3>${esc(WebDil.t(baslik))}</h3>
        <p id="${mesajId}" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(WebDil.t(mesaj))}</p>
        ${alanHtml}
        <div class="modal-actions">
          ${vazgecMetni ? `<button type="button" class="secondary" data-uyari-vazgec>${esc(WebDil.t(vazgecMetni))}</button>` : ''}
          <button type="button"${tehlikeli ? ' class="danger"' : ''} data-uyari-onay>${esc(WebDil.t(onayMetni))}</button>
        </div>
      `, { rol: 'alertdialog', aciklamaId: mesajId, ilkOdak: varsayilan === undefined ? '[data-uyari-vazgec]' : 'input, textarea', kapaninca });
      // Uyarı, hızlı satış ve mobil gezinmenin üzerinde, ekran kilidinin altında açılır.
      perde.style.zIndex = '2100';
      gozlemci.observe(document.body, { childList: true });
      const pencere = perde.firstElementChild;
      const alan = pencere.querySelector('input, textarea');
      if (alan) alan.value = varsayilan;
      const vazgec = pencere.querySelector('[data-uyari-vazgec]');
      const onayla = () => {
        sonuc = alan ? alan.value : tamam;
        closeModal(perde);
      };
      pencere.querySelector('[data-uyari-onay]').addEventListener('click', onayla);
      vazgec?.addEventListener('click', () => closeModal(perde));
      pencere.addEventListener('keydown', (e) => {
        if (/^F\d+$/.test(e.key) || e.key === '?' || e.key === '/' ||
            ((e.ctrlKey || e.metaKey) && e.key.toLocaleLowerCase('tr-TR') === 'k')) {
          e.stopPropagation();
          return;
        }
        if (e.isComposing || (e.key !== 'Escape' && e.key !== 'Enter')) return;
        e.stopPropagation();
        if (e.key === 'Enter' && e.target === alan && cokSatirli) return;
        e.preventDefault();
        if (e.repeat) return;
        if (e.key === 'Escape' || (tehlikeli && e.target === vazgec)) closeModal(perde);
        else onayla();
      });
    });
  }

  function onay(mesaj, { baslik = 'Onay', onayMetni = 'Tamam', vazgecMetni = 'Vazgeç', tehlikeli = false } = {}) {
    return uyariPenceresi(mesaj, { baslik, onayMetni, vazgecMetni, tehlikeli, iptal: false, tamam: true });
  }

  // Birden çok yolu olan soru. secenekler: [[deger, etiket, sinif]]; seçilen değer, vazgeçilirse null döner
  function secim(mesaj, secenekler, { baslik = 'Onay', ilkOdak } = {}) {
    return new Promise((bitir) => {
      let sonuc = null;
      const m = openModal(`<h3>${esc(WebDil.t(baslik))}</h3><p style="white-space:pre-line">${esc(mesaj)}</p>
        <div class="modal-actions"><button type="button" class="secondary" data-secim="">${esc(WebDil.t('Vazgeç'))}</button>${secenekler.map(([, etiket, sinif = ''], i) =>
          `<button type="button" class="${sinif}" data-secim="${i}">${esc(WebDil.t(etiket))}</button>`).join('')}</div>`, { ilkOdak, kapaninca: () => bitir(sonuc) });
      m.addEventListener('click', (e) => {
        const b = e.target.closest('[data-secim]');
        if (!b) return;
        if (b.dataset.secim !== '') sonuc = secenekler[Number(b.dataset.secim)][0];
        closeModal(m);
      });
    });
  }

  // Mal girişinde boş bırakılan SKT: true karttaki tarih, false SKT'siz giriş, null geri dön ve elle gir
  const sktBosSor = (mesaj) => secim(`${mesaj} ${WebDil.t('Kutunun üzerindeki tarihi girmek için vazgeçin.')}`,
    [[false, 'SKT’siz kaydet', 'secondary'], [true, 'Karttaki tarihi kullan']], { baslik: 'SKT girilmedi' });

  // Peşin faturanın parası nereden çıktı: 'kasa', 'banka', 'sonra'; vazgeçilirse null. soru: { tutar, kasa_kapali }
  const pesinKaynakSor = (soru, { sonra = true } = {}) => secim(
    [WebDil.t('Peşin fatura: {tutar} nasıl ödendi?', { tutar: tl(soru.tutar) }), WebDil.t(soru.kasa_kapali
      ? 'Bugünün kasası kapatıldığı için kasadan nakit seçilemez.'
      : 'Kasadan nakit seçerseniz bugünün kasasından düşer. Kasa Kapanışı sayfasında elle çıkış girdiyseniz seçmeyin; para iki kez düşer.')].join('\n'),
    [...(soru.kasa_kapali ? [] : [['kasa', 'Kasadan nakit', 'secondary']]), ['banka', 'Banka/kart', 'secondary'], ...(sonra ? [['sonra', 'Sonra belirteceğim']] : [])],
    { baslik: 'Peşin ödeme', ilkOdak: sonra ? '[data-secim]:last-child' : undefined });

  function bilgi(mesaj, { baslik = 'Bilgi' } = {}) {
    return uyariPenceresi(mesaj, { baslik, onayMetni: 'Tamam' });
  }

  // 409 KAYIT_DEGISTI: form açık kalır. Kullanıcının dokunmadığı alanlar güncel değeri alır, değiştirdikleri korunur.
  // ozel: { alan: { metin(v), yaz(d) } } — formda tek kutuyla gösterilmeyen alanlar
  async function kayitCakismasi(form, kayit, data, ozel = {}) {
    const satirlar = data.degisen.map((d) => {
      const el = form.elements[d.alan];
      const metni = (v) => {
        if (ozel[d.alan]) return ozel[d.alan].metin(v);
        if (el?.type === 'checkbox') return WebDil.t(Number(v) ? 'Evet' : 'Hayır');
        if (v == null || v === '') return WebDil.t('(boş)');
        if (el?.tagName === 'SELECT') return WebDil.t([...el.options].find((o) => o.value === String(v))?.textContent || String(v));
        if (el?.type === 'date') return tarih(v);
        return typeof v === 'number' ? v.toLocaleString(WebDil.yerel) : String(v);
      };
      return `${WebDil.t(d.baslik)}: ${metni(d.onceki)} → ${metni(d.guncel)}`;
    });
    for (const d of data.degisen) {
      const el = form.elements[d.alan];
      if (ozel[d.alan]) ozel[d.alan].yaz(d);
      else if (el?.type === 'checkbox') {
        if (el.checked === Boolean(Number(kayit[d.alan]))) el.checked = Boolean(Number(d.guncel));
      } else if (el) {
        const bos = el.tagName === 'SELECT' ? el.options[0].value : '';
        const deger = (v) => (v == null || v === '' ? bos : String(v));
        if (el.value === deger(kayit[d.alan])) el.value = deger(d.guncel);
      }
    }
    Object.assign(kayit, data.guncel || {});
    await bilgi(`${WebDil.t(data.error)}\n\n${satirlar.join('\n')}\n\n${WebDil.t('Form güncel değerlerle yenilendi, sizin değiştirdiğiniz alanlar korundu. Kontrol edip yeniden kaydedin.')}`,
      { baslik: WebDil.t('Kayıt başka yerde değişti') });
  }

  function sor(mesaj, { baslik = 'Bilgi girişi', varsayilan = '', yerTutucu = '' } = {}) {
    return uyariPenceresi(mesaj, { baslik, varsayilan: String(varsayilan), yerTutucu, onayMetni: 'Tamam', vazgecMetni: 'Vazgeç', iptal: null });
  }

  function confirmSil(mesaj) {
    return onay(mesaj || 'Silmek istediğinize emin misiniz?', { tehlikeli: true, onayMetni: 'Sil' });
  }

  // Art arda gelen çağrıları birleştirir: ilki hemen, sonrakiler en çok araMs'de bir çalışır; son durum her zaman işlenir.
  // hemen(enCokMs): bekleyen çağrıyı başlatır, süren işi en çok bu kadar bekler (iş yoksa beklemez).
  function seyrek(is, araMs) {
    let zamanlayici = null;
    let sonCalisma = -Infinity;
    let suren = null;
    const calistir = () => {
      clearTimeout(zamanlayici);
      zamanlayici = null;
      sonCalisma = performance.now();
      const bu = Promise.resolve(is()).catch(() => {}).then(() => { if (suren === bu) suren = null; });
      suren = bu;
    };
    const iste = () => {
      if (zamanlayici) return;
      const kalan = sonCalisma + araMs - performance.now();
      if (kalan > 0) zamanlayici = setTimeout(calistir, kalan);
      else calistir();
    };
    iste.hemen = (enCokMs) => {
      if (zamanlayici) calistir();
      return suren ? Promise.race([suren, new Promise((r) => setTimeout(r, enCokMs))]) : Promise.resolve();
    };
    return iste;
  }

  function temaAktifMi() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  }

  function temaDegistir() {
    const koyu = !temaAktifMi();
    if (koyu) {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    try {
      if (localStorage.getItem('eczanem-tema') !== 'sistem') localStorage.setItem('eczanem-tema', koyu ? 'dark' : 'light');
    } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
    return koyu;
  }

  function aramaSeedOku() {
    try {
      const deger = sessionStorage.getItem('eczanem-arama-seed');
      sessionStorage.removeItem('eczanem-arama-seed');
      return deger || '';
    } catch {
      return '';
    }
  }

  // Okutulan metin bir karekoda (GS1 DataMatrix) mi benziyor? Duz EAN-13 barkodlari eslesmez.
  function karekodaBenziyor(metin) {
    const s = String(metin || '').trim();
    return /^\][A-Za-z]\d/.test(s) || s.includes('\x1d') || s.startsWith('(01)') || /^01\d{14}(10|11|17|21)/.test(s);
  }

  // Stoğa giren parti geri çağrılmışsa sunucu onay ister. Vazgeçilirse null döner.
  async function stogaGonder(yol, govde) {
    try {
      return await Api.post(yol, govde);
    } catch (err) {
      // urunler yalnız onaylanabilir yanıtta vardır; vermeyi durduran yanıt onayla geçilemez
      if (err.data?.kod !== 'geri_cagirma' || !err.data.urunler) throw err;
      if (!(await onay(`${err.message} Yine de stoğa eklensin mi?`, { onayMetni: 'Stoğa kaydet', tehlikeli: true }))) return null;
      return Api.post(yol, { ...govde, geri_cagirma_onay: true });
    }
  }
  const stokHareketi = (ilacId, govde) => stogaGonder(`/api/ilaclar/${ilacId}/stok`, govde);

  async function karekodSorgula(metin) {
    return Api.get('/api/ilaclar/karekod?kod=' + encodeURIComponent(String(metin).trim()));
  }

  // Gönderim sürerken formu ya da düğmeyi kilitler; ikinci tık / Enter yok sayılır (aynı kayıt iki kez yazılmasın).
  // `disabled` yerine işaret kullanılır: ekranın kendi etkin/pasif kararı ve klavye odağı bozulmaz.
  async function tekSefer(el, is) {
    if (el.dataset.mesgul) return undefined;
    el.dataset.mesgul = '1';
    try { return await is(); } finally { delete el.dataset.mesgul; }
  }
  function kilitli(isleyici) {
    return function (e) {
      if (e.type === 'submit') e.preventDefault();
      const el = e.type === 'submit' ? e.target : e.target.closest?.('button, input, select') || e.currentTarget;
      // Seçim kutusu ikinci değişikliği yok sayarsa ekran sunucudan farklı görünür; kayıt sürerken pasif kalır
      const secim = e.type === 'change' && !el.disabled && el.matches?.('select, input[type="checkbox"], input[type="radio"]');
      const calistir = () => isleyici.call(this, e);
      return tekSefer(el, async () => {
        const is = calistir();
        if (secim) el.disabled = true;
        try { return await is; } finally { if (secim) el.disabled = false; }
      });
    };
  }

  // ---- Yana ya da aşağı kayan tablo kutuları klavyeyle de kaydırılır ----
  // Gerçekten taşan kutu (ya da kendisi kayan tablo) sekme durağı olur; taşmayan olmaz. Ekran ekran ayrıca yazılmaz.
  // Tablonun kendisine role=region verilmez (tablo anlamı kaybolur), yalnız sekme durağı ve ad eklenir.
  // Sınıf listesi tutulmaz: doğrudan tablo içeren her kutu ve tablonun kendisi adaydır (sayfanın ana alanı hariç)
  const KAYDIRMA_KUTULARI = ':has(> table), table';
  const EKLENEN = ['tabindex', 'role', 'aria-label'];
  function kutuAdi(el) {
    const baslik = el.closest('.card, section, .modal')?.querySelector('h2, h3, h4');
    return baslik?.textContent.trim().replace(/\s+/g, ' ').slice(0, 80) || WebDil.t('Tablo');
  }
  function kaydirmaDuragi(el) {
    const tabloMu = el.tagName === 'TABLE';
    if (el.id === 'content') return;
    const s = getComputedStyle(el);
    const tasiyor = (/auto|scroll/.test(s.overflowX) && el.scrollWidth - el.clientWidth > 1)
      || (/auto|scroll/.test(s.overflowY) && el.scrollHeight - el.clientHeight > 1);
    if (tasiyor) {
      const degerler = { tabindex: '0', role: tabloMu ? null : 'region', 'aria-label': el.querySelector(':scope > caption') || el.hasAttribute('aria-labelledby') ? null : kutuAdi(el) };
      const eklenen = new Set((el.dataset.kaydirma || '').split(' ').filter(Boolean));
      for (const ad of EKLENEN) {
        if (degerler[ad] === null || el.hasAttribute(ad)) continue;
        el.setAttribute(ad, degerler[ad]);
        eklenen.add(ad);
      }
      if (eklenen.size) el.dataset.kaydirma = [...eklenen].join(' ');
    } else if (el !== document.activeElement) {
      for (const ad of (el.dataset.kaydirma || '').split(' ').filter(Boolean)) el.removeAttribute(ad);
      delete el.dataset.kaydirma;
      // Ekranların her zaman yazdığı sekme durağı da taşma yoksa kalkar
      if (el.getAttribute('tabindex') === '0') el.removeAttribute('tabindex');
    }
  }
  if (typeof MutationObserver === 'function' && typeof requestAnimationFrame === 'function') {
    let bekliyor = false;
    const izlenen = new WeakSet();
    const boyut = typeof ResizeObserver === 'function' ? new ResizeObserver(() => planla()) : null;
    const tara = () => {
      bekliyor = false;
      for (const el of document.querySelectorAll(KAYDIRMA_KUTULARI)) {
        // İçerik sonradan büyüyebilir (yazı tipi, görsel): kutu ve içindeki ilk öğe boyut için izlenir
        if (boyut && !izlenen.has(el)) {
          izlenen.add(el);
          boyut.observe(el);
          if (el.firstElementChild) boyut.observe(el.firstElementChild);
        }
        kaydirmaDuragi(el);
      }
    };
    function planla() {
      if (bekliyor) return;
      bekliyor = true;
      requestAnimationFrame(tara);
    }
    new MutationObserver(planla).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'] });
    window.addEventListener('resize', planla);
    document.addEventListener('focusout', planla);
  }

  // Gün kasası kapatıldıktan sonra tek satır uyarı; satışı ve tahsilatı engellemez
  // Kasanın günü bilgisayarın saat dilimine değil Türkiye saatine göredir (sunucudaki gibi)
  const kasaGunu = (simdi = new Date()) => new Date(simdi.getTime() + 3 * 3600000).toISOString().slice(0, 10);
  const kasaMetni = () => WebDil.t('Kasa kapalı: bu işlem {gun} tarihli kasaya kapanıştan sonra yazılır; nakdi sonraki kapanışa yansır', { gun: tarih(kasaGunu()) });
  function kasaUyarisi(kutu, kapali, metin) {
    if (!kutu) return;
    kutu.hidden = !kapali;
    kutu.innerHTML = kapali ? `<p class="pos-cari-bilgi kasa-uyarisi" role="status">${esc(metin ? WebDil.t(metin) : kasaMetni())}</p>` : '';
  }
  // Sunucu bilgisayarının saati geride kalmışsa: yalnız uyarır, işlem engellenmez
  function saatUyarisi(kutu, geride) {
    if (!kutu) return;
    kutu.hidden = !geride;
    kutu.innerHTML = geride
      ? `<p class="pos-cari-bilgi kasa-uyarisi" role="alert">${esc(WebDil.t('Bilgisayarın tarihi geride görünüyor: şimdi {simdi}, en son kayıt {son}. Satış ve kasa kayıtları yanlış tarihle yazılır. Windows tarih ve saat ayarını kontrol edin.', { simdi: tarih(geride.simdi), son: tarih(geride.son_kayit) }))}</p>`
      : '';
  }
  // Ekran açılırken bir kez sorulur (barkod okutmada istek atılmaz)
  function kasaUyarisiYukle(kutu, metin) {
    if (!kutu) return;
    const sor = () => Promise.resolve(Api.get('/api/kasa-kapanislari/durum'));
    // Tek kopuk istek uyarıyı susturmasın: bir kez daha sorulur, yine olmazsa denetlenemediği yazılır
    sor().catch(() => new Promise((r) => setTimeout(r, 700)).then(sor))
      .then((d) => kasaUyarisi(kutu, d?.kapali, metin))
      .catch(() => { if (kutu.hidden || !kutu.textContent) kasaUyarisi(kutu, true, 'Kasanın kapalı olup olmadığı denetlenemedi'); });
  }

  // Yedeğin dışında kalan belge ve fatura asılları; eksik: { belge, fatura, neden }. baslik: {n}, {belge}, {fatura} içeren cümle
  const YEDEK_EKSIK_NEDENI = {
    yer: 'Yedeğin yazıldığı diskte yeterli boş yer yok. Yer açıp yeniden yedek alın.',
    yazilamadi: 'Dosyalar yedeğe yazılamadı. Yeniden yedek alın; sürerse yedek klasörü için başka bir disk seçin.',
    dosya: 'Bu dosyalar silinmiş, bozulmuş ya da başka bir program tarafından kullanılıyor olabilir.'
  };
  function yedekEksigi(eksik, baslik = 'Son yedekte {n} dosya eksik: {belge} reçete/rapor belgesi, {fatura} fatura aslı. Diğer bütün kayıtlar yedekte.') {
    if (!eksik) return '';
    const sayi = (n) => Number(n || 0).toLocaleString('tr-TR');
    const cumle = WebDil.t(baslik, { n: sayi((eksik.belge || 0) + (eksik.fatura || 0)), belge: sayi(eksik.belge), fatura: sayi(eksik.fatura) });
    return eksik.neden ? `${cumle} ${WebDil.t(YEDEK_EKSIK_NEDENI[eksik.neden] || YEDEK_EKSIK_NEDENI.dosya)}` : cumle;
  }
  const BULUT_EKSIGI = 'Son bulut kopyasında {n} dosya eksik: {belge} reçete/rapor belgesi, {fatura} fatura aslı.';
  const yedekEksikleri = (y) => [yedekEksigi(y.eksik_dosya), yedekEksigi(y.bulut_eksik_dosya, BULUT_EKSIGI)].filter(Boolean);

  return { yedekEksigi, yedekEksikleri, kasaUyarisi, saatUyarisi, kasaUyarisiYukle, kasaMetni, kasaGunu, toast, esc, tekSefer, kilitli, tl, tarih, yuzde, bugun, openModal, closeModal, vazgecSor, pencereOdagi, onay, secim, sktBosSor, pesinKaynakSor, bilgi, kayitCakismasi, sor, seyrek, confirmSil, temaAktifMi, temaDegistir, aramaSeedOku, URUN_TIPLERI, RECETE_TURLERI, karekodaBenziyor, karekodSorgula, stogaGonder, stokHareketi };
})();
