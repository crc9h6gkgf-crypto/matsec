// MATSEC Command Centre – study planner logic (plain JS, no build step).
// Data: data.json (generated plan). State: per-viewer db documents, mirrored in localStorage.
{
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const LS = 'matsec-cc-v1';
const CATS = ['s','t','pp','mk','ct','td','wk','eod','cfg'];
let D = null, db = null, col = null, downloads = null, sample = null, viewDate = null, calSel = null, route = 'home', synced = false;
const S = {s:{},t:{},pp:{},mk:{},ct:{},td:{},wk:{},eod:{},cfg:{}};

// ---------- dates ----------
const pad = n => String(n).padStart(2,'0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parse = s => { const [y,m,d] = s.split('-').map(Number); return new Date(y, m-1, d); };
const today = () => window.__today || iso(new Date());
const nowMin = () => window.__nowMin ?? (new Date().getHours()*60 + new Date().getMinutes());
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate()+n); return iso(d); };
const diff = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
const fmt = (s, o = {weekday:'short', day:'numeric', month:'short'}) => parse(s).toLocaleDateString('en-GB', o);
const toMin = t => { const [h,m] = t.split(':').map(Number); return h*60+m; };
const toHM = m => `${pad(Math.floor(m/60))}:${pad(m%60)}`;
const monday = s => { const d = parse(s); const w = (d.getDay()+6)%7; d.setDate(d.getDate()-w); return iso(d); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,7);

// ---------- persistence ----------
function loadLocal(){ try { const j = JSON.parse(localStorage.getItem(LS) || '{}'); for (const c of CATS) if (j[c]) S[c] = j[c]; } catch(e){} }
function saveLocal(){ try { localStorage.setItem(LS, JSON.stringify(S)); } catch(e){} }
const pending = new Map(); let writing = new Set();
function save(cat, key, val){
  if (val == null) delete S[cat][key]; else S[cat][key] = val;
  saveLocal();
  if (col) { pending.set(cat+'_'+key, {cat, key, val}); flush(); }
}
async function flush(){
  for (const [id, w] of [...pending]) {
    if (writing.has(id)) continue;
    pending.delete(id); writing.add(id);
    try { const ref = col.doc(id.replace(/[^A-Za-z0-9_\-.~:@+]/g,'-')); if (w.val == null) await ref.delete(); else await ref.set({cat:w.cat, key:w.key, v:w.val, at:Date.now()}); }
    catch(e){ if (e?.code === 'quota_exceeded') toast('Storage is full – export a backup in Settings.'); }
    writing.delete(id);
    if (pending.has(id)) flush();
  }
}
async function connect(){
  if (!window.claude?.use) { setSaveInfo('Saved on this device. Use Settings → Download backup now and then.'); return; }
  try {
    downloads = await claude.use('downloads');
    sample = await claude.use('sample');
    const user = await claude.use('user'); const d = await claude.use('db');
    const id = user ? await user.id() : null;
    if (!d || !id) { setSaveInfo('Saved on this device only.'); render(); return; }
    db = d; col = db.collection('data/users/' + id);
    const timer = setTimeout(() => setSaveInfo('Can’t reach your saved data yet – showing this device’s copy.'), 10000);
    col.onSnapshot(snap => {
      if (!snap.metadata.fromCache) { clearTimeout(timer); synced = true; setSaveInfo('Synced across your devices.'); }
      const remote = {}; for (const c of CATS) remote[c] = {};
      for (const doc of snap.docs) { const x = doc.data(); if (x && remote[x.cat]) remote[x.cat][x.key] = x.v; }
      if (!snap.metadata.fromCache && snap.empty) {
        // first sync: upload anything recorded on this device before
        for (const c of CATS) for (const k in S[c]) pending.set(c+'_'+k, {cat:c, key:k, val:S[c][k]});
        flush(); return;
      }
      if (!snap.metadata.fromCache || !synced) { for (const c of CATS) S[c] = Object.assign({}, remote[c]); saveLocal(); render(); }
    }, () => { clearTimeout(timer); setSaveInfo('Saving on this device only (sync unavailable).'); col = null; });
  } catch(e) { setSaveInfo('Saved on this device only.'); }
}
function setSaveInfo(t){ const e = $('#saveinfo'); if (e) e.textContent = t; }

// ---------- model ----------
const SUB = () => D.subjects;
const sname = k => SUB()[k]?.name || (k === 'memo' ? 'Memorisation' : k === 'review' ? 'Review' : 'Personal');
const scol = k => SUB()[k]?.color || '#888';
const tier = k => SUB()[k]?.tier || 3;
const cfg = () => Object.assign({mocks: D.meta.mocks, exams:{}}, S.cfg.main || {});
function allTasks(){
  const out = [];
  for (const s of D.sessions) { const st = S.s[s.id] || {}; const mm = st.mins || s.mins, stt = st.start || s.start; out.push(Object.assign({}, s, {date: st.moved || s.date, origDate: s.date, mins: mm, start: stt, end: st.start ? toHM(toMin(stt)+mm) : (st.mins ? toHM(toMin(s.start)+mm) : s.end), st: st.st || '', note: st.note || '', steps: st.steps || [], custom:false})); }
  for (const id in S.ct) { const c = S.ct[id]; out.push(Object.assign({kind:'custom', tasks:[], memorise:[], objectives:[], criteria:'', open:''}, c, {id, custom:true, st: c.st || '', steps: c.steps || []})); }
  return out;
}
const statusOf = t => t.st === 'done' ? 'done' : t.st === 'skipped' ? 'skipped' : t.st === 'backlog' ? 'backlog' : (t.date < today() ? 'overdue' : 'pending');
const onDate = (all, d) => all.filter(t => t.date === d && t.st !== 'backlog').sort((a,b) => (a.start||'99').localeCompare(b.start||'99'));
const isWork = t => t.subject !== 'review';
function setTask(t, patch){
  if (t.custom) save('ct', t.id, Object.assign({}, S.ct[t.id], patch));
  else save('s', t.id, Object.assign({}, S.s[t.id], patch));
}
function markDone(t){
  setTask(t, {st:'done', at:Date.now()});
  if (t.tid && !(S.t[t.tid]?.rag)) save('t', t.tid, Object.assign({}, S.t[t.tid], {rag:'AMBER'}));
}
function dayStats(all, d){
  const ts = onDate(all, d).filter(isWork); const done = ts.filter(t => t.st === 'done');
  return {n: ts.length, done: done.length, pct: ts.length ? Math.round(done.length/ts.length*100) : null, mins: ts.reduce((a,t)=>a+t.mins,0)};
}
function subjectStats(all){
  const r = {};
  for (const k in SUB()) r[k] = {planned:0, plannedToDate:0, done:0, total:0, topics:0, green:0, amber:0, red:0};
  for (const t of all) { if (!r[t.subject] || t.st === 'backlog') continue; const x = r[t.subject]; x.total++; if (t.date < today() || (t.date === today())) x.plannedToDate++; if (t.st === 'done') x.done++; }
  for (const tp of D.topics) { const x = r[tp.subject]; x.topics++; const g = S.t[tp.id]?.rag || 'RED'; x[g.toLowerCase()]++; }
  for (const k in r) { const x = r[k]; x.coverage = x.topics ? Math.round((x.green + x.amber*0.5)/x.topics*100) : 0; x.ratio = x.plannedToDate ? x.done/x.plannedToDate : 1; }
  return r;
}
const nextExam = () => { const c = cfg(); const ds = Object.values(c.exams).filter(Boolean).sort(); return ds[0] || c.mocks; };

// What should I study now?
function nextTask(all){
  const t = today(), nm = nowMin();
  const overdue = all.filter(x => statusOf(x) === 'overdue' && isWork(x)).sort((a,b) => tier(a.subject)-tier(b.subject) || a.date.localeCompare(b.date));
  const todays = onDate(all, t).filter(x => x.st !== 'done' && x.st !== 'skipped');
  const current = todays.find(x => x.start && toMin(x.start) <= nm && toMin(x.end) > nm);
  if (current) return {t: current, why:'This session is scheduled right now.'};
  const upcoming = todays.find(x => !x.start || toMin(x.start) > nm);
  if (overdue.length && (!upcoming || toMin(upcoming.start||'23:59') - nm > 30)) return {t: overdue[0], why:'Highest-priority overdue task (no session starts in the next 30 minutes).'};
  if (upcoming) return {t: upcoming, why:'Next session today.'};
  if (overdue.length) return {t: overdue[0], why:'Overdue task.'};
  const fut = all.filter(x => x.date > t && statusOf(x) === 'pending').sort((a,b)=> a.date.localeCompare(b.date) || (a.start||'').localeCompare(b.start||''));
  return fut[0] ? {t: fut[0], why:'Nothing left today – this is your next session.'} : null;
}

// Catch-up planner: places overdue work in spare capacity without overloading days.
function planCatchUp(all, tasks){
  const t0 = nowMin() > 19*60 ? addDays(today(),1) : today();
  const last = addDays(cfg().mocks, -2);
  const base = {}; for (const s of D.sessions) base[s.date] = (base[s.date]||0) + s.mins;
  const load = {}; for (const x of all) if (x.st !== 'backlog' && x.st !== 'skipped') load[x.date] = (load[x.date]||0) + x.mins;
  const cap = d => { const wd = parse(d).getDay(); const school = d >= D.meta.schoolBack && wd >= 1 && wd <= 5; return (base[d]||0) === 0 ? 0 : school ? 30 : 45; };
  const placed = [], unplaced = [];
  const list = [...tasks].sort((a,b) => tier(a.subject)-tier(b.subject) || a.date.localeCompare(b.date));
  for (const x of list) {
    let d = t0, ok = null;
    while (d <= last) { const extra = (load[d]||0) - (base[d]||0); if (cap(d) && extra + x.mins <= cap(d)) { ok = d; break; } d = addDays(d,1); }
    if (ok) { placed.push({x, d: ok}); load[ok] = (load[ok]||0) + x.mins; } else unplaced.push(x);
  }
  return {placed, unplaced};
}

