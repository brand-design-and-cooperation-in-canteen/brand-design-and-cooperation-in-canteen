const businessDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function formatOrderCode(placedAt: Date, commitRevision: number): string {
  const date = businessDate.format(placedAt).slice(2).replaceAll('-', '');
  // The persisted revision is shared by all stores and survives history trimming.
  return `HSL-${date}-R${commitRevision}`;
}
