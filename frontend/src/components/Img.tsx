import { useState } from 'react';

/**
 * Imagen con carga progresiva: fondo neutro mientras llega, fundido al decodificar y `fallback` si falla.
 * `eager` para lo que está en pantalla al cargar (hero); el resto se pide de forma diferida.
 */
export function Img({
  src,
  alt = '',
  className = '',
  position,
  eager = false,
  fallback = null,
}: {
  src: string | null;
  alt?: string;
  className?: string;
  position?: string;
  eager?: boolean;
  fallback?: React.ReactNode;
}) {
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return <>{fallback}</>;
  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onLoad={() => setLoaded(src)}
      onError={() => setFailed(src)}
      style={position ? { objectPosition: position } : undefined}
      className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-slow ease-cine ${loaded === src ? 'opacity-100' : 'opacity-0'} ${className}`}
    />
  );
}