// ---------- UI helpers ----------
function toast(m){ const l = $('#layer'); const e = document.createElement('div'); e.className = 'toast'; e.textContent = m; l.appendChild(e); setTimeout(() => e.remove(), 4200); }
function modal(html){ $('#layer').innerHTML = `<div class="modal" data-act="closebg"><div role="dialog" aria-modal="true">${html}</div></div>`; }
const closeModal = () => { $('#layer').innerHTML = ''; };
const ragChip = r => `<span class="rag ${r}">${r}</span>`;
const bar = (p, c) => `<div class="bar" role="img" aria-label="${p}%"><i style="width:${Math.max(0,Math.min(100,p))}%;${c?`background:${c}`:''}"></i></div>`;
const dot = k => `<span class="dot" style="background:${scol(k)}"></span>`;

const PAGES = [['home','Home'],['today','Today'],['calendar','Calendar'],['subjects','Subjects'],['syllabus','Syllabus tracker'],['papers','Past papers'],['mistakes','Mistake log'],['three-day','Three-day review'],['weekly','Weekly review'],['countdown','Exam countdown'],['settings','Settings']];
function nav(){
  const all = allTasks(); const od = all.filter(x => statusOf(x) === 'overdue' && isWork(x)).length;
  $('#navlinks').innerHTML = PAGES.map(([k,l]) => `<a href="#${k}" class="${route===k?'on':''}">${l}${k==='today'&&od?`<span class="badge">${od}</span>`:''}</a>`).join('');
  $('#mnav').innerHTML = PAGES.map(([k,l]) => `<option value="${k}" ${route===k?'selected':''}>${l}</option>`).join('');
  const dl = diff(today(), cfg().mocks);
  $('#sidecount').textContent = dl > 0 ? `${dl} days to mocks` : dl === 0 ? 'Mocks start today' : 'Mocks have started';
  $('#chips').innerHTML = ['GOOD MORNING','START STUDY','WHAT SHOULD I STUDY NOW','COMPLETED',"I'M BEHIND",'TEST ME','END OF DAY','SUNDAY REVIEW','SHOW MY PROGRESS'].map(c => `<button data-act="cmd" data-c="${c}">${c}</button>`).join('');
}

// ---------- session card ----------
function sessionCard(t, opts = {}){
  const st = statusOf(t);
  const steps = t.tasks || [];
  const hiddenMemo = t.kind === 'memo' && t.mt ? t.memorise.filter((m,i) => S.t[t.mt[i]]?.rag !== 'GREEN') : t.memorise;
  return `<div class="sess ${st==='done'?'done':''}" id="t-${esc(t.id)}">
  <div><div class="time">${t.start ? esc(t.start)+'–'+esc(t.end) : 'Flexible'}</div><div class="small mute">${t.mins} min</div>${st==='overdue'?'<span class="rag RED">Overdue</span>':st==='done'?'<span class="rag GREEN">Done</span>':st==='skipped'?'<span class="rag AMBER">Skipped</span>':''}</div>
  <div>
   <div class="small mute">${dot(t.subject)}${esc(sname(t.subject))}${t.lo?' · '+esc(t.lo):''}${t.topic?' · '+esc(t.topic):''}${opts.showDate?' · '+fmt(t.date):''}</div>
   <div class="ttl" style="font-weight:600;margin:2px 0">${esc(t.title)}</div>
   ${t.open?`<div class="small">Open: ${esc(t.open)}</div>`:''}
   <details ${opts.open?'open':''}><summary>Tasks and completion criteria</summary>
    ${t.objectives?.length?`<div class="small mute" style="margin-top:6px">Learning objectives</div><ul class="t">${t.objectives.map(o=>`<li>${esc(o)}</li>`).join('')}</ul>`:''}
    ${hiddenMemo?.length?`<div class="small mute">Memorise</div><ul class="t">${hiddenMemo.map(o=>`<li>${esc(o)}</li>`).join('')}</ul>`:''}
    ${steps.length?`<div class="small mute">Steps</div>${steps.map((s,i)=>`<label style="display:flex;gap:8px;align-items:flex-start;color:var(--ink);font-size:14px;margin:4px 0"><input type="checkbox" style="width:auto;margin-top:3px" data-act="step" data-id="${esc(t.id)}" data-i="${i}" ${t.steps[i]?'checked':''}> <span>${esc(s)}</span></label>`).join('')}`:''}
    ${t.questions?`<div class="small">Questions: <b>${t.questions}</b></div>`:''}
    ${t.criteria?`<div class="small" style="margin-top:4px"><b>Done when:</b> ${esc(t.criteria)}</div>`:''}
    ${t.note?`<div class="small" style="margin-top:4px"><b>Note:</b> ${esc(t.note)}</div>`:''}
   </details>
   <div class="acts">${st==='done'||st==='skipped'?`<button data-act="undo" data-id="${esc(t.id)}">Undo</button>`:`<button class="pri" data-act="done" data-id="${esc(t.id)}">Done</button><button data-act="notdone" data-id="${esc(t.id)}">Not done</button><button data-act="postpone" data-id="${esc(t.id)}">Postpone</button>`}<button data-act="dur" data-id="${esc(t.id)}">Duration</button><button data-act="note" data-id="${esc(t.id)}">Note</button>${t.custom?`<button data-act="delct" data-id="${esc(t.id)}">Delete</button>`:''}</div>
  </div></div>`;
}

