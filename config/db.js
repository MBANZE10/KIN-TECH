const mysql = require('mysql2/promise');

const ssl = process.env.DB_SSL === 'true'
  ? process.env.DB_SSL_CA
    ? { ca: process.env.DB_SSL_CA, rejectUnauthorized: true }
    : { rejectUnauthorized: true }
  : undefined;

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'kintech',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'kintech_erp',
  ssl,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  decimalNumbers: true,
  timezone: 'Z'
});

module.exports = pool;
