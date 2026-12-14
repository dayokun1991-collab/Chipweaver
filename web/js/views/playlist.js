// Playlist: the song's order list as pattern blocks on a timeline.
import { ORDMAX } from '../mtk.js';
import { app, $, hex, edit, registerView, renderAll, patColor, showStatus, voiceCount, voiceCss, sharpCanvas } from '../core.js';

const BW = 64;                       // block width in pixels
const lane = $('pl-lane'), ruler = $('pl-ruler'), head = $('pl-head'), scroller = $('pl-scroll');

function slots() { return Math.max(app.song.length + 6, Math.ceil(scroller.clientWidth / BW) + 1); }

function render() {
  const s = app.song, n = slots();
  lane.style.width = ruler.style.width = `${n * BW}px`;
  let r = '';
  for (let i = 0; i < n; i++) {
    const bar = i < s.length;
    r += `<div class="pl-tick${bar ? '' : ' after'}${i === s.loop ? ' loop' : ''}" data-i="${i}" style="left:${i * BW}px" title="${bar ? `Position ${hex(i)}${i === s.loop ? ' – the song loops back here' : ' – click to loop back here at the end'}` : ''}">${i + 1}</div>`;
  }
  ruler.innerHTML = r;
  let h = '';
  for (let i = 0; i < s.length; i++) {
    const p = s.order(i);
    h += `<div class="pl-block${i === app.ord ? ' sel' : ''}${p === app.pat ? ' edit' : ''}" data-i="${i}" tabindex="0" role="button" aria-label="Position ${hex(i)}: pattern ${hex(p)}" style="left:${i * BW}px;--c:${patColor(p)}" title="Position ${hex(i)}: pattern ${hex(p)} (Enter edits it, Delete removes it)"><span>Pat ${hex(p)}</span><canvas></canvas></div>`;
  }
  for (let i = s.length; i < n; i++) h += `<div class="pl-empty" data-i="${i}" style="left:${i * BW}px" title="Click to add pattern ${hex(app.pat)} here"></div>`;
  lane.innerHTML = h;
  lane.querySelectorAll('.pl-block').forEach((b) => drawPreview(b.querySelector('canvas'), s.order(+b.dataset.i)));
  onPos();
}

// a tiny picture of the pattern's notes, like FL's playlist clips
function drawPreview(cv, p) {
  const w = cv.clientWidth || BW - 8, h = 30;
  const s = app.song, ctx = sharpCanvas(cv, w, h), len = s.patlen;
  ctx.clearRect(0, 0, w, h);
  for (let v = 0; v < voiceCount(); v++) {
    ctx.fillStyle = voiceCss(v) ? 'rgba(150,225,255,.85)' : 'rgba(255,255,255,.85)';
    for (let r = 0; r < len; r++) {
      const c = s.getCell(p, r, v);
      if (!c.note || c.note >= 97) continue;
      let end = r + 1;
      while (end < len && !s.getCell(p, end, v).note) end++;
      const x = (r / len) * w, x2 = (end / len) * w;
      const y = h - 2 - ((c.note - 1) / 95) * (h - 4);
      ctx.fillRect(x, y, Math.max(1.5, x2 - x - 0.5), 2);
    }
  }
}

function onPos() {
  lane.querySelectorAll('.pl-block.playing').forEach((b) => b.classList.remove('playing'));
  if (app.playing === 1 && app.playOrd >= 0) {
    head.hidden = false;
    head.style.left = `${(app.playOrd + app.playRow / app.song.patlen) * BW}px`;
    lane.querySelector(`.pl-block[data-i="${app.playOrd}"]`)?.classList.add('playing');
    if (app.follow) {
      const x = app.playOrd * BW;
      if (x < scroller.scrollLeft || x + BW > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = x - BW;
    }
  } else head.hidden = true;
}

// ---- mouse: select, drag to move, Shift+drag to copy, right-click to delete ----
lane.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const empty = e.target.closest('.pl-empty');
  if (empty) {   // paint the selected pattern after the end of the song
    if (app.song.length >= ORDMAX) { showStatus('The song is full (128 positions)'); return; }
    edit(() => { app.song.insertOrder(app.song.length, app.pat); app.ord = app.song.length - 1; });
    return;
  }
  const block = e.target.closest('.pl-block');
  if (!block) return;
  e.preventDefault();
  const from = +block.dataset.i, x0 = e.clientX;
  let dragging = false;
  const move = (ev) => {
    const dx = ev.clientX - x0;
    if (!dragging && Math.abs(dx) < 5) return;
    dragging = true;
    block.classList.add('drag');
    block.style.transform = `translateX(${dx}px)`;
    block.classList.toggle('copy', ev.shiftKey);
  };
  const up = (ev) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (!dragging) {        // a click: edit this position's pattern
      app.ord = from;
      app.pat = app.song.order(from);
      renderAll();
      return;
    }
    const s = app.song;
    const to = Math.max(0, Math.min(Math.round(from + (ev.clientX - x0) / BW), ev.shiftKey ? s.length : s.length - 1));
    if (ev.shiftKey) {
      if (s.length >= ORDMAX) { showStatus('The song is full (128 positions)'); renderAll(); return; }
      edit(() => { s.insertOrder(to, s.order(from)); app.ord = to; });
      showStatus('Copied');
    } else if (to !== from) {
      edit(() => {
        const p = s.order(from), wasLoop = s.loop === from;
        s.deleteOrder(from);
        s.insertOrder(to, p);
        if (wasLoop) s.loop = to;          // the loop goes with its block
        app.ord = to;
      });
    } else renderAll();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
});

function removeAt(i) {
  if (app.song.length < 2) { showStatus('A song needs at least one position'); return; }
  edit(() => { if (app.song.deleteOrder(i) && i < app.ord) app.ord--; });
  showStatus('Removed from the playlist');
}
lane.addEventListener('contextmenu', (e) => {
  const block = e.target.closest('.pl-block');
  if (!block) return;
  e.preventDefault();
  removeAt(+block.dataset.i);
});
// keyboard: Enter edits the block's pattern, Delete removes it
lane.addEventListener('keydown', (e) => {
  const block = e.target.closest('.pl-block');
  if (!block) return;
  const i = +block.dataset.i;
  if (e.key === 'Enter') {
    e.preventDefault(); e.stopPropagation();
    app.ord = i; app.pat = app.song.order(i); renderAll();
    lane.querySelector(`.pl-block[data-i="${i}"]`)?.focus();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault(); e.stopPropagation();
    removeAt(i);
    lane.querySelector(`.pl-block[data-i="${Math.min(i, app.song.length - 1)}"]`)?.focus();
  }
});

lane.addEventListener('dblclick', (e) => {
  const block = e.target.closest('.pl-block');
  if (!block) return;
  app.pat = app.song.order(+block.dataset.i);
  document.getElementById('tab-roll').click();
});

ruler.addEventListener('click', (e) => {
  const t = e.target.closest('.pl-tick');
  if (!t) return;
  const i = +t.dataset.i;
  if (i >= app.song.length) return;
  edit(() => { app.song.loop = i; });
  showStatus(`The song loops back to position ${i + 1}`);
});

window.addEventListener('resize', () => render());
registerView({ render, onPos });
