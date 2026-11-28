const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const config = require('./env');

let pool = null;

function createPool(connectionString = config.databaseUrl, useSsl = config.databaseSsl) {
  const isLocal =
    connectionString.includes('127.0.0.1') || connectionString.includes('localhost');

  return new Pool({
    connectionString,
    ssl: useSsl && !isLocal ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  });
}

function getPool() {
  if (!pool) {
    pool = createPool();
  }
  return pool;
}

function setPool(customPool) {
  pool = customPool;
}

async function query(text, params = []) {
  return getPool().query(text, params);
}

async function initSchema() {
  const schemaPath = path.resolve(__dirname, '../db/schema.sql');
  const sql = await fs.promises.readFile(schemaPath, 'utf8');
  await getPool().query(sql);
}

async function connectDB(connectionString) {
  if (connectionString) {
    pool = createPool(connectionString, config.databaseSsl);
  }
  await getPool().query('SELECT 1');
  await initSchema();
  return getPool();
}

async function closeDB() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

module.exports = {
  getPool,
  setPool,
  query,
  initSchema,
  connectDB,
  closeDB,
};