// ---------- pages ----------
function pHome(){
  const all = allTasks(), t = today(), c = cfg();
  const dl = diff(t, c.mocks), dfirst = diff(t, nextExam()), dsyl = diff(t, D.meta.syllabusDeadline);
  const ds = dayStats(all, t); const nx = nextTask(all); const ss = subjectStats(all);
  const od = all.filter(x => statusOf(x) === 'overdue' && isWork(x));
  const behind = Object.entries(ss).filter(([k,x]) => x.plannedToDate >= 2 && x.ratio < 0.6).sort((a,b)=>tier(a[0])-tier(b[0]));
  const days = []; for (let i = 13; i >= 0; i--) { const d = addDays(t, -i); if (d >= D.meta.start) days.push([d, dayStats(all, d)]); }
  const red = D.topics.filter(tp => (S.t[tp.id]?.rag||'RED') === 'RED' && tier(tp.subject) === 1 && all.some(x => x.tid === tp.id && x.date <= t));
  const retries = Object.entries(S.mk).filter(([id,m]) => !m.done && m.retry && m.retry <= t);
  const overall = Math.round(Object.values(ss).reduce((a,x)=>a+x.coverage,0)/Object.keys(ss).length);
  return `
  ${od.length?`<div class="banner"><b>${od.length} task${od.length>1?'s are':' is'} overdue.</b> Nothing has been removed. <button data-act="behind">Reschedule them</button> <a href="#today">See them</a></div>`:''}
  <div class="hero">
   <div class="card"><div class="small mute">${fmt(t,{weekday:'long',day:'numeric',month:'long'})}</div>
    <div class="row" style="align-items:flex-end;gap:18px;margin:8px 0 6px"><div><div class="big">${Math.max(dl,0)}</div><div class="mute">days to mocks (${fmt(c.mocks)})</div></div>
     <div><div style="font:700 28px 'Inter Tight',system-ui,sans-serif">${Math.max(dsyl,0)}</div><div class="small mute">days to finish the syllabus (${fmt(D.meta.syllabusDeadline)})</div></div>
     ${dfirst!==dl?`<div><div style="font:700 28px 'Inter Tight',system-ui,sans-serif">${dfirst}</div><div class="small mute">days to first exam</div></div>`:''}</div>
    <div class="spread" style="margin-top:10px"><b>Today: ${ds.n?`${ds.done}/${ds.n} done`:'rest day'}</b><span class="mute small">${Math.round(ds.mins/60*10)/10} h planned</span></div>${ds.n?bar(ds.pct):''}
    <div class="spread" style="margin-top:10px"><span>Overall syllabus coverage</span><b>${overall}%</b></div>${bar(overall)}
   </div>
   <div class="card">${nx?`<div class="small mute">What to study now</div><div style="font:700 20px 'Inter Tight',system-ui,sans-serif;margin:6px 0">${dot(nx.t.subject)}${esc(nx.t.title)}</div><div class="small mute">${esc(sname(nx.t.subject))} · ${fmt(nx.t.date)} ${nx.t.start?esc(nx.t.start)+'–'+esc(nx.t.end):''} · ${nx.t.mins} min</div><p class="small">${esc(nx.why)}</p><div class="acts"><button class="pri" data-act="start" data-id="${esc(nx.t.id)}">Start</button><button data-act="done" data-id="${esc(nx.t.id)}">Mark done</button></div>`:'<p>Nothing scheduled.</p>'}</div>
  </div>
  <div class="grid">
   <div class="card"><h3>Am I on track?</h3>${behind.length?behind.map(([k,x])=>`<p><b>${esc(sname(k))}</b>: ${x.done}/${x.plannedToDate} planned sessions done (${Math.round(x.ratio*100)}%). ${tier(k)===1?`<button data-act="prioritise" data-s="${k}">Prioritise ${esc(sname(k))}</button>`:''}</p>`).join(''):'<p class="mute">Every subject is at 60% or more of its planned work so far.</p>'}</div>
   <div class="card"><h3>Last 14 days</h3><div style="display:flex;gap:4px;align-items:flex-end;height:90px;margin-top:10px">${days.map(([d,x])=>`<div title="${fmt(d)}: ${x.pct??'–'}%" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%"><div style="height:${x.pct??0}%;background:${x.pct===null?'transparent':'var(--acc)'};border-radius:3px;min-height:${x.pct===null?0:2}px"></div><div class="small mute" style="font-size:10px;text-align:center">${parse(d).getDate()}</div></div>`).join('')}</div></div>
   <div class="card"><h3>Priority topics (still RED)</h3>${red.length?`<ul class="t">${red.slice(0,6).map(tp=>`<li>${dot(tp.subject)}${esc(tp.sub)}</li>`).join('')}</ul><a href="#syllabus">Open tracker</a>`:'<p class="mute">No Tier 1 topic that you have reached is still RED.</p>'}</div>
   <div class="card"><h3>Mistakes to retry today</h3>${retries.length?`<ul class="t">${retries.slice(0,5).map(([id,m])=>`<li>${esc(sname(m.subject))}: ${esc(m.question)}</li>`).join('')}</ul><a href="#mistakes">Open mistake log</a>`:'<p class="mute">None due.</p>'}</div>
  </div>
  <h2 style="margin:24px 0 10px">Subjects</h2>
  <div class="grid">${Object.entries(ss).map(([k,x])=>`<div class="card"><div class="spread"><b>${dot(k)}${esc(sname(k))}</b><span class="pill">Tier ${tier(k)}</span></div><div class="small mute" style="margin:6px 0 4px">Coverage ${x.coverage}% · ${x.green} green, ${x.amber} amber, ${x.red} red</div>${bar(x.coverage,scol(k))}<div class="small mute" style="margin-top:6px">Sessions ${x.done}/${x.total}</div></div>`).join('')}</div>`;
}

function pToday(){
  const all = allTasks(); const d = viewDate || today(); const list = onDate(all, d); const ds = dayStats(all, d);
  const od = d === today() ? all.filter(x => statusOf(x) === 'overdue') : [];
  const backlog = all.filter(x => x.st === 'backlog');
  const off = D.meta.off[d];
  return `<div class="spread"><h1>${d===today()?'Today':fmt(d,{weekday:'long',day:'numeric',month:'long'})}</h1><div class="row"><button data-act="day" data-n="-1" aria-label="Previous day">←</button><button data-act="day" data-n="0">Today</button><button data-act="day" data-n="1" aria-label="Next day">→</button></div></div>
  <p class="mute">${fmt(d,{weekday:'long',day:'numeric',month:'long',year:'numeric'})} · ${ds.n?`${ds.done}/${ds.n} sessions done · ${Math.round(ds.mins/60*10)/10} h`:off?esc(off):'No sessions'}</p>
  ${ds.n?bar(ds.pct):''}
  ${od.length?`<div class="banner" style="margin-top:16px"><b>Overdue (${od.length})</b> – these were missed. Choose what to do; nothing is removed automatically. <button data-act="behind">Reschedule all</button><div style="margin-top:8px">${od.map(t=>sessionCard(t,{showDate:true})).join('')}</div></div>`:''}
  <div class="card" style="margin-top:16px">${list.length?list.map(t=>sessionCard(t)).join(''):'<p class="mute">Nothing planned for this day.</p>'}</div>
  <div class="acts" style="margin-top:12px"><button data-act="addtask" data-d="${d}">Add personal task</button>${d===today()?'<button data-act="eod">End of day review</button>':''}</div>
  ${backlog.length?`<h2 style="margin:24px 0 8px">Backlog (${backlog.length})</h2><p class="small mute">Sessions you swapped out. Bring them back when you have time.</p><div class="card">${backlog.map(t=>`<div class="spread" style="padding:6px 0;border-top:1px solid var(--line)"><span>${dot(t.subject)}${esc(t.title)}</span><button data-act="restore" data-id="${esc(t.id)}">Schedule</button></div>`).join('')}</div>`:''}`;
}

function pCalendar(){
  const all = allTasks(); const months = [[2026,11],[2027,0]];
  const sel = calSel || today();
  const cell = d => { const x = dayStats(all, d); const inPlan = d >= D.meta.start && d < cfg().mocks;
    return `<div class="${d===today()?'today':''} ${d===sel?'sel':''}" data-act="calsel" data-d="${d}"><b>${parse(d).getDate()}</b>${inPlan&&x.n?`<div class="mute">${Math.round(x.mins/60*10)/10}h</div>${bar(x.pct||0)}`:d===cfg().mocks?'<div class="rag RED">Mocks</div>':D.meta.off[d]?'<div class="mute">Rest</div>':''}</div>`; };
  const month = ([y,m]) => { const f = new Date(y,m,1), n = new Date(y,m+1,0).getDate(), lead = (f.getDay()+6)%7;
    return `<h2 style="margin:18px 0 8px">${f.toLocaleDateString('en-GB',{month:'long',year:'numeric'})}</h2><div class="cal">${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(x=>`<div class="h">${x}</div>`).join('')}${'<div class="blank"></div>'.repeat(lead)}${Array.from({length:n},(_,i)=>cell(iso(new Date(y,m,i+1)))).join('')}</div>`; };
  const list = onDate(all, sel);
  return `<h1>Calendar</h1>${months.map(month).join('')}<h2 style="margin:22px 0 8px">${fmt(sel,{weekday:'long',day:'numeric',month:'long'})}</h2><div class="card">${list.length?list.map(t=>`<div class="spread" style="padding:6px 0;border-top:1px solid var(--line)"><span>${esc(t.start||'')} ${dot(t.subject)}${esc(t.title)}</span><span class="small">${statusOf(t)}</span></div>`).join(''):'<p class="mute">No sessions.</p>'}<div class="acts"><button data-act="openday" data-d="${sel}">Open this day</button></div></div>`;
}

function pSubjects(){
  const all = allTasks(); const ss = subjectStats(all); const c = cfg();
  return `<h1>Subjects</h1><p class="mute">Tier 1 subjects get most of the time. Coverage counts GREEN as 100% and AMBER as 50%.</p><div class="grid">${Object.entries(ss).map(([k,x])=>{
    const nx = all.filter(t=>t.subject===k && statusOf(t)==='pending').sort((a,b)=>a.date.localeCompare(b.date)||(a.start||'').localeCompare(b.start||''))[0];
    const pp = Object.values(S.pp).filter(p=>p.subject===k && p.total); const avg = pp.length ? Math.round(pp.reduce((a,p)=>a+p.marks/p.total*100,0)/pp.length) : null;
    const ex = c.exams[k];
    return `<div class="card"><div class="spread"><h3>${dot(k)}${esc(sname(k))}</h3><span class="pill">${esc(SUB()[k].code)} · Tier ${tier(k)}</span></div>
    <div class="small mute" style="margin:8px 0 4px">Syllabus coverage ${x.coverage}%</div>${bar(x.coverage,scol(k))}
    <div class="small mute" style="margin:8px 0 4px">Planned sessions done ${x.done}/${x.total}</div>${bar(x.total?x.done/x.total*100:0,scol(k))}
    <p class="small">${ragChip('RED')} ${x.red} ${ragChip('AMBER')} ${x.amber} ${ragChip('GREEN')} ${x.green}</p>
    <p class="small">Exam: ${ex?`${fmt(ex)} (${diff(today(),ex)} days)`:'date not set – add it in Exam countdown'}</p>
    <p class="small">Past papers: ${pp.length}${avg!==null?` · average ${avg}%`:''}</p>
    ${nx?`<p class="small"><b>Next:</b> ${fmt(nx.date)} ${esc(nx.start||'')} – ${esc(nx.title)}</p>`:''}
    <a href="#syllabus" data-act="filt" data-s="${k}">Open checklist</a></div>`;}).join('')}</div>`;
}

let trackFilter = 'econ';
function pSyllabus(){
  const k = trackFilter; const tps = D.topics.filter(t => t.subject === k);
  return `<h1>Syllabus tracker</h1><p class="mute">RED = not learned or weak. AMBER = covered, needs revision. GREEN = learned <b>and tested</b> – a topic can only turn green after a test of 70% or more.</p>
  <div class="row" style="margin:12px 0"><select id="trk" aria-label="Subject" style="max-width:320px">${Object.keys(SUB()).map(s=>`<option value="${s}" ${s===k?'selected':''}>${esc(sname(s))}</option>`).join('')}</select></div>
  ${k==='phys'?'<p class="small">Physics notes are in Obsidian → Physics, organised by LO.</p>':''}
  <div class="card scroll"><table class="stack"><thead><tr><th>LO</th><th>Topic</th><th>Status</th><th>Last test</th><th>Actions</th></tr></thead><tbody>${tps.map(tp=>{const st=S.t[tp.id]||{}; const r=st.rag||'RED'; const lt=(st.tests||[]).slice(-1)[0]; const canG=lt&&lt.score>=70;
    return `<tr><td>${esc(tp.lo)}</td><td>${esc(tp.sub)}</td><td>${ragChip(r)}</td><td>${lt?`${lt.score}% (${fmt(lt.d)})`:'—'}</td><td><div class="acts" style="margin:0"><button data-act="rag" data-id="${tp.id}" data-r="RED">Red</button><button data-act="rag" data-id="${tp.id}" data-r="AMBER">Amber</button><button data-act="rag" data-id="${tp.id}" data-r="GREEN" ${canG?'':'disabled title="Pass a test (70%+) first"'}>Green</button><button data-act="test" data-id="${tp.id}">Log test</button></div></td></tr>`;}).join('')}</tbody></table></div>`;
}

function chartSVG(pts, color){
  if (pts.length < 1) return '<p class="small mute">No attempts yet.</p>';
  const w = 320, h = 120, p = 24; const xs = pts.map((_,i)=> p + (pts.length===1? (w-2*p)/2 : i*(w-2*p)/(pts.length-1)));
  const ys = pts.map(v => h - p - v.pct/100*(h-2*p));
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Scores over time"><line x1="${p}" x2="${w-p}" y1="${h-p}" y2="${h-p}" stroke="currentColor" opacity=".2"/><line x1="${p}" x2="${w-p}" y1="${h-p-0.7*(h-2*p)}" y2="${h-p-0.7*(h-2*p)}" stroke="currentColor" opacity=".15" stroke-dasharray="3 3"/><polyline fill="none" stroke="${color}" stroke-width="2" points="${xs.map((x,i)=>x+','+ys[i]).join(' ')}"/>${xs.map((x,i)=>`<circle cx="${x}" cy="${ys[i]}" r="3.5" fill="${color}"/><text x="${x}" y="${ys[i]-7}" font-size="10" text-anchor="middle" fill="currentColor">${pts[i].pct}%</text>`).join('')}</svg>`;
}
function pPapers(){
  const rows = Object.entries(S.pp).sort((a,b)=>(b[1].date||'').localeCompare(a[1].date||''));
  const subs = Object.keys(SUB()).filter(k => rows.some(([,p])=>p.subject===k));
  return `<h1>Past-paper tracker</h1>
  <form class="card" id="ppform"><div class="formgrid">
   <div><label for="pp-s">Subject</label><select id="pp-s">${Object.keys(SUB()).map(k=>`<option value="${k}">${esc(sname(k))}</option>`).join('')}</select></div>
   <div><label for="pp-p">Paper</label><input id="pp-p" placeholder="Paper II, Level 2–3"></div>
   <div><label for="pp-y">Year</label><input id="pp-y" inputmode="numeric" placeholder="2025"></div>
   <div><label for="pp-se">Session</label><select id="pp-se"><option>May</option><option>September</option><option>Specimen</option><option>School</option></select></div>
   <div><label for="pp-d">Date completed</label><input id="pp-d" type="date" value="${today()}"></div>
   <div><label for="pp-t">Time taken (min)</label><input id="pp-t" inputmode="numeric"></div>
   <div><label for="pp-m">Marks</label><input id="pp-m" inputmode="decimal" required></div>
   <div><label for="pp-tot">Total marks</label><input id="pp-tot" inputmode="decimal" value="100" required></div>
  </div><div class="formgrid" style="margin-top:10px"><div><label for="pp-lost">Topics I lost marks on</label><textarea id="pp-lost"></textarea></div><div><label for="pp-c">Corrections</label><textarea id="pp-c"></textarea></div><div><label for="pp-n">Next revision date</label><input id="pp-n" type="date" value="${addDays(today(),7)}"></div></div>
  <div class="acts"><button class="pri" type="submit">Save attempt</button></div></form>
  <h2 style="margin:22px 0 8px">Progress by subject</h2><div class="grid">${subs.length?subs.map(k=>{const pts=rows.filter(([,p])=>p.subject===k&&p.total).map(([,p])=>({d:p.date,pct:Math.round(p.marks/p.total*100)})).sort((a,b)=>a.d.localeCompare(b.d));return `<div class="card"><b>${dot(k)}${esc(sname(k))}</b>${chartSVG(pts,scol(k))}</div>`;}).join(''):'<p class="mute">Log your first paper to see graphs.</p>'}</div>
  <h2 style="margin:22px 0 8px">All attempts</h2><div class="card scroll"><table class="stack"><thead><tr><th>Date</th><th>Subject</th><th>Paper</th><th>Score</th><th>Time</th><th>Lost marks on</th><th>Corrections</th><th>Next revision</th><th></th></tr></thead><tbody>${rows.map(([id,p])=>`<tr><td>${esc(p.date)}</td><td>${esc(sname(p.subject))}</td><td>${esc(p.paper)} ${esc(p.year)} ${esc(p.session)}</td><td>${esc(p.marks)}/${esc(p.total)} (${p.total?Math.round(p.marks/p.total*100):0}%)</td><td>${esc(p.time)}</td><td>${esc(p.lost)}</td><td>${esc(p.corr)}</td><td>${esc(p.next)}</td><td><button data-act="delpp" data-id="${esc(id)}">Delete</button></td></tr>`).join('')||'<tr><td colspan="9" class="mute">No attempts yet.</td></tr>'}</tbody></table></div>`;
}

