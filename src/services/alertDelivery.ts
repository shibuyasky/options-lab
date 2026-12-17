import {appPool} from '../db.ts';
import {createTenantLimiter} from '../rate-limit.ts';

export type AlertMessage = {title: string; lines: string[]};
export type Channel = 'email' | 'push' | 'webhook';
type Outcome = 'sent' | 'duplicate' | 'failed' | 'off';
type Request = {url: string; headers?: Record<string, string>; body: object};

const setting = (name: string) => process.env[name]?.trim() ?? '';
const escape = (text: string) => text.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const workspaceLink = () => setting('APP_ORIGIN').startsWith('https://') ? setting('APP_ORIGIN') + '/#paper' : null;

/** Each channel turns a message into one request, or null when it is not (validly) configured. */
const channels: Record<Channel, (message: AlertMessage) => Request | null> = {
  email({title, lines}) {
    const key = setting('RESEND_API_KEY'), to = setting('ALERT_EMAIL_TO'), link = workspaceLink();
    return key && /^[^\s@,]+@[^\s@,]+$/.test(to) ? {url: 'https://api.resend.com/emails', headers: {Authorization: 'Bearer ' + key},
      body: {from: 'Options Lab <onboarding@resend.dev>', to: [to], subject: title,
        html: lines.map(line => `<p>${escape(line)}</p>`).join('') + (link ? `<p><a href="${escape(link)}">Open Options Lab</a></p>` : '')}} : null;
  },
  push({title, lines}) {
    const topic = setting('ALERT_NTFY_TOPIC'), click = workspaceLink();
    return /^[\w-]{1,64}$/.test(topic) ? {url: 'https://ntfy.sh/', body: {topic, title, message: lines.join('\n'), ...(click ? {click} : {})}} : null;
  },
  webhook({title, lines}) {
    const url = URL.parse(setting('ALERT_WEBHOOK_URL')), text = [title, ...lines].join('\n');
    if (url?.protocol !== 'https:') return null;
    // Discord reads `content` (2,000 characters at most) and Slack reads `text`.
    return {url: url.href, body: /(^|\.)discord(app)?\.com$/.test(url.hostname)
      ? {content: text.slice(0, 2000), allowed_mentions: {parse: []}} : {text}};
  },
};
const names = Object.keys(channels) as Channel[];

/** Booleans only: no address, topic, URL or key leaves the server. */
export const deliveryStatus = () =>
  Object.fromEntries(names.map(name => [name, channels[name]({title: '', lines: []}) !== null])) as Record<Channel, boolean>;

/** Shared by every account, because all tests reach the same owner-configured destinations. */
export const testDeliveryLimit = createTenantLimiter({max: 3, windowMs: 10 * 60_000, scope: 'alert-test'});

type Once = {day: string; ticker: string};
// shortcut: without the database, dedupe lasts only as long as this server instance. Run npm run db:migrate for the durable log.
const claimed = new Set<string>();

async function dispatchLog(sql: string, values: string[]) {
  try {
    return (await appPool().query(sql, values)).rowCount ?? 0;
  } catch {
    console.warn(JSON.stringify({event: 'alert_dispatch_log_unavailable'}));
    return null;
  }
}
async function claim({day, ticker}: Once, channel: Channel) {
  const key = [day, ticker, channel].join(' ');
  if (claimed.has(key)) return false;
  for (const old of claimed) if (!old.startsWith(day)) claimed.delete(old);
  claimed.add(key); // Before the query, so a concurrent run on this instance cannot send the same alert.
  if (!setting('APP_DATABASE_URL')) return true;
  const inserted = await dispatchLog('INSERT INTO public.alert_dispatch_log(alert_day,ticker,channel) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [day, ticker, channel]);
  if (!inserted) claimed.delete(key);
  return inserted === null ? null : inserted > 0;
}
async function release({day, ticker}: Once, channel: Channel) {
  if (setting('APP_DATABASE_URL')) await dispatchLog('DELETE FROM public.alert_dispatch_log WHERE alert_day=$1 AND ticker=$2 AND channel=$3', [day, ticker, channel]);
  claimed.delete([day, ticker, channel].join(' '));
}

/** Sends on every configured channel. With `once`, each channel sends at most once per day and ticker; a failure can retry. */
export async function deliver(message: AlertMessage, once?: Once): Promise<Record<Channel, Outcome>> {
  const outcomes = await Promise.all(names.map(async (name): Promise<[Channel, Outcome]> => {
    const request = channels[name](message);
    if (!request) return [name, 'off'];
    if (once) {
      const reserved = await claim(once, name);
      if (!reserved) return [name, reserved === null ? 'failed' : 'duplicate'];
    }
    let status: number | null = null;
    try {
      const response = await fetch(request.url, {method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: {'Content-Type': 'application/json', ...request.headers}, body: JSON.stringify(request.body)});
      status = response.status;
      await response.body?.cancel();
      if (response.ok) return [name, 'sent'];
    } catch { /* The error can hold the webhook URL: log the channel only. */ }
    console.warn(JSON.stringify({event: 'alert_delivery_failed', channel: name, status}));
    if (once) await release(once, name);
    return [name, 'failed'];
  }));
  return Object.fromEntries(outcomes) as Record<Channel, Outcome>;
}
