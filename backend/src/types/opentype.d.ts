// opentype.js 2.x no publica tipos; declaramos solo lo que usamos.
declare module 'opentype.js' {
  export interface Path {
    commands: Array<{ type: 'M' | 'L' | 'Q' | 'C' | 'Z'; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }>;
  }
  export interface Font {
    unitsPerEm: number;
    getAdvanceWidth(text: string, fontSize: number, options?: { letterSpacing?: number; kerning?: boolean }): number;
    getPath(text: string, x: number, y: number, fontSize: number, options?: { letterSpacing?: number; kerning?: boolean }): Path;
  }
  const opentype: { parse(buffer: ArrayBuffer): Font };
  export default opentype;
}