function pMistakes(){
  const rows = Object.entries(S.mk).sort((a,b)=>(a[1].retry||'').localeCompare(b[1].retry||''));
  const cnt = {}, lbl = {}; for (const [,m] of rows) { const key = m.subject+'|'+(m.topic||'').trim().toLowerCase(); if (m.topic) { cnt[key] = (cnt[key]||0)+1; lbl[key] = lbl[key] || m.topic.trim(); } }
  const rec = Object.entries(cnt).filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1]);
  return `<h1>Mistake log</h1>
  ${rec.length?`<div class="banner"><b>Recurring weaknesses:</b> ${rec.map(([k,n])=>{const [s]=k.split('|');return `${esc(sname(s))} – ${esc(lbl[k])} (${n} mistakes)`;}).join('; ')}. <button data-act="schedweak">Schedule extra practice</button></div>`:''}
  <form class="card" id="mkform"><div class="formgrid">
   <div><label for="mk-s">Subject</label><select id="mk-s">${Object.keys(SUB()).map(k=>`<option value="${k}">${esc(sname(k))}</option>`).join('')}</select></div>
   <div><label for="mk-t">Topic</label><input id="mk-t" list="mk-topics" placeholder="e.g. PED"><datalist id="mk-topics">${D.topics.map(t=>`<option value="${esc(t.sub)}">`).join('')}</datalist></div>
   <div><label for="mk-r">Retry on</label><input id="mk-r" type="date" value="${addDays(today(),3)}"></div>
   <div><label for="mk-why">Reason</label><select id="mk-why"><option>Didn't know it</option><option>Forgot a formula/definition</option><option>Misread the question</option><option>Careless/calculation slip</option><option>Ran out of time</option><option>Weak exam technique</option></select></div>
  </div><div class="formgrid" style="margin-top:10px"><div><label for="mk-q">Question</label><textarea id="mk-q" required></textarea></div><div><label for="mk-a">My answer</label><textarea id="mk-a"></textarea></div><div><label for="mk-c">Correct answer</label><textarea id="mk-c"></textarea></div><div><label for="mk-e">Explanation</label><textarea id="mk-e"></textarea></div></div>
  <div class="acts"><button class="pri" type="submit">Add mistake</button></div></form>
  <div class="card scroll" style="margin-top:16px"><table class="stack"><thead><tr><th>Retry</th><th>Subject</th><th>Topic</th><th>Question</th><th>Correct answer</th><th>Reason</th><th>Retry result</th></tr></thead><tbody>${rows.map(([id,m])=>`<tr><td>${m.done?'✓ fixed':esc(m.retry)}${!m.done&&m.retry<=today()?' <span class="rag RED">due</span>':''}</td><td>${esc(sname(m.subject))}</td><td>${esc(m.topic)}</td><td>${esc(m.question)}<div class="small mute">Mine: ${esc(m.mine)}</div></td><td>${esc(m.correct)}<div class="small mute">${esc(m.expl)}</div></td><td>${esc(m.reason)}</td><td>${m.done?'':`<div class="acts" style="margin:0"><button data-act="mkok" data-id="${esc(id)}">Got it right</button><button data-act="mkno" data-id="${esc(id)}">Wrong again</button></div>`}<button data-act="delmk" data-id="${esc(id)}" style="margin-top:4px">Delete</button></td></tr>`).join('')||'<tr><td colspan="7" class="mute">No mistakes logged yet.</td></tr>'}</tbody></table></div>`;
}

function cycleOf(d){ return Math.max(0, Math.floor(diff(D.meta.start, d)/3)); }
function pThree(){
  const n = cycleOf(today()); const key = 'c'+n; const ticks = S.td[key] || {}; const from = addDays(D.meta.start, n*3);
  const items = Object.entries(D.threeDay); const total = items.reduce((a,[,v])=>a+v.length,0); const done = Object.values(ticks).filter(Boolean).length;
  const hist = []; for (let i = n-1; i >= 0 && i >= n-6; i--) { const t = S.td['c'+i]||{}; hist.push([i, Object.values(t).filter(Boolean).length]); }
  return `<h1>Three-day review</h1><p class="mute">Cycle ${n+1}: ${fmt(from)} – ${fmt(addDays(from,2))}. These are your notebook's every-three-days targets; tick each one when it's done.</p>
  <div class="spread"><b>${done}/${total} done</b></div>${bar(done/total*100)}
  <div class="grid" style="margin-top:14px">${items.map(([k,list])=>`<div class="card"><b>${dot(k)}${esc(sname(k))}</b>${list.map((it,i)=>`<label style="display:flex;gap:8px;color:var(--ink);font-size:14px;margin:6px 0"><input type="checkbox" style="width:auto" data-act="td" data-k="${key}" data-i="${k}_${i}" ${ticks[k+'_'+i]?'checked':''}> ${esc(it)}</label>`).join('')}</div>`).join('')}</div>
  ${hist.length?`<h2 style="margin:22px 0 8px">Previous cycles</h2><div class="card">${hist.map(([i,d])=>`<div class="spread" style="padding:4px 0"><span>Cycle ${i+1} (${fmt(addDays(D.meta.start,i*3))})</span><b>${d}/${total}</b></div>`).join('')}</div>`:''}`;
}

