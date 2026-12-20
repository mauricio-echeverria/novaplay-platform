import { Link, type LinkProps } from 'react-router-dom';
import { watchId } from '../../lib/destination';
import { playRemote, remoteTarget, useDestination } from '../../state/destination';

/**
 * Enlace de reproducción con destino: si el usuario eligió un televisor vinculado, «reproducir» lo envía allí
 * (el teléfono no abre el reproductor local); si no, navega como siempre. Cualquier otro enlace pasa sin cambios.
 */
export function PlayLink({ to, onClick, ...rest }: LinkProps) {
  useDestination(); // re-render al cambiar de destino
  const id = watchId(to);
  return (
    <Link
      to={to}
      {...rest}
      onClick={(e) => {
        if (id && remoteTarget()) { e.preventDefault(); void playRemote(id); }
        onClick?.(e);
      }}
    />
  );
}
