// Recete oku: fotograf (kamera/dosya) → tarayicida OCR (Tesseract.js, Turkce) → ilac eslestirme → satis sepeti.
// Fotograf sunucuya gonderilmez; yalnizca okunan metin eslestirme icin gider.
(function () {
  const OCR_KUTUPHANE = '/ocr/tesseract.min.js';
  let ocrYukleniyor = null;
  const ocrYukle = () => {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!ocrYukleniyor) {
      ocrYukleniyor = new Promise((tamam, hata) => {
        const s = document.createElement('script');
        s.src = OCR_KUTUPHANE;
        s.onload = () => tamam(window.Tesseract);
        s.onerror = () => {
          ocrYukleniyor = null;
          hata(new Error('Okuma modülü yüklenemedi. Metni elle yapıştırabilirsiniz.'));
        };
        document.head.appendChild(s);
      });
    }
    return ocrYukleniyor;
  };

  // Telefon fotograflari buyuk olur: uzun kenari 2000 px'e indirip gri tonlama ile OCR'i hizlandir
  async function goruntuHazirla(dosya) {
    const url = URL.createObjectURL(dosya);
    try {
      const img = await new Promise((tamam, hata) => {
        const i = new Image();
        i.onload = () => tamam(i);
        i.onerror = () => hata(new Error('Fotoğraf açılamadı'));
        i.src = url;
      });
      const oran = Math.min(1, 2000 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * oran);
      c.height = Math.round(img.height * oran);
      const ctx = c.getContext('2d');
      ctx.filter = 'grayscale(1) contrast(1.3)';
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return c;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const view = {
    async render(container) {
      let sonuc = null;
      let aktarim = null;
      container.innerHTML = `
        <details class="card"><summary>Medula’dan gelen reçeteler</summary>
          <p>Yerel aktarım · Medula ekranından alınır. Gelenler bir saat saklanır.</p>
          <button id="ro-pair">Bu kullanıcı için 8 saatlik bağlantı oluştur</button>
          <button id="ro-refresh">Gelenleri yenile</button><div id="ro-inbox"></div>
        </details>
        <div class="card" style="margin-bottom:14px">
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
            <label class="dugme"><input type="file" id="ro-foto" accept="image/*" capture="environment" hidden />📷 Reçete fotoğrafı çek / seç</label>
            <span id="ro-durum" class="form-ipucu">Fotoğraf yalnızca bu cihazda okunur, sunucuya gönderilmez.</span>
          </div>
          <img id="ro-onizleme" alt="" style="display:none;max-width:100%;max-height:260px;margin-top:10px;border-radius:10px;border:1px solid var(--border)" />
        </div>
        <div class="card" style="margin-bottom:14px">
          <label for="ro-metin">Okunan metin (düzeltebilir ya da e-reçete metnini yapıştırabilirsiniz)</label>
          <textarea id="ro-metin" rows="8" placeholder="Örnek:&#10;PAROL 500 MG 20 TABLET  3x1  2 kutu&#10;BELOC ZOK 50 MG 28 TABLET 1x1"></textarea>
          <div style="margin-top:8px"><button id="ro-eslestir">İlaçları bul</button></div>
        </div>
        <div id="ro-sonuc"></div>`;

      const durum = (m) => (document.getElementById('ro-durum').textContent = m);

      const ciz = () => {
        const hedef = document.getElementById('ro-sonuc');
        if (!sonuc) return (hedef.innerHTML = '');
        const ust = `${sonuc.recete_no ? `<span class="badge muted">e-Reçete ${UI.esc(sonuc.recete_no)}</span> ` : ''}${sonuc.tanilar
          .map((t) => `<button class="secondary" data-tani="${UI.esc(t)}" title="Katılım payı muafiyeti (SUT)">${UI.esc(t)}</button>`)
          .join(' ')}`;
        if (!sonuc.kalemler.length) {
          hedef.innerHTML = `<div class="card">${ust}<p class="empty-state">Metinde tanınan ilaç bulunamadı. Metni düzeltip tekrar deneyin ya da ürünleri kasada arayın.</p></div>`;
          return;
        }
        hedef.innerHTML = `<div class="card">
          ${ust ? `<div style="margin-bottom:10px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">${ust}</div>` : ''}
          ${sonuc.eslesmeyen?.length ? '<p>Eşleşmeyen satırları kontrol edin. Bu satırlar sepete eklenmez.</p><ul>' + sonuc.eslesmeyen.map(text => '<li>' + UI.esc(text) + '</li>').join('') + '</ul>' : ''}
          <table><thead><tr><th></th><th>Reçetedeki satır</th><th>Ürün</th><th class="num">Adet</th><th>Kullanım</th></tr></thead><tbody>
          ${sonuc.kalemler
            .map((k, i) => {
              const ilk = k.adaylar[0];
              return `<tr style="${k.adaylar.length > 1 ? 'background:var(--ez-warn-soft);color:var(--ez-warn)' : ''}">
                <td><input type="checkbox" class="ro-sec" data-i="${i}" ${ilk.kaynak === 'katalog' && k.adaylar.length === 1 ? 'checked' : ''} /></td>
                <td><small>${k.adaylar.length > 1 ? 'Birden fazla aday · seçim gerekli<br>' : ''}${UI.esc(k.satir)}</small></td>
                <td><select class="ro-urun" data-i="${i}">${k.adaylar
                  .map((a, j) => `<option value="${j}">${UI.esc(a.ad)}${a.kaynak === 'katalog' ? ` — stok ${a.stok}` : ' — katalogda yok (TİTCK)'}</option>`)
                  .join('')}</select></td>
                <td class="num"><input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" class="ro-adet" data-i="${i}" min="1" max="20" value="${k.adet}" style="width:70px" /></td>
                <td><input class="ro-kullanim" maxlength="200" data-i="${i}" value="${UI.esc(k.kullanim || '')}" aria-label="Kullanım talimatı" /></td></tr>`;
            })
            .join('')}</tbody></table>
          <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button id="ro-sepete">Seçilenleri satış sepetine gönder</button>
          <span class="form-ipucu">Katalogda olmayan ürünleri İlaç Kartı → "TİTCK listesinde ara" ile ekleyebilirsiniz. Eşleşmeyi mutlaka reçeteyle karşılaştırın.</span></div>
        </div>`;
      };

      let parseRequest = 0;
      const invalidate = () => {
        parseRequest++;
        sonuc = null;
        ciz();
      };
      container.querySelector('#ro-metin').oninput = invalidate;
      const eslestir = async () => {
        invalidate();
        const current = parseRequest;
        const metin = document.getElementById('ro-metin').value;
        if (metin.trim().length < 3) return UI.toast('Önce fotoğraf okutun ya da metin yapıştırın', 'error');
        try {
          const parsed = await Api.post('/api/recete-oku', { metin });
          if (current !== parseRequest || !container.querySelector('#ro-sonuc')) return;
          sonuc = parsed;
          ciz();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      };

      document.getElementById('ro-foto').addEventListener('change', async (e) => {
        const dosya = e.target.files[0];
        if (!dosya) return;
        aktarim = null;
        const onizleme = document.getElementById('ro-onizleme');
        onizleme.src = URL.createObjectURL(dosya);
        onizleme.style.display = 'block';
        try {
          durum('Okuma modülü hazırlanıyor…');
          const T = await ocrYukle();
          const tuval = await goruntuHazirla(dosya);
          const isci = await T.createWorker('tur', 1, {
            workerBlobURL: false,
            workerPath: '/ocr/worker.min.js',
            corePath: '/ocr/cekirdek/',
            langPath: '/ocr/dil/',
            logger: (m) => m.status === 'recognizing text' && durum(`Okunuyor… %${Math.round(m.progress * 100)}`)
          });
          let metin;
          try {
            metin = (await isci.recognize(tuval)).data.text;
          } finally {
            await isci.terminate();
          }
          if (!container.isConnected) return;
          document.getElementById('ro-metin').value = metin;
          durum('Okundu. Metni kontrol edip "İlaçları bul"a basın.');
          await eslestir();
        } catch (err) {
          durum(err.message);
          UI.toast(err.message, 'error');
        }
      });
      document.getElementById('ro-eslestir').addEventListener('click', UI.kilitli(eslestir));

      const refresh = async () => {
        const list = await Api.get('/api/medula-kopru/gelen');
        const box = container.querySelector('#ro-inbox');
        box.replaceChildren();
        if (!list.length) box.textContent = 'Bekleyen reçete yok.';
        for (const item of list) {
          const button = document.createElement('button');
          button.textContent = new Date(item.tarih).toLocaleTimeString('tr-TR') + ' · Reçeteyi aç';
          button.onclick = UI.kilitli(async () => {
            try {
              const {metin} = await Api.post('/api/medula-kopru/gelen/' + item.id + '/ac', {});
              aktarim = item.id;
              container.querySelector('#ro-metin').value = metin;
              durum('Yerel aktarım: Medula ekranından alındı');
              await eslestir();
            } catch (err) { UI.toast(err.message, 'error'); }
          });
          box.append(button);
          const remove = document.createElement('button');
          remove.textContent = 'Listeden kaldır';
          remove.onclick = UI.kilitli(async () => {
            try { await Api.del('/api/medula-kopru/gelen/' + item.id); await refresh(); }
            catch (err) { UI.toast(err.message, 'error'); }
          });
          box.append(remove);
        }
      };
      container.querySelector('#ro-refresh').onclick = () => refresh().catch(err => UI.toast(err.message, 'error'));
      container.querySelector('#ro-pair').onclick = UI.kilitli(async () => {
        try {
          if (location.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(location.hostname))
            throw new Error('Banko sunucusunu HTTPS veya aynı bilgisayarda localhost üzerinden açın.');
          const {key} = await Api.post('/api/medula-kopru/esle', {});
          await UI.sor('Bu bağlantıyı yalnızca kendi masaüstü programınızdaki Tampermonkey Kodu alanına yapıştırın.', { varsayilan: location.origin + '/api/medula-kopru/aktar#' + key });
        } catch (err) { UI.toast(err.message, 'error'); }
      });
      container.querySelector('#ro-sonuc').onclick = async (e) => {
        const tani = e.target.closest('[data-tani]');
        if (tani) {
          try {
            sessionStorage.setItem('eczam:sut-ara', tani.dataset.tani);
          } catch {
            /* arama bos acilir */
          }
          location.hash = '#sut';
          return;
        }
        if (e.target.id !== 'ro-sepete') return;
        if (SayiAlani.engel(container)) return;
        const rows = [];
        for (const cb of container.querySelectorAll('.ro-sec:checked')) {
          const i = Number(cb.dataset.i);
          const product = sonuc.kalemler[i].adaylar[Number(container.querySelector(`.ro-urun[data-i="${i}"]`).value)];
          const adet = Number(container.querySelector(`.ro-adet[data-i="${i}"]`).value);
          if (product.kaynak !== 'katalog' || !Number.isInteger(adet) || adet < 1 || adet > 20)
            return UI.toast('Seçilen ürün kataloğa kayıtlı olmalı ve adet 1–20 olmalı.', 'error');
          if (rows.some(row => row.id === product.id)) return UI.toast('Aynı ürün iki kez seçildi. Adet ve kullanım talimatını doğrulayın.', 'error');
          if (container.querySelector(`.ro-kullanim[data-i="${i}"]`).value.length > 200)
            return UI.toast('Kullanım talimatı 200 karakteri aşıyor. Kısaltmayı eczacı doğrulamalı.', 'error');
          rows.push({id:product.id, ad:product.ad, adet, kullanim:container.querySelector(`.ro-kullanim[data-i="${i}"]`).value.trim()});
        }
        if (!rows.length) return UI.toast('Sepete gönderilecek ürün seçin', 'error');
        const btn = e.target;
        btn.disabled = true;
        try {
          const notes = [];
          for (const row of rows) {
            try {
              const s = await Api.get('/api/sgk/ilac/' + row.id + '?tanilar=' + encodeURIComponent(sonuc.tanilar.join(',')));
              const date = k => s.durum.kaynak_tarihleri?.[k]?.slice(0, 10) || WebDil.t('yükleme tarihi bilinmiyor');
              const kontrolEdilemedi = WebDil.t('kontrol edilemedi');
              const eslesmeYok = WebDil.t('eşleşme bulunamadı');
              const lines = [
                WebDil.t('EK-4/A ({tarih}) ödeme listesi: ', { tarih: date('ek4a') }) +
                  (!s.durum.ek4a ? kontrolEdilemedi : WebDil.t(s.ek4a?.aktif ? 'aktif kayıt' : 'aktif kayıt bulunamadı')),
                WebDil.t('EK-4/D ({tarih}) muafiyet grupları: ', { tarih: date('ek4d') }) +
                  (!s.durum.ek4d_grup ? kontrolEdilemedi : s.muafiyet.map(g => g.baslik + ' · ' + (g.tani_eslesmeleri.join(', ') || WebDil.t('tanı eşleşmesi doğrulanmadı'))).join(', ') || eslesmeYok),
                ...[['EK-4/E antibiyotik', 'ek4e'], ['EK-4/F rapor', 'ek4f']].map(([title,k]) =>
                  WebDil.t(title) + ' (' + date(k) + '): ' + (!s.durum[k] ? kontrolEdilemedi : s[k].map(rule => [rule.no, rule.baslik, rule.metin].filter(Boolean).join(' ')).join(' · ') || eslesmeYok))
              ];
              notes.push([row.ad, WebDil.t('SUT veri yükleme: ') + (s.durum.yuklenme || WebDil.t('bilinmiyor')), ...lines].join('\n'));
            } catch { notes.push(row.ad + ' · ' + WebDil.t('SUT kontrol edilemedi')); }
          }
          const mesaj = WebDil.t('Yerel ön kontrol. Tanı, rapor ve kullanım koşullarını reçeteyle karşılaştırın. Seçili satırlar kasaya aktarılsın mı?');
          if (await UI.onay([...notes, mesaj].join('\n\n')))
            EczamSecim.receteGonder({aktarim, no:sonuc.recete_no, rows});
        } finally { btn.disabled = false; }
      };
    }
  };
  Views.receteOku = view;
})();