const AUDIT = ['What did I genuinely learn this week?','What did I only read without understanding?','What can I recall without notes?','What can I solve on my own?','My three biggest mistakes','Which topics moved RED → AMBER → GREEN?','How did my past papers go?','Which syllabus content is still uncovered?','What must I prioritise next week?'];
let wkSel = null;
function pWeekly(){
  const all = allTasks(); const w = wkSel || monday(today()); const end = addDays(w,6); const rec = S.wk[w] || {targets:{}, audit:{}};
  const per = {}; for (const t of all) if (t.date >= w && t.date <= end && SUB()[t.subject]) { per[t.subject] = per[t.subject] || {n:0,d:0}; per[t.subject].n++; if (t.st==='done') per[t.subject].d++; }
  const pps = Object.values(S.pp).filter(p => p.date >= w && p.date <= end);
  return `<div class="spread"><h1>Weekly review</h1><div class="row"><button data-act="wk" data-n="-7" aria-label="Previous week">←</button><button data-act="wk" data-n="0">This week</button><button data-act="wk" data-n="7" aria-label="Next week">→</button></div></div>
  <p class="mute">${fmt(w)} – ${fmt(end)} · ${pps.length} past paper${pps.length===1?'':'s'} logged</p>
  <h2 style="margin:16px 0 8px">Sessions this week</h2><div class="grid">${Object.entries(per).map(([k,x])=>`<div class="card"><div class="spread"><b>${dot(k)}${esc(sname(k))}</b><span>${x.d}/${x.n}</span></div>${bar(x.n?x.d/x.n*100:0,scol(k))}</div>`).join('')||'<p class="mute">No sessions this week.</p>'}</div>
  <h2 style="margin:22px 0 8px">Weekly targets</h2><p class="small mute">Your notebook's targets, and what the plan schedules where they didn't fit.</p>
  <div class="grid">${Object.entries(D.weekly).map(([k,[orig,[plan,why]]])=>`<div class="card"><b>${dot(k)}${esc(sname(k))}</b>${orig.map((it,i)=>`<label style="display:flex;gap:8px;color:var(--ink);font-size:14px;margin:6px 0"><input type="checkbox" style="width:auto" data-act="wkt" data-w="${w}" data-i="${k}_${i}" ${rec.targets?.[k+'_'+i]?'checked':''}> ${esc(it)}</label>`).join('')}<p class="small"><b>Plan:</b> ${esc(plan)}${why&&why!=='—'?`<br><span class="mute">Why: ${esc(why)}</span>`:''}</p></div>`).join('')}</div>
  <h2 style="margin:22px 0 8px">Sunday audit</h2><form class="card" id="audit">${AUDIT.map((q,i)=>`<div style="margin-bottom:10px"><label for="au-${i}">${esc(q)}</label><textarea id="au-${i}">${esc(rec.audit?.[i]||'')}</textarea></div>`).join('')}<div class="acts"><button class="pri" type="submit">Save audit</button><a href="#syllabus">Update RED/AMBER/GREEN</a></div></form>`;
}

function pCountdown(){
  const c = cfg();
  return `<h1>Exam countdown</h1><div class="hero"><div class="card"><div class="big">${Math.max(diff(today(),c.mocks),0)}</div><div class="mute">days until mocks begin (${fmt(c.mocks,{weekday:'long',day:'numeric',month:'long',year:'numeric'})})</div><p>Syllabus completion deadline: <b>${fmt(D.meta.syllabusDeadline)}</b> (${Math.max(diff(today(),D.meta.syllabusDeadline),0)} days). The last week is for timed papers and recall.</p></div>
  <div class="card"><h3>Your mock timetable</h3><p class="small mute">Exam dates are not invented: add each one when you get your timetable.</p><form id="examform"><div><label for="ex-m">Mocks start</label><input type="date" id="ex-m" value="${esc(c.mocks)}"></div>${Object.keys(SUB()).map(k=>`<div style="margin-top:8px"><label for="ex-${k}">${esc(sname(k))}</label><input type="date" id="ex-${k}" value="${esc(c.exams[k]||'')}"></div>`).join('')}<div class="acts"><button class="pri" type="submit">Save dates</button></div></form></div></div>
  <div class="card scroll"><table class="stack"><thead><tr><th>Subject</th><th>Exam date</th><th>Days left</th><th>Coverage</th></tr></thead><tbody>${(()=>{const ss=subjectStats(allTasks());return Object.keys(SUB()).sort((a,b)=>(c.exams[a]||'9').localeCompare(c.exams[b]||'9')).map(k=>`<tr><td>${dot(k)}${esc(sname(k))}</td><td>${c.exams[k]?fmt(c.exams[k]):'not set'}</td><td>${c.exams[k]?diff(today(),c.exams[k]):'—'}</td><td>${ss[k].coverage}%</td></tr>`).join('');})()}</tbody></table></div>`;
}

function pSettings(){
  const adj = Object.entries(D.weekly).filter(([,v])=>v[1][1] && v[1][1] !== '—');
  return `<h1>Settings</h1>
  <div class="grid">
  <div class="card"><h3>Reminders</h3><p class="small">The reliable way to get reminders on your iPad and phone is to add the plan to <b>Apple Calendar</b>: download the .ics file and open it. Every session gets an alert 10 minutes before, plus an 08:30 "Good morning" alert each study day, an evening check-in at 20:15 and the Sunday review.</p><div class="acts"><button class="pri" data-act="ics">Download calendar (.ics)</button></div>
  <p class="small mute">While this page is open it also shows an in-page alert when a session is about to start. It cannot notify you when it is closed – use the calendar file for that.</p></div>
  <div class="card"><h3>Obsidian export</h3><p class="small">Downloads a Markdown file with your progress, RED/AMBER/GREEN topics and the next 7 days of tasks as checkboxes – drop it into your vault's Dashboard folder.</p><div class="acts"><button class="pri" data-act="md">Download progress (.md)</button><button data-act="mdcopy">Copy instead</button></div></div>
  <div class="card"><h3>Backup</h3><p class="small">Your data syncs through your Claude account when available. You can also keep a backup file.</p><div class="acts"><button data-act="backup">Download backup (.json)</button><label style="display:inline-block"><span class="small">Restore:</span> <input type="file" id="restore" accept=".json"></label></div></div>
  <div class="card"><h3>Plan adjustments</h3><p class="small">Where your notebook asked for more than fits, the plan changed it:</p><ul class="t small">${adj.map(([k,v])=>`<li><b>${esc(sname(k))}:</b> ${esc(v[1][0])} – ${esc(v[1][1])}</li>`).join('')}</ul></div>
  <div class="card"><h3>About the plan</h3><p class="small">Topics come from the official MATSEC SEC syllabi (2027 where published; English Language 2028, English Literature 2025, Maltese 2029 versions). Items marked CHECK must be confirmed with your teacher's lists. Physics notes are in your Obsidian vault.</p><p class="small">Holidays: about 7–8 h/day. School days from ${fmt(D.meta.schoolBack)}: about 3.5 h after school. Rest days: 25 Dec and 1 Jan.</p></div>
  <div class="card"><h3>Reset</h3><p class="small">Clears every tick, log and setting on this account for this page.</p><button data-act="reset">Reset all progress</button></div>
  </div>`;
}

