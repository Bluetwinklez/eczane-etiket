(function () {
  let oturum;
  const labels = {
    ilac_id: 'Ürün numarası', siparis_id: 'Sipariş numarası', sube_id: 'Şube numarası',
    satis_fiyati: 'Satış fiyatı', kritik_stok: 'Kritik stok', skt: 'Son kullanma tarihi',
    ciro: 'Ciro', toplam_alacak: 'Toplam alacak', otomatik_acik: 'Otomatik yedekleme açık',
    fatura_no: 'Fatura numarası', tedarikci_adi: 'Tedarikçi', tedarikci_ad: 'Tedarikçi'
  };
  const kategoriler = { kira: 'Kira', fatura: 'Fatura', maas: 'Maaş', vergi: 'Vergi', tedarik: 'Tedarik', diger: 'Diğer' };
  const oncelikler = { dusuk: 'Düşük', orta: 'Orta', yuksek: 'Yüksek' };
  const alanAdi = (key) => labels[key] || key.charAt(0).toLocaleUpperCase('tr-TR') + key.slice(1).replaceAll('_', ' ');

  function oge(tur, metin, sinif) {
    const el = document.createElement(tur);
    if (metin != null) el.textContent = metin;
    if (sinif) el.className = sinif;
    return el;
  }

  function dugme(metin, sec, sinif) {
    const el = oge('button', metin, sinif);
    el.type = 'button';
    el.addEventListener('click', sec);
    return el;
  }

  function veriCiz(veri) {
    if (veri == null) return oge('p', 'Kayıt yok');
    if (Array.isArray(veri)) {
      if (!veri.length) return oge('p', 'Sonuç bulunamadı');
      const kutu = oge('div', null, 'cp-tablo');
      const tablo = oge('table');
      const alanlar = Object.keys(veri[0]);
      const baslik = tablo.createTHead().insertRow();
      for (const alan of alanlar) {
        const th = oge('th', alanAdi(alan));
        th.scope = 'col';
        baslik.append(th);
      }
      const govde = tablo.createTBody();
      for (const kayit of veri) {
        const satir = govde.insertRow();
        for (const alan of alanlar) satir.insertCell().append(veriCiz(kayit[alan]));
      }
      kutu.append(tablo);
      return kutu;
    }
    if (typeof veri === 'object') {
      const liste = oge('dl', null, 'cp-ozet');
      for (const [alan, deger] of Object.entries(veri)) {
        const icerik = oge('dd');
        icerik.append(veriCiz(alan === 'kategori' ? kategoriler[deger] || deger : deger));
        liste.append(oge('dt', alanAdi(alan)), icerik);
      }
      return liste;
    }
    if (typeof veri === 'boolean') return oge('span', veri ? 'Evet' : 'Hayır');
    return oge('span', typeof veri === 'number' ? veri.toLocaleString('tr-TR') : veri);
  }

  function secimiGuncelle(durum, indeks, kaydir = false) {
    const onceki = durum.liste.children[durum.secili];
    onceki?.classList.remove('cp-secili');
    onceki?.setAttribute('aria-selected', 'false');
    durum.secili = Math.max(0, Math.min(indeks, durum.araclar.length - 1));
    const aktif = durum.liste.children[durum.secili];
    if (aktif) {
      aktif.classList.add('cp-secili');
      aktif.setAttribute('aria-selected', 'true');
      durum.input.setAttribute('aria-activedescendant', aktif.id);
      if (kaydir) aktif.scrollIntoView({ block: 'nearest' });
    } else durum.input.removeAttribute('aria-activedescendant');
  }

  function sonuclariCiz(durum, araclar) {
    durum.araclar = araclar;
    durum.liste.replaceChildren(...araclar.map((arac, i) => {
      const el = oge('div', null, 'cp-item');
      const metin = oge('div', null, 'cp-metin');
      const tur = { gezinme: 'Sayfa', okuma: 'Sorgu', yazma: 'Onaylı işlem' }[arac.tur];
      metin.append(oge('div', WebDil.t(arac.baslik), 'cp-baslik'), oge('div', `${tur} · ${arac.aciklama}`, 'cp-alt'));
      el.append(metin);
      el.id = `cp-secenek-${i}`;
      el.setAttribute('role', 'option');
      el.setAttribute('aria-selected', 'false');
      el.addEventListener('pointermove', () => secimiGuncelle(durum, i));
      el.addEventListener('mousedown', (e) => e.preventDefault());
      el.addEventListener('click', () => aracSec(durum, arac));
      return el;
    }));
    secimiGuncelle(durum, 0);
  }

  function filtreyiUygula(durum) {
    const tur = durum.filtre.value;
    const araclar = tur ? durum.tumAraclar.filter((arac) => arac.tur === tur) : durum.tumAraclar;
    sonuclariCiz(durum, araclar);
    durum.mesaj.textContent = araclar.length ? '' : 'Sonuç bulunamadı';
  }

  function ekraniAyarla(durum, aramaAcik) {
    durum.arama.hidden = !aramaAcik;
    durum.icerik.hidden = aramaAcik;
    if (aramaAcik) {
      durum.input.focus();
      durum.icerik.replaceChildren();
    }
  }

  async function sorgula(durum) {
    const deger = durum.input.value.trim();
    const istek = ++durum.istek;
    const guncel = () => oturum === durum && istek === durum.istek;
    durum.mesaj.textContent = 'Aranıyor…';
    try {
      const { araclar } = await Api.get('/api/asistan/araclar?q=' + encodeURIComponent(deger));
      if (!guncel()) return;
      durum.tumAraclar = araclar;
      filtreyiUygula(durum);
    } catch (err) {
      if (guncel()) durum.mesaj.textContent = err.message;
    }
  }

  function girdiFormu(durum, arac) {
    const form = oge('form', null, 'cp-form');
    const alanlar = Object.entries(arac.girdi.properties);
    for (const [key, kural] of alanlar) {
      const label = oge('label', kural.description);
      const el = oge(kural.enum ? 'select' : 'input');
      el.name = key;
      el.required = arac.girdi.required.includes(key);
      if (kural.enum) {
        if (!el.required) {
          const varsayilan = oge('option', 'Varsayılan');
          varsayilan.value = '';
          el.append(varsayilan);
        }
        for (const deger of kural.enum) {
          const etiketler = key === 'oncelik' ? oncelikler : kategoriler;
          const option = oge('option', etiketler[deger] || deger);
          option.value = deger;
          el.append(option);
        }
      } else if (kural.type === 'number' || kural.type === 'integer') {
        el.type = 'text';
        el.inputMode = kural.type === 'integer' ? 'numeric' : 'decimal';
        el.dataset.sayiAlan = kural.type === 'integer' ? '0' : '2';
        el.min = kural.minimum ?? '0.01';
        if (kural.maximum !== undefined) el.max = kural.maximum;
        el.step = kural.type === 'integer' ? '1' : 'any';
      } else {
        el.maxLength = kural.maxLength;
        if (key === 'tarih') el.type = 'date';
      }
      label.append(el);
      form.append(label);
    }
    const eylemler = oge('div', null, 'cp-eylemler');
    const gonder = oge('button', arac.tur === 'yazma' ? 'Önizle' : 'Çalıştır');
    gonder.type = 'submit';
    eylemler.append(gonder, dugme('Geri', () => ekraniAyarla(durum, true), 'secondary'));
    form.append(eylemler);
    const mesaj = oge('p');
    mesaj.setAttribute('role', 'status');
    form.append(mesaj);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const girdi = Object.fromEntries([...new FormData(form)]
        .filter(([, deger]) => deger.trim() !== '')
        .map(([key, deger]) => [key, ['integer', 'number'].includes(arac.girdi.properties[key].type) ? Number(deger) : deger]));
      aracCalistir(durum, arac, girdi, gonder, mesaj);
    });
    return form;
  }

  function aracSec(durum, arac) {
    if (!arac || durum.mesgul) return;
    ekraniAyarla(durum, false);
    const baslik = oge('h3', WebDil.t(arac.baslik));
    baslik.tabIndex = -1;
    durum.icerik.replaceChildren(baslik);
    if (Object.keys(arac.girdi.properties).length) {
      const form = girdiFormu(durum, arac);
      durum.icerik.append(form);
      form.elements[0].focus();
    } else {
      const mesaj = oge('p');
      mesaj.setAttribute('role', 'status');
      durum.icerik.append(mesaj, dugme('Geri', () => ekraniAyarla(durum, true), 'secondary'));
      baslik.focus();
      aracCalistir(durum, arac, {}, null, mesaj);
    }
  }

  function sonucGoster(durum, baslikMetni, sonuc) {
    const baslik = oge('h3', baslikMetni);
    baslik.tabIndex = -1;
    durum.icerik.replaceChildren(baslik, veriCiz(sonuc), dugme('Geri', () => ekraniAyarla(durum, true), 'secondary'));
    baslik.focus();
  }

  function onayGoster(durum, veri, arac) {
    const baslik = oge('h3', veri.ozet);
    baslik.tabIndex = -1;
    const karsilastirma = oge('div', null, 'cp-karsilastirma');
    for (const [ad, deger] of [['Önce', veri.once], ['Sonra', veri.sonra]]) {
      const kutu = oge('section');
      kutu.append(oge('h4', ad), veriCiz(deger));
      karsilastirma.append(kutu);
    }
    const eylemler = oge('div', null, 'cp-eylemler');
    const mesaj = oge('p');
    mesaj.setAttribute('role', 'status');
    const vazgec = dugme('Vazgeç', async () => {
      onay.disabled = true;
      vazgec.disabled = true;
      try {
        await Api.post('/api/asistan/vazgec', { onayKimligi: veri.onayKimligi });
        if (oturum === durum) ekraniAyarla(durum, true);
      } catch (err) {
        mesaj.textContent = err.message;
        vazgec.disabled = false;
        onay.disabled = err.status !== 429;
      }
    }, 'secondary');
    const onay = dugme('Onayla', async (olay) => {
      if (!olay.isTrusted) return;
      onay.disabled = true;
      vazgec.disabled = true;
      durum.mesgul = true;
      mesaj.textContent = 'Uygulanıyor…';
      try {
        const { sonuc } = await Api.post('/api/asistan/onayla', { onayKimligi: veri.onayKimligi });
        if (arac.ad === 'etiket.kuyruga-ekle') {
          document.getElementById('et-tbody')?.dispatchEvent(new Event('eczam:etiket-kuyrugu'));
        }
        if (oturum === durum) sonucGoster(durum, 'İşlem uygulandı', sonuc);
      } catch (err) {
        mesaj.textContent = err.message;
        vazgec.disabled = false;
        // Hız sınırında istek sunucu tarafından henüz işlenmedi.
        onay.disabled = err.status !== 429;
        vazgec.focus();
      } finally {
        durum.mesgul = false;
      }
    });
    eylemler.append(vazgec, onay);
    durum.icerik.replaceChildren(baslik, karsilastirma, eylemler, mesaj);
    baslik.focus();
  }

  async function aracCalistir(durum, arac, girdi, gonder, mesaj) {
    if (durum.mesgul) return;
    durum.mesgul = true;
    if (gonder) gonder.disabled = true;
    mesaj.textContent = 'Yükleniyor…';
    try {
      const veri = await Api.post('/api/asistan/calistir', { ad: arac.ad, girdi });
      if (oturum !== durum || !durum.icerik.contains(mesaj)) return;
      if (arac.tur === 'gezinme') {
        kapat();
        location.hash = '#' + veri.sonuc.sayfa;
      } else if (veri.onayGerekli) onayGoster(durum, veri, arac);
      else sonucGoster(durum, WebDil.t(arac.baslik), veri.sonuc);
    } catch (err) {
      mesaj.textContent = err.message;
    } finally {
      durum.mesgul = false;
      if (gonder) gonder.disabled = false;
    }
  }

  function tusDinle(e, durum) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      kapat();
      return;
    }
    if (e.key === 'Tab') {
      const odaklar = [...durum.dialog.querySelectorAll('button, input, select')]
        .filter((el) => !el.disabled && !el.closest('[hidden]'));
      const hedef = e.shiftKey ? odaklar.at(-1) : odaklar[0];
      const sinir = e.shiftKey ? odaklar[0] : odaklar.at(-1);
      if (document.activeElement === sinir || !odaklar.includes(document.activeElement)) {
        e.preventDefault();
        hedef?.focus();
      }
    }
    if (e.target !== durum.input || e.isComposing) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      secimiGuncelle(durum, durum.secili + (e.key === 'ArrowUp' ? -1 : 1), true);
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      aracSec(durum, durum.araclar[durum.secili]);
    }
  }

  function ac() {
    if (oturum || !CURRENT_USER || document.getElementById('ekran-kilidi')) return;
    const dialog = oge('dialog', null, 'cp-box cp-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'cp-baslik');
    dialog.innerHTML = `
      <header class="cp-ust"><h2 id="cp-baslik">Komut paleti</h2><button id="cp-kapat" type="button" class="secondary" aria-label="Kapat">×</button></header>
      <div id="cp-arama">
        <input id="cp-input" aria-label="Sayfa veya araç ara" placeholder="Sayfa veya araç ara…" autocomplete="off" maxlength="120"
          role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="cp-liste">
        <div class="cp-filtre">
          <label for="cp-filtre">Komut türü</label>
          <select id="cp-filtre">
            <option value="">Tümü</option>
            <option value="gezinme">Sayfalar</option>
            <option value="okuma">Sorgular</option>
            <option value="yazma">Onaylı işlemler</option>
          </select>
        </div>
        <div id="cp-liste" class="cp-sonuclar" role="listbox" aria-label="Komutlar"></div>
        <div id="cp-mesaj" class="cp-durum" role="status"></div>
        <div class="cp-footer">↑↓ gezin · Enter seç · Esc kapat</div>
      </div>
      <div id="cp-icerik" hidden></div>
    `;
    const bul = (id) => dialog.querySelector('#cp-' + id);
    const durum = {
      dialog, odak: document.activeElement, input: bul('input'), liste: bul('liste'), mesaj: bul('mesaj'),
      arama: bul('arama'), icerik: bul('icerik'), filtre: bul('filtre'),
      araclar: [], tumAraclar: null, secili: 0, istek: 0, timer: null, mesgul: false
    };
    oturum = durum;
    bul('kapat').addEventListener('click', kapat);
    dialog.addEventListener('click', (e) => { if (e.target === dialog) kapat(); });
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); kapat(); });
    dialog.addEventListener('keydown', (e) => tusDinle(e, durum));
    durum.filtre.addEventListener('change', () => {
      if (durum.tumAraclar) filtreyiUygula(durum);
    });
    durum.input.addEventListener('input', () => {
      clearTimeout(durum.timer);
      durum.istek++;
      durum.tumAraclar = null;
      sonuclariCiz(durum, []);
      durum.mesaj.textContent = 'Aranıyor…';
      durum.timer = setTimeout(() => sorgula(durum), 250);
    });
    document.body.append(dialog);
    dialog.showModal();
    durum.input.focus();
    sorgula(durum);
  }

  function kapat() {
    if (!oturum) return;
    const durum = oturum;
    oturum = null;
    clearTimeout(durum.timer);
    durum.dialog.close();
    durum.dialog.remove();
    if (durum.odak?.isConnected) durum.odak.focus();
  }

  document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLocaleLowerCase('tr-TR') !== 'k' ||
        !CURRENT_USER || document.getElementById('ekran-kilidi')) return;
    e.preventDefault();
    if (e.repeat) return;
    if (oturum) kapat();
    else ac();
  });

  window.CommandPalette = { ac, kapat };
})();

