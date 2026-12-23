/* exported SayiAlani */
// Masaüstü para ve miktar kutuları. Yazılanı telefonla aynı okuyucu (mobil/sayi-oku.js) okur: "1.000" bindir.
// <input type="text" inputmode="decimal" data-sayi-alan="2" min max step required>  (data-sayi-alan: en çok ondalık basamak)
//   data-kesin: küçük ve çok basamaklı değerler (kur, doz). "41.250" iki türlü okunabildiği için reddedilir.
//   data-nokta: kayıtlı değer noktayla gösterilir (15.5); üç basamaklı ondalık yine virgülle yazılır.
//   data-para: kayıtlı değer binlik ayraçlı ve en az iki basamaklı gösterilir (1.400,00); değer yine "1400" okunur.
// Kutunun .value, .valueAsNumber ve FormData değeri type="number" gibidir: "1250.5"; okunamayan yazım boş metindir
// ve form gönderilmez. Kod aynı biçimde yazar; dokunulmayan kayıtlı değer olduğu gibi geri okunur.
const SayiAlani = (function () {
  const SECICI = '[data-sayi-alan]';
  const HAM = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const ILK = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'defaultValue');
  const KANONIK = /^-?\d+(\.\d+)?$/;
  const kayit = new WeakMap();
  const ham = (el) => HAM.get.call(el);
  const sinir = (el, ad) => (el.getAttribute(ad) || '').trim() === '' ? NaN : Number(el.getAttribute(ad));
  const bicim = (n) => n.toLocaleString(WebDil.yerel, { maximumFractionDigits: 6 });

  function goster(el, kanonik) {
    if (el.dataset.para !== undefined && kanonik !== '') {
      // Kayan nokta artığı (3616.2500000000005) kuruşa yuvarlanarak gösterilir; dokunulmayan değer yine olduğu gibi okunur
      if ((kanonik.split('.')[1] || '').length > 6) return Number(kanonik).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const para = Number(kanonik).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
      if (window.SayiOku.oku(para, { basamak: 6, eksi: true }) === Number(kanonik)) return para;
    }
    if (el.dataset.nokta !== undefined && window.SayiOku.oku(kanonik, { basamak: 20, eksi: true }) === Number(kanonik)) return kanonik;
    return window.SayiOku.yaz(kanonik);
  }

  // { deger: '' | "1250.5", hata, ozgun } — ozgun: kayıttan gelen, elle değiştirilmemiş değer
  function coz(el) {
    const metin = ham(el).trim();
    if (!metin) return { deger: '' };
    const { yazilan, ilk } = kayit.get(el);
    for (const k of [yazilan, ilk]) if (k && k.gosterim === metin) return { deger: k.kanonik, ozgun: true };
    if (el.dataset.kesin !== undefined && /^-?[1-9]\d{0,2}\.\d{3}$/.test(metin)) {
      return { deger: '', hata: WebDil.t('"{metin}" iki türlü okunabilir. Ondalık için virgül kullanın: {ornek}', { metin, ornek: metin.replace('.', ',') }) };
    }
    const basamak = Number(el.dataset.sayiAlan);
    const n = window.SayiOku.oku(metin, { basamak, eksi: true });
    if (!Number.isNaN(n)) return { deger: String(n) };
    const kesirli = window.SayiOku.oku(metin, { basamak: 20, eksi: true });
    return { deger: '', hata: Number.isNaN(kesirli) ? WebDil.t('Sayı okunamadı. Örnek: 1.250,50')
      : basamak ? WebDil.t('Virgülden sonra en çok {n} basamak yazılabilir', { n: basamak }) : WebDil.t('Tam sayı yazın') };
  }

  function hataBul(el) {
    const c = coz(el);
    if (c.hata || c.deger === '') return c.hata || '';
    const n = Number(c.deger);
    const enAz = sinir(el, 'min');
    const enCok = sinir(el, 'max');
    const adim = sinir(el, 'step');
    if (n < enAz) return WebDil.t('En az {n} olmalı', { n: bicim(enAz) });
    if (n > enCok) return WebDil.t('En çok {n} olmalı', { n: bicim(enCok) });
    if (!c.ozgun && adim > 0) {
      const kat = (n - (enAz || 0)) / adim;
      if (Math.abs(kat - Math.round(kat)) > 1e-6) return WebDil.t('{n} ve katları yazılabilir', { n: bicim(adim) });
    }
    return '';
  }

  // Tarayıcının kendi form denetimi kullanılır: hatalı alanda gönderim durur, ileti alanda görünür
  function denetle(el) {
    el.setCustomValidity(hataBul(el));
    const okunamadi = Boolean(coz(el).hata);
    if (okunamadi) {
      el.setAttribute('aria-invalid', 'true');
      el.dataset.sayiHatali = '';
    } else if (el.dataset.sayiHatali !== undefined) {
      el.removeAttribute('aria-invalid');
      delete el.dataset.sayiHatali;
    }
    if (el.getAttribute('role') !== 'spinbutton') return;
    const { deger } = coz(el);
    if (deger === '') el.removeAttribute('aria-valuenow');
    else el.setAttribute('aria-valuenow', deger);
  }

  function yaz(el, v) {
    const s = v === null || v === undefined ? '' : String(v).trim();
    const kanonik = KANONIK.test(s) ? s : Number.isFinite(v) ? String(v) : '';
    const gosterim = goster(el, kanonik);
    kayit.get(el).yazilan = kanonik ? { kanonik, gosterim } : null;
    HAM.set.call(el, gosterim);
    denetle(el);
  }

  function kur(el) {
    if (kayit.has(el)) return;
    const k = {};
    kayit.set(el, k);
    // Sayfa çizilirken nitelikte sayı "12.345" olarak gelir; saklanıp yeniden çizilen sayfada virgüllü olabilir
    const oku = (s) => (KANONIK.test(s) ? s : /^-?(\d{1,3}(\.\d{3})+|\d+),\d+$/.test(s) ? s.replaceAll('.', '').replace(',', '.') : '');
    const simdiki = ham(el);
    const ilk = oku(ILK.get.call(el));
    const secili = document.activeElement === el && simdiki !== '' && el.selectionStart === 0 && el.selectionEnd === simdiki.length;
    if (ilk) {
      k.ilk = { kanonik: ilk, gosterim: goster(el, ilk) };
      if (k.ilk.gosterim !== ILK.get.call(el)) ILK.set.call(el, k.ilk.gosterim);
    }
    Object.defineProperties(el, {
      value: { configurable: true, get: () => coz(el).deger, set: (v) => { yaz(el, v); } },
      valueAsNumber: { configurable: true, get: () => (coz(el).deger === '' ? NaN : Number(coz(el).deger)), set: (v) => { yaz(el, v); } },
      defaultValue: { configurable: true, get: () => (k.ilk ? k.ilk.kanonik : ''), set: (v) => {
        const s = oku(String(v ?? ''));
        k.ilk = s ? { kanonik: s, gosterim: goster(el, s) } : null;
        ILK.set.call(el, k.ilk ? k.ilk.gosterim : '');
      } }
    });
    el.autocomplete ||= 'off';
    const kanonik = oku(simdiki);
    if (kanonik) yaz(el, kanonik);
    else denetle(el);
    if (secili) el.select();
  }

  const kurHepsi = (kok) => {
    if (kok.matches?.(SECICI)) kur(kok);
    kok.querySelectorAll?.(SECICI).forEach(kur);
  };

  // Nasıl okunduğu, sayfayı kaydırmayan tek bir notta gösterilir
  let not = null;
  let notAlani = null;
  function notKapat() {
    if (!notAlani) return;
    notAlani = null;
    not.hidden = true;
  }
  function notGoster(el) {
    const metin = ham(el).trim();
    const c = coz(el);
    // "12," henüz bitmemiş yazımdır; not göstermek için sonraki tuş beklenir
    if (!metin || (!c.hata && (c.ozgun || !/[.,]/.test(metin))) || /^\d+[.,]$/.test(metin)) return notKapat();
    if (!not) {
      not = document.createElement('div');
      not.className = 'sayi-notu';
      not.setAttribute('role', 'status');
    }
    if (!not.isConnected) document.body.append(not);
    not.hidden = false;
    not.classList.toggle('sayi-notu--hata', Boolean(c.hata));
    not.textContent = c.hata || WebDil.t('Okunan: {n}', { n: bicim(Number(c.deger)) });
    const r = el.getBoundingClientRect();
    not.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - not.offsetWidth - 4))}px`;
    const alt = r.bottom + 4;
    not.style.top = `${alt + not.offsetHeight > window.innerHeight ? r.top - not.offsetHeight - 4 : alt}px`;
    notAlani = el;
  }

  const alanMi = (el) => el instanceof HTMLInputElement && kayit.has(el);
  document.addEventListener('input', (e) => {
    if (e.target.matches?.(SECICI)) kur(e.target);
    if (!alanMi(e.target)) return;
    denetle(e.target);
    notGoster(e.target);
  }, true);
  document.addEventListener('focusin', (e) => { if (alanMi(e.target)) notGoster(e.target); });
  document.addEventListener('focusout', notKapat);
  document.addEventListener('scroll', notKapat, true);

  // Sınırlar sonradan değişmiş olabilir (max = bakiye): gönderimden hemen önce yeniden bakılır
  const formuDenetle = (form) => { for (const el of form?.elements || []) if (alanMi(el)) denetle(el); };
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('button, input[type="submit"]');
    if (b?.form && b.type === 'submit') formuDenetle(b.form);
  }, true);
  document.addEventListener('reset', (e) => queueMicrotask(() => formuDenetle(e.target)));
  document.addEventListener('formdata', (e) => {
    const adlar = new Map();
    for (const el of e.target.elements) {
      if (!alanMi(el) || !el.name || el.matches(':disabled')) continue;
      if (!adlar.has(el.name)) adlar.set(el.name, []);
      adlar.get(el.name).push(el.value);
    }
    for (const [ad, degerler] of adlar) {
      e.formData.set(ad, degerler[0]);
      degerler.slice(1).forEach((d) => e.formData.append(ad, d));
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') return formuDenetle(e.target.form);
  }, true);
  // Yukarı/aşağı ok type="number" gibi adım adım değiştirir
  document.addEventListener('keydown', (e) => {
    const el = e.target;
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    if (!alanMi(el) || el.readOnly || coz(el).hata) return;
    e.preventDefault();
    const adim = sinir(el, 'step') > 0 ? sinir(el, 'step') : 1;
    const enAz = sinir(el, 'min');
    const enCok = sinir(el, 'max');
    let n = Number(el.value) + (e.key === 'ArrowUp' ? adim : -adim);
    if (n < enAz) n = enAz;
    if (n > enCok) n = enCok;
    n = Number(n.toFixed(Number(el.dataset.sayiAlan)));
    if (el.value !== '' && n === Number(el.value)) return;
    el.value = n;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });

  new MutationObserver((degisim) => {
    for (const d of degisim) for (const n of d.addedNodes) if (n.nodeType === 1) kurHepsi(n);
    if (notAlani && !notAlani.isConnected) notKapat();
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Form içinde olmayan kutular için: okunamayan ilk görünür alana gider, iletiyi verir. true: devam edilmez.
  function engel(kok) {
    const el = [...kok.querySelectorAll(SECICI)].find((x) => alanMi(x) && !x.disabled && x.getClientRects().length && coz(x).hata);
    if (!el) return false;
    UI.toast(coz(el).hata, 'error');
    el.focus();
    return true;
  }

  // Soru penceresine yazılan tutar. Okunamazsa ileti verir, null döner.
  function sorulan(metin, basamak = 2) {
    const n = window.SayiOku.oku(metin, { basamak });
    if (n !== null && Number.isFinite(n)) return n;
    UI.toast(basamak ? WebDil.t('Sayı okunamadı. Örnek: 1.250,50') : WebDil.t('Tam sayı yazın'), 'error');
    return null;
  }

  const hatali = (el) => alanMi(el) && Boolean(coz(el).hata);
  return { engel, hatali, sorulan, kur };
})();