// ---------- commands ----------
function runCommand(raw){
  const c = raw.trim().toUpperCase().replace(/[’]/g,"'");
  const all = allTasks();
  if (!c) return;
  if (c.includes('MORNING')) { go('today'); const ds = dayStats(all, today()); const od = all.filter(x=>statusOf(x)==='overdue'&&isWork(x)).length; const first = onDate(all,today())[0];
    modal(`<h2>Good morning</h2><p>${diff(today(),cfg().mocks)} days to mocks. Today: ${ds.n} sessions, ${Math.round(ds.mins/60*10)/10} h.${first?` First: <b>${esc(first.start)} ${esc(sname(first.subject))} – ${esc(first.title)}</b>.`:''}</p>${od?`<p><b>${od} overdue</b> – reschedule them before you start.</p>`:''}<p>Priorities: ${['econ','maths','phys','malt','elit'].map(k=>esc(sname(k))).join(', ')}.</p><div class="acts"><button class="pri" data-act="close">Let's go</button>${od?'<button data-act="behind">Reschedule overdue</button>':''}</div>`); return; }
  if (c.includes('WHAT SHOULD') || c.includes('START')) { const n = nextTask(all); if (!n) { toast('Nothing left to study.'); return; } startModal(n.t, n.why); return; }
  if (c.includes('COMPLETED') || c === 'DONE') { const n = nextTask(all); if (!n) { toast('Nothing to complete.'); return; } modal(`<h2>Completed?</h2><p>Mark <b>${esc(n.t.title)}</b> (${esc(sname(n.t.subject))}) as done?</p><div class="acts"><button class="pri" data-act="done" data-id="${esc(n.t.id)}">Yes, done</button><button data-act="close">Cancel</button></div>`); return; }
  if (c.includes('BEHIND')) { behindModal(); return; }
  if (c.includes('TEST')) { testModal(); return; }
  if (c.includes('END OF DAY')) { eodModal(); return; }
  if (c.includes('SUNDAY') || c.includes('WEEK')) { go('weekly'); return; }
  if (c.includes('PROGRESS')) { go('subjects'); return; }
  toast('Commands: GOOD MORNING, START STUDY, COMPLETED, I\'M BEHIND, TEST ME, END OF DAY, SUNDAY REVIEW, SHOW MY PROGRESS, WHAT SHOULD I STUDY NOW');
}
let timerInt = null;
function startModal(t, why){
  modal(`<div class="small mute">${esc(why||'')}</div><h2 style="margin:6px 0">${dot(t.subject)}${esc(t.title)}</h2><div class="small mute">${esc(sname(t.subject))} · ${t.mins} min</div>${sessionCard(t,{open:true})}<div class="card" style="margin-top:10px;text-align:center"><div id="tmr" style="font:700 40px 'Inter Tight',system-ui,sans-serif">${toHM(t.mins).replace(':','h ')}m</div><div class="acts" style="justify-content:center"><button class="pri" data-act="timer" data-m="${t.mins}">Start focus timer</button><button data-act="close">Close</button></div></div>`);
}
function behindModal(){
  const all = allTasks(); const od = all.filter(x=>statusOf(x)==='overdue'&&isWork(x));
  if (!od.length) { modal('<h2>You are on track</h2><p>No overdue tasks.</p><button data-act="close">Close</button>'); return; }
  const plan = planCatchUp(all, od);
  window.__plan = plan;
  modal(`<h2>Reorganise my plan</h2><p class="small">Overdue work goes into spare time on the next days, at most 30 extra minutes on a school day and 45 on a holiday or weekend, so no day gets overloaded.</p>
   ${plan.placed.length?`<h3>Will move</h3><ul class="t">${plan.placed.map(p=>`<li>${dot(p.x.subject)}${esc(p.x.title)} → <b>${fmt(p.d)}</b></li>`).join('')}</ul>`:''}
   ${plan.unplaced.length?`<h3>Doesn't fit</h3><p class="small">These don't fit without overloading you. Swap each one for a lower-priority (Tier 2) session, which goes to your backlog – or skip it.</p><ul class="t">${plan.unplaced.map(x=>`<li>${dot(x.subject)}${esc(x.title)} <button data-act="swap" data-id="${esc(x.id)}">Swap in</button> <button data-act="skip" data-id="${esc(x.id)}">Skip</button></li>`).join('')}</ul>`:''}
   <div class="acts"><button class="pri" data-act="applyplan">Apply</button><button data-act="close">Cancel</button></div>`);
}
function swapIn(id){
  const all = allTasks(); const x = all.find(t=>t.id===id); if (!x) return;
  const cand = all.filter(t => tier(t.subject)===2 && statusOf(t)==='pending' && t.date >= today() && t.mins >= x.mins - 30).sort((a,b)=>a.date.localeCompare(b.date)||(a.start||'').localeCompare(b.start||''))[0];
  if (!cand) { toast('No Tier 2 session left to swap with.'); return; }
  setTask(cand, {st:'backlog'});
  setTask(x, x.custom ? {date: cand.date, start: cand.start, end: toHM(toMin(cand.start)+x.mins), st:''} : {moved: cand.date, st:'', start: cand.start});
  toast(`${x.title} moved to ${fmt(cand.date)}; ${cand.title} went to the backlog.`); closeModal(); render();
}
function prioritise(k){
  const all = allTasks(); const cand = all.filter(t => tier(t.subject)===2 && statusOf(t)==='pending' && t.date > today()).sort((a,b)=>a.date.localeCompare(b.date)||(a.start||'').localeCompare(b.start||'')).slice(0,2);
  const od = all.filter(t => t.subject===k && statusOf(t)==='overdue');
  modal(`<h2>Prioritise ${esc(sname(k))}</h2><p>This swaps your next ${cand.length} Tier 2 session${cand.length===1?'':'s'} for ${esc(sname(k))} catch-up. The swapped sessions go to the backlog (not deleted).</p><ul class="t">${cand.map((c,i)=>`<li>${fmt(c.date)} ${esc(c.start)}: ${esc(c.title)} → ${esc(od[i]?.title || 'Weak-topic practice')}</li>`).join('')}</ul><div class="acts"><button class="pri" data-act="doprio" data-s="${k}">Apply</button><button data-act="close">Cancel</button></div>`);
}
function doPrio(k){
  const all = allTasks(); const cand = all.filter(t => tier(t.subject)===2 && statusOf(t)==='pending' && t.date > today()).sort((a,b)=>a.date.localeCompare(b.date)||(a.start||'').localeCompare(b.start||'')).slice(0,2);
  const od = all.filter(t => t.subject===k && statusOf(t)==='overdue');
  cand.forEach((c,i) => { setTask(c, {st:'backlog'}); const o = od[i];
    if (o) setTask(o, {moved: c.date}); else { const id = 'c'+uid(); save('ct', id, {date:c.date, start:c.start, end:c.end, mins:c.mins, subject:k, title:`Catch-up: weakest ${sname(k)} topic`, tasks:['Pick a RED topic in the tracker','Learn/practise it','Log a test'], criteria:'Test 70%+'}); } });
  closeModal(); toast(`${sname(k)} prioritised.`); render();
}
function eodModal(){
  const all = allTasks(); const list = onDate(all, today()).filter(isWork); const r = S.eod[today()] || {};
  modal(`<h2>End of day</h2><p class="small">Tick what you finished. Anything left unticked stays visible as overdue tomorrow, so you can reschedule it – it's never deleted.</p>
  ${list.map(t=>`<label style="display:flex;gap:8px;color:var(--ink);margin:6px 0"><input type="checkbox" style="width:auto" class="eodc" data-id="${esc(t.id)}" ${t.st==='done'?'checked':''}> ${esc(t.start||'')} ${esc(sname(t.subject))}: ${esc(t.title)}</label>`).join('')}
  <label for="eod-r" style="margin-top:10px">How focused was I today? (1–5)</label><input id="eod-r" type="number" min="1" max="5" value="${esc(r.rating||'')}">
  <label for="eod-t" style="margin-top:8px">What went well, and what was hard?</label><textarea id="eod-t">${esc(r.text||'')}</textarea>
  <div class="acts"><button class="pri" data-act="saveeod">Save review</button><button data-act="close">Cancel</button></div>`);
}
async function testModal(){
  const all = allTasks();
  const reached = D.topics.filter(tp => all.some(x => x.tid === tp.id && x.date <= today()));
  const pool = (reached.length ? reached : D.topics).map(tp => ({tp, r: S.t[tp.id]?.rag || 'RED'}));
  const pick = pool.sort((a,b) => ({RED:0,AMBER:1,GREEN:2}[a.r] - {RED:0,AMBER:1,GREEN:2}[b.r]) || tier(a.tp.subject)-tier(b.tp.subject))[0];
  if (!pick) return;
  const tp = pick.tp; const sess = D.sessions.find(s => s.tid === tp.id);
  window.__test = {tp, qs: null, i: 0, right: 0};
  modal(`<h2>Test me: ${esc(sname(tp.subject))}</h2><p>${esc(tp.sub)} ${ragChip(pick.r)}</p><div id="testbody"><p class="mute">Preparing questions…</p></div>`);
  let qs = null;
  if (sample) {
    try { const v = await sample.json(`You are a MATSEC SEC ${sname(tp.subject)} examiner. Write 5 short exam-style questions, each answerable in 1–3 lines, on this syllabus topic: "${tp.sub}" (${tp.lo}). Give a model answer for each. Return JSON: {"questions":[{"q":"...","a":"..."}]}`, {modelTier:'quick'});
      if (v && Array.isArray(v.questions)) qs = v.questions.slice(0,5).map(x => ({q: String(x.q||''), a: String(x.a||'')})); } catch(e) {}
  }
  if (!qs) { const mem = (sess?.memorise || []).slice(0,6); qs = mem.length ? mem.map(m => ({q:`Define or write from memory: ${m}`, a:'Check against your notes.'})) : [{q:`Explain the key ideas of: ${tp.sub}`, a:'Check against your notes.'}]; }
  window.__test.qs = qs; showQ();
}
function showQ(){
  const T = window.__test; const b = $('#testbody'); if (!b) return;
  if (T.i >= T.qs.length) { const score = Math.round(T.right / T.qs.length * 100); logTest(T.tp.id, score); b.innerHTML = `<p>Score: <b>${score}%</b>. ${score>=70?'Topic can now turn GREEN in the tracker.':'Keep it in revision – it will come back in your memorisation slots.'}</p><button data-act="close">Close</button>`; return; }
  const q = T.qs[T.i];
  b.innerHTML = `<p class="small mute">Question ${T.i+1} of ${T.qs.length}</p><p><b></b></p><p class="small mute">Answer it in your head or on paper first.</p><details><summary>Show answer</summary><p class="ans"></p></details><div class="acts"><button class="pri" data-act="qr" data-v="1">I got it right</button><button data-act="qr" data-v="0">I got it wrong</button></div>`;
  b.querySelector('b').textContent = q.q; b.querySelector('.ans').textContent = q.a;
}
function logTest(id, score){
  const st = Object.assign({rag:'RED', tests:[]}, S.t[id]); st.tests = [...(st.tests||[]), {d: today(), score}];
  const last2 = st.tests.slice(-2);
  if (last2.length === 2 && last2.every(x => x.score >= 85)) st.rag = 'GREEN';
  else if (score < 70 && st.rag === 'GREEN') st.rag = 'AMBER';
  save('t', id, st);
  if (last2.length === 2 && last2.every(x => x.score < 50)) {
    const tp = D.topics.find(t => t.id === id); const d = addDays(today(), 1); const cid = 'c'+uid();
    save('ct', cid, {date:d, start:'', end:'', mins:45, subject: tp.subject, title:`Extra practice: ${tp.sub}`, tasks:['Re-learn the topic from your notes','10 questions','Log a new test'], criteria:'Test 70%+', auto:true});
    toast(`Two low tests in a row – extra practice added for ${fmt(d)}.`);
  } else if (last2.length === 2 && last2.every(x => x.score >= 85)) toast('Two strong tests – topic is GREEN and leaves your memorisation lists.');
}

