/**
 * One-command database setup (no psql or pgAdmin needed).
 *   npm run setup
 * 1. Creates the database named in DATABASE_URL if it doesn't exist.
 * 2. Loads the original schema (database/schema.sql) if its tables are missing.
 * 3. Applies the add-on migrations (database/migrations, safe to re-run).
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const url = process.env.DATABASE_URL;
const root = path.join(__dirname, '..', '..', 'database');

async function ensureDatabase() {
  const target = new URL(url);
  const dbName = decodeURIComponent(target.pathname.slice(1));
  const probe = new Client({ connectionString: url });
  try {
    await probe.connect();
    await probe.end();
    return false;
  } catch (err) {
    if (err.code !== '3D000') throw err; // 3D000 = database does not exist
  }
  target.pathname = '/postgres';
  const admin = new Client({ connectionString: target.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
  await admin.end();
  return true;
}

(async () => {
  if (!url) throw new Error('DATABASE_URL is missing in backend/.env');
  const created = await ensureDatabase();
  console.log(created ? '✅ Created database' : '✅ Database exists');
  const db = new Client({ connectionString: url });
  await db.connect();
  const { rows: [t] } = await db.query("SELECT to_regclass('public.users') AS users");
  if (!t.users) {
    await db.query(fs.readFileSync(path.join(root, 'schema.sql'), 'utf8'));
    console.log('✅ Loaded original schema');
  } else {
    console.log('✅ Original schema already loaded');
  }
  for (const file of fs.readdirSync(path.join(root, 'migrations')).filter((f) => f.endsWith('.sql')).sort()) {
    await db.query(fs.readFileSync(path.join(root, 'migrations', file), 'utf8'));
    console.log(`✅ Applied ${file}`);
  }
  await db.end();
})().catch((err) => {
  const hint = err.code === 'ECONNREFUSED' ? ' Is PostgreSQL running?' : err.code === '28P01' ? ' Check the password in DATABASE_URL (backend/.env).' : '';
  console.error(`❌ Database setup failed: ${err.message}.${hint}`);
  process.exitCode = 1;
});
