(function () {
  const esc = (v) => UI.esc(String(v ?? ''));
  const adres = '/api/hatirlatmalar/';

  Views.hatirlatmalar = {
    async render(container, ctx) {
      const yazma = ['admin', 'eczaci'].includes(ctx.user.rol);
      let veri;
      container.innerHTML = `
        <p>Tarihler tahminidir. Hatırlatma yalnız sizin onayınızla hazırlanır; otomatik gönderilmez.</p>
        <p id="hat-kapsam-bilgi" class="form-ipucu"></p>
        <div id="hat-ozet" role="group" class="stat-row" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr))" aria-label="Takvim özeti"></div>
        <div role="region" aria-label="Yedi günlük ilaç takvimi" tabindex="0" style="overflow-x:auto;margin-bottom:16px">
          <div id="hat-hafta" style="display:grid;grid-template-columns:repeat(7,minmax(100px,1fr));gap:8px"></div>
        </div>
        <div class="toolbar" style="flex-wrap:wrap">
          <label for="hat-kapsam">Hasta kapsamı</label><select id="hat-kapsam" data-sayfa-gecisi style="width:auto;max-width:100%"><option value="duzenli">Düzenli hastalar</option><option value="tumu">Bütün tahminler</option></select>
          <label for="hat-tarih">Bitiş günü</label><input id="hat-tarih" type="date" style="width:auto;max-width:100%">
          <button id="hat-tumu" class="secondary">Tüm günler</button>
          <label for="hat-durum">Durum</label><select id="hat-durum" style="width:auto;max-width:100%"><option value="">Tümü</option><option value="gelmedi">Gelmedi</option><option value="stoksuz">Stokta olmayan</option></select>
          <button id="hat-yenile" class="secondary">Yenile</button>
        </div>
        <p class="form-ipucu">Gelmedi: tahmini bitişi 7 günden fazla geçmiş ve aynı ilacı yeniden almamış hasta. Alış aralığı için en az 3 ayrı alım günü gerekir. Rapor bitişi, bu şubede aynı ilaç adıyla kaydedilmiş rapordan alınır.</p>
        <p id="hat-sonuc" role="status"></p>
        <div class="card" role="region" aria-label="İlaç bitiş listesi" tabindex="0" style="overflow-x:auto;max-width:100%">
          <table style="min-width:1000px"><caption>Kronik ilaç takvimi — bitiş tarihine göre</caption>
            <thead><tr><th scope="col">Hasta</th><th scope="col">İlaç</th><th scope="col">Tahmini bitiş</th><th scope="col">Tahmin yöntemi</th><th scope="col">Stok</th><th scope="col">Rapor bitişi</th><th scope="col">Durum</th><th scope="col">İşlemler</th></tr></thead>
            <tbody id="hat-tbody"></tbody>
          </table>
        </div>`;
      const bul = (s) => container.querySelector(s);
      const tarih = bul('#hat-tarih');
      const durum = bul('#hat-durum');
      const kapsam = bul('#hat-kapsam');
      let istek = 0;

      function satirlariCiz() {
        const liste = veri.liste.filter((r) => (!tarih.value || r.bitis_tarihi === tarih.value) &&
          (!durum.value || (durum.value === 'gelmedi' ? r.gelmedi : r.stok <= 0)));
        bul('#hat-sonuc').textContent = `${liste.length} hasta ve ilaç kaydı`;
        const tbody = bul('#hat-tbody');
        tbody.replaceChildren();
        for (const r of liste) {
          const tr = document.createElement('tr');
          for (const metin of [r.ad_soyad, r.ilac_adi, UI.tarih(r.bitis_tarihi), r.tahmin_yontemi,
            r.stok <= 0 ? 'Stokta yok' : r.stok, r.rapor_bitisi ? UI.tarih(r.rapor_bitisi) : 'Kayıt yok',
            [r.gelmedi ? 'Gelmedi' : r.kalan_gun < 0 ? 'Bitişi geçti' : 'Bekleniyor', r.hatirlatildi ? 'Hatırlatıldı' : ''].filter(Boolean).join(' · ')]) {
            const td = document.createElement('td');
            td.textContent = metin;
            tr.appendChild(td);
          }
          const islemler = document.createElement('td');
          islemler.className = 'hat-islemler';
          const anaEylemler = document.createElement('div');
          anaEylemler.className = 'hat-eylemler';
          islemler.appendChild(anaEylemler);
          const engel = !r.ileti_izni ? 'İleti izni yok' : !EczamWA.numara(r.telefon) ? 'Geçerli telefon yok' : r.hatirlatildi ? 'Bu dönem hatırlatıldı' : '';
          function dugme(etiket, fn, neden = '', hedef = anaEylemler) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'secondary';
            btn.textContent = etiket;
            btn.disabled = Boolean(neden);
            if (neden) btn.title = neden;
            btn.addEventListener('click', () => Promise.resolve().then(fn).catch(() => UI.toast('İşlem tamamlanamadı. Yenileyip tekrar deneyin.', 'error')));
            hedef.appendChild(btn);
          }
          dugme('WhatsApp', () => hatirlat(r, 'whatsapp'), engel);
          dugme('SMS', () => hatirlat(r, 'sms'), engel);
          if (engel) {
            const neden = document.createElement('p');
            neden.className = 'form-ipucu';
            neden.textContent = engel;
            islemler.appendChild(neden);
          }
          if (yazma) {
            dugme('Siparişe ekle', () => {
              sessionStorage.setItem('eczam:kronik-siparis', JSON.stringify({ id: r.ilac_id, ad: r.ilac_adi, stok: r.stok }));
              location.hash = '#siparisler';
            });
            const menu = document.createElement('details');
            menu.className = 'satir-menu';
            menu.dataset.kaydirirkenKonumla = '';
            const baslik = document.createElement('summary');
            baslik.className = 'dugme secondary';
            baslik.textContent = 'Diğer ▾';
            baslik.setAttribute('aria-label', r.ad_soyad + ': diğer işlemler');
            const digerEylemler = document.createElement('div');
            digerEylemler.className = 'satir-menu-liste';
            menu.append(baslik, digerEylemler);
            anaEylemler.appendChild(menu);
            const ac = (islem) => { menu.open = false; takipPenceresi(r, islem); };
            dugme('Ertele', () => ac('ertele'), '', digerEylemler);
            dugme('Takibi bırak', () => ac('birak'), '', digerEylemler);
            dugme('Doz bilgisi', () => ac('doz'), '', digerEylemler);
          }
          tr.appendChild(islemler);
          tbody.appendChild(tr);
        }
        if (!liste.length) tbody.innerHTML = '<tr><td colspan="8">Bu seçimde takip kaydı yok.</td></tr>';
        for (const btn of bul('#hat-hafta').querySelectorAll('button')) btn.setAttribute('aria-pressed', String(btn.dataset.tarih === tarih.value));
      }

      async function yenile() {
        const no = ++istek;
        bul('#hat-sonuc').textContent = 'Takvim yükleniyor…';
        const yanit = await Api.get(adres + 'takvim?' + new URLSearchParams({ kapsam: kapsam.value }));
        if (no !== istek) return;
        veri = yanit;
        bul('#hat-kapsam-bilgi').textContent = veri.kapsam === 'duzenli'
          ? 'Özet ve takvim: Düzenli hastalar. Aynı ilaç için en az 2 ayrı alış günü veya kaydedilmiş doz bilgisi gerekir.'
          : 'Özet ve takvim: Bütün tahminler. Tek alışa dayanan tahminler de dahildir.';
        const o = veri.ozet;
        bul('#hat-ozet').innerHTML = [
          ['Bu hafta bitecek hasta', o.bu_hafta_hasta], ['Bu hafta bitecek ilaç', o.bu_hafta_ilac],
          ['Stokta olmayan ilaç', o.stokta_olmayan], ['Bugün hatırlatılan hasta', o.bugun_hatirlatilan], ['Geçen ay gelmeyen hasta', o.gecen_ay_gelmeyen]
        ].map(([ad, sayi]) => `<div class="stat-tile"><div class="label">${esc(ad)}</div><div class="value">${esc(sayi)}</div></div>`).join('');
        bul('#hat-hafta').replaceChildren();
        for (const gun of veri.gunler) {
          const btn = document.createElement('button');
          btn.className = 'secondary';
          btn.dataset.tarih = gun.tarih;
          const gunAdi = new Date(gun.tarih + 'T12:00:00Z').toLocaleDateString('tr-TR', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).replace('.', '');
          const [gunNo, haftaGunu] = gunAdi.split(' ');
          btn.textContent = `${haftaGunu} ${gunNo} · ${gun.ilac} ilaç${gun.stoksuz ? ' · Stokta yok: ' + gun.stoksuz : ''}`;
          btn.setAttribute('aria-label', UI.tarih(gun.tarih) + ': ' + gun.ilac + ' ilaç');
          btn.addEventListener('click', () => { tarih.value = gun.tarih; satirlariCiz(); });
          bul('#hat-hafta').appendChild(btn);
        }
        satirlariCiz();
      }

      function pencere(baslik, icerik, kaydet) {
        const modal = UI.openModal(`<h3>${esc(baslik)}</h3><form>${icerik}<p class="form-ipucu" role="status"></p><div class="modal-actions"><button type="button" class="secondary" data-kapat>Vazgeç</button><button type="submit">Onayla</button></div></form>`);
        modal.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(modal));
        modal.querySelector('form').addEventListener('submit', UI.kilitli(async (e) => {
          e.preventDefault();
          const btn = modal.querySelector('[type="submit"]');
          btn.disabled = true;
          try {
            await kaydet(modal);
            UI.closeModal(modal);
            await yenile();
            bul('#hat-yenile').focus();
          } catch (err) {
            // Sağlayıcı hatası hasta bilgisi içerebilir; arayüz hata günlüğüne taşınmaz. Gönderim hatasında sunucunun sabit metni gösterilir.
            if (err && err.status === 502) UI.toast(err.message, 'error');
            modal.querySelector('[role="status"]').textContent = err && err.status === 502 ? err.message : 'İşlem tamamlanamadı. İzin ve takip durumunu yenileyerek kontrol edin.';
            btn.disabled = false;
          }
        }));
      }

      function takipPenceresi(r, islem) {
        const baslik = { ertele: 'Takibi ertele', birak: 'Takibi bırak', doz: 'Doz bilgisi' }[islem];
        const alanlar = islem === 'ertele' ? '<label for="hat-ertele">Kaç gün ertelensin?</label><input id="hat-ertele" type="number" min="1" max="365" step="1" value="7" required>' : islem === 'doz'
          ? `<p>Yalnız kayıtlı kullanım bilgisini girin. Aynı birimi kullanın; örneğin ikisi de tablet sayısı. Her iki alanı boş bırakırsanız kutu günü veya alış aralığı kullanılır.</p><label for="hat-kutu">Bir kutudaki birim sayısı</label><input id="hat-kutu" type="number" min="1" max="1000000" step="1" value="${esc(r.kutu_birim)}"><label for="hat-doz">Günlük kullanılan birim sayısı</label><input id="hat-doz" type="number" min="0.001" max="1000000" step="any" value="${esc(r.gunluk_birim)}">`
          : '<p>Bu hasta ve ilaç için takip sona erecek. Yeni alımlarda da listelenmeyecek.</p>';
        pencere(baslik, `<p>${esc(r.ad_soyad)} · ${esc(r.ilac_adi)}</p>${alanlar}`, async (modal) => {
          const b = { musteri_id: r.musteri_id, ilac_id: r.ilac_id, islem };
          if (islem === 'ertele') b.gun = Number(modal.querySelector('#hat-ertele').value);
          if (islem === 'doz') {
            b.gunluk_birim = modal.querySelector('#hat-doz').value ? Number(modal.querySelector('#hat-doz').value) : null;
            b.kutu_birim = modal.querySelector('#hat-kutu').value ? Number(modal.querySelector('#hat-kutu').value) : null;
          }
          await Api.post(adres + 'takvim/takip', b);
        });
      }

      function hatirlat(r, kanal) {
        const mesaj = EczamWA.SABLONLAR.ilacBitis({ ad: r.ad_soyad, tarih: r.bitis_tarihi, gecti: r.kalan_gun < 0 });
        pencere(kanal === 'sms' ? 'SMS hatırlatmasını onayla' : 'WhatsApp hatırlatmasını onayla',
          `<p>${esc(mesaj)}</p><p>${kanal === 'sms' ? 'Onayla düğmesi mevcut SMS akışını başlatır.' : 'Onayla düğmesi hazır mesajı WhatsApp’ta açar ve hatırlatıldı olarak kaydeder. Mesajı kendiniz gönderirsiniz.'}</p>`, async () => {
            const sonuc = await Api.post(adres + 'ilac-bitis/gonder', { musteri_id: r.musteri_id, ilac_id: r.ilac_id, kanal, takvim: true });
            if (kanal === 'whatsapp') window.open(EczamWA.link(r.telefon, sonuc.bildirim.mesaj), '_blank', 'noopener,noreferrer');
            UI.toast(sonuc.bildirim.durum === 'simule' ? 'Hatırlatma deneme olarak kaydedildi; gönderilmedi.' : 'Hatırlatma kaydedildi.', sonuc.bildirim.durum === 'simule' ? 'warning' : 'success');
          });
      }

      tarih.addEventListener('change', satirlariCiz);
      durum.addEventListener('change', satirlariCiz);
      kapsam.addEventListener('change', () => yenile().catch(() => UI.toast('Takvim yüklenemedi.', 'error')));
      bul('#hat-tumu').addEventListener('click', () => { tarih.value = ''; satirlariCiz(); });
      bul('#hat-yenile').addEventListener('click', () => yenile().catch(() => UI.toast('Takvim yüklenemedi.', 'error')));
      await yenile();
    }
  };
})();
