const session = require('express-session');

class MySQLSessionStore extends session.Store {
  constructor(pool, options = {}) {
    super();
    this.pool = pool;
    this.ttl = options.ttl || 24 * 60 * 60 * 1000;
    this.ready = pool.query(
      `CREATE TABLE IF NOT EXISTS user_sessions (
        session_id VARCHAR(128) NOT NULL PRIMARY KEY,
        expires BIGINT UNSIGNED NOT NULL,
        data MEDIUMTEXT NOT NULL,
        INDEX idx_user_sessions_expires (expires)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    ).then(() => {
      this.cleanupTimer = setInterval(() => {
        this.pool.execute('DELETE FROM user_sessions WHERE expires <= ?', [Date.now()]).catch((error) => {
          console.error('Session cleanup failed:', error.message);
        });
      }, 15 * 60 * 1000);
      this.cleanupTimer.unref();
    });
    this.ready.catch(() => {});
  }

  expiresAt(value) {
    const expires = value && value.cookie && value.cookie.expires
      ? new Date(value.cookie.expires).getTime()
      : Date.now() + this.ttl;
    return Number.isFinite(expires) ? expires : Date.now() + this.ttl;
  }

  get(sessionId, callback) {
    this.ready
      .then(() => this.pool.execute('SELECT data, expires FROM user_sessions WHERE session_id=?', [sessionId]))
      .then(async ([rows]) => {
        if (!rows.length) return callback(null, null);
        if (Number(rows[0].expires) <= Date.now()) {
          await this.pool.execute('DELETE FROM user_sessions WHERE session_id=?', [sessionId]);
          return callback(null, null);
        }
        callback(null, JSON.parse(rows[0].data));
      })
      .catch(callback);
  }

  set(sessionId, value, callback = () => {}) {
    const expires = this.expiresAt(value);
    this.ready
      .then(() => this.pool.execute(
        `INSERT INTO user_sessions (session_id, expires, data) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE expires=VALUES(expires), data=VALUES(data)`,
        [sessionId, expires, JSON.stringify(value)]
      ))
      .then(() => callback(null))
      .catch(callback);
  }

  touch(sessionId, value, callback = () => {}) {
    const expires = this.expiresAt(value);
    this.ready
      .then(() => this.pool.execute('UPDATE user_sessions SET expires=? WHERE session_id=?', [expires, sessionId]))
      .then(() => callback(null))
      .catch(callback);
  }

  destroy(sessionId, callback = () => {}) {
    this.ready
      .then(() => this.pool.execute('DELETE FROM user_sessions WHERE session_id=?', [sessionId]))
      .then(() => callback(null))
      .catch(callback);
  }

  clear(callback = () => {}) {
    this.ready
      .then(() => this.pool.execute('DELETE FROM user_sessions'))
      .then(() => callback(null))
      .catch(callback);
  }
}

module.exports = MySQLSessionStore;
