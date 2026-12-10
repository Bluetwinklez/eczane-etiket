const session = require('express-session');
const { createHash } = require('node:crypto');

const oturumKodu = (sid) => createHash('sha256').update(sid).digest('hex');
const YAZMA_ARALIGI = 60000;

// express-session'in varsayilan MemoryStore'u sunucu yeniden basladiginda
// tum oturumlari kaybeder ve uretimde bellek sizdirir; oturumlari ayni
// SQLite veritabaninda tutan kucuk bir depo.
class SqliteOturumDeposu extends session.Store {
  constructor(db, saat = Date.now) {
    super();
    this.db = db;
    this.saat = saat;
    this.sonYazmalar = new Map();
    this.temizlikZamanlayici = setInterval(() => this.suresiDolanlariSil(), 15 * 60 * 1000);
    this.temizlikZamanlayici.unref();
  }

  suresiDolanlariSil() {
    const simdi = this.saat();
    for (const [sid, kayit] of this.sonYazmalar) {
      if (kayit.bitis >= simdi && simdi - kayit.yazma < YAZMA_ARALIGI) continue;
      // Son istegin sekiz saatlik bitisini temizlikten once kalici yap.
      if (kayit.bitis >= simdi && kayit.bekliyor && this.etkinligiYaz(sid, kayit.etkinlik, kayit.bitis)) {
        kayit.yazma = simdi;
        kayit.bekliyor = false;
        continue;
      }
      this.sonYazmalar.delete(sid);
    }
    this.db.prepare('DELETE FROM oturumlar WHERE bitis < ?').run(simdi);
  }

  etkinligiYaz(sid, etkinlik, bitis) {
    return this.db.prepare(
      `UPDATE oturumlar SET veri = json_set(veri, '$.sonEtkinlik', ?), bitis = ?
       WHERE sid = ? AND veri != '{}'`
    ).run(etkinlik, bitis, sid).changes;
  }

  get(sid, cb) {
    try {
      const row = this.db.prepare('SELECT veri, bitis FROM oturumlar WHERE sid = ?').get(sid);
      if (!row || row.veri === '{}') {
        this.sonYazmalar.delete(sid);
        return cb(null, null);
      }
      const kayit = this.sonYazmalar.get(sid);
      if ((kayit?.bitis ?? row.bitis) < this.saat()) {
        return this.destroy(sid, (err) => cb(err, null));
      }
      const oturum = JSON.parse(row.veri);
      if (kayit) oturum.sonEtkinlik = kayit.etkinlik;
      cb(null, oturum);
    } catch (err) {
      cb(err);
    }
  }

  set(sid, sess, cb) {
    try {
      const simdi = this.saat();
      const bitis =
        sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : simdi + 24 * 60 * 60 * 1000;
      const { changes } = this.db
        .prepare(
          `INSERT INTO oturumlar (sid, veri, bitis) VALUES (?, ?, ?)
           ON CONFLICT(sid) DO UPDATE SET veri = excluded.veri, bitis = excluded.bitis
           WHERE oturumlar.veri != '{}'`
        )
        .run(sid, JSON.stringify({ ...sess, sonEtkinlik: simdi }), bitis);
      if (changes) this.sonYazmalar.set(sid, { yazma: simdi, etkinlik: simdi, bitis });
      if (cb) cb(null);
    } catch (err) {
      if (cb) cb(err);
    }
  }

  touch(sid, sess, cb) {
    try {
      const bitis = new Date(sess.cookie.expires).getTime();
      const simdi = this.saat();
      const kayit = this.sonYazmalar.get(sid);
      if (kayit && simdi >= kayit.yazma && simdi - kayit.yazma < YAZMA_ARALIGI) {
        kayit.etkinlik = simdi;
        kayit.bitis = bitis;
        kayit.bekliyor = true;
      } else if (this.etkinligiYaz(sid, simdi, bitis)) {
        this.sonYazmalar.set(sid, { yazma: simdi, etkinlik: simdi, bitis });
      }
      cb?.(null);
    } catch (err) {
      cb?.(err);
    }
  }

  destroy(sid, cb) {
    try {
      this.db.prepare('DELETE FROM oturumlar WHERE sid = ?').run(sid);
      this.sonYazmalar.delete(sid);
      if (cb) cb(null);
    } catch (err) {
      if (cb) cb(err);
    }
  }

  kullaniciOturumlari(userId, demoSpace) {
    const simdi = this.saat();
    const rows = this.db.prepare("SELECT sid, veri, bitis FROM oturumlar WHERE veri != '{}' AND json_valid(veri)").all();
    return rows.flatMap(({ sid, veri, bitis }) => {
      const kayit = this.sonYazmalar.get(sid);
      if ((kayit?.bitis ?? bitis) <= simdi) return [];
      const oturum = JSON.parse(veri);
      if (oturum?.userId !== userId || (oturum.demoSpace || null) !== (demoSpace || null)) return [];
      if (kayit) oturum.sonEtkinlik = kayit.etkinlik;
      return [{ sid, kod: oturumKodu(sid), oturum }];
    });
  }

  kullaniciOturumlariniSil(userId, haricSid, demoSpace, kod) {
    const iptal = this.db.prepare("UPDATE oturumlar SET veri = '{}' WHERE sid = ?");
    let silinen = 0;
    for (const kayit of this.kullaniciOturumlari(userId, demoSpace)) {
      if (kayit.sid === haricSid || (kod && kayit.kod !== kod)) continue;
      silinen += iptal.run(kayit.sid).changes;
      this.sonYazmalar.delete(kayit.sid);
    }
    // Butun oturumlar kapatilinca (sifre degisti, hesap kapatildi, "tum oturumlari kapat") eslesmis telefonlar da
    // yeniden onay ister: telefonun anahtari sifresiz giris sagladigi icin bir oturum gibi sayilir
    if (!kod) require('./mobilEslesme').kullaniciCihazlariniSil(userId);
    return silinen;
  }
}

module.exports = SqliteOturumDeposu;
