// Keep dates for display only. Import order is not reading order.
export function chapterNo(ch) {
  const title=String(ch?.title || '').normalize('NFKC').replace(/[๐-๙]/g,d=>String(d.charCodeAt(0)-3664));
  const m = title.match(/(?:ตอน\s*(?:ที่)?|\bchapter|\bch\.?)\s*[:#-]?\s*(\d+(?:\.\d+)?)/i) ||
    title.match(/(?:第\s*)?(\d+(?:\.\d+)?)\s*(?:話|话|화|章)/u) ||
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
// Resolve each character separately. A later reset masks a previous setting
// without destroying it when the reader revisits an earlier chapter.
function newer(a,b,current) {
  if (!a) return false;
  if (!b) return true;
  if (a.id === b.id) return false;
  if (a.id === current?.id || b.id === current?.id) return a.id === current.id;
  return prior(b,a);
}

export function characterHistory(rows,chapter) {
  const byName=new Map();
  for (const row of rows || []) {
    if (!visibleAt(row,chapter)) continue;
    const earlier=byName.get(row.name);
    if (!earlier || newer(row.since,earlier.since,chapter)) byName.set(row.name,row);
  }
  return [...byName.values()].filter(row=>!row.reset);
}

export function setCharacter(rows,chapter,name,values) {
  const others=(rows || []).filter(r=>r.name!==name || r.since?.id!==chapter.id);
  return [{name,since:stamp(chapter),...(values || {reset:true})},...others];
}

export function scopedSeries(series, chapter) {
  if (!chapter) return series;
  const list = key => (series[key] || []).filter(row => visibleAt(row,chapter));
  return {...series, corrections:list('corrections').filter(e => e.since || !chapter.title)
      .sort((a,b)=>(chapterNo(b.since) ?? -1)-(chapterNo(a.since) ?? -1)),
    speakerVoices:characterHistory(series.speakerVoices,chapter), portraits:characterHistory(series.portraits,chapter),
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
    if (prev && prev.kind === row.kind && !newer(row.since,prev.since,current)) continue;
    pairs.set(key,row);
  }
  return [...pairs.values()].filter(row=>!row.reset);
}
