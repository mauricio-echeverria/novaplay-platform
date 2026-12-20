import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import dotenv from 'dotenv';
import { PROJECT_ROOT, loadConfig } from '../config.js';
import { hashPassword, validatePasswordStrength } from '../security/password.js';

/**
 * Configura la contraseña del Control Center. La contraseña se escribe de forma interactiva (sin eco) o por stdin;
 * nunca se acepta como argumento (quedaría en el historial del shell). Solo se guarda un hash scrypt en data/admin.json (0600).
 */
dotenv.config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });
const config = loadConfig();

function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const w = rl as unknown as { _writeToOutput: (s: string) => void };
    process.stdout.write(prompt);
    w._writeToOutput = () => undefined; // sin eco
    rl.question('', (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function readStdin(): Promise<string> {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data.split('\n')[0]!.replace(/\r$/, '');
}

if (process.argv.includes('--remove')) {
  fs.rmSync(config.adminFile, { force: true });
  console.log('Acceso de administrador desactivado (data/admin.json eliminado).');
  process.exit(0);
}

let password: string;
if (process.stdin.isTTY) {
  password = await readHidden('Nueva contraseña de administrador (mín. 12 caracteres): ');
  const again = await readHidden('Repítela: ');
  if (again !== password) {
    console.error('Las contraseñas no coinciden. No se hizo ningún cambio.');
    process.exit(1);
  }
} else {
  password = await readStdin();
}
const problem = validatePasswordStrength(password);
if (problem) {
  console.error(problem);
  process.exit(1);
}
fs.mkdirSync(path.dirname(config.adminFile), { recursive: true });
const tmp = `${config.adminFile}.${process.pid}.tmp`;
fs.writeFileSync(tmp, JSON.stringify({ hash: await hashPassword(password), createdAt: new Date().toISOString() }), { mode: 0o600 });
fs.renameSync(tmp, config.adminFile);
console.log('Contraseña guardada (hash scrypt en data/admin.json). Ya puedes entrar en /admin.');
