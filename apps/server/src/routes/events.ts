import type { FastifyPluginAsync } from 'fastify';

/**
 * Server-Sent Events für Live-Updates in der Oberfläche.
 * Ereignisse: "devices" (Geräte haben sich geändert), "mesh" (Verbindungsstatus zu MeshCentral),
 * "alerts" (Alarme), "patches" (Patch-Aufträge und -Zustände, gebündelt).
 * Geräteänderungen werden gebündelt, damit bei vielen Agenten nicht jede Statusänderung einzeln ankommt.
 */
export const eventRoutes: FastifyPluginAsync = async (app) => {
  const mesh = app.mesh;

  app.get('/events', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send('mesh', { connected: mesh.connected });

    let pending = new Set<string>();
    let timer: NodeJS.Timeout | null = null;
    const onDevices = (ids: string[]) => {
      ids.forEach((id) => pending.add(id));
      timer ??= setTimeout(() => {
        send('devices', { count: pending.size });
        pending = new Set();
        timer = null;
      }, 500);
    };
    const onGroups = () => onDevices([]);
    const onStatus = (connected: boolean) => send('mesh', { connected });
    const onAlerts = () => send('alerts', {});
    let patchTimer: NodeJS.Timeout | null = null;
    const onPatches = () => {
      patchTimer ??= setTimeout(() => {
        patchTimer = null;
        send('patches', {});
      }, 500);
    };
    const keepAlive = setInterval(() => res.write(': ping\n\n'), 25_000);

    mesh.on('devices', onDevices);
    mesh.on('groups', onGroups);
    mesh.on('status', onStatus);
    app.monitoring.on('changed', onAlerts);
    app.patches.on('changed', onPatches);

    req.raw.on('close', () => {
      clearInterval(keepAlive);
      if (timer) clearTimeout(timer);
      if (patchTimer) clearTimeout(patchTimer);
      mesh.off('devices', onDevices);
      mesh.off('groups', onGroups);
      mesh.off('status', onStatus);
      app.monitoring.off('changed', onAlerts);
      app.patches.off('changed', onPatches);
    });
  });
};
