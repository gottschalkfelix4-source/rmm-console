import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Bell, Building2, Globe, Mail, MapPin, Pencil, Plus, Send, Trash2, Webhook } from 'lucide-react';
import { api, type CheckType, type MonitorRule, type MonitorRuleInput, type NotificationChannel, type NotificationChannelInput, type Tree } from '../api';
import { ErrorBox, Modal, PageHeader, Spinner, StateIcon } from '../components/ui';

const CHECKS: Record<CheckType, { label: string; unit: string; hint: string }> = {
  offline: { label: 'Agent offline', unit: 'min', hint: 'Minuten ohne Verbindung zum Agenten' },
  cpu: { label: 'CPU-Auslastung', unit: '%', hint: 'Auslastung über das ganze Zeitfenster' },
  memory: { label: 'Arbeitsspeicher', unit: '%', hint: 'Belegung über das ganze Zeitfenster' },
  disk: { label: 'Laufwerksbelegung', unit: '%', hint: 'Belegung des vollsten lokalen Laufwerks' },
};

const CHECK_ORDER: CheckType[] = ['offline', 'cpu', 'memory', 'disk'];

function scopeLabel(r: MonitorRule, tree: Tree | undefined) {
  if (r.siteId) {
    for (const c of tree?.customers ?? []) {
      const s = c.sites.find((x) => x.id === r.siteId);
      if (s) return { icon: MapPin, text: `${c.name} / ${s.name}` };
    }
    return { icon: MapPin, text: 'Standort' };
  }
  if (r.customerId) return { icon: Building2, text: tree?.customers.find((c) => c.id === r.customerId)?.name ?? 'Kunde' };
  return { icon: Globe, text: 'Service-Organisation (alle)' };
}

