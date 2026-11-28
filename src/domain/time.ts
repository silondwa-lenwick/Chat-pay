const lusaka = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lusaka',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatLusaka(ms: number): string {
  return `${lusaka.format(new Date(ms))} CAT`;
}
