import { TriangleAlert } from 'lucide-react';

export type MeshUrlProblemKind = 'same-origin' | 'mixed-content';

/**
 * Prüft, ob der Browser MeshCentral unter dieser Adresse überhaupt einbetten bzw. erreichen kann.
 * same-origin: Die Adresse führt zur Konsole selbst (MESH_PUBLIC_URL falsch gesetzt).
 * mixed-content: Konsole läuft per HTTPS, MeshCentral-Adresse ist HTTP – der Browser blockiert das.
 */
export function meshUrlProblem(url: string | undefined): MeshUrlProblemKind | null {
  if (!url) return null;
  let target: URL;
  try {
    target = new URL(url, window.location.href);
  } catch {
    return null;
  }
  if (target.origin === window.location.origin) return 'same-origin';
  if (window.location.protocol === 'https:' && target.protocol === 'http:') return 'mixed-content';
  return null;
}

export function MeshUrlProblem({ problem, url, compact }: { problem: MeshUrlProblemKind; url: string; compact?: boolean }) {
  return (
    <div className="flex items-start gap-2 rounded border border-warn/40 bg-warn/5 p-4 text-[13px] text-slate-700">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
      <div className="space-y-1.5">
        <div className="font-semibold text-slate-800">
          {problem === 'same-origin' ? 'Die MeshCentral-Adresse führt zur Konsole selbst' : 'Die MeshCentral-Adresse wird vom Browser blockiert'}
        </div>
        <p>
          {problem === 'same-origin' ? (
            <>
              Remote-Fenster{compact ? ', Linux-Befehl und Einladungslink' : ''} verwenden <code className="rounded bg-slate-100 px-1">{url}</code>. Unter
              dieser Adresse antwortet aber die RMM-Konsole, nicht MeshCentral.
            </>
          ) : (
            <>
              Die Konsole läuft über HTTPS, MeshCentral ist unter <code className="rounded bg-slate-100 px-1">{url}</code> nur per HTTP angegeben. Browser laden
              unsichere Inhalte nicht in sichere Seiten.
            </>
          )}
        </p>
        <p>
          Setze <code className="rounded bg-slate-100 px-1">MESH_PUBLIC_URL</code> (Unraid-Template: „MeshCentral-URL (Browser)“) auf eine Adresse, die direkt zu
          MeshCentral führt, z. B. <code className="rounded bg-slate-100 px-1">https://192.168.1.10:4430</code> im LAN oder eine eigene Subdomain, die dein
          Reverse-Proxy mit WebSocket-Unterstützung an MeshCentral weiterleitet.
          {!compact && ' Die Windows-Installer im Dialog „Agent installieren“ funktionieren unabhängig davon.'}
        </p>
      </div>
    </div>
  );
}
