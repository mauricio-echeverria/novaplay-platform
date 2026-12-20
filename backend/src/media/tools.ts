import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface MediaTools {
  ffmpeg: string;
  ffprobe: string;
}

const EXTRA_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];

async function findExecutable(name: string, explicit?: string): Promise<string | null> {
  const candidates = explicit
    ? [explicit]
    : [...(process.env.PATH ?? '').split(path.delimiter), ...EXTRA_DIRS].filter(Boolean).map((d) => path.join(d, name));
  for (const c of candidates) {
    try {
      await fs.access(c, constants.X_OK);
      return c;
    } catch {
      /* siguiente */
    }
  }
  return null;
}

/**
 * Localiza ffmpeg y ffprobe (variables FFMPEG_PATH / FFPROBE_PATH, PATH o rutas de Homebrew).
 * null si falta alguno: HomeFlix sigue funcionando sin miniaturas ni metadatos técnicos.
 */
export async function locateTools(env: NodeJS.ProcessEnv = process.env): Promise<MediaTools | null> {
  const [ffmpeg, ffprobe] = await Promise.all([
    findExecutable('ffmpeg', env.FFMPEG_PATH || undefined),
    findExecutable('ffprobe', env.FFPROBE_PATH || undefined),
  ]);
  return ffmpeg && ffprobe ? { ffmpeg, ffprobe } : null;
}

export class ProcessError extends Error {
  constructor(message: string, readonly timedOut = false) {
    super(message);
  }
}

/**
 * Ejecuta un binario SIN shell (argumentos separados), con timeout (SIGKILL) y límite de salida.
 * Devuelve stdout como Buffer.
 */
export function run(bin: string, args: string[], opts: { timeoutMs: number; maxBuffer?: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      bin,
      args,
      { timeout: opts.timeoutMs, killSignal: 'SIGKILL', maxBuffer: opts.maxBuffer ?? 32 * 1024 * 1024, encoding: 'buffer', windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const timedOut = (err as NodeJS.ErrnoException & { killed?: boolean }).killed === true;
          const detail = stderr?.toString('utf8').trim().split('\n').slice(-2).join(' ') ?? '';
          reject(new ProcessError(timedOut ? `${path.basename(bin)} excedió ${opts.timeoutMs} ms` : `${path.basename(bin)} falló: ${detail || err.message}`, timedOut));
        } else resolve(stdout);
      },
    );
    child.stdin?.end();
  });
}
