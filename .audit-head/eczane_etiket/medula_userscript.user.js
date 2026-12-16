// ==UserScript==
// @name         Medula Otomatik Reçete Aktarıcı
// @namespace    https://github.com/Bluetwinklez/eczane-etiket
// @version      1.0
// @description  Medula Eczane reçetelerini tek tıkla Eczane İlaç Etiketi Programına aktarır.
// @author       Eczane Etiket
// @match        https://medula.sgk.gov.tr/*
// @match        https://medeczane.sgk.gov.tr/*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    async function sendToLabelApp() {
        if (!["https://medeczane.sgk.gov.tr", "https://medula.sgk.gov.tr"].includes(location.origin)) return;
        const key = "__BRIDGE_KEY__";
        if (!/^[a-f0-9]{64}$/.test(key)) return alert("Eczane Etiket içinden Tampermonkey Kodu düğmesiyle eşleştirilmiş betiği kopyalayın.");
        const text = document.body ? document.body.innerText : '';
        if (!text || text.length < 20) {
            alert("Sayfa içeriği okunamadı.");
            return;
        }

        const web = null /* WEB_PAIR */;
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
    });
})();
