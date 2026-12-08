/*
 * Triage test suite.
 *
 *   npm test
 *
 * Loads index.html in jsdom and exercises the parser, the scoring model,
 * every view, the localStorage round-trip and the custom-store hook.
 * No browser, no network, no build step.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

let failures = 0;
let group = '';
function section(name) { group = name; console.log('\n' + name); }
function pass(name, cond, extra) {
  if (!cond) failures++;
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (extra ? '  — ' + extra : ''));
}

/* Build a page. `opts.storage` pre-seeds localStorage; `opts.store` installs
   a custom window.TRIAGE_STORE. Resolves once boot() has settled. */
function page(opts) {
  opts = opts || {};
  const errs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errs.push(e.message));

  const dom = new JSDOM(HTML, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://triage.test/',
    virtualConsole: vc,
    beforeParse(window) {
      if (opts.storage !== undefined) {
        window.localStorage.setItem('triage.v1', JSON.stringify(opts.storage));
      }
      if (opts.ls) {
        Object.keys(opts.ls).forEach(k => window.localStorage.setItem(k, opts.ls[k]));
      }
      if (opts.store) window.TRIAGE_STORE = opts.store(window);
    }
  });
  const w = dom.window;
  w.addEventListener('error', e => errs.push(e.message));
  return new Promise(resolve => {
    setTimeout(() => resolve({ w, errs, dom }), 400);
  });
}

const DAY = 86400000;

/* Typing fires an input event in a real browser; mirror that so the
   composer sees the tokens exactly as a person's keystrokes would. */
function type(w, text) {
  const q = w.document.getElementById('q');
  q.value = text;
  q.dispatchEvent(new w.Event('input', { bubbles: true }));
}
const addTask = w => text => {
  type(w, text);
  w.document.getElementById('q-add').click();
};
const chip = (w, label) =>
  Array.prototype.slice.call(w.document.querySelectorAll('.cchip'))
    .find(b => b.textContent === label);
const isOn = node => !!node && node.className.indexOf('on') >= 0;
const fromToken = node => !!node && node.className.indexOf('tok') >= 0;

