const session = require('express-session');
const { createHash } = require('node:crypto');

const oturumKodu = (sid) => createHash('sha256').update(sid).digest('hex');

// express-session'in varsayilan MemoryStore'u sunucu yeniden basladiginda
// tum oturumlari kaybeder ve uretimde bellek sizdirir; oturumlari ayni
// SQLite veritabaninda tutan kucuk bir depo.
class SqliteOturumDeposu extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    this.temizlikZamanlayici = setInterval(() => this.suresiDolanlariSil(), 15 * 60 * 1000);
    this.temizlikZamanlayici.unref();
  }

  suresiDolanlariSil() {
    this.db.prepare('DELETE FROM oturumlar WHERE bitis < ?').run(Date.now());
  }

  get(sid, cb) {
    try {
      const row = this.db.prepare('SELECT veri, bitis FROM oturumlar WHERE sid = ?').get(sid);
      if (!row || row.veri === '{}') return cb(null, null);
      if (row.bitis < Date.now()) {
        this.db.prepare('DELETE FROM oturumlar WHERE sid = ?').run(sid);
        return cb(null, null);
      }
      cb(null, JSON.parse(row.veri));
    } catch (err) {
      cb(err);
    }
  }

  set(sid, sess, cb) {
    try {
      const bitis =
        sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 24 * 60 * 60 * 1000;
      this.db
        .prepare(
          `INSERT INTO oturumlar (sid, veri, bitis) VALUES (?, ?, ?)
           ON CONFLICT(sid) DO UPDATE SET veri = excluded.veri, bitis = excluded.bitis
           WHERE oturumlar.veri != '{}'`
        )
        .run(sid, JSON.stringify({ ...sess, sonEtkinlik: Date.now() }), bitis);
      if (cb) cb(null);
    } catch (err) {
      if (cb) cb(err);
    }
  }

  touch(sid, sess, cb) {
    try {
      const bitis = new Date(sess.cookie.expires).getTime();
      this.db.prepare(
        `UPDATE oturumlar SET veri = json_set(veri, '$.sonEtkinlik', ?), bitis = ?
         WHERE sid = ? AND veri != '{}'`
      ).run(Date.now(), bitis, sid);
      cb?.(null);
    } catch (err) {
      cb?.(err);
    }
  }

  destroy(sid, cb) {
    try {
      this.db.prepare('DELETE FROM oturumlar WHERE sid = ?').run(sid);
      if (cb) cb(null);
    } catch (err) {
      if (cb) cb(err);
    }
  }

  kullaniciOturumlari(userId, demoSpace) {
    const rows = this.db.prepare(
      'SELECT sid, veri FROM oturumlar WHERE bitis > ? AND json_valid(veri)'
    ).all(Date.now());
    return rows.flatMap(({ sid, veri }) => {
      const oturum = JSON.parse(veri);
      if (oturum?.userId !== userId || (oturum.demoSpace || null) !== (demoSpace || null)) return [];
      return [{ sid, kod: oturumKodu(sid), oturum }];
    });
  }

  kullaniciOturumlariniSil(userId, haricSid, demoSpace, kod) {
    const iptal = this.db.prepare("UPDATE oturumlar SET veri = '{}' WHERE sid = ?");
    let silinen = 0;
    for (const kayit of this.kullaniciOturumlari(userId, demoSpace)) {
      if (kayit.sid === haricSid || (kod && kayit.kod !== kod)) continue;
      silinen += iptal.run(kayit.sid).changes;
    }
    // Butun oturumlar kapatilinca (sifre degisti, hesap kapatildi, "tum oturumlari kapat") eslesmis telefonlar da
    // yeniden onay ister: telefonun anahtari sifresiz giris sagladigi icin bir oturum gibi sayilir
    if (!kod) require('./mobilEslesme').kullaniciCihazlariniSil(userId);
    return silinen;
  }
}

module.exports = SqliteOturumDeposu;
