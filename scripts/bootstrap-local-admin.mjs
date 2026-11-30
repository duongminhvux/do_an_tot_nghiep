// Only invoked by the explicit docker-up --bootstrap-admin option.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { bootstrapSuperAdmin } from '../apps/api/src/scripts/bootstrap-super-admin-core.mjs';
import { seedAdminSql, parseSeedOptions } from '../apps/api/src/scripts/seed-admin-core.mjs';
const require = createRequire(resolve('apps/api/package.json'));
const { Pool } = require('pg');
const bcrypt = require('bcrypt');
if (!process.argv.includes('--apply')) throw new Error('Explicit --apply is required');
const pool = new Pool({ host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  database: 'identity_db', user: process.env.PGUSER, password: process.env.PGPASSWORD });
const client = await pool.connect();
try {
  const options = parseSeedOptions([], process.env);
  await client.query('BEGIN');
  try { await seedAdminSql(client, options, bcrypt.hash); await client.query('COMMIT'); }
  catch (error) { await client.query('ROLLBACK'); throw error; }
  const { rows: [admin] } = await client.query('SELECT id FROM admins WHERE email=$1 AND username=$2', [options.email, options.username]);
  const result = await bootstrapSuperAdmin(client, { adminId: admin.id, expectedEmail: options.email,
    expectedUsername: options.username, dryRun: false });
  console.log(`[admin] ${result.status}: ${options.email}. Password is unchanged; see DEFAULT_ADMIN_PASSWORD in your env file for a newly created account.`);
} finally { client.release(); await pool.end(); }
