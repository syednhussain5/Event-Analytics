/**
 * Applies the add-on SQL migrations in database/migrations (idempotent).
 *   node scripts/migrate.js
 * Assumes database/schema.sql (the original schema) is already loaded.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const dir = path.join(__dirname, '..', '..', 'database', 'migrations');

(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      await pool.query(fs.readFileSync(path.join(dir, file), 'utf8'));
      console.log(`✅ Applied ${file}`);
    }
  } catch (err) {
    console.error('❌ Migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
