/**
 * End-to-end check of the plain-SQL install path in /database against a real server:
 *
 *   1. installs schema → indexes → constraints → triggers → views → procedures → seed → sample-data
 *      into a clean scratch database with the mysql CLI, and runs verify.sql (must report no FAIL);
 *   2. builds a second clean database with `prisma migrate deploy` (+ procedures.sql) and compares
 *      the two structurally: tables, columns, types, NULL/defaults, indexes, unique keys, foreign keys,
 *      CHECK constraints, triggers, views and procedures must be identical;
 *   3. `prisma migrate diff` from the SQL-built database to schema.prisma must be empty;
 *   4. baselines the SQL-built database for Prisma (`migrate resolve --applied`) and checks `migrate status`;
 *   5. rollback.sql must remove every object; then reinstalls in the order
 *      schema → seed → indexes → constraints → … and verifies again.
 *
 * Usage:  npm run db:sql:verify
 *   VERIFY_SERVER_URL  mysql://user:pass@host:port  (default: the server in DATABASE_URL)
 *   MYSQL_BIN          path to the mysql client       (default: mysql on PATH)
 *   VERIFY_KEEP=1      keep the scratch databases afterwards
 * Scratch databases: sahakarcore_sqlverify_raw and sahakarcore_sqlverify_prisma (dropped and recreated).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

const backendRoot = path.resolve(__dirname, '..');
const dbDir = path.resolve(backendRoot, '..', 'database');
dotenv.config({ path: path.join(backendRoot, '.env') });

const server = new URL(process.env.VERIFY_SERVER_URL ?? process.env.DATABASE_URL ?? '');
const mysqlBin = process.env.MYSQL_BIN ?? 'mysql';
const RAW = 'sahakarcore_sqlverify_raw';
const PRI = 'sahakarcore_sqlverify_prisma';
const urlFor = (db: string) => {
  const u = new URL(server.toString());
  u.pathname = `/${db}`;
  u.search = '';
  return u.toString();
};

let failures = 0;
const pass = (m: string) => console.log(`  PASS  ${m}`);
const fail = (m: string, extra = '') => {
  failures++;
  console.log(`  FAIL  ${m}${extra ? `\n${extra}` : ''}`);
};

function mysql(sql: string, db?: string, extra: string[] = []): { ok: boolean; out: string; err: string } {
  const args = ['--default-character-set=utf8mb4', '-h', server.hostname, '-P', server.port || '3306', '-u', decodeURIComponent(server.username), ...extra];
  if (db) args.push(db);
  const r = spawnSync(mysqlBin, args, { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, MYSQL_PWD: decodeURIComponent(server.password) } });
  if (r.error) throw new Error(`Cannot run ${mysqlBin}: ${r.error.message} (set MYSQL_BIN)`);
  return { ok: r.status === 0, out: r.stdout, err: r.stderr.replace(/^.*Using a password on the command line.*\n/m, '') };
}
const file = (name: string) => fs.readFileSync(path.join(dbDir, name), 'utf8');
function run(name: string, db: string) {
  const sql = name === 'schema.sql' ? file(name).replace(/`sahakarcore_db`/g, `\`${db}\``) : file(name);
  const r = mysql(sql, name === 'schema.sql' ? undefined : db);
  if (r.ok) pass(`${name} executed`);
  else fail(`${name} failed`, r.err.trim());
  return r.ok;
}
function prisma(args: string[], db: string) {
  const r = spawnSync(process.execPath, [require.resolve('prisma/build/index.js'), ...args], { cwd: backendRoot, encoding: 'utf8', env: { ...process.env, DATABASE_URL: urlFor(db) } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const rows = (sql: string, db: string) => {
  const r = mysql(sql, db, ['-N', '-B']);
  if (!r.ok) throw new Error(r.err);
  return r.out.split('\n').filter(Boolean);
};

function verifyDb(db: string, label: string) {
  const r = mysql(file('verify.sql'), db, ['--table']);
  if (!r.ok) return fail(`verify.sql (${label}) errored`, r.err.trim());
  const lines = r.out.split('\n');
  const failed = lines.filter((l) => /\|\s*FAIL\s*\|/.test(l));
  const skipped = lines.filter((l) => /\|\s*SKIP\s*\|/.test(l));
  const passed = lines.filter((l) => /\|\s*PASS\s*\|/.test(l));
  console.log(lines.filter((l) => /^\|\s+\d+ \|/.test(l)).map((l) => `        ${l}`).join('\n'));
  if (failed.length || !/DATABASE VERIFIED/.test(r.out)) fail(`verify.sql (${label}): ${failed.length} FAIL`, failed.join('\n'));
  else pass(`verify.sql (${label}): ${passed.length} checks PASS, ${skipped.length} SKIP`);
}

function fingerprint(db: string): string[] {
  const s = `'${db}'`;
  const q = [
    `SELECT CONCAT_WS(' | ', 'TABLE', TABLE_NAME, ENGINE, TABLE_COLLATION) FROM information_schema.TABLES WHERE TABLE_SCHEMA = ${s} AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME <> '_prisma_migrations'`,
    `SELECT CONCAT_WS(' | ', 'COLUMN', TABLE_NAME, LPAD(ORDINAL_POSITION, 3, '0'), COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, IFNULL(COLUMN_DEFAULT, '<none>'), EXTRA, IFNULL(COLLATION_NAME, '-')) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ${s} AND TABLE_NAME <> '_prisma_migrations'`,
    `SELECT CONCAT_WS(' | ', 'INDEX', TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ${s} AND TABLE_NAME <> '_prisma_migrations'`,
    `SELECT CONCAT_WS(' | ', 'FK', r.TABLE_NAME, r.CONSTRAINT_NAME, k.COLUMN_NAME, r.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.UPDATE_RULE, r.DELETE_RULE) FROM information_schema.REFERENTIAL_CONSTRAINTS r JOIN information_schema.KEY_COLUMN_USAGE k ON k.CONSTRAINT_SCHEMA = r.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = r.CONSTRAINT_NAME AND k.TABLE_NAME = r.TABLE_NAME WHERE r.CONSTRAINT_SCHEMA = ${s}`,
    `SELECT CONCAT_WS(' | ', 'CHECK', CONSTRAINT_NAME, CHECK_CLAUSE) FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ${s}`,
    `SELECT CONCAT_WS(' | ', 'TRIGGER', TRIGGER_NAME, EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION, ACTION_STATEMENT) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ${s}`,
    `SELECT CONCAT_WS(' | ', 'VIEW', TABLE_NAME, REPLACE(VIEW_DEFINITION, '\`${db}\`.', '')) FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ${s}`,
    `SELECT CONCAT_WS(' | ', 'ROUTINE', ROUTINE_TYPE, ROUTINE_NAME, ROUTINE_DEFINITION) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ${s}`,
  ];
  return q.flatMap((x) => rows(x, 'information_schema')).map((l) => l.replace(/\\n/g, ' ').replace(/\s+/g, ' ')).sort();
}

function counts(db: string) {
  return rows(
    `SELECT CONCAT((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='${db}'), ' tables/views, ', (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA='${db}'), ' triggers, ', (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA='${db}'), ' routines')`,
    'information_schema',
  )[0];
}

function main() {
  console.log(`Server: ${server.hostname}:${server.port || 3306} — ${rows('SELECT VERSION()', 'information_schema')[0]}`);
  for (const db of [RAW, PRI]) mysql(`DROP DATABASE IF EXISTS \`${db}\`;`);

  console.log('\n[1] Plain-SQL install into a clean database');
  const order1 = ['schema.sql', 'indexes.sql', 'constraints.sql', 'triggers.sql', 'views.sql', 'procedures.sql', 'seed.sql', 'sample-data.sql'];
  for (const f of order1) if (!run(f, RAW)) break;
  verifyDb(RAW, 'SQL install');

  console.log('\n[2] Same structure as Prisma Migrate');
  const dep = prisma(['migrate', 'deploy'], PRI);
  if (dep.code === 0) pass('prisma migrate deploy on a clean database');
  else fail('prisma migrate deploy', dep.out);
  run('procedures.sql', PRI);
  const a = fingerprint(RAW);
  const b = new Set(fingerprint(PRI));
  const aSet = new Set(a);
  const onlyRaw = a.filter((x) => !b.has(x));
  const onlyPrisma = [...b].filter((x) => !aSet.has(x));
  if (!onlyRaw.length && !onlyPrisma.length) pass(`structures identical (${a.length} catalogue entries compared: tables, columns, indexes, FKs, checks, triggers, views, procedures)`);
  else fail('structures differ', [...onlyRaw.slice(0, 20).map((x) => `    only SQL   : ${x}`), ...onlyPrisma.slice(0, 20).map((x) => `    only Prisma: ${x}`)].join('\n'));

  const diff = prisma(['migrate', 'diff', '--from-url', urlFor(RAW), '--to-schema-datamodel', 'prisma/schema.prisma', '--exit-code'], RAW);
  if (diff.code === 0) pass('prisma migrate diff (SQL-built database → schema.prisma): no differences');
  else fail(`prisma migrate diff reported differences (exit ${diff.code})`, diff.out);

  console.log('\n[3] Baseline the SQL-built database for Prisma Migrate');
  const migs = fs.readdirSync(path.join(backendRoot, 'prisma', 'migrations')).filter((d) => /^\d+_/.test(d)).sort();
  for (const m of migs) {
    const r = prisma(['migrate', 'resolve', '--applied', m], RAW);
    if (r.code === 0) pass(`migrate resolve --applied ${m}`);
    else fail(`migrate resolve ${m}`, r.out);
  }
  const st = prisma(['migrate', 'status'], RAW);
  if (st.code === 0 && /up to date/i.test(st.out)) pass('prisma migrate status: database schema is up to date');
  else fail('prisma migrate status', st.out);

  console.log('\n[4] rollback.sql, then reinstall in the order schema → seed → indexes → constraints → triggers → views → procedures → sample-data');
  run('rollback.sql', RAW);
  const left = counts(RAW);
  if (/^0 tables\/views, 0 triggers, 0 routines$/.test(left)) pass(`rollback left an empty database (${left})`);
  else fail(`rollback left objects behind: ${left}`);
  for (const f of ['schema.sql', 'seed.sql', 'indexes.sql', 'constraints.sql', 'triggers.sql', 'views.sql', 'procedures.sql', 'sample-data.sql']) if (!run(f, RAW)) break;
  verifyDb(RAW, 'reinstall');

  if (!process.env.VERIFY_KEEP) for (const db of [RAW, PRI]) mysql(`DROP DATABASE IF EXISTS \`${db}\`;`);
  else console.log(`\nKept ${RAW} and ${PRI}.`);
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nALL CHECKS PASSED');
  process.exitCode = failures ? 1 : 0;
}

main();
