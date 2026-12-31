// Compare OCR spellings without changing the source kept by the editor.
// Fold acute accents, but keep ñ distinct from n.
function words(text) {
  return text.normalize('NFKD').replace(/\u0301/gu,'').normalize('NFC')
    .toLowerCase().replace(/\s+/gu,' ').trim();
}
const conversational=new Set(['natural','daily','school','shojo','comedy','drama','seinen','adult_18','bl','gl','office','shonen']);
const quoted=/["“”「」『』«»]/u;
const commitments=new Map([['reunion','ประชุม'],['cita','นัด'],['clase','เรียน'],['entrevista','นัดสัมภาษณ์']]);

// "De camino" specifies no destination. "Al salir temprano" says when the
// speaker left, not the time of day. Only reorder fully understood clauses.
function travelClauses(source) {
  const s=words(source).replace(/^¡|[.!…]+$/gu,'').replace(/ *, */gu,' ');
  const lead=s.match(/^tenia (?:una )?(reunion|cita|clase|entrevista) (?:asi que|por eso) /u);
  const rest=lead?s.slice(lead[0].length):s;
  const stop='แวะมาระหว่างทาง';
  const early='ออกมาเร็วหน่อย';
  let action;
  if (/^(?:(?:asi que )?pase(?: por aqui)? de camino al salir temprano|(?:al salir|como sali|sali) temprano (?:(?:asi que|y|por eso) )?pase(?: por aqui)? de camino)$/u.test(rest))
    action=[early,'ก็เลย'+stop];
  else if (/^(?:asi que )?pase(?: por aqui)? de camino$/u.test(rest))
    action=[(lead || rest.startsWith('asi que ')?'เลย':'')+stop];
  else if (/^sali temprano$/u.test(rest))
    action=[(lead?'เลย':'')+early];
  else return;
  return [...(lead?['พอดีมี'+commitments.get(lead[1])+'น่ะ']:[]),...action];
}

function keepEnding(text,thai) {
  const ending=thai.match(/(ครับ|ค่ะ)?([!！…]*)$/u);
  return text+(ending[1]||'')+ending[2];
}

export function spanishTravel(source,thai,tone) {
  if (!conversational.has(tone) || quoted.test(source+thai) || !/[ก-๙]/u.test(thai)) return thai;
  const parts=travelClauses(source);
  if (!parts || !/กลับบ้าน|แต่เช้า|เช้าตรู่|ตอนเช้า|ระหว่างทาง|ประชุม|มีนัด|แวะ|ผ่านไป|ออกมาเร็ว|ออกไปเร็ว/u.test(thai)) return thai;
  return keepEnding(parts.join(' '),thai);
}

// Thai often echoes the verb of a polar question. A cached “Sí” must
// remain neutral until its position in the conversation is known.
const answers=[
  [/^(?:lo )?sabes$/u,'รู้','ไม่รู้'],
  [/^(?:me |lo )?entiendes$/u,'เข้าใจ','ไม่เข้าใจ'],
  [/^te gusta$/u,'ชอบ','ไม่ชอบ'],
  [/^(?:te )?vas$/u,'ไป','ไม่ไป'],
  [/^vienes conmigo$/u,'ไปด้วย','ไม่ไป'],
  [/^me oyes$/u,'ได้ยิน','ไม่ได้ยิน'],
  [/^estas bien$/u,'ไม่เป็นไร','ไม่ค่อยดี'],
  [/^ya (?:comiste|has comido)$/u,'กินแล้ว','ยังไม่ได้กิน'],
  [/^ya (?:llegaste|has llegado)$/u,'ถึงแล้ว','ยังไม่ถึง'],
  [/^ya (?:terminaste|has terminado)$/u,'เสร็จแล้ว','ยังไม่เสร็จ']
];

function reply(previous,current) {
  const q=words(previous.original).match(/^¿?([^?¿!]+)\?$/u);
  const a=words(current.original).match(/^[¡]?(si|no)[.!…]*$/u);
  if (!q || !a || previous.speaker && (previous.speaker===current.speaker ||
      current.listener && current.listener!==previous.speaker) ||
      previous.listener && (current.speaker && previous.listener!==current.speaker || previous.listener===current.listener)) return;
  const row=answers.find(([pattern])=>pattern.test(q[1].trim()));
  if (!row) return;
  const yes=a[1]==='si';
  const candidate=yes?/^(?:ใช่|ใช่แล้ว|แน่นอน|อืม|ได้|โอเค|ครับ|ค่ะ)(?:ครับ|ค่ะ)?[!！.…]*$/u:
    /^(?:ไม่|ไม่ใช่|เปล่า)(?:ครับ|ค่ะ)?[!！.…]*$/u;
  if (candidate.test(current.thai)) return keepEnding(row[yes?1:2],current.thai);
}

function speech(b) {
  return b?.original && b.thai && !b.hidden && !b.peekOnly && !b.manual && !(b.manual==null && b.previousThai)
    && ['speech','auto',undefined].includes(b.role) && !['thought','sign','sfx','narration'].includes(b.kind)
    && (b.confidence==null || b.confidence>=.72) && !quoted.test(b.original+b.thai);
}

// Only freshly translated lines may change. Retain chronological order and
// use missing/hidden lines as barriers instead of skipping over them.
export function polishSpanishScene(lines,tone,canEdit,previous) {
  if (!conversational.has(tone)) return;
  for (let i=0;i<lines.length;i++) {
    const b=lines[i], before=i?lines[i-1]:previous;
    if (!speech(b) || !canEdit(b) || !speech(before)) continue;
    if (i && (before.panelPath!==b.panelPath || JSON.stringify(before.panel)!==JSON.stringify(b.panel))) continue;
    const answer=reply(before,b);
    if (answer) { b.thai=answer; continue; }
    if (!i || !canEdit(before) || before.speaker!==b.speaker || before.listener!==b.listener ||
        /[.!?]$/u.test(before.original.trim())) continue;
    const left=words(before.original).replace(/[, …]+$/u,'');
    const right=words(b.original).replace(/^… */u,'');
    if (!/^(?:asi que |por eso |al salir temprano)/u.test(right) && !/ (?:asi que|por eso)$/u.test(left)) continue;
    const parts=travelClauses(left+' '+right);
    if (!parts || parts.length<2) continue;
    if (right.startsWith('al salir')) {
      // Keep the departure in the second balloon even though a single
      // Thai sentence would put it first.
      const stop=travelClauses(left);
      if (!stop) continue;
      before.thai=stop.join(' ');
      b.thai=keepEnding('เพราะ'+parts.at(-2),b.thai);
    } else {
      before.thai=parts[0];
      b.thai=keepEnding(parts.slice(1).join(' '),b.thai);
    }
  }
}
