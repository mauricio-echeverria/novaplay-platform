import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { readPaired, startDeviceAgent, writePaired } from '../../lib/connectClient';
import { writeSaved } from '../../lib/profileAuth';

/** Si este navegador es un televisor vinculado, mantiene la conexión de control remoto (sin interfaz). */
export function RemoteAgent() {
  const navigate = useNavigate();
  const nav = useRef(navigate);
  nav.current = navigate;
  useEffect(() => {
    if (!readPaired()) return undefined;
    return startDeviceAgent({
      open: (id) => nav.current(`/watch/${id}`),
      onStatus: () => undefined,
      onRevoked: () => { writePaired(null); writeSaved(null); window.location.replace('/'); },
    });
  }, []);
  return null;
}