export function MonitoringPage() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ['rules'], queryFn: api.rules });
  const channels = useQuery({ queryKey: ['channels'], queryFn: api.channels });
  const tree = useQuery({ queryKey: ['tree'], queryFn: api.tree });
  const [ruleDialog, setRuleDialog] = useState<MonitorRule | 'new' | null>(null);
  const [channelDialog, setChannelDialog] = useState<NotificationChannel | 'new' | null>(null);
  const [testResult, setTestResult] = useState<{ id: string; ok: boolean; msg: string } | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['rules'] });
    qc.invalidateQueries({ queryKey: ['channels'] });
    qc.invalidateQueries({ queryKey: ['device-monitoring'] });
  };
  const toggleRule = useMutation({
    mutationFn: (r: MonitorRule) => api.updateRule(r.id, { ...r, enabled: !r.enabled }),
    onSuccess: invalidate,
  });
  const deleteRule = useMutation({ mutationFn: (id: string) => api.deleteRule(id), onSuccess: invalidate });
  const deleteChannel = useMutation({ mutationFn: (id: string) => api.deleteChannel(id), onSuccess: invalidate });
  const testChannel = useMutation({
    mutationFn: (id: string) => api.testChannel(id),
    onSuccess: (_d, id) => setTestResult({ id, ok: true, msg: 'Testnachricht gesendet' }),
    onError: (err, id) => setTestResult({ id, ok: false, msg: (err as Error).message }),
  });

  return (
    <div>
      <PageHeader
        title="Monitoring"
        subtitle="Überwachungsregeln mit Schwellwerten und Benachrichtigungskanäle. Regeln gelten für die ganze Service-Organisation, einen Kunden oder einen Standort."
      />
      <div className="space-y-5 p-6">
        <ErrorBox error={toggleRule.error ?? deleteRule.error ?? deleteChannel.error} />

        <div className="panel">
          <div className="panel-header">
            <span>Überwachungsregeln</span>
            <button className="btn btn-sm btn-primary" onClick={() => setRuleDialog('new')}>
              <Plus className="size-3" /> Regel anlegen
            </button>
          </div>
          {rules.isLoading ? (
            <div className="p-4">
              <Spinner />
            </div>
          ) : (
            <table className="grid-table">
              <thead>
                <tr>
                  <th className="w-16">Aktiv</th>
                  <th>Name</th>
                  <th>Prüfung</th>
                  <th>Gilt für</th>
                  <th className="w-24">Warnung</th>
                  <th className="w-24">Fehler</th>
                  <th className="w-24">Zeitfenster</th>
                  <th className="w-20">Melden</th>
                  <th className="w-24 text-right">Aktionen</th>
                </tr>
              </thead>
              <tbody>
                {[...(rules.data?.rules ?? [])].sort((a, b) => CHECK_ORDER.indexOf(a.checkType) - CHECK_ORDER.indexOf(b.checkType) || a.name.localeCompare(b.name, 'de')).map((r) => {
                  const sc = scopeLabel(r, tree.data);
                  const u = CHECKS[r.checkType].unit;
                  return (
                    <tr key={r.id} className={clsx(!r.enabled && 'text-slate-400')}>
                      <td>
                        <Switch checked={r.enabled} onChange={() => toggleRule.mutate(r)} label={`Regel ${r.name} ${r.enabled ? 'deaktivieren' : 'aktivieren'}`} />
                      </td>
                      <td className="font-semibold">{r.name}</td>
                      <td>{CHECKS[r.checkType].label}</td>
                      <td>
                        <span className="inline-flex items-center gap-1.5">
                          <sc.icon className="size-3.5 text-slate-400" />
                          {sc.text}
                        </span>
                      </td>
                      <td className="tabular-nums">
                        {r.warnThreshold != null ? (
                          <span className="inline-flex items-center gap-1">
                            <StateIcon state="warning" className="size-3.5" /> ≥ {r.warnThreshold} {u}
                          </span>
                        ) : (
                          '–'
                        )}
                      </td>
                      <td className="tabular-nums">
                        {r.failThreshold != null ? (
                          <span className="inline-flex items-center gap-1">
                            <StateIcon state="failed" className="size-3.5" /> ≥ {r.failThreshold} {u}
                          </span>
                        ) : (
                          '–'
                        )}
                      </td>
                      <td className="tabular-nums">{r.checkType === 'cpu' || r.checkType === 'memory' ? `${r.durationMinutes} min` : '–'}</td>
                      <td>{r.notify ? <Bell className="size-3.5 text-slate-500" aria-label="Benachrichtigung an" /> : <span className="text-slate-400">aus</span>}</td>
                      <td className="text-right whitespace-nowrap">
                        <button className="btn btn-sm" onClick={() => setRuleDialog(r)} title="Bearbeiten">
                          <Pencil className="size-3" />
                        </button>{' '}
                        <button className="btn btn-sm" title="Löschen" onClick={() => confirm(`Regel „${r.name}“ löschen? Offene Alarme dieser Regel werden geschlossen.`) && deleteRule.mutate(r.id)}>
                          <Trash2 className="size-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="panel">
          <div className="panel-header">
            <span>Benachrichtigungskanäle</span>
            <button className="btn btn-sm btn-primary" onClick={() => setChannelDialog('new')}>
              <Plus className="size-3" /> Kanal anlegen
            </button>
          </div>
          {channels.data && !channels.data.emailConfigured && (
            <div className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-500">
              E-Mail-Versand ist nicht eingerichtet. Trage dafür SMTP_HOST, SMTP_USER, SMTP_PASS und SMTP_FROM in die .env ein und starte das Backend neu.
            </div>
          )}
          {channels.data?.channels.length === 0 ? (
            <div className="p-4 text-slate-500">
              Noch kein Kanal. Alarme erscheinen trotzdem unter „Aktive Probleme“ – Kanäle schicken sie zusätzlich per Webhook (Teams, Slack, Discord …) oder E-Mail.
            </div>
          ) : (
            <table className="grid-table">
              <thead>
                <tr>
                  <th className="w-16">Aktiv</th>
                  <th>Name</th>
                  <th>Ziel</th>
                  <th className="w-36">Ab Schweregrad</th>
                  <th className="w-28">„Behoben“</th>
                  <th className="w-64 text-right">Aktionen</th>
                </tr>
              </thead>
              <tbody>
                {channels.data?.channels.map((c) => (
                  <tr key={c.id} className={clsx(!c.enabled && 'text-slate-400')}>
                    <td>{c.enabled ? 'ja' : 'nein'}</td>
                    <td className="font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        {c.type === 'webhook' ? <Webhook className="size-3.5 text-slate-400" /> : <Mail className="size-3.5 text-slate-400" />}
                        {c.name}
                      </span>
                    </td>
                    <td className="max-w-80 truncate font-mono text-xs" title={c.target}>
                      {c.target}
                    </td>
                    <td>
                      <span className="inline-flex items-center gap-1">
                        <StateIcon state={c.minSeverity} className="size-3.5" /> {c.minSeverity === 'failed' ? 'nur Fehler' : 'Warnung + Fehler'}
                      </span>
                    </td>
                    <td>{c.notifyResolved ? 'melden' : '–'}</td>
                    <td className="text-right whitespace-nowrap">
                      {testResult?.id === c.id && <span className={clsx('mr-2 text-xs', testResult.ok ? 'text-ok' : 'text-fail')}>{testResult.msg}</span>}
                      <button className="btn btn-sm" disabled={testChannel.isPending} onClick={() => testChannel.mutate(c.id)}>
                        <Send className="size-3" /> Test
                      </button>{' '}
                      <button className="btn btn-sm" onClick={() => setChannelDialog(c)} title="Bearbeiten">
                        <Pencil className="size-3" />
                      </button>{' '}
                      <button className="btn btn-sm" title="Löschen" onClick={() => confirm(`Kanal „${c.name}“ löschen?`) && deleteChannel.mutate(c.id)}>
                        <Trash2 className="size-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {ruleDialog && <RuleDialog rule={ruleDialog === 'new' ? null : ruleDialog} tree={tree.data} onClose={() => setRuleDialog(null)} onSaved={invalidate} />}
      {channelDialog && (
        <ChannelDialog channel={channelDialog === 'new' ? null : channelDialog} emailConfigured={!!channels.data?.emailConfigured} onClose={() => setChannelDialog(null)} onSaved={invalidate} />
      )}
    </div>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={clsx('relative inline-flex h-4.5 w-8 items-center rounded-full transition', checked ? 'bg-brand-600' : 'bg-slate-300')}
    >
      <span className={clsx('inline-block size-3.5 rounded-full bg-white shadow transition', checked ? 'translate-x-4' : 'translate-x-0.5')} />
    </button>
  );
}

const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

function RuleDialog({ rule, tree, onClose, onSaved }: { rule: MonitorRule | null; tree: Tree | undefined; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<MonitorRuleInput>(
    rule ?? { name: '', checkType: 'cpu', enabled: true, customerId: null, siteId: null, warnThreshold: 85, failThreshold: 95, durationMinutes: 10, notify: true },
  );
  const [warn, setWarn] = useState(form.warnThreshold?.toString() ?? '');
  const [fail, setFail] = useState(form.failThreshold?.toString() ?? '');
  const scopeValue = form.siteId ? `site:${form.siteId}` : form.customerId ? `customer:${form.customerId}` : 'so';

  const save = useMutation({
    mutationFn: () => {
      const data = { ...form, warnThreshold: numOrNull(warn), failThreshold: numOrNull(fail) };
      return rule ? api.updateRule(rule.id, data) : api.createRule(data);
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  const meta = CHECKS[form.checkType];
  const set = <K extends keyof MonitorRuleInput>(k: K, v: MonitorRuleInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Modal
      title={rule ? 'Regel bearbeiten' : 'Neue Überwachungsregel'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn btn-primary" disabled={!form.name.trim() || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner className="text-white" />} Speichern
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <ErrorBox error={save.error} />
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="label">Name</label>
            <input className="input" autoFocus value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="z. B. CPU Server streng" />
          </div>
          <div>
            <label className="label">Prüfung</label>
            <select
              className="input"
              value={form.checkType}
              onChange={(e) => {
                const t = e.target.value as CheckType;
                set('checkType', t);
                if (t === 'offline') {
                  setWarn('5');
                  setFail('15');
                }
              }}
            >
              {Object.entries(CHECKS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Gilt für</label>
            <select
              className="input"
              value={scopeValue}
              onChange={(e) => {
                const [kind, id] = e.target.value.split(':');
                if (kind === 'site') {
                  const c = tree?.customers.find((x) => x.sites.some((s) => s.id === id));
                  setForm((f) => ({ ...f, siteId: id!, customerId: c?.id ?? null }));
                } else if (kind === 'customer') setForm((f) => ({ ...f, customerId: id!, siteId: null }));
                else setForm((f) => ({ ...f, customerId: null, siteId: null }));
              }}
            >
              <option value="so">Service-Organisation (alle Geräte)</option>
              {tree?.customers.map((c) => (
                <optgroup key={c.id} label={c.name}>
                  <option value={`customer:${c.id}`}>{c.name} – alle Standorte</option>
                  {c.sites.map((s) => (
                    <option key={s.id} value={`site:${s.id}`}>
                      {c.name} / {s.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Warnung ab ({meta.unit})</label>
            <input className="input" type="number" min={0} value={warn} onChange={(e) => setWarn(e.target.value)} placeholder="leer = keine" />
          </div>
          <div>
            <label className="label">Fehler ab ({meta.unit})</label>
            <input className="input" type="number" min={0} value={fail} onChange={(e) => setFail(e.target.value)} placeholder="leer = keiner" />
          </div>
          {(form.checkType === 'cpu' || form.checkType === 'memory') && (
            <div>
              <label className="label">Zeitfenster (min)</label>
              <input className="input" type="number" min={0} max={1440} value={form.durationMinutes} onChange={(e) => set('durationMinutes', Number(e.target.value))} />
            </div>
          )}
        </div>
        <p className="text-xs text-slate-500">{meta.hint}. Alarme entstehen, wenn der Wert die Schwelle erreicht; sie schließen sich automatisch, sobald er wieder darunter liegt.</p>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.notify} onChange={(e) => set('notify', e.target.checked)} /> Benachrichtigungskanäle informieren
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Regel aktiv
        </label>
      </div>
    </Modal>
  );
}

function ChannelDialog({
  channel,
  emailConfigured,
  onClose,
  onSaved,
}: {
  channel: NotificationChannel | null;
  emailConfigured: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<NotificationChannelInput>(
    channel ?? { name: '', type: 'webhook', target: '', minSeverity: 'failed', notifyResolved: true, enabled: true },
  );
  const set = <K extends keyof NotificationChannelInput>(k: K, v: NotificationChannelInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: () => (channel ? api.updateChannel(channel.id, form) : api.createChannel(form)),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  return (
    <Modal
      title={channel ? 'Kanal bearbeiten' : 'Neuer Benachrichtigungskanal'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn btn-primary" disabled={!form.name.trim() || !form.target.trim() || save.isPending} onClick={() => save.mutate()}>
            Speichern
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <ErrorBox error={save.error} />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Name</label>
            <input className="input" autoFocus value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="z. B. Teams Technik" />
          </div>
          <div>
            <label className="label">Art</label>
            <select className="input" value={form.type} onChange={(e) => set('type', e.target.value as 'webhook' | 'email')}>
              <option value="webhook">Webhook</option>
              <option value="email">E-Mail{emailConfigured ? '' : ' (SMTP nicht eingerichtet)'}</option>
            </select>
          </div>
          <div className="col-span-2">
            <label className="label">{form.type === 'webhook' ? 'Webhook-URL' : 'Empfänger (mehrere mit Komma trennen)'}</label>
            <input
              className="input font-mono text-xs"
              value={form.target}
              onChange={(e) => set('target', e.target.value)}
              placeholder={form.type === 'webhook' ? 'https://…' : 'technik@firma.de'}
            />
          </div>
          <div>
            <label className="label">Senden ab</label>
            <select className="input" value={form.minSeverity} onChange={(e) => set('minSeverity', e.target.value as 'warning' | 'failed')}>
              <option value="failed">Fehler</option>
              <option value="warning">Warnung</option>
            </select>
          </div>
        </div>
        {form.type === 'webhook' && (
          <p className="text-xs text-slate-500">
            Gesendet wird JSON mit <code>text</code> (Slack, Teams-Workflows, Mattermost), <code>content</code> (Discord) und den Alarmdaten unter <code>event</code>.
          </p>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.notifyResolved} onChange={(e) => set('notifyResolved', e.target.checked)} /> Auch melden, wenn ein Alarm behoben ist
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Kanal aktiv
        </label>
      </div>
    </Modal>
  );
}
