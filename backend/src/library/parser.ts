import path from 'node:path';

export interface ParsedFileName {
  season?: number;
  episode?: number;
  /** Título limpio, o cadena vacía si no hay nada útil además del código SxxExx. */
  title: string;
}

const SXXEXX = /s(\d{1,3})[\s._-]*e(\d{1,4})/i;
const NXM = /(?:^|[^\da-z])(\d{1,2})x(\d{2,3})(?![\da-z])/i;
const EP_WORD = /(?:^|[\s._-])(?:episodio|episode|capitulo|capítulo|cap|ep|e)[\s._-]*(\d{1,4})(?!\d)/i;
const LEADING_NUMBER = /^\s*(\d{1,3})(?=[\s._-]|$)/;
const QUALITY_TAGS =
  /\b(2160p|1080p|720p|480p|4k|uhd|x26[45]|h\.?26[45]|hevc|web-?dl|web-?rip|blu-?ray|brrip|hdrip|hdtv|aac|ac3|dts|10bit|proper|repack)\b/gi;

const SEASON_FOLDER = /^(?:temporada|season|temp|t|s)[\s._-]*(\d{1,3})(?![\da-z])/i;
const SPECIALS_FOLDER = /^(?:specials?|especiales?)$/i;

function cleanTitle(raw: string): string {
  // Nombres estilo "Cat.in.the.Bag.1080p": los puntos/guiones bajos hacen de espacio.
  let t = /\s/.test(raw.trim()) ? raw : raw.replace(/[._]+/g, ' ');
  t = t.replace(QUALITY_TAGS, ' ');
  // Etiquetas de release ([Grupo], (2010)) solo al principio o al final; un [Not] dentro del título se conserva.
  for (let prev = ''; prev !== t; ) {
    prev = t;
    t = t.replace(/^[\s\-–—_.:]+|[\s\-–—_.:]+$/g, '').replace(/^(?:\[[^\]]*\]|\([^)]*\))/, ' ').replace(/(?:\[[^\]]*\]|\([^)]*\))$/, ' ');
  }
  return t
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—_.:]+|[\s\-–—_.:]+$/g, '')
    .trim();
}

/** Extrae temporada/episodio/título del nombre de archivo (con o sin extensión). */
export function parseFileName(fileName: string): ParsedFileName {
  const base = path.basename(fileName, path.extname(fileName));

  const sxe = SXXEXX.exec(base);
  if (sxe) {
    return {
      season: Number(sxe[1]),
      episode: Number(sxe[2]),
      title: cleanTitle(base.slice(sxe.index + sxe[0].length)),
    };
  }
  const nxm = NXM.exec(base);
  if (nxm) {
    return {
      season: Number(nxm[1]),
      episode: Number(nxm[2]),
      title: cleanTitle(base.slice(nxm.index + nxm[0].length)),
    };
  }
  const word = EP_WORD.exec(base);
  if (word) {
    return { episode: Number(word[1]), title: cleanTitle(base.slice(word.index + word[0].length)) };
  }
  const lead = LEADING_NUMBER.exec(base);
  if (lead) {
    return { episode: Number(lead[1]), title: cleanTitle(base.slice(lead[0].length)) };
  }
  return { title: cleanTitle(base) };
}

export interface TrailingNumber {
  /** Texto anterior al número (sin etiquetas de release), p. ej. «Sword Art Online II». */
  prefix: string;
  episode: number;
  /** Temporada deducida de un sufijo en números romanos del prefijo («… II 1»). */
  season?: number;
  /** Temporada indicada como «(S3 Parte 2)»: el número es relativo a la parte, así que es ambiguo. */
  part?: { season: number; part: number };
}

const ROMAN: Record<string, number> = { II: 2, III: 3, IV: 4, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };
const PART_HINT = /\(\s*S(?:eason|erie|\.)?\s*(\d{1,2})\s*(?:parte|part|pt\.?|cour)\s*(\d{1,2})\s*\)/i;

/**
 * Número al FINAL del nombre («Kokoro Connect 09», «Sword Art Online II 1 [IR]»). No decide por sí solo:
 * el escáner solo lo acepta si el prefijo coincide con la serie o se repite en varios archivos.
 */
export function parseTrailingNumber(fileName: string): TrailingNumber | undefined {
  let base = path.basename(fileName, path.extname(fileName)).trim();
  const partHint = PART_HINT.exec(base);
  for (let prev = ''; prev !== base; ) {
    prev = base;
    base = base.replace(/\s*(?:\[[^\]]*\]|\([^)]*\))\s*$/, '').trim();
  }
  const m = /^(.*\S)[\s._-]+(\d{1,3})$/.exec(base);
  if (!m) return undefined;
  const prefix = m[1]!.replace(/^\[[^\]]*\]\s*/, '').replace(/[\s._-]+$/, '').replace(/\s+/g, ' ');
  if (!prefix) return undefined;
  const out: TrailingNumber = { prefix, episode: Number(m[2]) };
  const roman = /(?:^|\s)(II|III|IV|VI|VII|VIII|IX|X)$/.exec(prefix);
  if (roman) out.season = ROMAN[roman[1]!];
  if (partHint) out.part = { season: Number(partHint[1]), part: Number(partHint[2]) };
  return out;
}

/** Temporada deducida del nombre de una carpeta que acaba en número romano («Rosario+Vampire II»). */
export function seasonFromRomanFolder(folderName: string): number | undefined {
  const m = /\s(II|III|IV|VI|VII|VIII|IX|X)$/.exec(folderName.trim());
  return m ? ROMAN[m[1]!] : undefined;
}

/** Extrae el número de temporada del nombre de una carpeta ("Temporada 01", "Season 2", "S03"). */
export function parseSeasonFolder(folderName: string): number | undefined {
  const name = folderName.trim();
  if (SPECIALS_FOLDER.test(name)) return 0;
  const m = SEASON_FOLDER.exec(name);
  return m ? Number(m[1]) : undefined;
}

export function seasonLabel(season: number): string {
  return season === 0 ? 'Especiales' : `Temporada ${season}`;
}
