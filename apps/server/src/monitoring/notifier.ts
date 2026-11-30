import nodemailer, { type Transporter } from 'nodemailer';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { env } from '../env.js';

export type AlertEventKind = 'new' | 'escalated' | 'resolved' | 'test';

export interface AlertNotification {
  kind: AlertEventKind;
  severity: 'warning' | 'failed';
  deviceName: string;
  deviceId: string; // Kurz-ID für Links in die Oberfläche
  customerName: string | null;
  siteName: string | null;
  ruleName: string;
  message: string;
  startedAt: Date;
}

type Channel = typeof schema.notificationChannels.$inferSelect;
type Log = (level: 'info' | 'warn' | 'error', msg: string) => void;

const SEVERITY_LABEL = { warning: 'Warnung', failed: 'Fehler' } as const;
const KIND_LABEL: Record<AlertEventKind, string> = {
  new: 'Neuer Alarm',
  escalated: 'Alarm verschärft',
  resolved: 'Behoben',
  test: 'Testnachricht',
};

/** Verschickt Alarm-Benachrichtigungen über die konfigurierten Kanäle (Webhook, E-Mail). */
export class Notifier {
  private channels: Channel[] = [];
  private mailer: Transporter | null = null;

  constructor(private log: Log) {
    if (env.SMTP_HOST) {
      this.mailer = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      });
    }
  }

  get emailConfigured() {
    return this.mailer !== null;
  }

  async reload() {
    this.channels = await db.select().from(schema.notificationChannels).where(eq(schema.notificationChannels.enabled, true));
  }

  /** An alle passenden Kanäle senden. Fehler werden protokolliert, aber nicht weitergereicht. */
  async notify(n: AlertNotification) {
    const targets = this.channels.filter((c) => {
      if (n.kind === 'resolved') return c.notifyResolved;
      return c.minSeverity === 'warning' || n.severity === 'failed';
    });
    await Promise.all(
      targets.map((c) =>
        this.sendTo(c, n).catch((err) => this.log('warn', `Benachrichtigung über "${c.name}" fehlgeschlagen: ${err.message}`)),
      ),
    );
  }

  /** Testnachricht an einen einzelnen Kanal – wirft bei Fehlern, damit die Oberfläche sie anzeigen kann. */
  async test(channel: Channel) {
    await this.sendTo(channel, {
      kind: 'test',
      severity: 'warning',
      deviceName: 'Testgerät',
      deviceId: '',
      customerName: 'Beispielkunde',
      siteName: 'Hauptsitz',
      ruleName: 'Testregel',
      message: 'Dies ist eine Testnachricht der RMM Console.',
      startedAt: new Date(),
    });
  }

  private async sendTo(c: Channel, n: AlertNotification) {
    const where = [n.customerName, n.siteName].filter(Boolean).join(' / ') || 'nicht zugeordnet';
    const link = n.deviceId ? `${env.WEB_ORIGIN.replace(/\/$/, '')}/devices/${encodeURIComponent(n.deviceId)}/monitoring` : env.WEB_ORIGIN;
    const title = `[${n.kind === 'resolved' ? 'OK' : SEVERITY_LABEL[n.severity]}] ${n.deviceName}: ${n.ruleName}`;
    const lines = [
      `${KIND_LABEL[n.kind]} – ${n.message}`,
      `Gerät: ${n.deviceName} (${where})`,
      `Seit: ${n.startedAt.toLocaleString('de-DE')}`,
      link,
    ];

    if (c.type === 'webhook') {
      // "text" verstehen Slack, Mattermost, Rocket.Chat und Teams-Workflows; "content" Discord.
      const res = await fetch(c.target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: `*${title}*\n${lines.join('\n')}`,
          content: `**${title}**\n${lines.join('\n')}`,
          event: { ...n, startedAt: n.startedAt.toISOString(), link },
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return;
    }

    if (!this.mailer) throw new Error('Kein SMTP-Server konfiguriert (SMTP_HOST in .env)');
    await this.mailer.sendMail({
      from: env.SMTP_FROM,
      to: c.target,
      subject: title,
      text: lines.join('\n'),
    });
  }
}
