import path from 'node:path';
import dotenv from 'dotenv';
import { PROJECT_ROOT, loadConfig } from '../config.js';
import { Db } from '../persistence/db.js';

/**
 * Crea o actualiza la base SQLite con el mecanismo de migraciones existente (PRAGMA user_version).
 * Idempotente: si ya está al día no cambia nada. No borra ni reescribe datos.
 * Uso: npm run db:init -w backend   (lo llama también ./setup.sh)
 */
dotenv.config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });
const config = loadConfig();
const db = new Db(config.dbPath);
try {
  const profiles = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM profiles')?.n ?? 0;
  console.log(`Base de datos lista: ${path.relative(PROJECT_ROOT, config.dbPath)} (esquema v${db.schemaVersion}, perfiles: ${profiles}).`);
} finally {
  db.close();
}