// ---------- exports ----------
function icsText(){
  const all = allTasks().filter(t => t.date >= today() && t.st !== 'done' && t.st !== 'skipped' && t.st !== 'backlog' && t.start);
  const dt = (d, t) => d.replace(/-/g,'') + 'T' + t.replace(':','') + '00';
  const e = s => String(s).replace(/[\\;,]/g, m => '\\'+m).replace(/\n/g,'\\n');
  const L = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//MATSEC Command Centre//EN','CALSCALE:GREGORIAN','X-WR-CALNAME:MATSEC study plan'];
  const stamp = new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d+/,'');
  const ev = (id, d, s, en, sum, desc, alarm) => { L.push('BEGIN:VEVENT','UID:'+id+'@matsec-cc','DTSTAMP:'+stamp,'DTSTART:'+dt(d,s),'DTEND:'+dt(d,en),'SUMMARY:'+e(sum),'DESCRIPTION:'+e(desc)); if (alarm!=null) L.push('BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:'+e(sum),'TRIGGER:-PT'+alarm+'M','END:VALARM'); L.push('END:VEVENT'); };
  for (const t of all) ev(t.id, t.date, t.start, t.end, `${sname(t.subject)}: ${t.title}`, [(t.tasks||[]).join(' • '), t.criteria?'Done when: '+t.criteria:''].filter(Boolean).join('\n'), 10);
  const days = [...new Set(all.map(t=>t.date))];
  for (const d of days) { ev('am-'+d, d, '08:30', '08:40', 'GOOD MORNING – open MATSEC Command Centre', 'Check today\'s sessions and overdue tasks.', 0); ev('pm-'+d, d, '20:15', '20:25', 'END OF DAY – tick what you finished', 'Open the app and run END OF DAY.', 0); }
  L.push('END:VCALENDAR'); return L.join('\r\n');
}
function mdText(){
  const all = allTasks(); const ss = subjectStats(all); const t = today();
  let m = `---\ntype: progress-export\nexported: ${t}\ndays_to_mocks: ${diff(t,cfg().mocks)}\n---\n# MATSEC progress – ${t}\n\n**${diff(t,cfg().mocks)} days to mocks.**\n\n## Subjects\n| Subject | Coverage | Sessions | RED | AMBER | GREEN |\n|---|---|---|---|---|---|\n`;
  for (const [k,x] of Object.entries(ss)) m += `| [[${sname(k)}]] | ${x.coverage}% | ${x.done}/${x.total} | ${x.red} | ${x.amber} | ${x.green} |\n`;
  m += `\n## Topic status\n`;
  for (const k in SUB()) { m += `\n### ${sname(k)}\n`; for (const tp of D.topics.filter(x=>x.subject===k)) m += `- [${(S.t[tp.id]?.rag)==='GREEN'?'x':' '}] ${tp.lo} – ${tp.sub} [status:: ${S.t[tp.id]?.rag||'RED'}]\n`; }
  m += `\n## Next 7 days\n`;
  for (let i = 0; i < 7; i++) { const d = addDays(t,i); const list = onDate(all,d); if (!list.length) continue; m += `\n### ${fmt(d,{weekday:'long',day:'numeric',month:'long'})}\n`; for (const x of list) m += `- [${x.st==='done'?'x':' '}] ${x.start||''}–${x.end||''} **${sname(x.subject)}**: ${x.title}\n`; }
  const od = all.filter(x=>statusOf(x)==='overdue'); if (od.length) { m += `\n## Overdue\n`; for (const x of od) m += `- [ ] ${x.date} ${sname(x.subject)}: ${x.title}\n`; }
  return m;
}
async function offer(filename, data){
  if (!downloads && !window.claude) { try { const b = new Blob([data], {type: filename.endsWith('.ics') ? 'text/calendar' : 'text/plain'}); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = filename; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); return; } catch(e) {} }
  if (!downloads) { modal(`<h2>${esc(filename)}</h2><p class="small">Downloads aren't available in this view. Copy the text instead:</p><textarea style="min-height:240px" readonly>${esc(data)}</textarea><div class="acts"><button data-act="copyta">Copy</button><button data-act="close">Close</button></div>`); return; }
  try { await downloads.save({filename, data}); } catch(e) { if (e?.code !== 'declined') toast('Could not save the file here – try opening the page in a browser.'); }
}

// ---------- reminders while open ----------
const notified = new Set();
setInterval(() => { if (!D) return; const all = allTasks(); const nm = nowMin();
  for (const t of onDate(all, today())) { if (!t.start || t.st) continue; const dm = toMin(t.start) - nm;
    if (dm >= 0 && dm <= 5 && !notified.has(t.id)) { notified.add(t.id); toast(`Starting at ${t.start}: ${sname(t.subject)} – ${t.title}`); } } }, 30000);

