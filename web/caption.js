/* Infos aus Instagram-Captions herauslesen – feste Muster, keine KI.
   Erkennt nummerierte Übungslisten, Zeiten, Runden, Wiederholungen, Pausen und Hashtags. */
(function(root){
  const KC = '\\uFE0F?\\u20E3';                                  // Keycap-Ziffern wie 1️⃣
  const NUMBERED = new RegExp('^\\s*(?:\\d{1,2}' + KC + '|\\d{1,2}[.)])\\s*(.*)$', 'u');
  const BULLET = new RegExp('^\\s*(?:[•▪▫◦‣\\-–·]|\\u{1F539}|\\u{1F538}|\\u{1F449}|\\u2705|\\u27A1\\uFE0F?)\\s*(.+)$', 'u');
  const KEYCAP = new RegExp('\\d{1,2}' + KC, 'gu');
  // Zeilen, die eher Erklärungen als Übungsnamen sind
  const NOT_EXERCISE = /^(\d+\s+(exercises?|übungen|moves?|movements?)\b|(improves?|helps?|strengthens?|enhances?|supports?|reduces?|builds?|perform|do|keep|repeat|rest|complete|monitor|stretch the|save|share|try|follow|comment|link|send|programs?)\b)/i;

  function cleanName(s){
    s = s.replace(/[\p{Extended_Pictographic}️‍⃣]/gu, '').trim();
    s = s.split(/\s*(?::|\s[–—-]\s|\(|\|)\s*/)[0].trim();           // Beschreibung nach «:» oder « – » weg
    s = s.replace(/\s*\b\d+\s*(?:x|×)\s*\d+.*$/i, '').trim();         // «3x12» am Ende weg
    s = s.replace(/^\d+\s*(?:sec|secs|seconds|sek|s|reps?|wdh)\b.*$/i, '').trim();   // nur Mengenangabe
    s = s.replace(/\s*\b\d+\s*(?:sec|secs|seconds|sek|s|reps?|wdh)\b.*$/i, '').trim();
    return s.length > 2 && s.length <= 60 ? s : '';
  }
  const okName = n => n && !NOT_EXERCISE.test(n) && n.split(/\s+/).length <= 6;

  function parse(caption){
    const out = {exercises:[], rounds:null, secs:null, rest:null, reps:null, each:false, hashtags:[]};
    if(!caption) return out;
    const text = caption.replace(/\r/g, '');
    out.hashtags = [...new Set([...text.matchAll(/#([\p{L}\d_]{3,})/gu)].map(m => m[1].toLowerCase()))];
    const body = text.replace(/#[\p{L}\d_]+/gu, ' ');
    const lines = body.split('\n');
    // Übungslisten: nummerierte Listen haben Vorrang vor Aufzählungszeichen
    const pick = re => { const found = []; let hit = false;
      for(const line of lines){ const m = line.match(re); if(!m) continue; hit = true;
        if(/:\s*$/.test(m[1])) continue;                                    // Zwischentitel wie «Key Benefits:»
        const name = cleanName(m[1]); if(okName(name)) found.push(name); }
      return {hit, found}; };
    const num = pick(NUMBERED);
    out.exercises = num.hit ? num.found : pick(BULLET).found;
    // mehrere Keycap-Nummern in einer Zeile («1️⃣ A 2️⃣ B»)
    if(out.exercises.length < 2){
      const parts = body.split(KEYCAP).slice(1).map(cleanName).filter(okName);
      if(parts.length >= 2) out.exercises = parts;
    }
    out.exercises = [...new Set(out.exercises)].slice(0, 15);
    const lc = body.toLowerCase();
    const S = '(?:sec|secs|seconds|sek|sekunden|s)\\b';
    let m;
    if((m = lc.match(/(\d{1,2})\s*(?:rounds?|runden|durchg[äa]nge|sets?|sätze|saetze)\b/))) out.rounds = +m[1];
    else if((m = lc.match(/(?:repeat|wiederhole?n?)\s*(\d{1,2})\s*(?:x|mal|times)?\b/))) out.rounds = +m[1];
    if((m = lc.match(new RegExp('(\\d{1,3})\\s*' + S + '\\s*(?:of\\s+)?(?:rest|pause|break|off)')))) out.rest = +m[1];
    else if((m = lc.match(new RegExp('(?:rest|pause|break)\\s*:?\\s*(\\d{1,3})\\s*' + S)))) out.rest = +m[1];
    const work = [...lc.matchAll(new RegExp('(\\d{1,3})\\s*' + S + '(?!\\s*(?:of\\s+)?(?:rest|pause|break|off))', 'g'))].map(x => +x[1]);
    if(work.length) out.secs = work[0];
    else if((m = lc.match(/(\d{1,2})\s*(?:min|mins|minutes|minuten)\b\s*(?:each|pro|per|je)/))) out.secs = +m[1] * 60;
    out.each = /\b(each|pro übung|per exercise|je übung|jeweils)\b/.test(lc);
    if((m = lc.match(/(\d{1,3})\s*(?:reps?|wdh|wiederholungen)\b/))) out.reps = +m[1];
    else if((m = lc.match(/\b\d{1,2}\s*(?:x|×)\s*(\d{1,3})\b/))) out.reps = +m[1];
    return out;
  }

  const useful = p => !!(p.exercises.length || p.rounds || p.secs || p.reps || p.rest);

  /* Kurzer Notiztext aus dem Ergebnis */
  function noteText(p){
    const bits = [];
    if(p.rounds) bits.push(`${p.rounds} Runden`);
    if(p.secs) bits.push(`${p.secs >= 60 && p.secs % 60 === 0 ? p.secs / 60 + ' min' : p.secs + ' s'}${p.each ? ' pro Übung' : ''}`);
    if(p.reps) bits.push(`${p.reps} Wdh.`);
    if(p.rest) bits.push(`${p.rest} s Pause`);
    const lines = [];
    if(bits.length) lines.push(bits.join(' · '));
    if(p.exercises.length) lines.push(p.exercises.map((e, i) => `${i + 1}. ${e}`).join('\n'));
    return lines.join('\n');
  }

  /* Vorgaben für ein Training */
  function preset(p){
    const sets = Math.min(p.rounds || 3, 10);
    if(p.secs) return {sets, mode:'zeit', val:Math.min(p.secs, 600), rest:p.rest ?? 30};
    return {sets, mode:'wdh', val:p.reps || 10, rest:p.rest ?? 60};
  }

  /* Hashtags, die zu bestehenden Tags passen */
  function tagHints(p, tags){
    return tags.filter(t => { const l = t.toLowerCase().replace(/\s+/g, '');
      return p.hashtags.some(h => h === l || (l.length >= 4 && h.includes(l))); });
  }

  const api = {parse, noteText, preset, tagHints, useful};
  if(typeof module !== 'undefined') module.exports = api; else root.Caption = api;
})(this);