(async () => {

/* ------------------------------------------------------------------ */
section('Fresh install');
{
  const { w, errs } = await page();
  pass('script runs without error', errs.length === 0, errs.join(' | '));
  pass('reaches ready state', w.S.mode === 'ready', w.S.mode);
  pass('seeds the default threads', w.S.threads.length === 4, 'n=' + w.S.threads.length);
  pass('has an Inbox thread', w.S.threads.some(t => t.id === 'inbox'));
  pass('starts with no tasks', w.S.tasks.length === 0);
  pass('writes a seed record to localStorage',
       !!w.localStorage.getItem('triage.v1'));
}

/* ------------------------------------------------------------------ */
section('Quick-add parser');
{
  const { w } = await page();
  const p = w.parseQuick;

  const a = p('draft the intro #main ~2h ^+6d !! * =hard');
  pass('title strips every token', a.title === 'draft the intro', JSON.stringify(a.title));
  pass('#thread', a.thread === 'main');
  pass('~2h is 120 minutes', a.estMins === 120);
  pass('^+6d resolves to a date', /^\d{4}-\d{2}-\d{2}$/.test(a.due || ''), a.due);
  pass('!! is critical', a.importance === 3);
  pass('* sets leverage', a.leverage === true);
  pass('=hard sets hardness', a.hardness === 'hard');

  pass('bare ~20 means minutes', p('x ~20').estMins === 20);
  pass('~1.5h means 90 minutes', p('x ~1.5h').estMins === 90);
  pass('~90m means 90 minutes', p('x ~90m').estMins === 90);
  pass('out-of-range estimate is left in the title',
       p('x ~900h').estMins === null && p('x ~900h').title === 'x ~900h');
  pass('unparseable token survives as text',
       p('buy ~bananas').title === 'buy ~bananas');

  pass('@t matches travel', p('x @t').context === 'travel');
  pass('@big matches bigscreen', p('x @big').context === 'bigscreen');
  pass('=s matches soft', p('x =s').hardness === 'soft');
  pass('single ! is important', p('x !').importance === 2);
  pass('exclamation inside a word is not a token',
       p('ship it!!').importance === 1 && p('ship it!!').title === 'ship it!!');

  const b = p('email the registrar ~10m ?Dr Mehta');
  pass('? captures the rest of the line', b.blockedBy === 'Dr Mehta', b.blockedBy);
  pass('? does not eat earlier tokens', b.estMins === 10);

  pass('a date with no = defaults to soft', p('x ^+3d').hardness === 'soft');
  pass('no date means no hardness', p('x').hardness === null);
  pass('weekday resolves', /^\d{4}-\d{2}-\d{2}$/.test(p('x ^mon').due || ''));
  pass('month-day resolves', /^\d{4}-\d{2}-\d{2}$/.test(p('x ^dec5').due || ''));
  pass('ISO date resolves', p('x ^2027-03-09').due === '2027-03-09');
}

/* ------------------------------------------------------------------ */
section('Scoring model');
{
  const { w } = await page();
  const base = {
    id: 'x', title: 't', thread: 'main', estMins: 120, importance: 1,
    leverage: false, status: 'open', hardness: 'hard',
    createdAt: new Date().toISOString(), touchedAt: new Date().toISOString()
  };
  const at = d => w.todayStr(new Date(Date.now() + d * DAY));
  const sc = o => w.score(Object.assign({}, base, o)).total;

  pass('no deadline scores at or near zero', sc({ due: null, hardness: 'none' }) < 10,
       String(sc({ due: null, hardness: 'none' })));
  pass('nearer deadline scores higher', sc({ due: at(2) }) > sc({ due: at(30) }),
       sc({ due: at(2) }) + ' vs ' + sc({ due: at(30) }));
  pass('hard beats soft', sc({ due: at(5) }) > sc({ due: at(5), hardness: 'soft' }));
  pass('soft beats self-imposed',
       sc({ due: at(5), hardness: 'soft' }) > sc({ due: at(5), hardness: 'none' }));
  pass('critical beats normal', sc({ due: at(5), importance: 3 }) > sc({ due: at(5) }));
  pass('leverage lifts the score', sc({ due: at(5), leverage: true }) > sc({ due: at(5) }));
  pass('overdue outranks due today', sc({ due: at(-2) }) > sc({ due: at(0) }));
  pass('a bigger job is more urgent at the same deadline',
       sc({ due: at(4), estMins: 600 }) > sc({ due: at(4), estMins: 30 }),
       sc({ due: at(4), estMins: 600 }) + ' vs ' + sc({ due: at(4), estMins: 30 }));
  pass('score never exceeds 100', sc({ due: at(-90), importance: 3, leverage: true }) <= 100);
  pass('score never goes below 0', sc({ due: null, hardness: 'none' }) >= 0);
  pass('explanation itemises the contributions',
       w.score(Object.assign({}, base, { due: at(3), importance: 3, leverage: true }))
        .parts.length >= 3);
}

/* ------------------------------------------------------------------ */
section('Thread defaults and routing');
{
  const { w } = await page();
  const add = addTask(w);

  add('write the lit review #main');
  add('file the expenses #admin ~15m');
  add('no tag at all');

  const byTitle = t => w.S.tasks.find(x => x.title.indexOf(t) === 0);
  pass('depth inherited from thread', w.eff(byTitle('write the lit'), 'depth') === 'deep');
  pass('context inherited from thread', w.eff(byTitle('write the lit'), 'context') === 'bigscreen');
  pass('admin thread yields admin depth', w.eff(byTitle('file the'), 'depth') === 'admin');
  pass('an untagged task lands in Inbox', byTitle('no tag').thread === 'inbox',
       byTitle('no tag').thread);

  add('rewrite it #main @travel');
  pass('an explicit context overrides the thread default',
       w.eff(byTitle('rewrite it'), 'context') === 'travel');
}

/* ------------------------------------------------------------------ */
section('Views and day plan');
{
  const { w } = await page();
  const add = addTask(w);

  add('prove the convergence lemma #main ~3h ^+5d =hard !!');
  add('refactor the loader #second ~2h ^+12d');
  add('expenses #admin ~15m !');
  add('ask for the dataset #main ~10m * ?the data office');

  const plan = w.todayPlan();
  pass('a lead task is chosen', !!plan.lead);
  pass('the lead is deep work', w.eff(plan.lead.t, 'depth') === 'deep');
  pass('the lead is not repeated below',
       plan.next.concat(plan.batch).every(r => r.t.id !== plan.lead.t.id));
  pass('admin is batched separately', plan.batch.length >= 1);
  pass('the hero shows the lead title',
       w.document.querySelector('.hero-title').textContent === plan.lead.t.title);

  pass('a blocked task is out of the actionable set',
       w.actionable().every(t => t.blockedBy !== 'the data office'));

  ['today', 'queue', 'waiting', 'threads', 'review', 'done'].forEach(v => {
    w.S.view = v;
    let ok = true, msg = '';
    try { w.render(); } catch (e) { ok = false; msg = e.message; }
    pass('renders the ' + v + ' view',
         ok && w.document.getElementById('main').childNodes.length > 0, msg);
  });

  w.S.view = 'waiting'; w.render();
  pass('waiting view lists the blocked task',
       w.document.getElementById('main').textContent.indexOf('ask for the dataset') >= 0);

  w.S.view = 'today'; w.S.ctx = 'travel'; w.render();
  const ids = [w.todayPlan().lead].concat(w.todayPlan().next)
    .filter(Boolean).map(r => r.t.id);
  const bigscreen = w.S.tasks.find(t => t.title.indexOf('prove the') === 0);
  pass('the travel filter hides big-screen work', !ids.includes(bigscreen.id));
}

/* ------------------------------------------------------------------ */
section('Editing');
{
  const { w } = await page();
  addTask(w)('skim the Hansen paper #main ~90m');
  const t = w.S.tasks[0];
  pass('an off-bucket estimate is stored exactly', t.estMins === 90);

  w.S.editing = t.id; w.render();
  const sheet = w.document.querySelector('.sheet');
  const sel = sheet.querySelectorAll('select');
  pass('the edit form offers the stored estimate', Number(sel[1].value) === 90, sel[1].value);
  pass('the edit form preselects the thread', sel[0].value === 'main', sel[0].value);

  Array.prototype.slice.call(sheet.querySelectorAll('button'))
    .find(b => b.textContent === 'Save changes').click();
  pass('saving an untouched form changes nothing',
       t.estMins === 90 && t.thread === 'main', t.estMins + '/' + t.thread);

  w.toggleDone(t);
  pass('completing stamps a time', t.status === 'done' && !!t.completedAt);
  pass('a completed task leaves the actionable set',
       w.actionable().every(x => x.id !== t.id));
}

/* ------------------------------------------------------------------ */
section('Composer — collapsed by default');
{
  const { w, errs } = await page();
  const toggle = w.document.getElementById('composer-toggle');
  const box = w.document.getElementById('composer');
  const label = w.document.getElementById('ct-label');

  pass('the chip rows start collapsed', box.className.indexOf('open') < 0, box.className);
  pass('aria-expanded starts false', toggle.getAttribute('aria-expanded') === 'false');
  pass('the collapsed row names what is inside',
       label.textContent === 'Thread, time, deadline, flags', label.textContent);

  toggle.click();
  pass('clicking expands it', box.className.indexOf('open') >= 0);
  pass('aria-expanded follows', toggle.getAttribute('aria-expanded') === 'true');
  pass('the choice is remembered', w.localStorage.getItem('triage.ui.composerOpen') === '1');

  toggle.click();
  pass('clicking again collapses it', box.className.indexOf('open') < 0);
  pass('the collapse is remembered too',
       w.localStorage.getItem('triage.ui.composerOpen') === '0');

  // a draft stays legible while collapsed
  type(w, 'read the paper ~2h ^tom !!');
  pass('it stays collapsed when tokens are typed', box.className.indexOf('open') < 0);
  pass('the collapsed row summarises the draft',
       label.textContent.indexOf('2h') >= 0 &&
       label.textContent.indexOf('critical') >= 0, label.textContent);
  pass('the summary is styled as set', label.className.indexOf('set') >= 0);

  w.document.getElementById('q-add').click();
  pass('the summary resets after adding',
       label.textContent === 'Thread, time, deadline, flags', label.textContent);
  pass('no errors from the toggle', errs.length === 0, errs.join(' | '));
}

/* ------------------------------------------------------------------ */
section('Composer — a remembered preference reopens it');
{
  const { w } = await page({ ls: { 'triage.ui.composerOpen': '1' } });
  pass('it opens expanded when that was the last choice',
       w.document.getElementById('composer').className.indexOf('open') >= 0);
  pass('and aria-expanded matches',
       w.document.getElementById('composer-toggle').getAttribute('aria-expanded') === 'true');
}

/* ------------------------------------------------------------------ */
section('Composer — tapping instead of typing');
{
  const { w, errs } = await page();
  const q = w.document.getElementById('q');
  w.document.getElementById('composer-toggle').click();   // open it, as a user would

  pass('chips are rendered', w.document.querySelectorAll('.cchip').length === 16,
       String(w.document.querySelectorAll('.cchip').length));
  pass('thread select defaults to Inbox',
       w.document.querySelector('#composer select').value === 'inbox');
  pass('the deadline row is hidden until a date is set',
       w.document.querySelectorAll('.crow.hide').length === 1);

  chip(w, '2h').click();
  pass('tapping a time chip sets the draft', w.S.draft.estMins === 120);
  pass('the tapped chip is marked on', isOn(chip(w, '2h')));
  pass('a chip set by tapping is not marked as token-sourced', !fromToken(chip(w, '2h')));

  chip(w, '2h').click();
  pass('tapping the same chip again clears it', w.S.draft.estMins === null);
  pass('the chip stops being marked', !isOn(chip(w, '2h')));

  chip(w, 'Tomorrow').click();
  pass('tapping a when chip sets a date', /^\d{4}-\d{2}-\d{2}$/.test(w.S.draft.due || ''),
       w.S.draft.due);
  pass('a date defaults to a soft deadline', w.S.draft.hardness === 'soft');
  pass('the deadline row appears once a date exists',
       w.document.querySelectorAll('.crow.hide').length === 0);
  chip(w, 'Hard').click();
  pass('deadline hardness is tappable', w.S.draft.hardness === 'hard');

  chip(w, 'Critical').click();
  chip(w, 'Unblocks work').click();
  pass('flags are tappable', w.S.draft.importance === 3 && w.S.draft.leverage === true);

  type(w, 'finish the proof');
  w.document.getElementById('q-add').click();
  const t = w.S.tasks[0];
  pass('a tapped-together task is created', !!t && t.title === 'finish the proof');
  pass('it carries the tapped estimate default', t.estMins === 45);
  pass('it carries the tapped deadline', t.due === w.todayStr(new Date(Date.now() + DAY)));
  pass('it carries the tapped hardness', t.hardness === 'hard');
  pass('it carries the tapped flags', t.importance === 3 && t.leverage === true);
  pass('it lands in the default thread', t.thread === 'inbox');

  pass('the confirmation names the thread',
       w.document.getElementById('q-added').textContent.indexOf('Inbox') >= 0,
       w.document.getElementById('q-added').textContent.trim().slice(0, 70));
  pass('the draft resets after adding',
       w.S.draft.estMins === null && w.S.draft.due === null &&
       w.S.draft.importance === 1 && w.S.draft.leverage === false);
  pass('the text box is cleared', q.value === '');
}

/* ------------------------------------------------------------------ */
section('Composer — typing and tapping are one mechanism');
{
  const { w, errs } = await page();

  type(w, 'read the paper ~2h');
  pass('a typed token lights its chip', isOn(chip(w, '2h')));
  pass('a token-set chip is marked as coming from the text', fromToken(chip(w, '2h')));

  type(w, 'read the paper');
  pass('deleting the token releases the chip', !isOn(chip(w, '2h')), String(w.S.draft.estMins));
  pass('and clears the draft field', w.S.draft.estMins === null);

  type(w, 'read the paper ~2h');
  chip(w, '45m').click();
  pass('tapping a chip overrides the typed token', w.S.draft.estMins === 45);
  pass('and strips the conflicting token from the text',
       w.document.getElementById('q').value === 'read the paper',
       JSON.stringify(w.document.getElementById('q').value));
  pass('so the text and the chips cannot disagree',
       isOn(chip(w, '45m')) && !isOn(chip(w, '2h')));

  type(w, 'email Mehta ?Dr Mehta');
  pass('a waiting-on token fills the field',
       w.document.querySelector('.cblock').value === 'Dr Mehta',
       w.document.querySelector('.cblock').value);

  w.document.getElementById('q-add').click();
  pass('the resulting task is blocked', w.S.tasks[0].blockedBy === 'Dr Mehta');
  pass('and the title excludes the token', w.S.tasks[0].title === 'email Mehta');
  pass('no errors across the composer', errs.length === 0, errs.join(' | '));
}

/* ------------------------------------------------------------------ */
section('Safety');
{
  const { w, errs } = await page();
  addTask(w)('<img src=x onerror=alert(1)> #main');
  w.S.view = 'queue'; w.render();
  const main = w.document.getElementById('main');
  pass('task text is never parsed as markup', main.querySelectorAll('img').length === 0);
  pass('task text is shown verbatim', main.textContent.indexOf('<img src=x') >= 0);

  const before = w.S.tasks.length;
  addTask(w)('#main ~2h');
  pass('a line of tokens with no name is rejected', w.S.tasks.length === before);
  pass('no errors thrown throughout', errs.length === 0, errs.join(' | '));
}

/* ------------------------------------------------------------------ */
section('localStorage round-trip');
{
  const { w } = await page();
  addTask(w)('persist me #main ~45m ^+4d');
  const raw = w.localStorage.getItem('triage.v1');
  pass('the write reaches localStorage', !!raw);
  const saved = JSON.parse(raw);
  pass('the task is in the saved record',
       saved.tasks.length === 1 && saved.tasks[0].title === 'persist me');
  pass('threads are saved alongside', Array.isArray(saved.threads) && saved.threads.length === 4);

  const restored = await page({ storage: saved });
  pass('a reload restores the task',
       restored.w.S.tasks.length === 1 && restored.w.S.tasks[0].title === 'persist me');
  pass('a reload restores the threads', restored.w.S.threads.length === 4);
  pass('a reload reaches ready state', restored.w.S.mode === 'ready', restored.w.S.mode);

  const corrupt = await page({ storage: 'not an object' });
  pass('a corrupt record falls back to defaults rather than crashing',
       corrupt.w.S.threads.length === 4 && corrupt.errs.length === 0);
}

/* ------------------------------------------------------------------ */
section('Custom store hook');
{
  const calls = [];
  let pushChange = null;
  const { w, errs } = await page({
    store: () => ({
      load() {
        calls.push('load');
        return Promise.resolve({
          tasks: [{ id: 'r1', title: 'from the remote store', thread: 'work',
                    estMins: 60, importance: 1, status: 'open',
                    createdAt: new Date().toISOString() }],
          threads: [{ id: 'work', name: 'Work', slug: 'work', weight: 2,
                      defDepth: 'deep', defContext: 'anywhere', archived: false }],
          settings: { deepHoursPerDay: 5, usableHoursPerWeek: 40 }
        });
      },
      saveTask(t) { calls.push('saveTask:' + t.title); return Promise.resolve(); },
      deleteTask(id) { calls.push('deleteTask'); return Promise.resolve(); },
      saveThread() { calls.push('saveThread'); return Promise.resolve(); },
      saveSettings() { calls.push('saveSettings'); return Promise.resolve(); },
      subscribe(cb) { calls.push('subscribe'); pushChange = cb; }
    })
  });

  pass('a custom store is used instead of localStorage', calls[0] === 'load');
  pass('its data is loaded', w.S.tasks.length === 1 && w.S.tasks[0].id === 'r1');
  pass('its threads replace the defaults',
       w.S.threads.length === 1 && w.S.threads[0].id === 'work');
  pass('its settings are applied', w.S.settings.deepHoursPerDay === 5);
  pass('nothing was written to localStorage',
       w.localStorage.getItem('triage.v1') === null);
  pass('subscribe is called when provided', calls.includes('subscribe'));

  addTask(w)('a new local task #work ~30m');
  pass('saveTask is forwarded to the custom store',
       calls.some(c => c.indexOf('saveTask:a new local task') === 0), calls.join(','));

  pushChange({
    tasks: [{ id: 'r2', title: 'pushed from elsewhere', thread: 'work',
              estMins: 30, importance: 1, status: 'open',
              createdAt: new Date().toISOString() }],
    threads: w.S.threads, settings: w.S.settings
  });
  pass('a remote change is applied',
       w.S.tasks.length === 1 && w.S.tasks[0].id === 'r2', String(w.S.tasks.length));
  pass('no errors from the custom store path', errs.length === 0, errs.join(' | '));
}

/* ------------------------------------------------------------------ */
section('A rejected save is surfaced, not swallowed');
{
  const { w } = await page({
    store: () => ({
      load: () => Promise.resolve({ tasks: [], threads: [
        { id: 'work', name: 'Work', slug: 'work', weight: 1,
          defDepth: 'medium', defContext: 'anywhere', archived: false }], settings: {} }),
      saveTask: () => Promise.reject(new Error('the server said no')),
      deleteTask: () => Promise.resolve(),
      saveThread: () => Promise.resolve(),
      saveSettings: () => Promise.resolve()
    })
  });
  addTask(w)('will not save #work');
  await new Promise(r => setTimeout(r, 60));
  const banner = w.document.getElementById('banner-slot').textContent;
  pass('the failure is shown to the user', banner.indexOf('the server said no') >= 0,
       JSON.stringify(banner.slice(0, 90)));
  pass('the task stays on screen', w.S.tasks.length === 1);
}

/* ------------------------------------------------------------------ */
console.log('\n' + (failures ? failures + ' CHECK(S) FAILED' : 'All checks passed.'));
process.exit(failures ? 1 : 0);

})().catch(e => { console.error(e); process.exit(1); });
