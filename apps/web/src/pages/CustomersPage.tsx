import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Check, Copy, Download, Link2, MapPin, Pencil, Plus, Trash2, Unplug } from 'lucide-react';
import { MeshUrlProblem, meshUrlProblem } from '../components/MeshUrlProblem';
import { api, type TreeCustomer } from '../api';
import { useScope } from '../lib/scope';
import { EmptyState, ErrorBox, Modal, PageHeader, Spinner } from '../components/ui';

type Dialog =
  | { kind: 'customer'; customer?: TreeCustomer }
  | { kind: 'site'; customer: TreeCustomer; site?: { id: string; name: string }; meshId?: string; meshName?: string }
  | { kind: 'adopt'; meshId: string; meshName: string }
  | { kind: 'installer'; siteId: string; title: string };

export function CustomersPage() {
  const tree = useQuery({ queryKey: ['tree'], queryFn: api.tree });
  const qc = useQueryClient();
  const { setScope } = useScope();
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const remove = useMutation({
    mutationFn: async (target: { type: 'customer' | 'site'; id: string }) =>
      target.type === 'customer' ? api.deleteCustomer(target.id) : api.deleteSite(target.id),
    onSuccess: () => qc.invalidateQueries(),
  });

  return (
    <div>
      <PageHeader
        title="Kunden & Standorte"
        subtitle="Jeder Standort entspricht einer Gerätegruppe in der Remote-Engine. Agenten werden pro Standort installiert."
        actions={
          <button className="btn btn-primary" onClick={() => setDialog({ kind: 'customer' })}>
            <Plus className="size-3.5" /> Kunde anlegen
          </button>
        }
      />

      <div className="space-y-4 p-6">
        <ErrorBox error={remove.error} />
        {tree.isLoading && <Spinner className="size-6" />}

        {tree.data && tree.data.customers.length === 0 && (
          <div className="panel">
            <EmptyState icon={<Building2 className="size-10 text-slate-300" />} title="Noch keine Kunden">
              Lege deinen ersten Kunden an und füge einen Standort hinzu – danach kannst du dort Agenten installieren.
            </EmptyState>
          </div>
        )}

        {tree.data?.customers.map((c) => (
          <div key={c.id} className="panel">
            <div className="panel-header">
              <button
                className="flex items-center gap-2 text-[14px] text-brand-800 hover:underline"
                onClick={() => setScope({ level: 'customer', customerId: c.id })}
                title="Als Arbeitsbereich wählen"
              >
                <Building2 className="size-4 text-slate-400" />
                {c.name}
                <span className="text-xs font-normal text-slate-500">
                  · {c.sites.length} Standorte · {c.online}/{c.total} Geräte online
                </span>
              </button>
              <div className="flex gap-1.5">
                <button className="btn btn-sm" onClick={() => setDialog({ kind: 'site', customer: c })}>
                  <Plus className="size-3" /> Standort
                </button>
                <button className="btn btn-sm" onClick={() => setDialog({ kind: 'customer', customer: c })} title="Bearbeiten">
                  <Pencil className="size-3" />
                </button>
                <button
                  className="btn btn-sm"
                  title="Kunde löschen"
                  onClick={() => confirm(`Kunde „${c.name}“ löschen?`) && remove.mutate({ type: 'customer', id: c.id })}
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            </div>
            {c.sites.length === 0 ? (
              <div className="px-4 py-3 text-slate-500">Noch kein Standort – lege einen an, um Agenten zu installieren.</div>
            ) : (
              <table className="grid-table">
                <thead>
                  <tr>
                    <th>Standort</th>
                    <th className="w-40">Geräte</th>
                    <th className="w-80 text-right">Aktionen</th>
                  </tr>
                </thead>
                <tbody>
                  {c.sites.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <button
                          className="flex items-center gap-2 font-semibold text-brand-700 hover:underline"
                          onClick={() => setScope({ level: 'site', customerId: c.id, siteId: s.id })}
                        >
                          <MapPin className="size-3.5 text-slate-400" />
                          {s.name}
                        </button>
                      </td>
                      <td className="tabular-nums">
                        {s.online}/{s.total} online
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => setDialog({ kind: 'installer', siteId: s.id, title: `${c.name} / ${s.name}` })}
                        >
                          <Download className="size-3" /> Agent installieren
                        </button>{' '}
                        <button className="btn btn-sm" onClick={() => setDialog({ kind: 'site', customer: c, site: s })} title="Umbenennen">
                          <Pencil className="size-3" />
                        </button>{' '}
                        <button
                          className="btn btn-sm"
                          title="Zuordnung lösen (Gerätegruppe bleibt erhalten)"
                          onClick={() =>
                            confirm(`Standort „${s.name}“ entfernen? Die Geräte bleiben in der Remote-Engine erhalten und erscheinen unter „Nicht zugeordnet“.`) &&
                            remove.mutate({ type: 'site', id: s.id })
                          }
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}

        {tree.data && tree.data.unassigned.length > 0 && (
          <div className="panel border-dashed">
            <div className="panel-header">
              <span className="flex items-center gap-2">
                <Unplug className="size-4 text-slate-400" /> Nicht zugeordnete Gerätegruppen
              </span>
              <span className="text-xs font-normal text-slate-500">Gruppen aus der Remote-Engine ohne Kunde/Standort</span>
            </div>
            <table className="grid-table">
              <tbody>
                {tree.data.unassigned.map((g) => (
                  <tr key={g.meshId}>
                    <td className="font-semibold">{g.name}</td>
                    <td className="w-40 tabular-nums">
                      {g.online}/{g.total} online
                    </td>
                    <td className="w-48 text-right">
                      <button className="btn btn-sm" onClick={() => setDialog({ kind: 'adopt', meshId: g.meshId, meshName: g.name })}>
                        <Link2 className="size-3" /> Standort zuordnen
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {dialog?.kind === 'customer' && <CustomerDialog customer={dialog.customer} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'site' && <SiteDialog customer={dialog.customer} site={dialog.site} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'adopt' && (
        <AdoptDialog meshId={dialog.meshId} meshName={dialog.meshName} customers={tree.data?.customers ?? []} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'installer' && <InstallerDialog siteId={dialog.siteId} title={dialog.title} onClose={() => setDialog(null)} />}
    </div>
  );
}

function CustomerDialog({ customer, onClose }: { customer?: TreeCustomer; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(customer?.name ?? '');
  const [notes, setNotes] = useState(customer?.notes ?? '');
  const save = useMutation({
    mutationFn: () => (customer ? api.updateCustomer(customer.id, { name, notes }) : api.createCustomer(name, notes || undefined)),
    onSuccess: () => {
      qc.invalidateQueries();
      onClose();
    },
  });
  return (
    <Modal
      title={customer ? 'Kunde bearbeiten' : 'Neuer Kunde'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn btn-primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner className="text-white" />} Speichern
          </button>
        </>
      }
    >
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), name.trim() && save.mutate())}>
        <ErrorBox error={save.error} />
        <div>
          <label className="label">Name</label>
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Musterfirma GmbH" />
        </div>
        <div>
          <label className="label">Notizen</label>
          <textarea className="input min-h-20" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </form>
    </Modal>
  );
}

function SiteDialog({ customer, site, onClose }: { customer: TreeCustomer; site?: { id: string; name: string }; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(site?.name ?? '');
  const save = useMutation({
    mutationFn: () => (site ? api.renameSite(site.id, name) : api.createSite(customer.id, name)),
    onSuccess: () => {
      qc.invalidateQueries();
      onClose();
    },
  });
  return (
    <Modal
      title={site ? 'Standort umbenennen' : `Neuer Standort für ${customer.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn btn-primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner className="text-white" />} Speichern
          </button>
        </>
      }
    >
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), name.trim() && save.mutate())}>
        <ErrorBox error={save.error} />
        <div>
          <label className="label">Name des Standorts</label>
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Hauptsitz, Filiale Köln" />
        </div>
        {!site && (
          <p className="text-xs text-slate-500">
            In der Remote-Engine wird dafür die Gerätegruppe „{customer.name} / {name || '…'}“ angelegt.
          </p>
        )}
      </form>
    </Modal>
  );
}

function AdoptDialog({ meshId, meshName, customers, onClose }: { meshId: string; meshName: string; customers: TreeCustomer[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? '');
  const [name, setName] = useState(meshName);
  const save = useMutation({
    mutationFn: () => api.createSite(customerId, name, meshId),
    onSuccess: () => {
      qc.invalidateQueries();
      onClose();
    },
  });
  return (
    <Modal
      title="Gerätegruppe einem Standort zuordnen"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn btn-primary" disabled={!customerId || !name.trim() || save.isPending} onClick={() => save.mutate()}>
            Zuordnen
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <ErrorBox error={save.error} />
        {customers.length === 0 ? (
          <p>Lege zuerst einen Kunden an.</p>
        ) : (
          <>
            <div>
              <label className="label">Kunde</label>
              <select className="input" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Name des Standorts</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

export function InstallerDialog({ siteId, title, onClose }: { siteId: string; title: string; onClose: () => void }) {
  const installer = useQuery({ queryKey: ['installer', siteId], queryFn: () => api.installer(siteId), staleTime: Infinity });
  return (
    <Modal title={`Agent installieren – ${title}`} onClose={onClose} width="max-w-2xl" footer={<button className="btn" onClick={onClose}>Schließen</button>}>
      {installer.isLoading && <Spinner className="size-6" />}
      <ErrorBox error={installer.error} />
      {installer.data && (
        <div className="space-y-5">
          {meshUrlProblem(installer.data.directBase) && (
            <MeshUrlProblem problem={meshUrlProblem(installer.data.directBase)!} url={installer.data.directBase} compact />
          )}
          <section>
            <h3 className="mb-2 font-semibold text-slate-700">Windows</h3>
            <div className="flex flex-wrap gap-2">
              {installer.data.downloads.map((d) => (
                <a key={d.url} href={d.url} className="btn" download>
                  <Download className="size-3.5" /> {d.os}
                </a>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Die heruntergeladene Datei als Administrator ausführen und „Installieren“ wählen. Das Gerät erscheint danach automatisch
              unter diesem Standort.
            </p>
          </section>
          <section>
            <h3 className="mb-2 font-semibold text-slate-700">Linux / macOS (Terminal)</h3>
            <CopyField value={installer.data.linuxCommand} multiline />
          </section>
          <section>
            <h3 className="mb-2 font-semibold text-slate-700">Einladungslink für den Endkunden</h3>
            <CopyField value={installer.data.inviteUrl} />
            <p className="mt-2 text-xs text-slate-500">Seite mit Installationsanleitung für alle Betriebssysteme – kann per E-Mail verschickt werden.</p>
          </section>
        </div>
      )}
    </Modal>
  );
}

function CopyField({ value, multiline }: { value: string; multiline?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-2">
      {multiline ? (
        <textarea readOnly className="input min-h-16 font-mono text-xs" value={value} onFocus={(e) => e.target.select()} />
      ) : (
        <input readOnly className="input font-mono text-xs" value={value} onFocus={(e) => e.target.select()} />
      )}
      <button
        className="btn shrink-0"
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />} Kopieren
      </button>
    </div>
  );
}

/** Schaltfläche "Agent installieren" – nutzt den gewählten Standort oder fragt nach einem. */
export function InstallAgentButton() {
  const { scope } = useScope();
  const tree = useQuery({ queryKey: ['tree'], queryFn: api.tree });
  const [open, setOpen] = useState<{ siteId: string; title: string } | 'pick' | null>(null);
  const [picked, setPicked] = useState('');

  const sites = (tree.data?.customers ?? []).flatMap((c) =>
    c.sites
      .filter(() => scope.level !== 'customer' || scope.customerId === c.id)
      .map((s) => ({ id: s.id, title: `${c.name} / ${s.name}` })),
  );

  return (
    <>
      <button
        className="btn btn-primary"
        onClick={() => {
          if (scope.level === 'site') {
            const s = sites.find((x) => x.id === scope.siteId);
            if (s) return setOpen({ siteId: s.id, title: s.title });
          }
          setPicked(sites[0]?.id ?? '');
          setOpen('pick');
        }}
      >
        <Download className="size-3.5" /> Agent installieren
      </button>
      {open === 'pick' && (
        <Modal
          title="Standort für den Agenten wählen"
          onClose={() => setOpen(null)}
          footer={
            <>
              <button className="btn" onClick={() => setOpen(null)}>
                Abbrechen
              </button>
              <button
                className="btn btn-primary"
                disabled={!picked}
                onClick={() => setOpen({ siteId: picked, title: sites.find((s) => s.id === picked)!.title })}
              >
                Weiter
              </button>
            </>
          }
        >
          {sites.length === 0 ? (
            <p>Es gibt noch keinen Standort. Lege unter „Kunden & Standorte“ einen an.</p>
          ) : (
            <select className="input" value={picked} onChange={(e) => setPicked(e.target.value)}>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          )}
        </Modal>
      )}
      {open && open !== 'pick' && <InstallerDialog siteId={open.siteId} title={open.title} onClose={() => setOpen(null)} />}
    </>
  );
}
