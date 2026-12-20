import brand from './brand.json' with { type: 'json' };

/**
 * NovaPlay — tokens del sistema de diseño. Los colores de marca salen de brand.json (fuente única).
 * (Antes HomeFlix · Cinematic Edition.)
 * Todo color/tipografía/radio/sombra/duración de la interfaz sale de aquí o de las variables CSS de src/index.css.
 * @type {import('tailwindcss').Config}
 */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Negros "de sala de cine": ligeramente fríos para que el rojo y las imágenes respiren.
        ink: {
          1000: '#030305', 950: brand.colors.background, 900: '#100e16', 850: '#14121b', 800: brand.colors.surface, 700: '#20202a', 600: '#2c2c38',
          500: '#3e3e4c', 400: '#6e6e80', 300: '#a3a3b4', 200: '#c9c9d4', 100: '#ececf2',
        },
        // Violeta NovaPlay: acción principal y marca (el token conserva el nombre `flix` por compatibilidad con las clases existentes).
        flix: { DEFAULT: brand.colors.primary, 700: '#4c1d95', 600: '#6d28d9', 500: brand.colors.primary, 400: brand.colors.secondary, 300: '#c4b5fd' },
        // Semánticos
        ok: '#3ddc97',
        warn: '#f5b942',
        danger: '#ff5c5c',
        // Color ambiental derivado del contenido (lo calcula useAmbientColor)
        ambient: 'rgb(var(--ambient) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        display: ['"Bebas Neue"', 'Impact', '"Arial Narrow Bold"', 'sans-serif'],
      },
      fontSize: {
        // Escala tipográfica (rem: el root escala en Full HD y 4K)
        micro: ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.04em' }],
        caption: ['0.875rem', { lineHeight: '1.25rem' }],
        body: ['1rem', { lineHeight: '1.55rem' }],
        lead: ['1.125rem', { lineHeight: '1.75rem' }],
        title: ['1.375rem', { lineHeight: '1.8rem', letterSpacing: '-0.005em' }],
        headline: ['clamp(2.25rem, 4.6vw, 3.75rem)', { lineHeight: '0.95', letterSpacing: '0.02em' }],
        hero: ['clamp(3rem, 7.2vw, 7.5rem)', { lineHeight: '0.88', letterSpacing: '0.015em' }],
      },
      spacing: {
        page: 'var(--page-x)',
        'safe-b': 'env(safe-area-inset-bottom)',
        tabbar: 'var(--tabbar-h)',
      },
      borderRadius: { card: '0.75rem', pill: '999px' },
      boxShadow: {
        card: '0 0.75rem 2rem -0.75rem rgba(0,0,0,0.7)',
        lift: '0 1.5rem 3rem -1rem rgba(0,0,0,0.85)',
        focus: '0 0 0 0.2rem #09090f, 0 0 0 0.38rem #ffffff, 0 1.25rem 2.5rem -0.75rem rgba(0,0,0,0.9)',
      },
      transitionTimingFunction: { cine: 'cubic-bezier(0.2, 0.7, 0.2, 1)' },
      transitionDuration: { fast: '160ms', base: '260ms', slow: '600ms' },
      screens: { tv: '1700px', uhd: '2500px' },
      keyframes: {
        shimmer: { '100%': { transform: 'translateX(100%)' } },
        fill: { from: { transform: 'scaleX(0)' }, to: { transform: 'scaleX(1)' } },
      },
      animation: { shimmer: 'shimmer 1.6s infinite' },
    },
  },
  plugins: [],
};
