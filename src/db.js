// db.js — подключение к PostgreSQL и простое key-value хранилище,
// повторяющее контракт window.storage из артефакта Claude.ai (get/set/delete/list),
// чтобы переписать фронтенд можно было с минимальными изменениями.
const { Pool } = require('pg');

// Подключение к базе двумя способами:
// 1) отдельными переменными PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE — пароль
//    передаётся как обычная строка, без сборки в единый адрес, поэтому специальные
//    символы в пароле (^, <, ), % и т.п.) никогда не ломают разбор — их не нужно
//    ни кодировать, ни распознавать регэкспом. Это основной, надёжный способ.
// 2) через DATABASE_URL одной строкой — оставлен как запасной вариант, если так
//    удобнее; но если в пароле есть специальные символы, риск ошибки выше именно
//    здесь (человеку легко случайно "расколдировать" %XX при копировании).
const hasIndividualVars = !!(process.env.PGHOST && process.env.PGUSER && process.env.PGPASSWORD && process.env.PGDATABASE);

const poolConfig = hasIndividualVars
  ? {
      host: process.env.PGHOST,
      port: Number(process.env.PGPORT) || 5432,
      user: process.env.PGUSER,
      password: process.env.PGPASSWORD,
      database: process.env.PGDATABASE,
      ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
    }
  : {
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
    };

console.log('[db] способ подключения:', hasIndividualVars ? 'отдельные переменные (PGHOST и т.д.)' : 'DATABASE_URL строкой');

const pool = new Pool(poolConfig);

async function initSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS kv_store (
      key TEXT NOT NULL,
      shared BOOLEAN NOT NULL DEFAULT false,
      owner_id TEXT NOT NULL DEFAULT '',
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (key, shared, owner_id)
    );
  `);
}

// shared=true  -> owner_id всегда '' (общее для всех)
// shared=false -> owner_id = deviceId устройства (аналог "личного" хранилища)
function ownerFor(shared, deviceId) {
  return shared ? '' : (deviceId || '');
}

async function kvGet(key, shared, deviceId) {
  const owner = ownerFor(shared, deviceId);
  const r = await pool.query(
    'SELECT value FROM kv_store WHERE key=$1 AND shared=$2 AND owner_id=$3',
    [key, shared, owner]
  );
  return r.rows[0] ? r.rows[0].value : null;
}

async function kvSet(key, shared, deviceId, value) {
  const owner = ownerFor(shared, deviceId);
  await pool.query(
    `INSERT INTO kv_store (key, shared, owner_id, value, updated_at)
     VALUES ($1,$2,$3,$4, now())
     ON CONFLICT (key, shared, owner_id) DO UPDATE SET value=$4, updated_at=now()`,
    [key, shared, owner, value]
  );
}

async function kvDelete(key, shared, deviceId) {
  const owner = ownerFor(shared, deviceId);
  await pool.query('DELETE FROM kv_store WHERE key=$1 AND shared=$2 AND owner_id=$3', [key, shared, owner]);
}

async function kvList(prefix, shared, deviceId) {
  const owner = ownerFor(shared, deviceId);
  const r = await pool.query(
    'SELECT key FROM kv_store WHERE shared=$1 AND owner_id=$2 AND key LIKE $3',
    [shared, owner, (prefix || '') + '%']
  );
  return r.rows.map((row) => row.key);
}

module.exports = { pool, initSchema, kvGet, kvSet, kvDelete, kvList };
