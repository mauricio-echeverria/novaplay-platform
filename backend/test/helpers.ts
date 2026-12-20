import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createArtworkService } from '../src/library/artwork/ArtworkService.js';
import { LibraryService } from '../src/library/library.service.js';
import { LocalMetadataProvider } from '../src/library/metadata/local.js';
import { MediaProcessing } from '../src/media/MediaProcessing.js';
import { locateTools, run, type MediaTools } from '../src/media/tools.js';

/** Crea una biblioteca temporal. Los "vídeos" son bytes de prueba generados en /tmp, no medios reales. */
export async function makeTempLibrary(files: Record<string, string | Buffer>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'homeflix-test-'));
  const mediaRoot = path.join(root, 'serie');
  await fs.mkdir(mediaRoot, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(mediaRoot, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content);
  }
  return { root, mediaRoot, cleanup: () => fs.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }) };
}

/** tools = null desactiva el procesamiento multimedia (tests rápidos y deterministas). */
export async function makeApp(mediaRoot: string, opts: { tools?: MediaTools | null; env?: Record<string, string> } = {}) {
  const config = loadConfig({ MEDIA_ROOT: mediaRoot, SCAN_INTERVAL_SECONDS: '0', ...opts.env } as NodeJS.ProcessEnv, path.dirname(mediaRoot));
  const artwork = createArtworkService(config.generatedArtworkDir);
  const media = new MediaProcessing({
    tools: opts.tools === undefined ? null : opts.tools,
    thumbnailsDir: config.thumbnailsDir,
    cacheDir: config.mediaInfoDir,
    artworkStore: artwork.store,
    concurrency: 2,
  });
  const library = new LibraryService({
    mediaRoot: config.mediaRoot,
    moviesRoot: config.moviesRoot,
    projectRoot: config.projectRoot,
    metadataProvider: new LocalMetadataProvider(),
    artwork,
    media,
    thumbnailsDir: config.thumbnailsDir,
    reorgDir: config.reorgDir,
    scanIntervalSeconds: 0,
  });
  await library.refresh();
  return { app: createApp(config, library), library, config, media, artwork };
}

/** Imagen REAL (decodificable) de las dimensiones pedidas, con degradado para que no sea plana. */
export async function makeImage(width: number, height: number, format: 'jpeg' | 'png' | 'webp' = 'jpeg'): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      raw[i] = (x * 255) / width;
      raw[i + 1] = (y * 255) / height;
      raw[i + 2] = 128;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })[format]().toBuffer();
}

/** Posters válidos (vertical 2:3). */
export const JPEG = await makeImage(400, 600, 'jpeg');
export const PNG = await makeImage(400, 600, 'png');
export const WEBP = await makeImage(400, 600, 'webp');
/** Backdrop válido (16:9). */
export const BACKDROP = await makeImage(1280, 720, 'jpeg');
/** Portada apaisada de DVD (el caso real de Log Horizon): válida como imagen, NO como poster. */
export const LANDSCAPE = await makeImage(1618, 1081, 'jpeg');
export const LOGO = await makeImage(400, 120, 'png');

export const ffmpegTools = await locateTools();

/**
 * Vídeo de prueba REAL (H.264 + AAC) generado con FFmpeg en un directorio temporal.
 * `blackSeconds` antepone segundos de negro para probar que las miniaturas evitan fotogramas negros.
 */
export async function makeTestVideo(file: string, opts: { seconds?: number; blackSeconds?: number; size?: string; pattern?: 'testsrc2' | 'testsrc' } = {}): Promise<void> {
  if (!ffmpegTools) throw new Error('ffmpeg no disponible');
  const { seconds = 30, blackSeconds = 0, size = '640x360', pattern = 'testsrc2' } = opts;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const total = seconds + blackSeconds;
  const video =
    blackSeconds > 0
      ? `color=c=black:s=${size}:d=${blackSeconds}:r=24[b];${pattern}=s=${size}:d=${seconds}:r=24[v];[b][v]concat=n=2:v=1:a=0[out]`
      : `${pattern}=s=${size}:d=${seconds}:r=24[out]`;
  await run(
    ffmpegTools.ffmpeg,
    ['-y', '-nostdin', '-hide_banner', '-loglevel', 'error', '-filter_complex', video, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${total}`, '-map', '[out]', '-map', '0:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file],
    { timeoutMs: 60_000 },
  );
}
