require('dotenv').config();
const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');

async function setup() {
  const dbName = process.env.DB_NAME || 'kintech_erp';
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) throw new Error('DB_NAME may contain only letters, numbers and underscores.');
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'kintech',
    password: process.env.DB_PASSWORD || '',
    database: dbName,
    multipleStatements: true
  });
  try {
    const schema = await fs.readFile(path.join(__dirname, '..', 'schema.sql'), 'utf8');
    await connection.query(schema);
    console.log(`Schema ready: ${dbName}`);
  } finally {
    await connection.end();
  }
  await require('./seed').seed();
}

setup().catch((error) => {
  console.error('Setup failed:', error.message);
  process.exitCode = 1;
});
