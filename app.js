(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SB_URL = ((window.CONFIG && window.CONFIG.SUPABASE_URL) || '').replace(/\/$/, '');
const SB_KEY = (window.CONFIG && window.CONFIG.SUPABASE_KEY) || '';
const ONLINE = !!(SB_URL && SB_KEY);
const sb = (path, opts = {}) => fetch(`${SB_URL}/rest/v1/${path}`, {
  ...opts,
  headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json', ...(opts.headers || {}) }
});
const LS = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const uid = (n = 8) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
const KINDS = { single: 'Один вариант', multi: 'Несколько вариантов', text: 'Свободный ответ', rating: 'Оценка ★' };
let timer = null;

/* ---------- тема, тосты, конфетти ---------- */
const root = document.documentElement;
root.dataset.theme = LS.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
$('#theme').onclick = () => {
  const t = root.dataset.theme === 'dark' ? 'light' : 'dark';
  root.dataset.theme = t; LS.set('theme', t);
};
function toast(msg) {
  const d = document.createElement('div');
  d.className = 'toast'; d.textContent = msg;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 2400);
}
function confetti() {
  const c = $('#confetti'), x = c.getContext('2d');
  c.width = innerWidth; c.height = innerHeight;
  const cols = ['#6d5efc', '#a855f7', '#f43f5e', '#f59e0b', '#10b981', '#38bdf8'];
  const ps = Array.from({ length: 140 }, () => ({
    x: innerWidth / 2, y: innerHeight / 3, vx: (Math.random() - .5) * 14, vy: Math.random() * -12 - 3,
    s: Math.random() * 7 + 4, c: cols[Math.random() * 6 | 0], r: Math.random() * 6, vr: (Math.random() - .5) * .4
  }));
  let f = 0;
  (function step() {
    x.clearRect(0, 0, c.width, c.height);
    ps.forEach(p => {
      p.x += p.vx; p.y += p.vy; p.vy += .35; p.r += p.vr;
      x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.fillStyle = p.c;
      x.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * .6); x.restore();
    });
    if (++f < 150) requestAnimationFrame(step); else x.clearRect(0, 0, c.width, c.height);
  })();
}

/* ---------- кодирование опроса в ссылку ---------- */
const toB64u = bytes => {
  let s = ''; bytes.forEach(b => s += String.fromCharCode(b));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = str => {
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, ch => ch.charCodeAt(0));
};
async function pack(obj) {
  const raw = new TextEncoder().encode(JSON.stringify(obj));
  if (window.CompressionStream) {
    try {
      const st = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return 'z' + toB64u(new Uint8Array(await new Response(st).arrayBuffer()));
    } catch {}
  }
  return 'j' + toB64u(raw);
}
async function unpack(s) {
  const bytes = fromB64u(s.slice(1));
  if (s[0] === 'z') {
    const st = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return JSON.parse(await new Response(st).text());
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
const base = () => location.origin + location.pathname;

/* ---------- хранилище голосов ---------- */
const store = {
  async add(id, resp) {
    if (ONLINE) {
      const r = await sb('responses', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ poll_id: id, ts: resp.ts, a: resp.a, x: resp.x }) });
      if (!r.ok) throw new Error('save');
    } else {
      const all = LS.get('demo:' + id, []); all.push(resp); LS.set('demo:' + id, all);
    }
  },
  async all(id) {
    if (ONLINE) {
      const r = await sb('rpc/get_responses', { method: 'POST', body: JSON.stringify({ p_id: id }) });
      if (!r.ok) throw new Error('load');
      return (await r.json()) || [];
    }
    return LS.get('demo:' + id, []);
  },
  async purge(id) {
    if (ONLINE) await sb('rpc/purge_poll', { method: 'POST', body: JSON.stringify({ p_id: id }) });
    try { localStorage.removeItem('demo:' + id); } catch {}
  }
};
const fmtDate = ts => new Date(ts).toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' });
const isExpired = p => p.x && Date.now() > p.x;
const expiredScreen = () => {
  app.innerHTML = `<div class="card center"><div class="emoji">🗑️</div><h2>Опрос удалён</h2><p class="muted">Срок хранения истёк, опрос и все ответы удалены.</p><a href="#/"><button class="primary">На главную</button></a></div>`;
};
const demoBanner = () => ONLINE ? '' :
  `<div class="banner">⚠️ <b>Демо-режим.</b> Сервер не подключён, голоса видны только в этом браузере. Как подключить бесплатную базу — в README.md.</div>`;

