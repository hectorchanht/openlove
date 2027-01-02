// The real API handler on a real SQLite behind the D1 shape, with a mailer that keeps the mail instead of sending it.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[path]].js';

const sql = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

export function accounts() {
  const db = new DatabaseSync(':memory:'); // foreign keys are on, as on D1
  db.exec(sql('test/node_modules/@dawn-studio/auth/schema.sql'));
  db.exec(sql('schema.sql'));
  let last = Promise.resolve(); // one batch at a time, as on D1
  const ACCOUNTS_DB = {
    prepare: (query) => ({
      bind: (...args) => ({
        first: async () => db.prepare(query).get(...args) ?? null,
        run: async () => db.prepare(query).run(...args),
        now: () => db.prepare(query).run(...args),
        all: async () => ({ results: db.prepare(query).all(...args).map((row) => ({ ...row })) }),
      }),
    }),
    batch: (statements) => {
      const done = last.then(() => {
        db.exec('BEGIN');
        try { for (const s of statements) s.now(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      });
      last = done.catch(() => {});
      return done;
    },
  };
  const mail = [];
  const env = { ACCOUNTS_DB, RESEND_API_KEY: 'test', MAILER: async (message) => { mail.push(message); return true; } };
  return { db, env, mail, handle: (request) => onRequest({ request, env }) };
}

/** The credentials in a sign-in mail. */
export const credentials = (message) => ({
  code: message.text.match(/\b\d{6}\b/)[0],
  token: message.text.match(/\?token=([0-9a-f]{64})/)[1],
});
