// e.g. "12:18", in the tablet's own time zone.
export function formatClock(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('en-SG', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
