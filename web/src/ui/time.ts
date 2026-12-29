// The only place that formats a time. The time and the zone come from outside, so the same input gives the same text on every machine.
const FORMATS = new Map<string, Intl.DateTimeFormat>();

/** `time` in milliseconds and `zone` such as `Asia/Seoul`, which `main` reads once. */
export function clockText(time: number, zone: string): string {
  let format = FORMATS.get(zone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('ko-KR', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    FORMATS.set(zone, format);
  }
  return format.format(time);
}
