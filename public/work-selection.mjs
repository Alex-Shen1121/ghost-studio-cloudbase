export function compareWorks(a, b) {
  return b.timestamp - a.timestamp || (a.batchIndex ?? 0) - (b.batchIndex ?? 0) || a.id.localeCompare(b.id);
}

export function workSelection(works, selectedId) {
  const selected = works.find(work => work.id === selectedId);
  if (!selected) return { items: [], index: -1, grouped: false };
  const batch = selected.batchId ? works.filter(work => work.batchId === selected.batchId).sort((a, b) => (a.batchIndex ?? 0) - (b.batchIndex ?? 0)) : [];
  const grouped = batch.length > 1;
  const items = grouped ? batch : works;
  return { items, index: items.findIndex(work => work.id === selectedId), grouped };
}

export function stepWork(works, selectedId, direction) {
  const selection = workSelection(works, selectedId);
  if (selection.index < 0) return null;
  return selection.items[Math.max(0, Math.min(selection.items.length - 1, selection.index + direction))]?.id || null;
}