// ---------- routing & events ----------
function go(r){ route = r; if (location.hash !== '#'+r) location.hash = r; render(); }
function render(){
  if (!D) return; nav();
  const f = {home:pHome, today:pToday, calendar:pCalendar, subjects:pSubjects, syllabus:pSyllabus, papers:pPapers, mistakes:pMistakes, 'three-day':pThree, weekly:pWeekly, countdown:pCountdown, settings:pSettings}[route] || pHome;
  const y = window.scrollY; $('#view').innerHTML = f(); window.scrollTo(0, y);
}
addEventListener('hashchange', () => { const r = location.hash.slice(1) || 'home'; if (r !== route) { route = r; window.scrollTo(0,0); render(); } });
$('#mnav').addEventListener('change', e => go(e.target.value));
$('#cmdgo').addEventListener('click', () => { runCommand($('#cmdin').value); $('#cmdin').value = ''; });
$('#cmdin').addEventListener('keydown', e => { if (e.key === 'Enter') { runCommand(e.target.value); e.target.value = ''; } });
const find = id => allTasks().find(t => t.id === id);
document.addEventListener('change', e => {
  const el = e.target;
  if (el.id === 'trk') { trackFilter = el.value; render(); }
  if (el.id === 'restore' && el.files[0]) { el.files[0].text().then(txt => { try { const j = JSON.parse(txt); for (const c of CATS) if (j[c]) for (const k in j[c]) save(c, k, j[c][k]); toast('Backup restored.'); render(); } catch(err) { toast('That file is not a valid backup.'); } }); }
  if (el.dataset.act === 'step') { const t = find(el.dataset.id); const steps = [...(t.steps||[])]; steps[+el.dataset.i] = el.checked; setTask(t, {steps}); if ((t.tasks||[]).length && (t.tasks||[]).every((_,i)=>steps[i]) && t.st !== 'done') { markDone(t); toast('All steps done – session marked complete.'); render(); } }
  if (el.dataset.act === 'td') { const k = el.dataset.k; save('td', k, Object.assign({}, S.td[k], {[el.dataset.i]: el.checked})); render(); }
  if (el.dataset.act === 'wkt') { const w = el.dataset.w; const r = Object.assign({targets:{}, audit:{}}, S.wk[w]); r.targets = Object.assign({}, r.targets, {[el.dataset.i]: el.checked}); save('wk', w, r); }
});
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target; const v = id => $('#'+id)?.value?.trim() ?? '';
  if (f.id === 'ppform') { const m = parseFloat(v('pp-m')), tot = parseFloat(v('pp-tot')); if (isNaN(m) || !tot) { toast('Enter marks and total.'); return; }
    save('pp', 'p'+uid(), {subject:v('pp-s'), paper:v('pp-p'), year:v('pp-y'), session:v('pp-se'), date:v('pp-d'), time:v('pp-t'), marks:m, total:tot, lost:v('pp-lost'), corr:v('pp-c'), next:v('pp-n')});
    if (v('pp-n')) save('ct', 'c'+uid(), {date:v('pp-n'), start:'', end:'', mins:30, subject:v('pp-s'), title:`Revise lost marks: ${v('pp-p')||'past paper'} ${v('pp-y')}`, tasks:[`Redo: ${v('pp-lost')||'questions you lost marks on'}`], criteria:'All corrections done from memory'});
    toast('Attempt saved; revision added to '+fmt(v('pp-n')||today())+'.'); render(); }
  if (f.id === 'mkform') { if (!v('mk-q')) { toast('Write the question.'); return; } save('mk', 'm'+uid(), {subject:v('mk-s'), topic:v('mk-t'), question:v('mk-q'), mine:v('mk-a'), correct:v('mk-c'), expl:v('mk-e'), reason:v('mk-why'), retry:v('mk-r'), added: today()}); toast('Mistake logged.'); render(); }
  if (f.id === 'audit') { const w = wkSel || monday(today()); const r = Object.assign({targets:{}, audit:{}}, S.wk[w]); r.audit = AUDIT.map((_,i)=>v('au-'+i)); save('wk', w, r); toast('Audit saved.'); }
  if (f.id === 'examform') { const ex = {}; for (const k in SUB()) if (v('ex-'+k)) ex[k] = v('ex-'+k); save('cfg', 'main', {mocks: v('ex-m') || D.meta.mocks, exams: ex}); toast('Exam dates saved.'); render(); }
  if (f.id === 'smallform') { e.target.dispatchEvent(new CustomEvent('ok')); }
});
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, id = el.dataset.id;
  if (a === 'closebg') { if (e.target === el) closeModal(); return; }
  if (a !== 'step' && a !== 'td' && a !== 'wkt' && el.tagName !== 'INPUT') e.preventDefault();
  const t = id ? find(id) : null;
  switch (a) {
    case 'cmd': runCommand(el.dataset.c); break;
    case 'close': closeModal(); clearInterval(timerInt); break;
    case 'done': if (t) { markDone(t); closeModal(); toast('Nice – marked done.'); render(); } break;
    case 'undo': if (t) { setTask(t, {st:''}); render(); } break;
    case 'notdone': if (t) { const p = planCatchUp(allTasks(), [t]); modal(`<h2>Not done</h2><p>Reschedule <b>${esc(t.title)}</b>?</p>${p.placed[0]?`<p>Suggested: <b>${fmt(p.placed[0].d)}</b> (fits without overloading that day).</p><div class="acts"><button class="pri" data-act="moveto" data-id="${esc(t.id)}" data-d="${p.placed[0].d}">Move to ${fmt(p.placed[0].d)}</button>`:'<p>No day has room – swap it with a Tier 2 session or skip it.</p><div class="acts">'}<button data-act="swap" data-id="${esc(t.id)}">Swap with Tier 2</button><button data-act="skip" data-id="${esc(t.id)}">Skip it</button><button data-act="close">Keep as overdue</button></div>`); } break;
    case 'postpone': if (t) modal(`<h2>Postpone</h2><p>${esc(t.title)}</p><label for="pp-date">Move to</label><input type="date" id="pp-date" min="${today()}" value="${addDays(t.date<today()?today():t.date,1)}"><div class="acts"><button class="pri" data-act="movepick" data-id="${esc(t.id)}">Move</button><button data-act="close">Cancel</button></div>`); break;
    case 'movepick': { const d = $('#pp-date').value; if (t && d) { setTask(t, t.custom ? {date:d} : {moved:d}); closeModal(); toast('Moved to '+fmt(d)+'.'); render(); } break; }
    case 'moveto': if (t) { setTask(t, t.custom ? {date: el.dataset.d} : {moved: el.dataset.d, st:''}); closeModal(); toast('Moved to '+fmt(el.dataset.d)+'.'); render(); } break;
    case 'skip': if (t) { setTask(t, {st:'skipped'}); toast('Skipped (still visible on its day).'); closeModal(); render(); } break;
    case 'swap': swapIn(id); break;
    case 'dur': if (t) modal(`<h2>Change duration</h2><label for="du">Minutes</label><input id="du" type="number" min="10" max="240" step="5" value="${t.mins}"><div class="acts"><button class="pri" data-act="setdur" data-id="${esc(t.id)}">Save</button><button data-act="close">Cancel</button></div>`); break;
    case 'setdur': { const m = parseInt($('#du').value); if (t && m > 0) { setTask(t, {mins:m}); closeModal(); render(); } break; }
    case 'note': if (t) modal(`<h2>Note</h2><textarea id="nt">${esc(t.note||'')}</textarea><div class="acts"><button class="pri" data-act="setnote" data-id="${esc(t.id)}">Save</button><button data-act="close">Cancel</button></div>`); break;
    case 'setnote': if (t) { setTask(t, {note: $('#nt').value}); closeModal(); render(); } break;
    case 'delct': save('ct', id, null); render(); break;
    case 'restore': if (t) { const p = planCatchUp(allTasks(), [Object.assign({}, t, {date: today()})]); const d = p.placed[0]?.d || addDays(today(),1); setTask(t, {st:'', moved:d}); toast('Scheduled for '+fmt(d)+'.'); render(); } break;
    case 'addtask': modal(`<h2>Add personal task</h2><div class="formgrid"><div><label for="ct-t">Title</label><input id="ct-t"></div><div><label for="ct-s">Subject</label><select id="ct-s">${Object.keys(SUB()).map(k=>`<option value="${k}">${esc(sname(k))}</option>`).join('')}<option value="personal">Personal</option></select></div><div><label for="ct-d">Date</label><input id="ct-d" type="date" value="${el.dataset.d}"></div><div><label for="ct-st">Start</label><input id="ct-st" type="time"></div><div><label for="ct-m">Minutes</label><input id="ct-m" type="number" value="30"></div></div><div class="acts"><button class="pri" data-act="savect">Add</button><button data-act="close">Cancel</button></div>`); break;
    case 'savect': { const ti = $('#ct-t').value.trim(); if (!ti) { toast('Add a title.'); break; } const st = $('#ct-st').value, m = parseInt($('#ct-m').value)||30; save('ct', 'c'+uid(), {date:$('#ct-d').value, start:st, end: st? toHM(toMin(st)+m):'', mins:m, subject:$('#ct-s').value, title:ti}); closeModal(); render(); break; }
    case 'day': { const n = +el.dataset.n; viewDate = n === 0 ? today() : addDays(viewDate || today(), n); render(); break; }
    case 'openday': viewDate = el.dataset.d; go('today'); break;
    case 'calsel': calSel = el.dataset.d; render(); break;
    case 'wk': { const n = +el.dataset.n; wkSel = n === 0 ? monday(today()) : addDays(wkSel || monday(today()), n); render(); break; }
    case 'filt': trackFilter = el.dataset.s; go('syllabus'); break;
    case 'rag': { const r = el.dataset.r; const st = Object.assign({}, S.t[id]); const lt = (st.tests||[]).slice(-1)[0]; if (r === 'GREEN' && !(lt && lt.score >= 70)) { toast('Pass a test (70%+) first.'); break; } st.rag = r; save('t', id, st); render(); break; }
    case 'test': modal(`<h2>Log a test</h2><p>${esc(D.topics.find(x=>x.id===id)?.sub)}</p><label for="ts">Score (%)</label><input id="ts" type="number" min="0" max="100"><div class="acts"><button class="pri" data-act="savetest" data-id="${esc(id)}">Save</button><button data-act="close">Cancel</button></div>`); break;
    case 'savetest': { const sc = parseInt($('#ts').value); if (isNaN(sc)) break; logTest(id, Math.max(0, Math.min(100, sc))); closeModal(); render(); break; }
    case 'qr': { const T = window.__test; if (+el.dataset.v) T.right++; T.i++; showQ(); break; }
    case 'start': if (t) startModal(t, ''); break;
    case 'timer': { let left = +el.dataset.m * 60; clearInterval(timerInt); el.textContent = 'Running…'; timerInt = setInterval(() => { left--; const x = $('#tmr'); if (!x) { clearInterval(timerInt); return; } x.textContent = `${Math.floor(left/60)}:${pad(left%60)}`; if (left <= 0) { clearInterval(timerInt); x.textContent = 'Time! Take a break.'; } }, 1000); break; }
    case 'behind': behindModal(); break;
    case 'applyplan': { const p = window.__plan; for (const {x, d} of p.placed) setTask(x, x.custom ? {date:d} : {moved:d, st:''}); closeModal(); toast(`${p.placed.length} task${p.placed.length===1?'':'s'} rescheduled.`); render(); break; }
    case 'prioritise': prioritise(el.dataset.s); break;
    case 'doprio': doPrio(el.dataset.s); break;
    case 'eod': eodModal(); break;
    case 'saveeod': { for (const c of document.querySelectorAll('.eodc')) { const x = find(c.dataset.id); if (c.checked && x.st !== 'done') markDone(x); if (!c.checked && x.st === 'done') setTask(x, {st:''}); } save('eod', today(), {rating: $('#eod-r').value, text: $('#eod-t').value}); closeModal(); toast('Day reviewed.'); render(); break; }
    case 'mkok': save('mk', id, Object.assign({}, S.mk[id], {done:true})); render(); break;
    case 'mkno': save('mk', id, Object.assign({}, S.mk[id], {retry: addDays(today(),3), fails:(S.mk[id].fails||0)+1})); toast('Retry again in 3 days.'); render(); break;
    case 'delmk': save('mk', id, null); render(); break;
    case 'delpp': save('pp', id, null); render(); break;
    case 'schedweak': { const cnt = {}; const lb = {}; for (const m of Object.values(S.mk)) if (m.topic && !m.done) { const k = m.subject+'|'+m.topic.trim().toLowerCase(); cnt[k]=(cnt[k]||0)+1; lb[k] = lb[k] || m.topic.trim(); } let n = 0; for (const [k,c] of Object.entries(cnt)) if (c >= 2) { const [s] = k.split('|'); const tp = lb[k]; save('ct', 'c'+uid(), {date: addDays(today(),1+n), start:'', end:'', mins:40, subject:s, title:`Recurring weakness: ${tp}`, tasks:['Re-learn from notes','Redo every logged mistake on it','10 fresh questions'], criteria:'All logged mistakes now correct'}); n++; } toast(`${n} practice task${n===1?'':'s'} added.`); render(); break; }
    case 'ics': offer('matsec-study-plan.ics', icsText()); break;
    case 'md': offer(`MATSEC progress ${today()}.md`, mdText()); break;
    case 'mdcopy': try { await navigator.clipboard.writeText(mdText()); toast('Copied – paste into Obsidian.'); } catch(err) { offer(`MATSEC progress ${today()}.md`, mdText()); } break;
    case 'copyta': try { await navigator.clipboard.writeText($('#layer textarea').value); toast('Copied.'); } catch(err) { toast('Select the text and copy it.'); } break;
    case 'backup': offer(`matsec-backup-${today()}.json`, JSON.stringify(S)); break;
    case 'reset': modal('<h2>Reset everything?</h2><p>This clears all ticks, tests, papers, mistakes and settings. It cannot be undone.</p><div class="acts"><button class="pri" data-act="doreset">Yes, reset</button><button data-act="close">Cancel</button></div>'); break;
    case 'doreset': for (const c of CATS) for (const k of Object.keys(S[c])) save(c, k, null); closeModal(); render(); break;
  }
});

// ---------- boot ----------
async function boot(){
  loadLocal(); route = location.hash.slice(1) || 'home';
  try { const r = await fetch('data.json'); D = await r.json(); } catch(e) { $('#view').innerHTML = '<p>Could not load the plan data.</p>'; return; }
  render();
  window.claude?.hot?.snapshot?.(() => ({route}));
  connect();
}
boot();
}
