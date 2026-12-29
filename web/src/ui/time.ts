// The only place that formats a time. The time and the zone come from outside, so the same input gives the same text on every machine.
const FORMATS = new Map<string, Intl.DateTimeFormat>();

/** `sent` as the server writes a time, such as `2026-01-20T08:00:00.000Z`, and `zone` such as `Asia/Seoul`, which `main` reads once. */
export function clockText(sent: string, zone: string): string {
  let format = FORMATS.get(zone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('ko-KR', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    FORMATS.set(zone, format);
  }
  return format.format(new Date(sent));
}
