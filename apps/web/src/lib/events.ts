import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

/**
 * Abonniert die Server-Sent Events des Backends und aktualisiert betroffene Abfragen.
 * Liefert den Verbindungsstatus zu MeshCentral (null = noch unbekannt).
 */
export function useLiveEvents(enabled: boolean) {
  const qc = useQueryClient();
  const [meshConnected, setMeshConnected] = useState<boolean | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const es = new EventSource('/api/events');
    es.addEventListener('devices', () => {
      qc.invalidateQueries({ queryKey: ['devices'] });
      qc.invalidateQueries({ queryKey: ['tree'] });
      qc.invalidateQueries({ queryKey: ['device'] });
      qc.invalidateQueries({ queryKey: ['device-monitoring'] });
    });
    es.addEventListener('alerts', () => {
      qc.invalidateQueries({ queryKey: ['alerts'] });
      qc.invalidateQueries({ queryKey: ['devices'] });
      qc.invalidateQueries({ queryKey: ['device'] });
      qc.invalidateQueries({ queryKey: ['device-monitoring'] });
    });
    es.addEventListener('patches', () => {
      qc.invalidateQueries({ queryKey: ['patches'] });
      qc.invalidateQueries({ queryKey: ['device-patches'] });
    });
    es.addEventListener('mesh', (e) => {
      const { connected } = JSON.parse((e as MessageEvent).data);
      setMeshConnected(connected);
      if (connected) qc.invalidateQueries();
    });
    es.onerror = () => setMeshConnected(null);
    return () => es.close();
  }, [enabled, qc]);

  return meshConnected;
}
