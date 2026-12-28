// Keep dates for display only. Import order is not reading order.
export function chapterNo(ch) {
  const title=String(ch?.title || '');
  const m = title.match(/(?:ตอน(?:ที่)?|\bchapter|\bch\.?|第)\s*(\d+(?:\.\d+)?)/i) ||
    title.match(/^\s*(\d+(?:\.\d+)?)(?:\s|$)/);
  return m ? Number(m[1]) : null;
}
export const stamp = ch => ch && ({id: ch.id, title: ch.title, sourceUrl: ch.sourceUrl, createdAt: ch.createdAt});
export function prior(ch, current) {
  if (!ch || !current || ch.id === current.id) return false;
  const a = chapterNo(ch), b = chapterNo(current);
  if (a != null && b != null) return a < b;
  if (current.prevChapterUrl && ch.sourceUrl === current.prevChapterUrl) return true;
  // Legacy API clients with no title supply only a timestamp.
  return !current.title && ch.createdAt < current.createdAt;
}
export const compareChapters = (a,b) => (chapterNo(a) ?? -1) - (chapterNo(b) ?? -1) || a.createdAt-b.createdAt;
export function visibleAt(item, current) {
  return !item?.since || !current || item.since.id === current.id || prior(item.since,current);
}
export function scopedSeries(series, chapter) {
  if (!chapter) return series;
  const list = key => (series[key] || []).filter(row => visibleAt(row,chapter));
  return {...series, corrections:list('corrections').filter(e => e.since || !chapter.title)
      .sort((a,b)=>(chapterNo(b.since) ?? -1)-(chapterNo(a.since) ?? -1)),
    speakerVoices:list('speakerVoices'), portraits:list('portraits'),
    autoNotes:series.notesFrom ? (prior(series.notesFrom,chapter) ? series.autoNotes : '') :
      (!chapter.title ? series.autoNotes : '')};
}
export function voiceHistory(rows, current) {
  const pairs = new Map();
  for (const row of rows) {
    if (!['voice','voiceSample'].includes(row.kind) || !visibleAt(row,current)) continue;
    if (current?.title && row.kind === 'voiceSample' && !row.since) continue;
    const key = JSON.stringify([row.speaker,row.listener]);
    const prev = pairs.get(key);
    if (prev && prev.kind !== row.kind && prev.kind === 'voice') continue;
    if (prev && prev.kind === row.kind && (prev.since && !row.since ||
        prev.since && row.since && prior(row.since,prev.since))) continue;
    pairs.set(key,row);
  }
  return [...pairs.values()];
}
