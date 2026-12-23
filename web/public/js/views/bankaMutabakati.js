(function () {
  // Banka mutabakati: ekstre (CSV/TXT) yukle, programdaki kayitlarla eslestir, karsiligi olmayani acikla
  const DURUM = { bekliyor: ['Bekliyor', 'warn'], eslesti: ['Eşleşti', 'ok'], aciklandi: ['Açıklandı', 'muted'] };

  // Bankalar ekstreyi cogunlukla Windows-1254 (Turkce) ile verir; UTF-8 bozuk cikarsa onunla okunur
  async function dosyaMetni(dosya) {
    const tampon = await dosya.arrayBuffer();
    const utf8 = new TextDecoder('utf-8').decode(tampon);
    if (!utf8.includes('�')) return utf8;
    try {
      return new TextDecoder('windows-1254').decode(tampon);
    } catch {
      return utf8;
    }
  }

  const ONERI_NOTU = {
    gecmis: 'Öneri: aynı açıklamalı önceki hareketten. Kontrol edin.',
    anahtar: 'Öneri: açıklamada geçen sözcükten. Kontrol edin.',
    ad: 'Öneri: firma adı açıklamada geçiyor. Kontrol edin.'
  };
  const oneriNotu = (o) => (o ? `<p class="form-ipucu" data-oneri>${ONERI_NOTU[o.kaynak]}</p>` : '');

  function benzerHtml(benzerler) {
    if (!benzerler.length) return '';
    return `<section aria-labelledby="bm-benzer-baslik" style="border:1px solid var(--border);border-radius:8px;padding:10px;margin:10px 0">
      <h4 id="bm-benzer-baslik" style="margin:0 0 6px">Aynı tutarda, yakın tarihli kayıt var</h4>
      ${benzerler.map((a, i) => `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0">
        <span style="flex:1 1 180px;overflow-wrap:anywhere"><b>${UI.esc(WebDil.t(a.tip_adi))}</b> · ${UI.tarih(a.tarih)} · ${UI.tl(a.tutar)}<br><span data-veri>${UI.esc(a.aciklama || '')}</span></span>
        ${a.eslesebilir ? `<button type="button" class="secondary" data-benzer="${i}">Bununla eşleştir</button>` : '<span class="form-ipucu">Bankadan ödenmiş görünmüyor; yanlışsa tedarikçi hesabından düzeltin.</span>'}
      </div>`).join('')}
      <label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" name="ayri" required style="width:auto;margin-top:3px" /> <span>Bu ayrı bir ödeme; yine de yeni kayıt oluştur</span></label>
    </section>`;
  }

  // Programda kaydı olmayan çıkış: gider ya da tedarikçi ödemesi oluşturulur, hareket aynı anda eşleşir
  async function kayitAc(id, yenile) {
    const [o, kategoriler] = await Promise.all([Api.get(`/api/banka/hareketler/${id}/kayit`), Api.get('/api/giderler/kategoriler')]);
    const g = o.gider || {};
    const secili = (kosul) => (kosul ? 'selected' : '');
    const tur = o.tur || 'gider';
    const m = UI.openModal(`<h3>Hareketten kayıt oluştur</h3>
      <p><b>${UI.tarih(o.hareket.tarih)}</b> · <b>${UI.tl(o.hareket.tutar)}</b><br><span data-veri style="overflow-wrap:anywhere">${UI.esc(o.hareket.aciklama)}</span></p>
      <p class="form-ipucu">Tarih ve tutar banka hareketinden alınır, değiştirilemez.</p>
      ${o.kilit ? `<p role="alert"><span class="badge danger">Dönem kilitli</span> ${UI.esc(o.kilit)}</p>
      <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Vazgeç</button></div>` : `
      <form id="bm-kayit-form">
        <div data-benzerler>${benzerHtml(o.benzerler)}</div>
        <fieldset style="border:0;padding:0;margin:0 0 8px"><legend>Ne ödendi?</legend>
          <label style="display:inline-flex;gap:6px;align-items:center;margin-right:16px"><input type="radio" name="tur" value="gider" style="width:auto" ${tur === 'gider' ? 'checked' : ''} /> <span>Gider</span></label>
          <label style="display:inline-flex;gap:6px;align-items:center"><input type="radio" name="tur" value="tedarikci_odeme" style="width:auto" ${tur === 'gider' ? '' : 'checked'} /> <span>Tedarikçi ödemesi</span></label>
        </fieldset>
        <fieldset data-bolum="gider" style="border:0;padding:0;margin:0"><div class="form-grid">
          <div><label for="bm-k-alt">Ayrıntılı kategori</label><select id="bm-k-alt" name="alt_kategori"><option value="">Seçin…</option>${kategoriler.ayrintili.map((k) => `<option value="${UI.esc(k.kod)}" ${secili(g.alt_kategori === k.kod)}>${UI.esc(k.ad)}</option>`).join('')}</select></div>
          <div><label for="bm-k-ana">Ana kategori</label><select id="bm-k-ana" name="kategori" required><option value="">Seçin…</option>${kategoriler.ana.map((k) => `<option value="${UI.esc(k)}" ${secili(g.kategori === k)}>${UI.esc(Views.giderler.KATEGORI_ETIKET[k] || k)}</option>`).join('')}</select></div>
          <div><label for="bm-k-tip">Gider tipi</label><select id="bm-k-tip" name="gider_tipi"><option value="">Belirlenmemiş</option><option value="sabit" ${secili(g.gider_tipi === 'sabit')}>Sabit gider</option><option value="degisken" ${secili(g.gider_tipi === 'degisken')}>Değişken gider</option></select></div>
        </div>${oneriNotu(o.gider)}</fieldset>
        <fieldset data-bolum="tedarikci_odeme" style="border:0;padding:0;margin:0">
          <label for="bm-k-tedarikci">Tedarikçi</label><select id="bm-k-tedarikci" name="tedarikci_id" required><option value="">Seçin…</option>${o.tedarikciler.map((t) => `<option value="${t.id}" data-veri ${secili(o.tedarikci?.id === t.id)}>${UI.esc(t.firma_adi)}</option>`).join('')}</select>
          ${oneriNotu(o.tedarikci)}
          <p class="form-ipucu">Ödeme havale olarak işlenir; vadesi en yakın açık faturalara dağıtılır. Kasadaki nakdi ve kasa kapanışını değiştirmez.</p>
        </fieldset>
        <div><label for="bm-k-aciklama">Açıklama</label><input id="bm-k-aciklama" name="aciklama" maxlength="500" value="${UI.esc(o.hareket.aciklama)}" /></div>
        <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Vazgeç</button><button type="submit">Oluştur ve eşleştir</button></div>
      </form>`}`);
    m.querySelector('[data-action=kapat]').onclick = () => UI.closeModal(m);
    const form = m.querySelector('form');
    if (!form) return;
    let benzerler = o.benzerler;
    const bolumler = [...form.querySelectorAll('[data-bolum]')];
    const turSec = () => bolumler.forEach((b) => { b.hidden = b.disabled = b.dataset.bolum !== form.elements.tur.value; });
    turSec();
    form.addEventListener('change', (e) => {
      if (e.target.name === 'tur') turSec();
      const k = e.target.name === 'alt_kategori' && kategoriler.ayrintili.find((x) => x.kod === e.target.value);
      if (!k) return;
      form.elements.kategori.value = k.kategori;
      form.elements.gider_tipi.value = k.onerilen_tip || '';
    });
    const bitti = async (yazi, tip = 'success') => {
      UI.closeModal(m);
      UI.toast(yazi, tip);
      await yenile();
    };
    form.addEventListener('click', UI.kilitli(async (e) => {
      const b = e.target.closest('[data-benzer]');
      if (!b) return;
      const a = benzerler[Number(b.dataset.benzer)];
      try {
        await Api.post(`/api/banka/hareketler/${id}/eslestir`, { tip: a.tip, ref: a.ref });
        await bitti('Eşleştirildi');
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    form.addEventListener('submit', UI.kilitli(async () => {
      const f = form.elements;
      const govde = { tur: f.tur.value, aciklama: f.aciklama.value.trim() || null };
      if (govde.tur === 'gider') Object.assign(govde, { kategori: f.kategori.value, alt_kategori: f.alt_kategori.value || null, gider_tipi: f.gider_tipi.value || null });
      else govde.tedarikci_id = Number(f.tedarikci_id.value);
      if (f.ayri?.checked) govde.onaylanan_benzerler = benzerler.map((a) => `${a.tip}:${a.ref}`);
      const yol = `/api/banka/hareketler/${id}/kayit`;
      try {
        let r;
        try {
          r = await Api.post(yol, govde);
        } catch (err) {
          if (err.data?.kod !== 'avans') throw err;
          const soru = WebDil.t('Bu ödeme tedarikçinin açık borcunu ({borc}) aşıyor. Artan {avans} ödeme avansı olarak kaydedilecek. Devam edilsin mi?', { borc: UI.tl(err.data.acik_borc), avans: UI.tl(err.data.avans_tutari) });
          if (!(await UI.onay(soru, { onayMetni: 'Avans olarak kaydet', tehlikeli: true }))) return;
          r = await Api.post(yol, { ...govde, avans_onay: true });
        }
        await bitti(r.kayit.tip === 'gider' ? 'Gider oluşturuldu ve eşleşti' : 'Tedarikçi ödemesi oluşturuldu ve eşleşti');
      } catch (err) {
        UI.toast(err.message, 'error');
        if (err.data?.kod !== 'benzer_kayit') return;
        // Pencere açıkken eklenen benzer kayıt da gösterilir ve yeniden sorulur
        benzerler = err.data.benzerler;
        form.querySelector('[data-benzerler]').innerHTML = benzerHtml(benzerler);
        form.elements.ayri.focus();
      }
    }));
  }

  // Eşleşme geri alınır. Kayıt bu hareketten oluşturulduysa ne olacağı sorulur; sessizce silinmez.
  async function geriAl(id, yenile) {
    const yol = `/api/banka/hareketler/${id}/geri-al`;
    const { olusturulan: k } = await Api.get(yol);
    if (!k) {
      await Api.post(yol, {});
      return yenile();
    }
    const gider = k.tip === 'gider';
    const m = UI.openModal(`<h3>Eşleşmeyi geri al</h3>
      <p>Bu kayıt bu banka hareketinden oluşturuldu:</p>
      <p><b data-veri style="overflow-wrap:anywhere">${UI.esc(k.etiket)}</b><br>${UI.tarih(k.tarih)} · ${UI.tl(k.tutar)}</p>
      <p class="form-ipucu">Yalnız eşleşmeyi geri alırsanız kayıt programda kalır; hareket yeniden bekleyenlere döner.</p>
      ${k.kaldirilabilir
        ? `<p class="form-ipucu">${gider ? 'Gideri de silerseniz gider toplamından çıkar.' : 'Ödemeyi de geri alırsanız tedarikçi hesabına ters kayıt yazılır ve kapattığı borç yeniden açılır.'}</p>`
        : `<p data-neden><span class="badge warn">Kayıt buradan kaldırılamaz</span> <span>${UI.esc(k.neden)}</span></p>`}
      <div class="modal-actions" style="flex-wrap:wrap"><button type="button" class="secondary" data-action="kapat">Vazgeç</button>
        ${k.kaldirilabilir ? `<button type="button" class="danger" data-geri-al="kaldir">${gider ? 'Gideri de sil' : 'Ödemeyi de geri al'}</button>` : ''}
        <button type="button" data-geri-al="eslesme">Yalnız eşleşmeyi geri al</button></div>`);
    m.querySelector('[data-action=kapat]').onclick = () => UI.closeModal(m);
    m.querySelector('.modal-actions').addEventListener('click', UI.kilitli(async (e) => {
      const b = e.target.closest('[data-geri-al]');
      if (!b) return;
      const kaldir = b.dataset.geriAl === 'kaldir';
      try {
        await Api.post(yol, kaldir ? { kaydi_kaldir: true, kayit: `${k.tip}:${k.id}` } : {});
        UI.closeModal(m);
        UI.toast(kaldir ? (gider ? 'Eşleşme geri alındı, gider silindi' : 'Eşleşme ve ödeme geri alındı') : 'Eşleşme geri alındı; kayıt programda duruyor', 'success');
        await yenile();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  const view = {
    async render(container, ctx) {
      const admin = ctx && ctx.user && ctx.user.rol === 'admin';
      let hesaplar = await Api.get('/api/banka/hesaplar');
      let seciliHesap = hesaplar[0] ? hesaplar[0].id : null;
      let durumFiltre = 'bekliyor';

      container.innerHTML = `
        <div class="card">
          <div class="kart-bas"><h3>Banka hesabı</h3><button type="button" class="secondary" id="bm-yeni-hesap">+ Hesap ekle</button></div>
          <div class="form-grid">
            <div><label for="bm-hesap">Hesap</label><select id="bm-hesap"></select></div>
            <div><label for="bm-dosya">Ekstre dosyası (CSV / TXT)</label><input id="bm-dosya" type="file" accept=".csv,.txt,text/csv,text/plain" /></div>
            <div style="align-self:end;display:flex;gap:6px"><button type="button" id="bm-yukle">Yükle</button><button type="button" class="secondary" id="bm-otomatik">Otomatik eşleştir</button></div>
          </div>
          <p class="form-ipucu">İnternet bankacılığından hesap hareketlerini CSV (Excel'de "CSV olarak kaydet") ya da TXT olarak indirin. Dosyada "Tarih" ve "Tutar" (ya da "Borç" ve "Alacak") sütunları olmalı. Aynı dosyayı tekrar yüklemek kayıtları çoğaltmaz. Yüklemeden sonra tutarı ve tarihi tek bir kayıtla tutan hareketler kendiliğinden eşleşir.</p>
          <div id="bm-sonuc" class="form-ipucu" aria-live="polite"></div>
        </div>
        <div class="card">
          <div class="kart-bas"><h3>Hareketler</h3><span class="form-ipucu" id="bm-ozet"></span></div>
          <div id="bm-sekmeler" style="display:flex;gap:6px;margin-bottom:8px">
            <button type="button" class="secondary" data-durum="bekliyor">Bekleyen</button>
            <button type="button" class="secondary" data-durum="eslesti">Eşleşen</button>
            <button type="button" class="secondary" data-durum="aciklandi">Açıklanan</button>
            <button type="button" class="secondary" data-durum="">Tümü</button>
          </div>
          <div class="tablo-kaydir"><table><thead><tr><th>Tarih</th><th>Açıklama</th><th class="num">Tutar</th><th>Durum</th><th>Karşılığı</th><th></th></tr></thead><tbody id="bm-liste"></tbody></table></div>
        </div>`;

      const hesapSecimiCiz = () => {
        const sel = container.querySelector('#bm-hesap');
        sel.innerHTML = hesaplar.length
          ? hesaplar.map((h) => `<option value="${h.id}" ${h.id === seciliHesap ? 'selected' : ''}>${UI.esc(h.ad)}${h.bekleyen ? ` (${h.bekleyen} bekleyen)` : ''}</option>`).join('')
          : '<option value="">Önce hesap ekleyin</option>';
      };

      const listeYukle = async () => {
        const tbody = container.querySelector('#bm-liste');
        container.querySelectorAll('#bm-sekmeler [data-durum]').forEach((b) => b.classList.toggle('active', b.dataset.durum === durumFiltre));
        if (!seciliHesap) {
          tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Banka hesabı ekleyip ekstre yükleyin</td></tr>';
          container.querySelector('#bm-ozet').textContent = '';
          return;
        }
        const d = await Api.get(`/api/banka/hesaplar/${seciliHesap}/hareketler${durumFiltre ? `?durum=${durumFiltre}` : ''}`);
        const o = d.ozet;
        container.querySelector('#bm-ozet').textContent = `${o.adet} hareket · bekleyen ${o.bekleyen} (giriş ${UI.tl(o.bekleyen_giris)}, çıkış ${UI.tl(o.bekleyen_cikis)})${o.son_bakiye != null ? ` · ekstre bakiyesi ${UI.tl(o.son_bakiye)} (${UI.tarih(o.son_bakiye_tarihi)})` : ''}`;
        tbody.innerHTML = d.hareketler.length
          ? d.hareketler
              .map((h) => {
                const [ad, sinif] = DURUM[h.durum];
                return `<tr>
                  <td>${UI.tarih(h.tarih)}</td><td>${UI.esc(h.aciklama || '-')}${h.referans ? `<div class="form-ipucu">${UI.esc(h.referans)}</div>` : ''}</td>
                  <td class="num" style="color:${h.tutar < 0 ? 'var(--danger)' : 'var(--success)'}">${UI.tl(h.tutar)}</td>
                  <td><span class="badge ${sinif}">${ad}</span></td>
                  <td>${UI.esc(h.eslesme_notu || '')}</td>
                  <td style="white-space:nowrap">${
                    h.durum === 'bekliyor'
                      ? `<button type="button" data-eslestir="${h.id}">Eşleştir</button>${h.tutar < 0 ? ` <button type="button" class="secondary" data-kayit="${h.id}">Kayıt oluştur</button>` : ''}${h.tutar > 0 && Views.sgkOdeme ? ` <button type="button" class="secondary" data-sgk="${h.id}">SGK ödemesi</button>` : ''} <button type="button" class="secondary" data-acikla="${h.id}">Açıkla</button>${admin ? ` <button type="button" class="secondary" data-sil="${h.id}">Sil</button>` : ''}`
                      : `<button type="button" class="secondary" data-geri="${h.id}">Geri al</button>`
                  }</td>
                </tr>`;
              })
              .join('')
          : `<tr><td colspan="6" class="empty-state">${durumFiltre === 'bekliyor' ? 'Bekleyen hareket yok' : 'Hareket yok'}</td></tr>`;
      };

      const hesaplariYenile = async () => {
        hesaplar = await Api.get('/api/banka/hesaplar');
        hesapSecimiCiz();
      };

      const yenile = async () => {
        await hesaplariYenile();
        await listeYukle();
      };

      const eslestirAc = async (id) => {
        const adaylar = await Api.get(`/api/banka/hareketler/${id}/adaylar`);
        const m = UI.openModal(`<h3>Karşılık seç</h3>
          ${
            adaylar.length
              ? `<div class="tablo-kaydir"><table><thead><tr><th>Tür</th><th>Tarih</th><th>Kayıt</th><th class="num">Tutar</th><th class="num">Fark</th><th></th></tr></thead><tbody>
                ${adaylar.map((a, i) => `<tr><td>${UI.esc(a.tip_adi)}</td><td>${UI.tarih(a.tarih)}</td><td>${UI.esc(a.aciklama || '')}</td><td class="num">${UI.tl(a.tutar)}</td><td class="num">${a.kesin ? '—' : UI.tl(a.fark)}</td><td><button type="button" data-aday="${i}">Seç</button></td></tr>`).join('')}
              </tbody></table></div>`
              : '<p class="empty-state">Tutarı ve tarihi (±5 gün) tutan kayıt bulunamadı. Programda kaydı yoksa çıkan para için "Kayıt oluştur" ile gider ya da tedarikçi ödemesi ekleyin; diğerlerini kendi ekranından ekleyin ya da "Açıkla" ile kapatın.</p>'
          }
          <p class="form-ipucu">POS günü, bankanın komisyon kesip yatırdığı tutarla (%5'e kadar düşük) de önerilir; fark notta yazar.</p>
          <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Kapat</button></div>`);
        m.querySelector('[data-action=kapat]').onclick = () => UI.closeModal(m);
        m.onclick = UI.kilitli(async (e) => {
          const b = e.target.closest('[data-aday]');
          if (!b) return;
          const a = adaylar[Number(b.dataset.aday)];
          try {
            await Api.post(`/api/banka/hareketler/${id}/eslestir`, { tip: a.tip, ref: a.ref });
            UI.closeModal(m);
            UI.toast('Eşleştirildi', 'success');
            await hesaplariYenile();
            await listeYukle();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      };

      const aciklaAc = (id) => {
        const m = UI.openModal(`<h3>Açıklama yaz</h3>
          <form id="bm-acikla-form"><label for="bm-not">Açıklama</label><input id="bm-not" name="not" maxlength="200" required placeholder="Ör. banka masrafı, faiz, ortak çekimi" />
          <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Vazgeç</button><button type="submit">Kaydet</button></div></form>`);
        m.querySelector('[data-action=kapat]').onclick = () => UI.closeModal(m);
        m.querySelector('form').onsubmit = UI.kilitli(async (e) => {
          e.preventDefault();
          try {
            await Api.post(`/api/banka/hareketler/${id}/acikla`, { not: e.target.not.value });
            UI.closeModal(m);
            await hesaplariYenile();
            await listeYukle();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      };

      container.querySelector('#bm-liste').onclick = UI.kilitli(async (e) => {
        const es = e.target.closest('[data-eslestir]');
        if (es) return eslestirAc(Number(es.dataset.eslestir));
        const ac = e.target.closest('[data-acikla]');
        if (ac) return aciklaAc(Number(ac.dataset.acikla));
        const sgk = e.target.closest('[data-sgk]');
        if (sgk) return Views.sgkOdeme.odemeAc({ hareketId: Number(sgk.dataset.sgk), kaydedildi: async () => { await hesaplariYenile(); await listeYukle(); } });
        const kayit = e.target.closest('[data-kayit]');
        const geri = e.target.closest('[data-geri]');
        const sil = e.target.closest('[data-sil]');
        try {
          if (kayit) return await kayitAc(Number(kayit.dataset.kayit), yenile);
          if (geri) return await geriAl(Number(geri.dataset.geri), yenile);
          if (sil) {
            if (!(await UI.confirmSil('Hareket silinsin mi? Ekstreyi yeniden yüklerseniz geri gelir.'))) return;
            await Api.del(`/api/banka/hareketler/${sil.dataset.sil}`);
          } else return;
          await yenile();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });

      container.querySelector('#bm-sekmeler').onclick = (e) => {
        const b = e.target.closest('[data-durum]');
        if (!b) return;
        durumFiltre = b.dataset.durum;
        listeYukle();
      };
      container.querySelector('#bm-hesap').onchange = (e) => {
        seciliHesap = Number(e.target.value) || null;
        listeYukle();
      };
      container.querySelector('#bm-yeni-hesap').onclick = UI.kilitli(() => {
        const m = UI.openModal(`<h3>Banka hesabı ekle</h3>
          <form id="bm-hesap-form" class="form-grid">
            <div><label for="bm-h-ad">Hesap adı</label><input id="bm-h-ad" name="ad" maxlength="80" required placeholder="Ör. Ziraat vadesiz" /></div>
            <div><label for="bm-h-iban">IBAN (isteğe bağlı)</label><input id="bm-h-iban" name="iban" maxlength="34" /></div>
            <div class="modal-actions" style="grid-column:1/-1"><button type="button" class="secondary" data-action="kapat">Vazgeç</button><button type="submit">Ekle</button></div>
          </form>`);
        m.querySelector('[data-action=kapat]').onclick = () => UI.closeModal(m);
        m.querySelector('form').onsubmit = UI.kilitli(async (e) => {
          e.preventDefault();
          try {
            const h = await Api.post('/api/banka/hesaplar', { ad: e.target.ad.value, iban: e.target.iban.value });
            seciliHesap = h.id;
            UI.closeModal(m);
            await hesaplariYenile();
            await listeYukle();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      });
      container.querySelector('#bm-yukle').onclick = UI.kilitli(async () => {
        const dosya = container.querySelector('#bm-dosya').files[0];
        if (!seciliHesap) return UI.toast('Önce banka hesabı ekleyin', 'error');
        if (!dosya) return UI.toast('Ekstre dosyası seçin', 'error');
        try {
          const r = await Api.post(`/api/banka/hesaplar/${seciliHesap}/ekstre`, { icerik: await dosyaMetni(dosya) });
          container.querySelector('#bm-sonuc').textContent = `${r.okunan} satır okundu: ${r.eklenen} yeni, ${r.mevcut} zaten vardı${r.atlanan ? `, ${r.atlanan} satır atlandı (tarih ya da tutar okunamadı)` : ''}; ${r.otomatik_eslesen} hareket kendiliğinden eşleşti.`;
          container.querySelector('#bm-dosya').value = '';
          durumFiltre = 'bekliyor';
          await hesaplariYenile();
          await listeYukle();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
      container.querySelector('#bm-otomatik').onclick = UI.kilitli(async () => {
        if (!seciliHesap) return;
        try {
          const r = await Api.post(`/api/banka/hesaplar/${seciliHesap}/otomatik`, {});
          UI.toast(`${r.eslesen} hareket eşleşti`, 'success');
          await hesaplariYenile();
          await listeYukle();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });

      hesapSecimiCiz();
      await listeYukle();
    }
  };
  window.Views = window.Views || {};
  window.Views.bankaMutabakati = view;
})();
