// These five stores share a civil date, even when the server or display runs abroad.
const storeClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function formatStoreTime(date = new Date()): string {
  return storeClock.format(date);
}

export function storeBusinessDay(): string {
  return formatStoreTime().slice(0, 10);
}

// Older snapshots can contain only a local display timestamp.
export function orderStoreTime(createdAt: string, createdAtIso?: string): string {
  const instant = createdAtIso || createdAt;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(instant)) {
    const time = Date.parse(instant);
    if (Number.isFinite(time)) return formatStoreTime(new Date(time));
  }
  return createdAt;
}
