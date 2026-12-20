import path from 'node:path';
import dotenv from 'dotenv';
import { createApp } from './app.js';
import { PROJECT_ROOT, loadConfig } from './config.js';
import { createArtworkService } from './library/artwork/ArtworkService.js';
import { Logger } from './logging/Logger.js';
import { createServices, jobStateLogger } from './services.js';
import { LibraryService } from './library/library.service.js';
import { MediaProcessing } from './media/MediaProcessing.js';
import { locateTools } from './media/tools.js';
import { LocalMetadataProvider } from './library/metadata/local.js';
import { getLanAddresses } from './utils/network.js';
import { announceMdns, type MdnsAnnouncer } from './network/mdns.js';

dotenv.config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });

const config = loadConfig();
const logger = new Logger({
  dir: config.logsDir,
  level: config.logLevel,
  retentionDays: config.retention.logDays,
  pathAliases: [[config.projectRoot, '<proyecto>']],
});
const log = logger.legacy('server');
logger.info('server', 'NovaPlay arrancando', { node: process.version, pid: process.pid });

const artwork = createArtworkService(config.generatedArtworkDir, log);
const tools = await locateTools();
if (tools) log(`FFmpeg: ${tools.ffmpeg}`);
const media = new MediaProcessing({
  tools,
  thumbnailsDir: config.thumbnailsDir,
  cacheDir: config.mediaInfoDir,
  artworkStore: artwork.store,
  concurrency: config.mediaConcurrency,
  log: logger.legacy('media'),
  onJobState: jobStateLogger(logger),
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
  scanIntervalSeconds: config.scanIntervalSeconds,
  log: logger.legacy('library'),
});
media.setNameResolver((id: string) => library.getSeries(id)?.name ?? null);

await media.jobs.track({ type: 'scan', label: 'Escaneo inicial de la biblioteca' }, () => library.refresh());
library.start();

const services = createServices(config, library, logger);
services.start();
const app = createApp(config, library, services);
let mdns: MdnsAnnouncer = { active: false, stop() {} };
const server = app.listen(config.port, config.host, () => {
  const stats = library.getStats();
  log(`Biblioteca: ${stats.seriesCount} series, ${stats.episodeCount} episodios, ${stats.movieCount} películas (${config.mediaRoot})`);
  log(`Mac:      http://localhost:${config.port}`);
  log(`Control Center: http://localhost:${config.port}/admin${services.auth.configured ? '' : '   (sin contraseña: ejecuta "npm run admin:set-password")'}`);
  logger.info('server', 'Servidor iniciado', { port: config.port, series: stats.seriesCount, episodes: stats.episodeCount });
  if (config.host === '0.0.0.0' || config.host === '::') {
    for (const ip of getLanAddresses()) log(`Red local: http://${ip}:${config.port}   <- usar en el Smart TV`);
    mdns = announceMdns({ port: config.port, enabled: process.env.MDNS?.trim().toLowerCase() !== 'off', log });
    if (mdns.active) log(`mDNS:     _novaplay._tcp en el puerto ${config.port} (MDNS=off para desactivar)`);
  }
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[novaplay] El puerto ${config.port} ya está en uso. Cambia PORT en .env o cierra el otro proceso.`);
  } else {
    console.error('[novaplay] No se pudo iniciar el servidor:', err.message);
  }
  process.exit(1);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    logger.info('server', `Cierre ordenado (${sig})`);
    library.stop();
    void media.flush();
    services.stop();
    mdns.stop();
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
