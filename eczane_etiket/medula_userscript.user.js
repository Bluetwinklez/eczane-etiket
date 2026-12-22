// ==UserScript==
// @name         Medula Otomatik Reçete Aktarıcı
// @namespace    https://github.com/Bluetwinklez/eczane-etiket
// @version      1.1
// @description  Medula Eczane reçetelerini tek tıkla Eczane İlaç Etiketi Programına, fatura ve ödeme sayfalarını Eczam'a aktarır.
// @author       Eczane Etiket
// @match        https://medula.sgk.gov.tr/*
// @match        https://medeczane.sgk.gov.tr/*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    const web = null /* WEB_PAIR */;
    const izinliAdres = () => ["https://medeczane.sgk.gov.tr", "https://medula.sgk.gov.tr"].includes(location.origin);

    async function sendToLabelApp() {
        if (!["https://medeczane.sgk.gov.tr", "https://medula.sgk.gov.tr"].includes(location.origin)) return;
        const key = "__BRIDGE_KEY__";
        if (!/^[a-f0-9]{64}$/.test(key)) return alert("Eczane Etiket içinden Tampermonkey Kodu düğmesiyle eşleştirilmiş betiği kopyalayın.");
        const text = document.body ? document.body.innerText : '';
        if (!text || text.length < 20) {
            alert("Sayfa içeriği okunamadı.");
            return;
        }

        async function send(label, url, headers, body) {
            try {
                const response = await fetch(url, { method: "POST", headers, body, credentials: "omit", redirect: "error" });
                return label + (response.ok ? ": aktarıldı" : ": reddedildi (" + response.status + ")");
            } catch {
                return label + ": ulaşılamadı";
            }
        }
        const jobs = [send("Masaüstü", "http://127.0.0.1:18888/medula",
            {"Content-Type": "text/plain; charset=utf-8", "X-Medula-Key": key}, text)];
        if (web) jobs.push(send("Web kasası", web.url, {"Content-Type":"application/json", "X-Medula-Key":web.key}, JSON.stringify({metin:text})));
        const results = await Promise.all(jobs);
        showNotification(results.join(" · "), results.every(r => r.endsWith("aktarıldı")) ? "#16a34a" : "#9a3412");
    }

    // ---- Fatura, kesinti, ek fatura ve katılım payı sayfası ----
    // Yalnız başlığı tanınan tablolar ile izinli etiketler gönderilir. Şifre, gizli alan, çerez, hasta adı ve kimlik numarası okunmaz.
    const kucult = (s) => String(s || "").toLocaleLowerCase("tr").replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c").replace(/â/g, "a").replace(/[^a-z0-9]+/g, " ").trim();
    const IZINLI = /\b(donem|donemi|grup|grubu|dokum|evrak|fatura|recete (no|numarasi|sayisi|adedi|tutari|toplami|grubu)|tutar|tutari|toplam|toplami|brut|indirim|indirimi|katilim payi|hizmet bedeli|kdv|odenecek|odenen|kesinti|kesilen|aciklama|aciklamasi|neden|nedeni|gerekce|gerekcesi|tur|turu|tipi|tarih|tarihi|yatirilan|yatirilmasi)\b/;
    const KISISEL = /\b(hasta|sigortali|hak sahibi|ad|adi|soyad|soyadi|isim|unvan|tc|tckn|t c|kimlik|dogum|telefon|tel|gsm|adres|yakinlik|karne|doktor|hekim|tabip|eposta|e posta|mail|sifre|parola|kullanici)\b/;
    const izinli = (b) => { const k = kucult(b); return IZINLI.test(k) && (!KISISEL.test(k) || /katilim payi|grup adi/.test(k)); };
    const maskele = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 300)
        .replace(/(^|\D)\d{11}(?!\d)/g, "$1***********")
        .replace(/(hasta(?:n[ıi]n)?(?:\s+ad[ıi](?:\s+soyad[ıi])?)?\s*[:-]\s*|hasta\s+ad[ıi](?:\s+soyad[ıi])?\s+)[^\s\d,;.]+(?:\s+[^\s\d,;.]+){0,3}/gi, "$1***");
    // Hücredeki görünen metin; açılır kutuda yalnız seçili seçenek. Yazı kutusu değerleri okunmaz.
    function hucreMetni(el) {
        const kopya = el.cloneNode(true);
        const secili = [...el.querySelectorAll("select")].map((s) => s.selectedOptions[0]?.textContent || "");
        kopya.querySelectorAll("select").forEach((s, i) => s.replaceWith(" " + secili[i] + " "));
        kopya.querySelectorAll("script,style,input,textarea,button,noscript").forEach((x) => x.remove());
        return kopya.textContent.replace(/\s+/g, " ").trim();
    }
    function sayfaTopla() {
        const alanlar = [];
        const tablolar = [];
        const alanEkle = (etiket, deger) => {
            const e = String(etiket || "").replace(/\s*:\s*$/, "").trim();
            if (e && e.length <= 80 && deger && izinli(e) && alanlar.length < 100) alanlar.push({ etiket: maskele(e), deger: maskele(deger) });
        };
        for (const tablo of document.querySelectorAll("table")) {
            if (tablo.querySelector("table") || !tablo.getClientRects().length) continue;
            const satirlar = [...tablo.rows].map((tr) => [...tr.cells].flatMap((c) => [hucreMetni(c), ...Array(Math.min(Math.max(c.colSpan || 1, 1), 60) - 1).fill("")]));
            if (!satirlar.length) continue;
            if (satirlar.every((s) => s.length % 2 === 0 && s.length <= 6 && s.every((h, i) => i % 2 || !h || /:$/.test(h) || izinli(h) || (h.length <= 40 && KISISEL.test(kucult(h))))) && !tablo.querySelector("thead")) {
                for (const s of satirlar) for (let i = 0; i < s.length; i += 2) alanEkle(s[i], s[i + 1]);
                if (satirlar.every((s) => s.length === 2)) continue;
            }
            const b = satirlar.slice(0, 15).findIndex((s) => s.filter((h) => h.length <= 80 && !/[,.]\d{2}$/.test(h) && izinli(h)).length >= 2);
            if (b < 0) continue;
            const veri = satirlar.slice(b).filter((s) => s.some(Boolean));
            const durum = veri[0].map((h) => (izinli(h) ? "acik" : KISISEL.test(kucult(h)) ? "gizli" : "sayi"));
            // Tanınmayan sütunun yalnız sayı, tarih ve kod değerleri gider; ad olabilecek metin gitmez
            tablolar.push({ baslik: maskele(tablo.caption?.textContent), satirlar: veri.map((s, n) => s.map((h, i) => {
                if (durum[i] === "gizli" || (n && durum[i] === undefined)) return n ? "" : "Hasta";
                if (n && durum[i] === "sayi" && !/^(genel |ara )?toplam$/.test(kucult(h)) && !/^[\d.,:\/ +()₺TL-]*$/.test(h)) return "";
                return maskele(h);
            })) });
        }
        for (const l of document.querySelectorAll("label")) {
            const k = l.control;
            if (k && k.tagName === "SELECT") alanEkle(l.textContent, k.selectedOptions[0]?.textContent);
        }
        const baslik = [document.title, ...[...document.querySelectorAll("h1,h2,h3,legend")].slice(0, 10).map((h) => h.textContent)]
            .filter((b) => izinli(b)).map(maskele).join(" ").slice(0, 300);
        return { baslik, alanlar, tablolar };
    }

    async function faturaSayfasiGonder() {
        if (!izinliAdres() || !web) return;
        const sayfa = sayfaTopla();
        if (!sayfa.tablolar.length && !sayfa.alanlar.length) return alert("Bu sayfada fatura, kesinti ya da ödeme tablosu bulunamadı.");
        const govde = JSON.stringify({ sayfa });
        if (new TextEncoder().encode(govde).length > 240000) return alert("Liste çok uzun. Dönemi daraltıp yeniden deneyin.");
        try {
            const r = await fetch(web.url, { method: "POST", headers: { "Content-Type": "application/json", "X-Medula-Key": web.key }, body: govde, credentials: "omit", redirect: "error" });
            showNotification(r.status === 200 ? "Bu sayfa zaten Eczam'da bekliyor" : r.ok ? "Sayfa Eczam'a gönderildi. SGK Alacakları ekranında kontrol edip onaylayın." : r.status === 403 ? "Eczam eşleştirmesi geçersiz. Betiği yeniden kopyalayın." : "Eczam sayfayı kabul etmedi (" + r.status + ")", r.ok ? "#15803d" : "#9a3412");
        } catch {
            showNotification("Eczam'a ulaşılamadı", "#9a3412");
        }
    }

    function showNotification(msg, color) {
        const toast = document.createElement("div");
        toast.innerText = msg;
        toast.style.position = "fixed";
        toast.style.top = "20px";
        toast.style.right = "20px";
        toast.style.zIndex = "1000000";
        toast.style.backgroundColor = color;
        toast.style.color = "#ffffff";
        toast.style.padding = "12px 20px";
        toast.style.borderRadius = "8px";
        toast.style.boxShadow = "0 4px 12px rgba(0,0,0,0.3)";
        toast.style.fontSize = "14px";
        toast.style.fontWeight = "bold";
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), 4000);
    }

    // Medula sayfasına yüzen buton ekle
    window.addEventListener("load", function () {
        const btn = document.createElement("button");
        btn.id = "btn-medula-etiket-aktar";
        btn.innerHTML = "🏷️ <b>Etiket Yazdır</b>";
        btn.title = "Reçetedeki ilaçları Eczane Etiket Programına aktar";
        btn.style.position = "fixed";
        btn.style.bottom = "24px";
        btn.style.right = "24px";
        btn.style.zIndex = "999999";
        btn.style.padding = "12px 22px";
        btn.style.backgroundColor = "#2563eb";
        btn.style.color = "#ffffff";
        btn.style.border = "2px solid #ffffff";
        btn.style.borderRadius = "30px";
        btn.style.boxShadow = "0 6px 16px rgba(37,99,235,0.4)";
        btn.style.fontSize = "14px";
        btn.style.cursor = "pointer";
        btn.style.fontWeight = "bold";
        btn.style.fontFamily = "sans-serif";
        btn.onclick = sendToLabelApp;
        document.body.appendChild(btn);
        if (!web || !izinliAdres()) return;
        const fatura = document.createElement("button");
        fatura.id = "btn-medula-fatura-aktar";
        fatura.type = "button";
        fatura.textContent = "Fatura/ödeme sayfasını Eczam'a gönder";
        fatura.title = "Bu sayfadaki fatura, kesinti ya da ödeme tablosunu Eczam'a gönderir. Kayıt Eczam'da onayınızdan sonra yapılır.";
        Object.assign(fatura.style, { position: "fixed", bottom: "84px", right: "24px", zIndex: "999999", padding: "10px 18px", backgroundColor: "#115e59", color: "#ffffff", border: "2px solid #ffffff", borderRadius: "30px", fontSize: "14px", fontWeight: "bold", fontFamily: "sans-serif", cursor: "pointer" });
        fatura.onclick = faturaSayfasiGonder;
        document.body.appendChild(fatura);
    });
})();
