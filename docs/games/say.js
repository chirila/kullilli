/* Say it: hear a word, record yourself saying it, then hear the dictionary recording and yours one after the
   other, to hear the difference.  Words: random (all words with recordings, or one topic), the reader's study
   list, or words they choose with a search box (remembered as g.saywords).
   Recordings stay in the browser: nothing is uploaded or saved, and each one is thrown away when the next word
   comes up or the reader leaves the page.  The microphone is switched on only while recording.
   One game of the Learn tab (see core.js). To remove it, delete this file and say.css and rebuild. */
'use strict';
(() => {
  const { esc, shuffle, hw, gloss, segHTML, wireBar, finishHTML, inTopic, topics, say, focusIfKey, autoplayHTML } = window.DictGames.kit;
  let ctx;
  const ROUND = 10, MAX_SECONDS = 10, GAP_MS = 500;
  const AFFIX = new Set(['prefix', 'suffix', 'clitic']);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const canRecord = () => !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  const autoOn = () => ctx.store.get('g.autoplay', '1') === '1';
  const meaning = it => gloss(it) || (it.c.senses || []).flatMap(s => s.gl || [])[0] || '';
  const audioURL = file => 'audio/' + encodeURIComponent(file);

  // which words: every word with a recording can be practised; random rounds leave out affixes, variant spellings
  // and sub-entries
  const recorded = () => ctx.items.filter(it => it.c.audio);
  const randomPool = code => recorded().filter(it => !it.parent && !it.c.see && !AFFIX.has(it.c.cls) && inTopic(it, code));
  const chosenIds = () => { try { const a = JSON.parse(ctx.store.get('g.saywords', '[]')); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
  const setChosen = ids => ctx.store.set('g.saywords', JSON.stringify(ids));
  function chosenItems() {
    const byId = new Map(recorded().map(it => [it.id, it]));
    return chosenIds().map(id => byId.get(id)).filter(Boolean);
  }
  /** up to n words, no two with the same recording or spelling */
  function pickN(list, n) {
    const out = [], seen = new Set();
    for (const it of shuffle(list)) {
      const a = it.c.audio, w = hw(it).toLowerCase();
      if (seen.has(a) || seen.has('w:' + w)) continue;
      seen.add(a); seen.add('w:' + w); out.push(it);
      if (out.length === n) break;
    }
    return out;
  }

  // ---- playing: one player for the dictionary recordings and the reader's own; a list of steps plays in turn,
  //      lighting up each step's button while it plays.  Pressing a playing button again stops it.
  const player = new Audio();
  let queue = [], lit = null, gapTimer = null;
  function stopPlaying() {
    clearTimeout(gapTimer);
    queue = [];
    player.pause();
    if (lit) lit.classList.remove('playing');
    lit = null;
  }
  function playNext() {
    if (lit) lit.classList.remove('playing');
    lit = null;
    const step = queue.shift();
    if (!step) return;
    lit = step.btn || null;
    if (lit) lit.classList.add('playing');
    player.src = step.src;
    player.play().catch(() => stopPlaying());
  }
  player.addEventListener('ended', () => {
    if (!queue.length) { stopPlaying(); return; }
    if (lit) lit.classList.remove('playing');
    gapTimer = setTimeout(playNext, GAP_MS);
  });
  player.addEventListener('error', stopPlaying);
  function playSteps(steps) { stopPlaying(); queue = steps.filter(s => s.src); playNext(); }
  // the rest of the site has its own player (word cards at the end of a round): don't play over it
  document.addEventListener('click', e => { if (e.target.closest('[data-audio]')) stopPlaying(); }, true);

  // ---- recording -----------------------------------------------------------------------------------
  let rec = null, stream = null, starting = false, token = 0, mine = null, tickTimer = null, maxTimer = null, autoTimer = null;
  function release() { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; }
  function dropMine() { if (mine) URL.revokeObjectURL(mine); mine = null; }
  /** stop everything: playing, recording, the microphone, and throw away the reader's recording */
  function stopAll() {
    token++;
    stopPlaying();
    clearTimeout(autoTimer);
    clearInterval(tickTimer);
    clearTimeout(maxTimer);
    if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch (e) { /* already stopped */ } }
    rec = null;
    starting = false;
    release();
    dropMine();
  }
  // leaving the game (another page, another tab of the site, closing the page) switches the microphone off
  let curRoot = null;
  window.addEventListener('hashchange', () => setTimeout(() => { if (curRoot && !curRoot.isConnected) { stopAll(); curRoot = null; } }, 0));
  window.addEventListener('pagehide', stopAll);

  const MIC_ERRORS = {
    NotAllowedError: 'The microphone is blocked for this site. Allow it in your browser’s settings (on a computer, try the icon ' +
      'next to the web address), then press Record again.',
    SecurityError: 'The browser won’t let this page use the microphone.',
    NotFoundError: 'No microphone was found. Plug one in, or use a phone or tablet.',
    OverconstrainedError: 'No microphone was found. Plug one in, or use a phone or tablet.',
    NotReadableError: 'The microphone is busy: another app may be using it. Close that app and try again.',
  };

  const micSVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect class="fill" x="9" y="2.5" width="6" height="12" rx="3"/>' +
    '<path class="line" d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></svg>';
  const stopSVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect class="fill" x="6" y="6" width="12" height="12" rx="2"/></svg>';
  const spkSVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="spk" d="M3 9.5v5h4l5 4v-13l-5 4H3z"/>' +
    '<path class="wave" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>';

  // ---- the page: settings bar, then the words (or, for "Words I choose", the search box) ----------------
  function sayit(root) {
    stopAll();
    curRoot = root;
    const src = ctx.store.get('g.saysrc', 'random');
    const sm = ctx.study.map();
    const studyAll = ctx.items.filter(it => has(sm, it.id)), studyRec = studyAll.filter(it => it.c.audio);
    const tops = topics({ topic: '', which: 'all', audio: true }).map(t => Object.assign(t, { n: randomPool(t.code).length }));
    let topic = ctx.store.get('g.saytopic', '');
    if (topic && !tops.some(t => t.code === topic)) topic = '';
    const topicHTML = `<label class="gsel">Topic <select data-g="saytopic"><option value="">All words (${randomPool('').length})</option>` +
      tops.map(t => `<option value="${t.code}"${t.code === topic ? ' selected' : ''}>${'  '.repeat(t.code.split('.').length - 1)}` +
        `${esc(t.name)} (${t.n})</option>`).join('') + '</select></label>';
    const okRec = canRecord();

    root.innerHTML = '<h2 class="gtitle">Say it</h2>' +
      `<p class="gintro">Listen to a ${esc(ctx.lang)} word, record yourself saying it, then hear the dictionary recording and yours ` +
      'one after the other, to hear the difference.</p>' +
      '<p class="gnote sy-privacy">Your recordings stay on this device. They are not sent anywhere or saved, and each one is ' +
      'deleted when you go on to the next word. The microphone is only on while you are recording.</p>' +
      (okRec ? '' : '<p class="gnote sy-warn">' + (window.isSecureContext === false
        ? 'Recording only works when the site is opened from its secure (https) address.'
        : 'This browser can’t record sound, so you can listen but not record. Try a recent Chrome, Safari, Firefox or Edge.') + '</p>') +
      '<div class="game-bar">' +
      segHTML('saysrc', 'Words', src, [['random', 'Random words'], ['study', `My study list (${studyRec.length})`],
        ['chosen', `Words I choose (${chosenItems().length})`]]) +
      (src === 'random' ? topicHTML : '') + autoplayHTML() +
      `<button type="button" class="gbtn" data-g="new"${src === 'chosen' ? ' hidden>Change words' : '>New round'}</button></div>` +
      '<div class="gplay"></div>';
    wireBar(root, () => sayit(root));
    const play = root.querySelector('.gplay');

    if (src === 'chosen') { picker(root, play); return; }
    if (src === 'study') {
      if (!studyRec.length) {
        play.innerHTML = `<p class="empty">${studyAll.length ? `None of the ${plural(studyAll.length, 'word')} in your study list has a recording.`
          : 'Your study list is empty.'} Add words with the bookmark button on any word card or entry ` +
          '(<a href="#/mylist">see your list</a>), or choose <strong>Random words</strong> or <strong>Words I choose</strong>.</p>';
        return;
      }
      practice(root, play, pickN(studyRec, ROUND), () => sayit(root));
      return;
    }
    const words = pickN(randomPool(topic), ROUND);
    if (!words.length) { play.innerHTML = '<p class="empty">There are no words with recordings in this topic. Choose another topic.</p>'; return; }
    practice(root, play, words, () => sayit(root));
  }

  // ---- one word at a time: 1 listen, 2 say it, 3 compare ----------------------------------------------
  function practice(root, play, words, again) {
    let k = 0;
    const n = words.length;
    const $ = sel => play.querySelector(sel);
    const nb = root.querySelector('.game-bar [data-g="new"]');
    if (nb) nb.hidden = false;                           // "Change words" is hidden while choosing them
    function show() {
      stopAll();
      const it = words[k], m = meaning(it);
      play.innerHTML = `<p class="gstat">Word ${k + 1} of ${n}</p>` +
        `<div class="sy-word"><span class="sy-hw v">${esc(hw(it))}</span>${m ? `<span class="sy-gl">${esc(m)}</span>` : ''}` +
        `${ctx.R.studyBtn(it)}</div>` +
        '<ol class="sy-steps">' +
        '<li class="sy-step"><span class="sy-lab"><span class="sy-n" aria-hidden="true">1</span>Listen</span>' +
        `<button type="button" class="play big sy-play" data-pr="dict" aria-label="Listen to ${esc(hw(it))}"` +
        `${autoOn() ? '' : ' data-autofocus'}>${spkSVG}</button></li>` +
        '<li class="sy-step"><span class="sy-lab"><span class="sy-n" aria-hidden="true">2</span>Say it</span>' +
        `<button type="button" class="sy-rec" data-pr="rec"${canRecord() ? '' : ' disabled'}${autoOn() ? ' data-autofocus' : ''}>` +
        `${micSVG}<span>Record</span></button><span class="sy-time" aria-hidden="true"></span></li>` +
        '<li class="sy-step"><span class="sy-lab"><span class="sy-n" aria-hidden="true">3</span>Compare</span><div class="sy-cmp">' +
        `<button type="button" class="sy-cbtn" data-pr="dict2">${spkSVG}<span>Dictionary</span></button>` +
        `<button type="button" class="sy-cbtn" data-pr="mine" disabled>${spkSVG}<span>You</span></button>` +
        `<button type="button" class="sy-cbtn" data-pr="both" disabled>${spkSVG}<span>Both, one after the other</span></button>` +
        '</div></li></ol><p class="sy-msg"></p>' +
        `<div class="gnext"><button type="button" class="gbtn primary" data-next>${k + 1 < n ? 'Next word' : 'Finish'}</button></div>`;
      if (autoOn()) autoTimer = setTimeout(() => { if (!rec && !starting) playDict(); }, 300);
    }
    const msg = (text, spoken = text) => { const el = $('.sy-msg'); if (el) el.textContent = text; say(spoken, 'say'); };
    const playDict = () => playSteps([{ src: audioURL(words[k].c.audio), btn: $('[data-pr="dict"]') }]);
    const playBoth = () => playSteps([{ src: audioURL(words[k].c.audio), btn: $('[data-pr="dict2"]') }, { src: mine, btn: $('[data-pr="mine"]') }]);

    // the record button: Record → Stop (while recording) → Record again
    function setRec(state) {
      const b = $('[data-pr="rec"]');
      if (!b) return;
      b.classList.toggle('on', state === 'on');
      b.innerHTML = (state === 'on' ? stopSVG : micSVG) + `<span>${state === 'on' ? 'Stop' : state === 'again' ? 'Record again' : 'Record'}</span>`;
      if (state !== 'on') $('.sy-time').textContent = '';
    }
    async function startRec() {
      if (rec || starting) return;
      stopPlaying();
      starting = true;
      const mineToken = ++token;
      let s;
      try { s = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      catch (e) { starting = false; msg(MIC_ERRORS[e.name] || `Recording didn’t start (${e.name || e}).`); return; }
      if (mineToken !== token) { s.getTracks().forEach(t => t.stop()); return; }      // left the word while the browser was asking
      stream = s;
      let r;
      try { r = new MediaRecorder(stream); } catch (e) { starting = false; release(); msg('This browser can’t record sound.'); return; }
      const chunks = [];
      r.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      r.onstart = () => {
        starting = false;
        const t0 = Date.now();
        setRec('on');
        msg('Recording… say the word, then press Stop.', 'Recording. Say the word, then press Stop.');
        tickTimer = setInterval(() => { const el = $('.sy-time'); if (el) el.textContent = `${Math.floor((Date.now() - t0) / 1000)} s`; }, 250);
        maxTimer = setTimeout(() => { if (rec === r && r.state === 'recording') { r.stop(); } }, MAX_SECONDS * 1000);
      };
      r.onstop = () => {
        clearInterval(tickTimer);
        clearTimeout(maxTimer);
        release();
        if (mineToken !== token) return;                 // the word changed or the reader left: throw it away
        const long = Date.now() - r.startedAt >= MAX_SECONDS * 1000 - 50;
        rec = null;
        const blob = new Blob(chunks, { type: (chunks[0] && chunks[0].type) || r.mimeType || 'audio/webm' });
        if (!blob.size) { setRec('idle'); msg('Nothing was recorded. Try again.'); return; }
        dropMine();
        mine = URL.createObjectURL(blob);
        setRec('again');
        $('[data-pr="mine"]').disabled = false;
        $('[data-pr="both"]').disabled = false;
        const stopped = long ? `Stopped after ${MAX_SECONDS} seconds. ` : '';
        if (autoOn()) { msg(`${stopped}Now listen: the dictionary first, then you.`); playBoth(); }
        else msg(`${stopped}Recorded. Press “Both” to hear the dictionary and then yourself.`);
      };
      r.onerror = () => { stopAll(); setRec('idle'); msg('Recording stopped because of a problem with the microphone.'); };
      rec = r;
      r.startedAt = Date.now();
      try { r.start(); } catch (e) { rec = null; starting = false; release(); msg('Recording didn’t start.'); }
    }

    play.onclick = e => {
      if (e.target.closest('[data-again]')) { again(); return; }
      if (e.target.closest('[data-next]')) {
        k++;
        if (k < n) show();
        else { stopAll(); play.innerHTML = finishHTML(`You practised ${plural(n, 'word')}.`, words); }
        return;
      }
      const b = e.target.closest('[data-pr]');
      if (!b || b.disabled) return;
      const what = b.dataset.pr;
      if (what === 'rec') {
        if (rec && rec.state === 'recording') rec.stop();
        else startRec();
        return;
      }
      if (rec || starting) return;                         // no playing while recording
      if (b.classList.contains('playing')) { stopPlaying(); return; }
      if (what === 'dict') playDict();
      else if (what === 'dict2') playSteps([{ src: audioURL(words[k].c.audio), btn: b }]);
      else if (what === 'mine') playSteps([{ src: mine, btn: b }]);
      else if (what === 'both') playBoth();
    };
    show();
  }

  // ---- "Words I choose": find words with the site's search and collect them ----------------------------
  function picker(root, play) {
    const S = window.BardiSearch;
    play.innerHTML = '<div class="sy-pick">' +
      `<label class="sy-find">Find a word <input type="search" data-sy-q data-autofocus autocomplete="off" spellcheck="false" ` +
      `placeholder="${esc(ctx.lang)} or English"></label>` +
      '<p class="gnote" data-sy-info>Type a word, then tap the ones you want to practise. Only words with recordings are listed.</p>' +
      '<ul class="sy-res" data-sy-res></ul>' +
      '<h3 class="section-title">Your words <small data-sy-n></small></h3><div class="sy-chips" data-sy-chips></div>' +
      '<div class="share-row"><button type="button" class="gbtn primary" data-sy-start>Start</button>' +
      '<button type="button" class="gbtn" data-sy-clear>Clear the list</button></div></div>';
    const q = play.querySelector('[data-sy-q]'), res = play.querySelector('[data-sy-res]'), info = play.querySelector('[data-sy-info]');
    const chips = play.querySelector('[data-sy-chips]');
    const isChosen = id => chosenIds().includes(id);

    function drawChips() {
      const its = chosenItems();
      play.querySelector('[data-sy-n]').textContent = plural(its.length, 'word');
      chips.innerHTML = its.length ? its.map(it => `<span class="sy-chip"><span class="v">${esc(hw(it))}</span>` +
        `<button type="button" data-del="${esc(it.id)}" aria-label="Take ${esc(hw(it))} off the list">×</button></span>`).join('')
        : '<p class="empty">No words yet.</p>';
      play.querySelector('[data-sy-start]').disabled = !its.length;
      play.querySelector('[data-sy-clear]').hidden = !its.length;
      const seg = root.querySelector('.game-bar [data-v="chosen"]');
      if (seg) seg.textContent = `Words I choose (${its.length})`;
    }
    let timer;
    function find() {
      const text = q.value.trim();
      if (!text) { res.innerHTML = ''; info.textContent = 'Type a word, then tap the ones you want to practise. Only words with recordings are listed.'; return; }
      const seen = new Set(), found = [];
      // as in the site's search: Kullilli words first only for a close spelling match (or no English match)
      const b = S.bardi(text, false), en = S.english(text, false);
      for (const x of b.length && (!en.length || b[0].score >= 80) ? b.concat(en) : en.concat(b)) {
        const it = ctx.items[x.i];
        if (!it || seen.has(it.id)) continue;
        seen.add(it.id);
        found.push(it);
      }
      const withRec = found.filter(it => it.c.audio), shown = withRec.slice(0, 15), noRec = found.length - withRec.length;
      res.innerHTML = shown.map(it => `<li><button type="button" class="sy-add" data-add="${esc(it.id)}" aria-pressed="${isChosen(it.id)}">` +
        `<span class="v">${esc(hw(it))}</span><span class="sy-addgl">${esc(meaning(it))}</span></button></li>`).join('');
      info.textContent = (shown.length ? '' : `Nothing with a recording matches “${text}”. `) +
        (withRec.length > shown.length ? `Showing ${shown.length} of ${withRec.length}; type more to narrow it down. ` : '') +
        (noRec ? `${plural(noRec, 'matching word')} ${noRec === 1 ? 'has' : 'have'} no recording.` : '');
      say(shown.length ? `${plural(shown.length, 'word')} found.` : 'Nothing found.', 'find');
    }
    q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(find, 150); });
    q.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); find(); } });

    play.onclick = e => {
      const add = e.target.closest('[data-add]');
      if (add) {
        const id = add.dataset.add, ids = chosenIds();
        const on = !ids.includes(id);
        setChosen(on ? ids.concat(id) : ids.filter(x => x !== id));
        add.setAttribute('aria-pressed', String(on));
        drawChips();
        say(`${on ? 'Added' : 'Took off'} ${add.querySelector('.v').textContent}.`, 'pick');
        return;
      }
      const del = e.target.closest('[data-del]');
      if (del) {
        const id = del.dataset.del, ids = chosenIds(), i = ids.indexOf(id);
        setChosen(ids.filter(x => x !== id));
        const r = res.querySelector(`[data-add="${CSS.escape(id)}"]`);
        if (r) r.setAttribute('aria-pressed', 'false');
        drawChips();
        const left = chips.querySelectorAll('[data-del]');
        focusIfKey(left[Math.min(i, left.length - 1)] || q);
        return;
      }
      if (e.target.closest('[data-sy-clear]')) {
        if (!confirm('Clear your list of words to practise?')) return;
        setChosen([]);
        res.querySelectorAll('[data-add]').forEach(b => b.setAttribute('aria-pressed', 'false'));
        drawChips();
        focusIfKey(q);
        return;
      }
      if (e.target.closest('[data-sy-start]')) {
        const its = chosenItems();
        const go = () => practice(root, play, its, go);
        if (its.length) go();
      }
    };
    drawChips();
  }

  window.DictGames.register({ id: 'say', group: 'Speaking', order: 47, title: 'Say it', needs: 'audio',
    desc: 'Hear a word, record yourself saying it, then hear the dictionary and yourself one after the other.',
    run(root, c) { ctx = c; sayit(root); } });
})();