/* ---------- шаблоны ---------- */
const Q = (t, k, o = [], r = true) => ({ t, k, o, r });
const TEMPLATES = [
  { icon: '🍕', name: 'Куда идём?', sub: 'Выбор места', poll: { t: 'Куда идём в выходные?', d: 'Выбери, где проведём время', q: [Q('Куда пойдём?', 'single', ['Кино', 'Боулинг', 'Пицца', 'Парк', 'Лазертаг']), Q('Во сколько удобно?', 'single', ['12:00', '15:00', '18:00', '20:00'])] } },
  { icon: '📅', name: 'Выбор даты', sub: 'Когда всем удобно', poll: { t: 'Когда встречаемся?', d: 'Отметь все подходящие дни', q: [Q('Подходящие дни', 'multi', ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'])] } },
  { icon: '⭐', name: 'Оценка события', sub: 'Отзыв со звёздами', poll: { t: 'Как тебе мероприятие?', d: 'Анонимно и за 30 секунд', q: [Q('Общая оценка', 'rating'), Q('Что понравилось больше всего?', 'multi', ['Атмосфера', 'Люди', 'Еда', 'Музыка', 'Организация'], false), Q('Что улучшить?', 'text', [], false)] } },
  { icon: '👍', name: 'Да / Нет', sub: 'Быстрое решение', poll: { t: 'Быстрый вопрос', d: '', q: [Q('Ты за?', 'single', ['Да', 'Нет', 'Мне всё равно'])] } },
  { icon: '🎮', name: 'Во что играем?', sub: 'Выбор игры', poll: { t: 'Во что играем сегодня?', d: 'Голосуем!', q: [Q('Игра', 'single', ['Minecraft', 'Roblox', 'Brawl Stars', 'Among Us', 'CS2']), Q('Кто будет?', 'single', ['Я точно', 'Возможно', 'Не смогу'])] } },
  { icon: '💬', name: 'Обратная связь', sub: 'Мнение и идеи', poll: { t: 'Твоё мнение важно', d: 'Ответь на пару вопросов', q: [Q('Как оцениваешь?', 'rating'), Q('Порекомендуешь друзьям?', 'single', ['Да', 'Скорее да', 'Скорее нет', 'Нет']), Q('Твои идеи и пожелания', 'text', [], false)] } }
];

/* ---------- роутер ---------- */
async function route() {
  clearInterval(timer);
  window.scrollTo(0, 0);
  const [, kind = '', data = ''] = (location.hash.slice(1) || '/').split('/');
  try {
    if (kind === 'new') return editor(data !== '' ? TEMPLATES[+data] : null);
    if (kind === 'v' || kind === 'r') {
      let poll;
      try { poll = await unpack(data); } catch { return notFound(); }
      if (isExpired(poll)) {
        store.purge(poll.id).catch(() => {});
        LS.set('polls', LS.get('polls', []).filter(p => p.id !== poll.id));
        return expiredScreen();
      }
      return kind === 'v' ? vote(poll, data) : results(poll, data);
    }
    home();
  } catch (e) { console.error(e); notFound(); }
}
window.addEventListener('hashchange', route);
const notFound = () => { app.innerHTML = `<div class="card center"><div class="emoji">🤔</div><h2>Ссылка не работает</h2><p class="muted">Похоже, она скопирована не полностью.</p><a href="#/"><button class="primary">На главную</button></a></div>`; };

/* ---------- главная ---------- */
function home() {
  let mine = LS.get('polls', []);
  const dead = mine.filter(isExpired);
  if (dead.length) {
    dead.forEach(p => store.purge(p.id).catch(() => {}));
    mine = mine.filter(p => !isExpired(p));
    LS.set('polls', mine);
  }
  app.innerHTML = `
  <section class="card hero">
    <h1>Опросы и голосования<br>за минуту 🗳️</h1>
    <p>Создай опрос, получи ссылку и QR-код, отправь друзьям — результаты обновляются в реальном времени.</p>
    <a href="#/new"><button class="primary">✨ Создать опрос</button></a>
  </section>
  ${demoBanner()}
  <section><h3>Быстрый старт по шаблону</h3>
    <div class="grid">${TEMPLATES.map((t, i) => `<a href="#/new/${i}" style="text-decoration:none;color:inherit"><button class="tpl wide"><b>${t.icon} ${esc(t.name)}</b><span>${esc(t.sub)}</span></button></a>`).join('')}</div>
  </section>
  ${mine.length ? `<section class="card"><h3>Мои опросы</h3>${mine.map(p => `
    <div class="mypoll"><div><b>${esc(p.t)}</b><br><span class="muted">${new Date(p.ts).toLocaleDateString('ru')}</span></div>
    <div><a href="#/v/${p.v}">Голосовать</a><a href="#/r/${p.v}">Результаты</a><a href="#" data-del="${p.id}" class="danger">✕</a></div></div>`).join('')}</section>` : ''}`;
  $$('[data-del]').forEach(a => a.onclick = e => {
    e.preventDefault();
    LS.set('polls', LS.get('polls', []).filter(p => p.id !== a.dataset.del));
    home();
  });
}

/* ---------- редактор ---------- */
function editor(tpl) {
  const draft = tpl ? JSON.parse(JSON.stringify(tpl.poll)) : { t: '', d: '', q: [Q('', 'single', ['', ''])] };
  draft.s = 1; draft.c = 0;
  app.innerHTML = `
  <section class="card"><h2>Новый опрос</h2>
    <input id="t" class="big" placeholder="Название опроса" maxlength="120" value="${esc(draft.t)}">
    <textarea id="d" rows="2" placeholder="Описание (необязательно)" maxlength="300">${esc(draft.d)}</textarea>
  </section>
  <div id="qs" style="display:flex;flex-direction:column;gap:16px"></div>
  <button class="ghost wide" id="addq">＋ Добавить вопрос</button>
  <section class="card"><h3>⚙️ Настройки</h3>
    <label class="row"><input type="checkbox" id="s" checked> Показать результаты сразу после голосования</label>
    <label class="col"><span>Закрыть голосование в (необязательно)</span><input type="datetime-local" id="c"></label>
    <label class="col"><span>🗑️ Автоудаление опроса и ответов (максимум 2 месяца)</span>
      <select id="x"><option value="1">Через 1 день</option><option value="3">Через 3 дня</option><option value="7">Через неделю</option><option value="14">Через 2 недели</option><option value="30">Через месяц</option><option value="60" selected>Через 2 месяца</option></select></label>
  </section>
  <button class="primary wide" id="make">🔗 Создать ссылку</button>`;
  const qs = $('#qs');
  const draw = () => {
    qs.innerHTML = draft.q.map((q, i) => `
    <section class="card qcard" data-i="${i}">
      <div class="qhead"><span class="qnum">${i + 1}.</span>
        <input data-f="qt" placeholder="Текст вопроса" maxlength="200" value="${esc(q.t)}">
        <select data-f="kind">${Object.entries(KINDS).map(([k, n]) => `<option value="${k}" ${q.k === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
      </div>
      ${(q.k === 'single' || q.k === 'multi') ? q.o.map((o, j) => `
        <div class="optrow"><input data-f="opt" data-j="${j}" placeholder="Вариант ${j + 1}" maxlength="100" value="${esc(o)}">
        ${q.o.length > 2 ? `<button class="ghost" data-act="delopt" data-j="${j}">✕</button>` : ''}</div>`).join('') +
        (q.o.length < 10 ? `<button class="ghost" data-act="addopt">＋ вариант</button>` : '') : ''}
      ${q.k === 'text' ? '<p class="muted">Человек напишет ответ своими словами.</p>' : ''}
      ${q.k === 'rating' ? '<p class="muted">Оценка от 1 до 5 звёзд, покажем среднее.</p>' : ''}
      <div class="qtools">
        <label class="row" style="margin:0"><input type="checkbox" data-f="req" ${q.r ? 'checked' : ''}> Обязательный</label><span class="sp"></span>
        <button class="ghost" data-act="up" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button class="ghost" data-act="down" ${i === draft.q.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="ghost danger" data-act="delq" ${draft.q.length === 1 ? 'disabled' : ''}>Удалить</button>
      </div>
    </section>`).join('');
  };
  draw();
  const qOf = el => draft.q[+el.closest('[data-i]').dataset.i];
  qs.addEventListener('input', e => {
    const f = e.target.dataset.f, q = qOf(e.target);
    if (f === 'qt') q.t = e.target.value;
    if (f === 'opt') q.o[+e.target.dataset.j] = e.target.value;
  });
  qs.addEventListener('change', e => {
    const f = e.target.dataset.f, q = qOf(e.target);
    if (f === 'req') q.r = e.target.checked;
    if (f === 'kind') {
      q.k = e.target.value;
      if ((q.k === 'single' || q.k === 'multi') && q.o.length < 2) q.o = ['', ''];
      draw();
    }
  });
  qs.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const i = +b.closest('[data-i]').dataset.i, q = draft.q[i], a = b.dataset.act;
    if (a === 'addopt') q.o.push('');
    if (a === 'delopt') q.o.splice(+b.dataset.j, 1);
    if (a === 'delq') draft.q.splice(i, 1);
    if (a === 'up' && i > 0) [draft.q[i - 1], draft.q[i]] = [draft.q[i], draft.q[i - 1]];
    if (a === 'down' && i < draft.q.length - 1) [draft.q[i + 1], draft.q[i]] = [draft.q[i], draft.q[i + 1]];
    draw();
  });
  $('#addq').onclick = () => {
    if (draft.q.length >= 20) return toast('Максимум 20 вопросов');
    draft.q.push(Q('', 'single', ['', ''])); draw();
    qs.lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  $('#make').onclick = async () => {
    const t = $('#t').value.trim();
    if (!t) { $('#t').focus(); return toast('Напиши название опроса'); }
    const q = [];
    for (const [i, x] of draft.q.entries()) {
      if (!x.t.trim()) return toast(`Вопрос ${i + 1}: нет текста`);
      const item = { t: x.t.trim(), k: x.k, r: x.r ? 1 : 0 };
      if (x.k === 'single' || x.k === 'multi') {
        item.o = x.o.map(o => o.trim()).filter(Boolean);
        if (item.o.length < 2) return toast(`Вопрос ${i + 1}: нужно минимум 2 варианта`);
      }
      q.push(item);
    }
    const cv = $('#c').value;
    const poll = { id: uid(), t, d: $('#d').value.trim(), s: $('#s').checked ? 1 : 0, c: cv ? new Date(cv).getTime() : 0, x: Date.now() + Math.min(+$('#x').value || 60, 60) * 864e5, q };
    const data = await pack(poll);
    const mine = LS.get('polls', []);
    mine.unshift({ id: poll.id, t, v: data, ts: Date.now(), x: poll.x });
    LS.set('polls', mine.slice(0, 50));
    created(poll, data);
  };
}

/* ---------- ссылка создана ---------- */
function created(poll, data) {
  const vLink = `${base()}#/v/${data}`, rLink = `${base()}#/r/${data}`;
  app.innerHTML = `
  <section class="card center"><div class="emoji">🎉</div><h2>Опрос готов!</h2>
    <p class="muted">${esc(poll.t)}</p><span class="badge">🗑️ Удалится ${fmtDate(poll.x)}</span></section>
  ${demoBanner()}
  <section class="card"><h3>🔗 Ссылка для голосования</h3>
    <div class="linkbox"><input readonly id="l1" value="${esc(vLink)}"><button class="primary" data-copy="l1">Копировать</button></div>
    <div id="qr" class="qr"></div>
    <div class="btns"><button class="ghost" id="share">📤 Поделиться</button><a href="#/v/${data}"><button class="ghost wide">👀 Открыть</button></a></div>
  </section>
  <section class="card"><h3>📊 Ссылка на результаты</h3>
    <p class="muted">Оставь себе — здесь видно все ответы в реальном времени.</p>
    <div class="linkbox"><input readonly id="l2" value="${esc(rLink)}"><button class="ghost" data-copy="l2">Копировать</button></div>
    <a href="#/r/${data}"><button class="ghost wide">Открыть результаты</button></a>
  </section>`;
  if (window.QRCode) new QRCode($('#qr'), { text: vLink.length < 1800 ? vLink : base(), width: 200, height: 200, correctLevel: QRCode.CorrectLevel.L });
  else $('#qr').remove();
  $$('[data-copy]').forEach(b => b.onclick = async () => {
    const el = $('#' + b.dataset.copy); el.select();
    try { await navigator.clipboard.writeText(el.value); } catch { document.execCommand('copy'); }
    toast('Скопировано ✅');
  });
  $('#share').onclick = () => navigator.share
    ? navigator.share({ title: poll.t, text: 'Проголосуй в опросе:', url: vLink }).catch(() => {})
    : (navigator.clipboard.writeText(vLink), toast('Ссылка скопирована'));
  confetti();
}

/* ---------- голосование ---------- */
function vote(poll, data) {
  const closed = poll.c && Date.now() > poll.c;
  const voted = LS.get('voted:' + poll.id, false);
  if (closed || voted) {
    app.innerHTML = `<section class="card center"><div class="emoji">${closed ? '🔒' : '✅'}</div><h2>${esc(poll.t)}</h2>
      <p class="muted">${closed ? 'Голосование закрыто.' : 'Ты уже проголосовал на этом устройстве.'}</p>
      <a href="#/r/${data}"><button class="primary">Посмотреть результаты</button></a></section>`;
    return;
  }
  const rate = {};
  app.innerHTML = `
  <section class="card"><h1>${esc(poll.t)}</h1>${poll.d ? `<p class="muted">${esc(poll.d)}</p>` : ''}
    ${poll.c ? `<span class="badge">⏰ до ${new Date(poll.c).toLocaleString('ru', { dateStyle: 'short', timeStyle: 'short' })}</span>` : ''}</section>
  ${demoBanner()}
  <form id="f" style="display:flex;flex-direction:column;gap:16px">
  ${poll.q.map((q, i) => `
    <section class="card" data-q="${i}"><h3>${esc(q.t)} ${q.r ? '<span class="req">*</span>' : ''}</h3>
    ${q.k === 'single' || q.k === 'multi' ? q.o.map((o, j) => `<label class="opt"><input type="${q.k === 'single' ? 'radio' : 'checkbox'}" name="q${i}" value="${j}"><span>${esc(o)}</span></label>`).join('') : ''}
    ${q.k === 'text' ? `<textarea name="q${i}" rows="3" maxlength="500" placeholder="Твой ответ…"></textarea>` : ''}
    ${q.k === 'rating' ? `<div class="stars">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-v="${n}">★</button>`).join('')}</div>` : ''}
    </section>`).join('')}
  <button class="primary wide" id="send">Отправить голос 🚀</button></form>`;
  $$('.stars').forEach(st => st.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const i = +st.closest('[data-q]').dataset.q, v = +b.dataset.v;
    rate[i] = v;
    $$('button', st).forEach((x, k) => x.classList.toggle('on', k < v));
  });
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const a = {}; let bad = null;
    $$('[data-q]').forEach(sec => sec.classList.remove('err'));
    poll.q.forEach((q, i) => {
      let v;
      if (q.k === 'single') { const c = $(`input[name=q${i}]:checked`); v = c ? +c.value : undefined; }
      else if (q.k === 'multi') { const c = $$(`input[name=q${i}]:checked`).map(x => +x.value); v = c.length ? c : undefined; }
      else if (q.k === 'text') { v = $(`[name=q${i}]`).value.trim() || undefined; }
      else v = rate[i];
      if (v === undefined) { if (q.r && !bad) bad = i; if (q.r) $(`[data-q="${i}"]`).classList.add('err'); }
      else a[i] = v;
    });
    if (bad !== null) { toast('Ответь на обязательные вопросы *'); $(`[data-q="${bad}"]`).scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (!Object.keys(a).length) return toast('Ответь хотя бы на один вопрос');
    const btn = $('#send'); btn.disabled = true; btn.textContent = 'Отправляю…';
    try {
      await store.add(poll.id, { ts: Date.now(), a, x: poll.x });
      LS.set('voted:' + poll.id, true);
      confetti();
      app.innerHTML = `<section class="card center"><div class="emoji">🎉</div><h2>Спасибо, голос принят!</h2>
        ${poll.s ? `<a href="#/r/${data}"><button class="primary">Посмотреть результаты</button></a>` : '<p class="muted">Автор опроса увидит твой ответ.</p>'}</section>`;
    } catch {
      btn.disabled = false; btn.textContent = 'Отправить голос 🚀'; toast('Не удалось отправить. Проверь интернет.');
    }
  };
}

/* ---------- результаты ---------- */
function aggregate(poll, rs) {
  return poll.q.map((q, i) => {
    const ans = rs.map(r => r.a && r.a[i]).filter(v => v !== undefined && v !== null && v !== '');
    if (q.k === 'single' || q.k === 'multi') {
      const cnt = q.o.map(() => 0);
      ans.forEach(v => (Array.isArray(v) ? v : [v]).forEach(j => { if (cnt[j] !== undefined) cnt[j]++; }));
      return { n: ans.length, cnt };
    }
    if (q.k === 'rating') {
      const nums = ans.map(Number), cnt = [0, 0, 0, 0, 0];
      nums.forEach(n => { if (n >= 1 && n <= 5) cnt[n - 1]++; });
      return { n: nums.length, avg: nums.length ? nums.reduce((x, y) => x + y, 0) / nums.length : 0, cnt };
    }
    return { n: ans.length, list: ans.slice(-50).reverse() };
  });
}
async function results(poll, data) {
  app.innerHTML = `<section class="card center"><p class="muted">Загружаю…</p></section>`;
  const draw = async () => {
    let rs;
    try { rs = await store.all(poll.id); } catch { return toast('Не удалось загрузить результаты'); }
    const ag = aggregate(poll, rs), vLink = `${base()}#/v/${data}`;
    app.innerHTML = `
    <section class="card"><h1>${esc(poll.t)}</h1>
      <div class="big-num">${rs.length}</div><span class="muted">${plural(rs.length)} · <span class="live"></span>обновляется само</span><br><span class="muted">🗑️ Удалится ${fmtDate(poll.x)}</span></section>
    ${demoBanner()}
    ${poll.q.map((q, i) => `<section class="card"><h3>${esc(q.t)}</h3><p class="muted">Ответов: ${ag[i].n}</p>${qResult(q, ag[i])}</section>`).join('')}
    <div class="btns"><a href="#/v/${data}"><button class="ghost wide">🗳️ К голосованию</button></a>
      <button class="ghost" id="copy">🔗 Ссылка на опрос</button>
      <button class="ghost" id="csv">⬇️ Скачать CSV</button></div>`;
    requestAnimationFrame(() => requestAnimationFrame(() => $$('.bar i').forEach(b => b.style.width = b.dataset.w + '%')));
    $('#copy').onclick = async () => { try { await navigator.clipboard.writeText(vLink); toast('Скопировано ✅'); } catch { toast(vLink); } };
    $('#csv').onclick = () => exportCsv(poll, rs);
  };
  await draw();
  timer = setInterval(draw, 6000);
}
const plural = n => { const m = n % 10, h = n % 100; return `${n === 0 ? '' : ''}${(m === 1 && h !== 11) ? 'голос' : (m >= 2 && m <= 4 && (h < 10 || h >= 20)) ? 'голоса' : 'голосов'}`; };
function qResult(q, a) {
  if (q.k === 'single' || q.k === 'multi') {
    const max = Math.max(...a.cnt, 0);
    return q.o.map((o, j) => {
      const p = a.n ? Math.round(a.cnt[j] / a.n * 100) : 0;
      return `<div class="bar ${p > 45 ? 'top' : ''}"><i data-w="${p}"></i><span><b>${esc(o)}${max && a.cnt[j] === max ? ' 🏆' : ''}</b><b>${p}% · ${a.cnt[j]}</b></span></div>`;
    }).join('');
  }
  if (q.k === 'rating') {
    const stars = '★'.repeat(Math.round(a.avg)) + '☆'.repeat(5 - Math.round(a.avg));
    return `<div class="big-num">${a.avg ? a.avg.toFixed(1) : '—'}</div><div style="color:#f59e0b;font-size:26px">${stars}</div>` +
      [5, 4, 3, 2, 1].map(n => { const p = a.n ? Math.round(a.cnt[n - 1] / a.n * 100) : 0; return `<div class="bar" style="height:28px"><i data-w="${p}"></i><span style="line-height:28px;font-size:13px"><b>${n} ★</b><b>${a.cnt[n - 1]}</b></span></div>`; }).join('');
  }
  return a.list.length ? a.list.map(t => `<div class="ans">${esc(t)}</div>`).join('') : '<p class="muted">Пока нет ответов</p>';
}
function exportCsv(poll, rs) {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Время', ...poll.q.map(q => q.t)]];
  rs.forEach(r => rows.push([new Date(r.ts).toLocaleString('ru'), ...poll.q.map((q, i) => {
    const v = r.a && r.a[i]; if (v === undefined) return '';
    if (q.k === 'single') return q.o[v];
    if (q.k === 'multi') return (Array.isArray(v) ? v : [v]).map(j => q.o[j]).join('; ');
    return v;
  })]));
  const blob = new Blob(['\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'results.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

route();
})();
