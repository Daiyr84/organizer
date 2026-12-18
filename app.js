/* Органайзер — отдельное веб-приложение.
   Данные хранятся на устройстве и синхронизируются через Google:
   - календарь — Google Календарь (основной календарь аккаунта);
   - заметки, цели, финансы — файл organizer.json в скрытой папке приложения на Google Диске (appDataFolder);
   - фото заметок — тоже в скрытой папке приложения на Google Диске. */
(() => {
"use strict";
const CFG = window.APP_CONFIG || {};
const CUR = CFG.currency || "с";
const SCOPES = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/drive.appdata";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseD = s => { const [a, b, c] = s.split("-").map(Number); return new Date(a, b - 1, c); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const money = n => Math.round(n).toLocaleString("ru-RU") + " " + CUR;
const num = v => { const x = parseFloat(String(v ?? "").replace(/\s/g, "").replace(",", ".")); return isNaN(x) ? 0 : x; };
const stamp = () => { const d = new Date(); return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const MON = ["январь","февраль","март","апрель","май","июнь","июль","август","сентябрь","октябрь","ноябрь","декабрь"];
const fmtDay = d => d.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });
const cap = s => s.replace(/^./, c => c.toUpperCase());
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

if (CFG.name) { $("app-name").textContent = CFG.name; document.title = CFG.name; }

/* ---------------- font size ---------------- */
const FS_KEY = "org.fs";
const defFs = () => (matchMedia("(max-width: 700px)").matches ? 13 : 10);
let fs = +localStorage.getItem(FS_KEY) || defFs();
const applyFs = () => { document.documentElement.style.fontSize = fs + "px"; };
applyFs();
$("fs-dn").onclick = () => { fs = Math.max(8, fs - 1); localStorage.setItem(FS_KEY, fs); applyFs(); };
$("fs-up").onclick = () => { fs = Math.min(20, fs + 1); localStorage.setItem(FS_KEY, fs); applyFs(); };

/* ---------------- local data ---------------- */
// Каждый элемент: {id, u: время изменения (мс), d: true если удалён, ...поля}
const DB_KEY = "org.db.v1";
let DB = { notes: [], goals: [], fin: [] };
try { const s = JSON.parse(localStorage.getItem(DB_KEY) || "null"); if (s) DB = { notes: s.notes || [], goals: s.goals || [], fin: s.fin || [] }; } catch (e) {}
const live = k => DB[k].filter(x => !x.d);
const persist = () => { try { localStorage.setItem(DB_KEY, JSON.stringify(DB)); } catch (e) { st("notes", "Память устройства заполнена — синхронизируйте с Google.", true); } };
function put(k, item) { item.u = Date.now(); const i = DB[k].findIndex(x => x.id === item.id); if (i < 0) DB[k].push(item); else DB[k][i] = item; persist(); render(); queueSync(); }
function remove(k, id) { const it = DB[k].find(x => x.id === id); if (!it) return; Object.keys(it).forEach(f => { if (f !== "id") delete it[f]; }); it.d = true; it.u = Date.now(); persist(); render(); queueSync(); }

/* ---------------- status ---------------- */
const VIEWS = { notes: "notes", goals: "goals", fin: "money" };
function st(id, t, err, retry) { const el = $("st-" + id); if (!el) return; el.className = "st" + (err ? " err" : ""); el.textContent = t || ""; if (retry) { const b = document.createElement("button"); b.type = "button"; b.textContent = "Повторить"; b.onclick = retry; el.append(b); } }
function setSync(state, text) { const s = $("sync"); s.className = state || ""; s.querySelector("span").textContent = text; }

/* ---------------- Google sign-in ---------------- */
let token = null, tokenExp = 0, tokenClient = null, waiters = [];
const hasClient = () => CFG.googleClientId && !/ВСТАВЬТЕ/.test(CFG.googleClientId);
try { const t = JSON.parse(sessionStorage.getItem("org.tok") || "null"); if (t && t.exp > Date.now() + 60000) { token = t.v; tokenExp = t.exp; } } catch (e) {}

function initGis() {
  if (!hasClient()) { $("gate").classList.add("on"); $("signin").hidden = true; setSync("", "Только на этом устройстве"); return; }
  if (!window.google?.accounts?.oauth2) { setTimeout(initGis, 300); return; }
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CFG.googleClientId,
    scope: SCOPES,
    callback: r => {
      if (r.error) { waiters.splice(0).forEach(w => w.rej(new Error(r.error))); setSync("bad", "Вход не выполнен"); return; }
      token = r.access_token; tokenExp = Date.now() + (r.expires_in - 60) * 1000;
      try { sessionStorage.setItem("org.tok", JSON.stringify({ v: token, exp: tokenExp })); } catch (e) {}
      localStorage.setItem("org.signed", "1");
      waiters.splice(0).forEach(w => w.res(token));
      onSignedIn();
    },
    error_callback: e => { waiters.splice(0).forEach(w => w.rej(new Error(e.type || "popup"))); setSync("bad", "Нажмите «Войти через Google»"); $("signin").hidden = false; }
  });
  if (token) onSignedIn();
  else if (localStorage.getItem("org.signed")) { $("signin").hidden = false; $("signin").textContent = "Обновить вход в Google"; setSync("", "Нажмите, чтобы синхронизировать"); }
}
function signIn(prompt) { return new Promise((res, rej) => { waiters.push({ res, rej }); tokenClient.requestAccessToken({ prompt }); }); }
async function getToken() {
  if (token && Date.now() < tokenExp) return token;
  token = null;
  $("signin").hidden = false; $("signin").textContent = "Обновить вход в Google";
  throw Object.assign(new Error("auth"), { auth: true });
}
$("signin").onclick = () => { if (!tokenClient) return; signIn(localStorage.getItem("org.signed") ? "" : "consent").catch(() => {}); };
$("signout").onclick = () => {
  if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {});
  token = null; tokenExp = 0; sessionStorage.removeItem("org.tok"); localStorage.removeItem("org.signed"); driveFileId = null;
  $("signout").hidden = true; $("signin").hidden = false; $("signin").textContent = "Войти через Google"; setSync("", "Не выполнен вход"); EV = []; renderDay();
};
function onSignedIn() { $("signin").hidden = true; $("signout").hidden = false; syncNow(); loadDay(); }

async function api(url, opt = {}) {
  const t = await getToken();
  const r = await fetch(url, { ...opt, headers: { Authorization: "Bearer " + t, ...(opt.headers || {}) } });
  if (r.status === 401) { token = null; return getToken(); }
  if (!r.ok) { let m = ""; try { m = (await r.json()).error?.message || ""; } catch (e) {} throw Object.assign(new Error(m || "HTTP " + r.status), { status: r.status }); }
  return r;
}
const why = e => e?.auth ? "Нужно снова войти в Google (кнопка вверху)." : e?.status === 403 ? "Google отказал в доступе: " + e.message : !navigator.onLine ? "Нет интернета — изменения сохранены на устройстве." : "Ошибка Google: " + (e?.message || "нет связи");

/* ---------------- Drive sync ---------------- */
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
let driveFileId = null, syncing = false, syncAgain = false, syncTimer = null;
function queueSync() { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 1500); }
function merge(a, b) {
  const m = new Map(a.map(x => [x.id, x]));
  for (const y of b) { const x = m.get(y.id); if (!x || (y.u || 0) > (x.u || 0)) m.set(y.id, y); }
  return [...m.values()];
}
async function findFile() {
  const q = encodeURIComponent("name='organizer.json'");
  const r = await (await api(`${DRIVE}?spaces=appDataFolder&q=${q}&fields=files(id)`)).json();
  return r.files?.[0]?.id || null;
}
async function syncNow() {
  if (!token) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true; setSync("busy", "Синхронизация…");
  try {
    if (!driveFileId) driveFileId = await findFile();
    let remote = { notes: [], goals: [], fin: [] };
    if (driveFileId) remote = await (await api(`${DRIVE}/${driveFileId}?alt=media`)).json();
    const before = JSON.stringify(remote);
    for (const k of ["notes", "goals", "fin"]) DB[k] = merge(DB[k], remote[k] || []);
    persist(); render();
    const out = JSON.stringify({ v: 1, notes: DB.notes, goals: DB.goals, fin: DB.fin });
    if (out !== before) {
      if (driveFileId) await api(`${UPLOAD}/${driveFileId}?uploadType=media`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: out });
      else {
        const fd = new FormData();
        fd.append("metadata", new Blob([JSON.stringify({ name: "organizer.json", parents: ["appDataFolder"] })], { type: "application/json" }));
        fd.append("file", new Blob([out], { type: "application/json" }));
        driveFileId = (await (await api(`${UPLOAD}?uploadType=multipart&fields=id`, { method: "POST", body: fd })).json()).id;
      }
    }
    setSync("ok", "Синхронизировано " + new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }));
    ["notes", "goals", "money"].forEach(v => st(v, ""));
  } catch (e) {
    setSync("bad", e.auth ? "Нужно войти снова" : "Не синхронизировано");
    if (!e.auth) st(VIEWS[S.tab === "money" ? "fin" : S.tab] || "notes", why(e), true, syncNow);
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; queueSync(); }
  }
}
setInterval(() => { if (document.visibilityState === "visible") syncNow(); }, 60000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { syncNow(); if (S.tab === "day") loadDay(); } });
addEventListener("online", syncNow);

/* ---------------- images in Drive ---------------- */
const imgCache = new Map();
async function imgUrl(fileId) {
  if (imgCache.has(fileId)) return imgCache.get(fileId);
  const p = (async () => {
    try { const c = await caches.open("org-img"); const hit = await c.match("img/" + fileId); if (hit) return URL.createObjectURL(await hit.blob()); } catch (e) {}
    const r = await api(`${DRIVE}/${fileId}?alt=media`); const b = await r.blob();
    try { const c = await caches.open("org-img"); await c.put("img/" + fileId, new Response(b)); } catch (e) {}
    return URL.createObjectURL(b);
  })();
  imgCache.set(fileId, p); p.catch(() => imgCache.delete(fileId));
  return p;
}
async function uploadImg(blob, name) {
  const fd = new FormData();
  fd.append("metadata", new Blob([JSON.stringify({ name, parents: ["appDataFolder"] })], { type: "application/json" }));
  fd.append("file", blob);
  return (await (await api(`${UPLOAD}?uploadType=multipart&fields=id`, { method: "POST", body: fd })).json()).id;
}
function hydrateImgs(root) {
  root.querySelectorAll("[data-img]").forEach(el => {
    const id = el.dataset.img; el.removeAttribute("data-img");
    if (!token) return;
    imgUrl(id).then(u => { if (el.tagName === "IMG") el.src = u; else el.style.backgroundImage = `url("${u}")`; }).catch(() => {});
  });
}

/* ---------------- state ---------------- */
const S = { tab: "day", day: new Date(), month: ymd(new Date()).slice(0, 7), type: "Расход", cur: null, q: "", tag: "" };
let EV = [];

/* ---------------- CALENDAR ---------------- */
const CAL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const PRE = [["Подъём","06:30","07:00"],["Зарядка","07:00","07:30"],["Работа","08:00","17:00"],["Обед","12:30","13:15"],["Время с семьёй","18:30","20:00"],["Чтение","21:00","21:45"],["Сон","22:30","23:00"]];
$("d-presets").innerHTML = PRE.map((p, i) => `<button type="button" data-p="${i}">${esc(p[0])}</button>`).join("");
$("d-presets").onclick = e => { const b = e.target.closest("[data-p]"); if (!b) return; const p = PRE[b.dataset.p]; $("d-sum").value = p[0]; $("d-start").value = p[1]; $("d-end").value = p[2]; };
const hm = dt => { const d = new Date(dt); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const WD = ["пн","вт","ср","чт","пт","сб","вс"];
function renderWeek() {
  const d0 = new Date(S.day); d0.setDate(d0.getDate() - ((d0.getDay() + 6) % 7));
  const t = ymd(new Date()), c = ymd(S.day);
  $("d-week").innerHTML = WD.map((w, i) => { const d = new Date(d0); d.setDate(d0.getDate() + i); const k = ymd(d); return `<button type="button" data-wd="${k}" aria-pressed="${k === c}" ${k === t ? 'aria-current="date"' : ""}><span>${w}</span><b>${d.getDate()}</b></button>`; }).join("");
}
let dayReq = 0;
async function loadDay() {
  const d = ymd(S.day);
  $("d-title").textContent = d === ymd(new Date()) ? "Сегодня, " + fmtDay(S.day) : cap(fmtDay(S.day));
  $("d-date").value = d;
  renderWeek();
  if (!token) { renderDay(); return; }
  const my = ++dayReq;
  st("day", "Загружаю из Google Календаря…");
  try {
    const a = new Date(S.day); a.setHours(0, 0, 0, 0); const b = new Date(a); b.setDate(b.getDate() + 1);
    let all = [], pt = "";
    for (let i = 0; i < 5; i++) {
      const r = await (await api(`${CAL}?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${encodeURIComponent(a.toISOString())}&timeMax=${encodeURIComponent(b.toISOString())}${pt ? "&pageToken=" + pt : ""}`)).json();
      all = all.concat(r.items || []); pt = r.nextPageToken; if (!pt) break;
    }
    if (my !== dayReq) return;
    EV = all.filter(e => e.status !== "cancelled"); st("day", "");
  } catch (e) { if (my === dayReq) { EV = []; st("day", why(e), true, loadDay); } }
  renderDay();
}
function renderDay() {
  renderWeek();
  const isToday = ymd(S.day) === ymd(new Date()), now = Date.now();
  const ev = [...EV].sort((a, b) => (a.start?.date ? 0 : 1) - (b.start?.date ? 0 : 1) || String(a.start?.dateTime).localeCompare(String(b.start?.dateTime)));
  $("d-list").innerHTML = !hasClient() ? '<div class="empty">Календарь появится после настройки Google (см. инструкцию).</div>' :
    !token ? '<div class="empty">Войдите через Google, чтобы увидеть календарь.</div>' :
    ev.length ? ev.map(e => {
      const all = !!e.start?.date, s = all ? 0 : new Date(e.start.dateTime).getTime(), en = all ? 0 : new Date(e.end.dateTime).getTime();
      const cls = all ? "allday" : isToday && en <= now ? "past" : isToday && s <= now && en > now ? "now" : "";
      const title = esc(e.summary || "(без названия)");
      const link = String(e.htmlLink || "").startsWith("https://") ? `<a href="${esc(e.htmlLink)}" target="_blank" rel="noopener">${title}</a>` : title;
      const mine = e.creator?.self || e.organizer?.self;
      return `<div class="ev ${cls}"><span class="t">${all ? "весь день" : hm(e.start.dateTime) + "–" + hm(e.end.dateTime)}</span><span class="n">${link}${e.recurringEventId ? ' <span class="small muted">↻</span>' : ""}</span>${mine ? `<button type="button" class="ghost small" data-del="${esc(e.id)}">Удалить</button>` : "<span></span>"}</div>`;
    }).join("") : '<div class="empty">На этот день ничего нет. Добавьте пункт справа.</div>';
  sum();
}
function askTwice(b, label, cb) {
  if (b.dataset.ask !== "1") { b.dataset.ask = "1"; const old = b.textContent; b.textContent = label; b.style.color = "var(--red)"; setTimeout(() => { if (b.isConnected) { b.dataset.ask = ""; b.textContent = old; b.style.color = ""; } }, 4000); return; }
  b.dataset.ask = ""; cb();
}
$("d-list").onclick = e => {
  const b = e.target.closest("[data-del]"); if (!b) return;
  askTwice(b, "Точно удалить?", async () => {
    b.disabled = true;
    try { await api(`${CAL}/${encodeURIComponent(b.dataset.del)}`, { method: "DELETE" }); EV = EV.filter(x => x.id !== b.dataset.del); renderDay(); st("day", "Удалено из календаря"); }
    catch (err) { st("day", why(err), true); loadDay(); }
  });
};
$("d-form").onsubmit = async e => {
  e.preventDefault();
  if (!token) { st("day", "Сначала войдите через Google.", true); return; }
  const s = $("d-start").value, en = $("d-end").value, d = ymd(S.day);
  if (en <= s) { st("day", "Конец должен быть позже начала.", true); return; }
  const body = { summary: $("d-sum").value.trim(), description: "Добавлено из Органайзера", start: { dateTime: `${d}T${s}:00`, timeZone: TZ }, end: { dateTime: `${d}T${en}:00`, timeZone: TZ } };
  if ($("d-rep").value) body.recurrence = [$("d-rep").value];
  const btn = $("d-add"); btn.disabled = true;
  try { await api(CAL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); $("d-sum").value = ""; $("d-rep").value = ""; st("day", "Добавлено в Google Календарь"); await loadDay(); }
  catch (err) { st("day", why(err), true); }
  btn.disabled = false;
};
const shift = k => { S.day = new Date(S.day); S.day.setDate(S.day.getDate() + k); EV = []; loadDay(); };
$("d-prev").onclick = () => shift(-1); $("d-next").onclick = () => shift(1);
$("d-today").onclick = () => { S.day = new Date(); EV = []; loadDay(); };
$("d-date").onchange = e => { if (e.target.value) { S.day = parseD(e.target.value); EV = []; loadDay(); } };
$("d-week").onclick = e => { const b = e.target.closest("[data-wd]"); if (b) { S.day = parseD(b.dataset.wd); EV = []; loadDay(); } };

/* ---------------- NOTES (как Google Keep) ---------------- */
const COL = ["", "#fde2e1", "#fff1c2", "#d9f5e3", "#d6ecff", "#ece3ff", "#f1e7dc"];
$("n-dots").innerHTML = COL.map((c, i) => `<button type="button" data-col="${i}" aria-label="${i ? "Цвет " + i : "Без цвета"}" style="background:${c || "var(--bg)"}"></button>`).join("");
const card = n => { const c = COL[n.color | 0]; return `<button class="card" data-n="${esc(n.id)}" data-c="${c ? 1 : ""}" style="${c ? "background:" + c : ""}">${n.images?.length ? `<div class="im" data-img="${esc(n.images[0])}"></div>` : ""}${n.pinned ? '<span class="pin">закреплено</span>' : ""}${n.title ? `<b>${esc(n.title)}</b>` : ""}${n.text || !(n.title || n.images?.length) ? `<p>${esc(n.text || "Пустая заметка")}</p>` : ""}${n.tag ? `<span class="tg">${esc(n.tag)}</span>` : ""}</button>`; };
function renderNotes() {
  const notes = live("notes"), q = S.q.toLowerCase();
  const tags = [...new Set(notes.map(n => n.tag).filter(Boolean))].sort();
  $("n-tags").innerHTML = tags.length ? ["", ...tags].map(t => `<button type="button" data-tag="${esc(t)}" aria-pressed="${S.tag === t}">${t ? esc(t) : "Все"}</button>`).join("") : "";
  const list = notes.filter(n => (!S.tag || n.tag === S.tag) && (!q || ((n.title || "") + " " + (n.text || "") + " " + (n.tag || "")).toLowerCase().includes(q))).sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  const pin = list.filter(n => n.pinned), rest = list.filter(n => !n.pinned);
  $("n-list").innerHTML = list.length ? (pin.length ? "<h4>Закреплённые</h4>" + pin.map(card).join("") + (rest.length ? "<h4>Другие</h4>" : "") : "") + rest.map(card).join("") : `<div class="empty">${notes.length ? "Ничего не найдено." : "Заметок пока нет. Напишите первую в поле выше."}</div>`;
  hydrateImgs($("n-list"));
  if (S.cur) paintEd();
}
const curNote = () => DB.notes.find(x => x.id === S.cur && !x.d);
function paintEd() {
  const n = curNote(); if (!n) return; const c = COL[n.color | 0];
  $("n-box").dataset.c = c ? "1" : ""; $("n-box").style.background = c || "";
  document.querySelectorAll("#n-dots button").forEach(b => b.setAttribute("aria-pressed", +b.dataset.col === (n.color | 0)));
  $("n-pin").textContent = n.pinned ? "Открепить" : "Закрепить";
  $("n-info").textContent = n.updated ? "Изменено " + String(n.updated).replace("T", " ").slice(0, 16) : "";
}
function openNote(id) {
  const n = DB.notes.find(x => x.id === id && !x.d); if (!n) return; S.cur = id;
  $("n-title").value = n.title || ""; $("n-tag").value = n.tag || ""; $("n-text").value = n.text || "";
  $("n-imgs").innerHTML = (n.images || []).map(f => `<img data-img="${esc(f)}" alt="">`).join("");
  hydrateImgs($("n-imgs"));
  paintEd(); $("n-ed").classList.add("on");
}
function closeNote() {
  const n = curNote(); S.cur = null; $("n-ed").classList.remove("on");
  if (n && !(n.title || "").trim() && !(n.text || "").trim() && !n.images?.length) remove("notes", n.id); else render();
}
let typeT = null;
const touch = n => { n.updated = stamp(); clearTimeout(typeT); typeT = setTimeout(() => put("notes", n), 500); };
$("q-form").onsubmit = e => { e.preventDefault(); const t = $("q-title").value.trim(), x = $("q-text").value.trim(); if (!t && !x) return; put("notes", { id: uid(), title: t, text: x, tag: S.tag || "", color: 0, pinned: false, updated: stamp() }); $("q-title").value = ""; $("q-text").value = ""; };
$("q-text").addEventListener("keydown", e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) $("q-form").requestSubmit(); });
$("n-list").onclick = e => { const b = e.target.closest("[data-n]"); if (b) openNote(b.dataset.n); };
$("n-tags").onclick = e => { const b = e.target.closest("[data-tag]"); if (!b) return; S.tag = b.dataset.tag; renderNotes(); };
$("n-q").oninput = e => { S.q = e.target.value; renderNotes(); };
["n-title", "n-tag", "n-text"].forEach(i => $(i).addEventListener("input", () => { const n = curNote(); if (!n) return; n.title = $("n-title").value; n.tag = $("n-tag").value.trim(); n.text = $("n-text").value; touch(n); }));
$("n-dots").onclick = e => { const b = e.target.closest("[data-col]"), n = curNote(); if (!b || !n) return; n.color = +b.dataset.col; n.updated = stamp(); put("notes", n); };
$("n-pin").onclick = () => { const n = curNote(); if (!n) return; n.pinned = !n.pinned; n.updated = stamp(); put("notes", n); };
$("n-close").onclick = () => { clearTimeout(typeT); const n = curNote(); if (n) put("notes", n); closeNote(); };
$("n-ed").addEventListener("click", e => { if (e.target.id === "n-ed") $("n-close").click(); });
addEventListener("keydown", e => { if (e.key === "Escape" && S.cur) $("n-close").click(); });
$("n-del").onclick = e => askTwice(e.target, "Точно удалить?", () => { const id = S.cur; S.cur = null; $("n-ed").classList.remove("on"); remove("notes", id); });

/* ---- Импорт из Google Keep (архив Google Takeout) ---- */
$("keep-btn").onclick = () => $("keep-file").click();
$("keep-file").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  if (!window.JSZip) { st("notes", "Не загрузилась библиотека для чтения архива — проверьте интернет.", true); return; }
  if (hasClient() && !token) { st("notes", "Сначала войдите через Google (кнопка вверху) — тогда вместе с заметками перенесутся и фото.", true); return; }
  try {
    st("notes", "Читаю архив…");
    const zip = await JSZip.loadAsync(f);
    const files = Object.values(zip.files).filter(z => !z.dir && /Keep\/[^/]+\.json$/i.test(z.name));
    if (!files.length) { st("notes", "В архиве нет заметок Google Keep.", true); return; }
    const have = new Set(DB.notes.map(n => n.src).filter(Boolean));
    const COLMAP = { RED: 1, PINK: 1, ORANGE: 2, YELLOW: 2, GREEN: 3, TEAL: 3, BLUE: 4, CERULEAN: 4, PURPLE: 5, BROWN: 6 };
    let added = 0, skipped = 0, imgFail = 0, i = 0;
    for (const z of files) {
      i++; st("notes", `Импорт: ${i} из ${files.length}…`);
      let d; try { d = JSON.parse(await z.async("string")); } catch (err) { continue; }
      const src = "keep:" + z.name.split("/").pop() + ":" + (d.createdTimestampUsec || "");
      if (d.isTrashed || have.has(src)) { skipped++; continue; }
      let t = d.textContent || "";
      if (d.listContent) t = (t ? t + "\n" : "") + d.listContent.map(x => (x.isChecked ? "☑ " : "☐ ") + (x.text || "")).join("\n");
      for (const a of d.annotations || []) if (a.url && !t.includes(a.url)) t += (t ? "\n" : "") + a.url;
      const images = [];
      for (const a of d.attachments || []) {
        if (!/^image\//.test(a.mimetype || "")) continue;
        const base = z.name.replace(/[^/]+$/, "") + a.filePath;
        const iz = zip.file(base) || zip.file(base.replace(/\.[^.]+$/, ".jpg")) || zip.file(base.replace(/\.[^.]+$/, ".png"));
        if (!iz) { imgFail++; continue; }
        if (!token) { imgFail++; continue; }
        try { images.push(await uploadImg(new Blob([await iz.async("uint8array")], { type: a.mimetype }), a.filePath)); } catch (err) { imgFail++; }
      }
      const ts = d.userEditedTimestampUsec ? new Date(d.userEditedTimestampUsec / 1000) : new Date();
      const lab = (d.labels || []).map(l => l.name)[0] || (d.isArchived ? "Архив Keep" : "");
      DB.notes.push({ id: uid(), src, title: d.title || "", text: t, tag: lab, color: COLMAP[d.color] || 0, pinned: !!d.isPinned, images, updated: `${ymd(ts)}T${pad(ts.getHours())}:${pad(ts.getMinutes())}`, u: Date.now() });
      added++;
    }
    persist(); render(); queueSync();
    st("notes", `Импортировано из Google Keep: ${added}.` + (skipped ? ` Пропущено (корзина или уже есть): ${skipped}.` : "") + (imgFail ? ` Фото не перенесено: ${imgFail}${token ? "" : " — войдите в Google и повторите импорт"}.` : ""), !!imgFail);
  } catch (err) { st("notes", "Не удалось прочитать архив: " + (err.message || err), true); }
};

/* ---------------- GOALS ---------------- */
const prog = g => g.steps?.length ? Math.round(g.steps.filter(s => s.done).length / g.steps.length * 100) : Math.round(g.progress || 0);
function renderGoals() {
  const today = parseD(ymd(new Date())), goals = live("goals").sort((a, b) => String(b.created).localeCompare(String(a.created)));
  $("g-list").innerHTML = goals.length ? goals.map(g => {
    const p = prog(g); let left = "";
    if (/^\d{4}-\d\d-\d\d$/.test(g.due || "")) { const dd = Math.round((parseD(g.due) - today) / 864e5); left = dd < 0 ? `просрочено на ${-dd} дн.` : dd === 0 ? "срок сегодня" : `осталось ${dd} дн.`; }
    return `<article class="goal${p >= 100 ? " done" : ""}" data-g="${esc(g.id)}">
      <div class="meta"><span>${esc(g.area)}</span>${g.due ? `<span>до ${esc(g.due.split("-").reverse().join("."))}</span><span>${esc(left)}</span>` : ""}</div>
      <h3>${esc(g.title)}</h3>
      <div style="display:flex;align-items:center;gap:.7rem"><span class="pct">${p}%</span><div class="bar" style="flex:1"><i style="width:${p}%"></i></div></div>
      ${g.steps?.length ? "" : `<input type="range" min="0" max="100" step="5" value="${p}" data-rng aria-label="Прогресс">`}
      <ul class="steps">${(g.steps || []).map((s, i) => `<li class="${s.done ? "ok" : ""}"><input type="checkbox" data-st="${i}" ${s.done ? "checked" : ""} aria-label="Шаг выполнен"><span>${esc(s.t)}</span><button type="button" class="ghost" data-rs="${i}" aria-label="Убрать шаг">×</button></li>`).join("")}</ul>
      <form class="addstep" data-as><input placeholder="Добавить шаг" aria-label="Новый шаг"><button>＋</button></form>
      <div style="text-align:right"><button type="button" class="ghost small" data-gdel style="color:var(--red)">Удалить цель</button></div>
    </article>`;
  }).join("") : '<div class="empty">Целей пока нет. Запишите первую и разбейте её на шаги.</div>';
}
const G = el => DB.goals.find(g => g.id === el.closest("[data-g]")?.dataset.g && !g.d);
$("g-form").onsubmit = e => { e.preventDefault(); put("goals", { id: uid(), title: $("g-title").value.trim(), area: $("g-area").value, due: $("g-due").value, progress: 0, steps: [], created: stamp() }); $("g-title").value = ""; $("g-due").value = ""; };
$("g-list").addEventListener("change", e => { const g = G(e.target); if (!g) return;
  if (e.target.dataset.st !== undefined) { g.steps[+e.target.dataset.st].done = e.target.checked; put("goals", g); }
  if (e.target.hasAttribute("data-rng")) { g.progress = +e.target.value; put("goals", g); } });
$("g-list").addEventListener("input", e => { if (e.target.hasAttribute("data-rng")) { const a = e.target.closest(".goal"); a.querySelector(".pct").textContent = e.target.value + "%"; a.querySelector(".bar i").style.width = e.target.value + "%"; } });
$("g-list").addEventListener("submit", e => { e.preventDefault(); const g = G(e.target), v = e.target.querySelector("input").value.trim(); if (!g || !v) return; g.steps = [...(g.steps || []), { t: v, done: false }]; put("goals", g); setTimeout(() => document.querySelector(`[data-g="${CSS.escape(g.id)}"] [data-as] input`)?.focus(), 0); });
$("g-list").addEventListener("click", e => { const g = G(e.target); if (!g) return;
  if (e.target.dataset.rs !== undefined) { g.steps.splice(+e.target.dataset.rs, 1); put("goals", g); }
  if (e.target.hasAttribute("data-gdel")) askTwice(e.target, "Точно удалить?", () => remove("goals", g.id)); });

/* ---------------- MONEY ---------------- */
const CATS = ["Еда","Транспорт","Дом","Коммунальные","Дети","Семья","Здоровье","Связь","Образование","Одежда","Развлечения","Подарки","Зарплата","Подработка","Прочее"];
$("m-catlist").innerHTML = CATS.map(c => `<option value="${c}">`).join("");
const setType = t => { S.type = t; $("m-t-out").setAttribute("aria-pressed", t === "Расход"); $("m-t-in").setAttribute("aria-pressed", t === "Доход"); };
$("m-t-out").onclick = () => setType("Расход"); $("m-t-in").onclick = () => setType("Доход");
function renderMoney() {
  const [y, m] = S.month.split("-").map(Number);
  $("m-title").textContent = cap(MON[m - 1] || "") + " " + y; $("m-month").value = S.month;
  const ops = live("fin").filter(f => String(f.date).slice(0, 7) === S.month).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const inc = ops.filter(o => o.type === "Доход").reduce((s, o) => s + num(o.amount), 0), out = ops.filter(o => o.type !== "Доход").reduce((s, o) => s + num(o.amount), 0);
  $("m-in").textContent = money(inc); $("m-out").textContent = money(out); $("m-bal").textContent = money(inc - out);
  const by = {}; ops.filter(o => o.type !== "Доход").forEach(o => by[o.cat] = (by[o.cat] || 0) + num(o.amount));
  const cats = Object.entries(by).sort((a, b) => b[1] - a[1]), mx = cats[0]?.[1] || 1;
  $("m-cats").innerHTML = cats.length ? cats.map(([c, v]) => `<div class="cat"><span>${esc(c)}</span><span class="b"><i style="width:${v / mx * 100}%"></i></span><b>${money(v)}</b></div>`).join("") : '<div class="muted">Расходов за этот месяц нет.</div>';
  $("m-ops").innerHTML = ops.length ? ops.map(o => `<div class="op"><span class="muted small">${esc(String(o.date).slice(8, 10) + "." + String(o.date).slice(5, 7))}</span><span><b style="font-weight:600">${esc(o.cat)}</b>${o.comment ? ` <span class="muted small">· ${esc(o.comment)}</span>` : ""}</span><span class="a ${o.type === "Доход" ? "in" : ""}">${o.type === "Доход" ? "+" : "−"}${money(num(o.amount))}</span><button type="button" class="ghost small" data-fdel="${esc(o.id)}" aria-label="Удалить операцию">×</button></div>`).join("") : '<div class="empty">Операций пока нет.</div>';
}
$("m-month").onchange = e => { if (e.target.value) { S.month = e.target.value; renderMoney(); } };
$("m-form").onsubmit = e => { e.preventDefault(); const f = { id: uid(), date: $("m-date").value, type: S.type, cat: $("m-cat").value.trim() || "Прочее", amount: num($("m-amt").value), comment: $("m-com").value.trim() }; if (!f.amount) return; S.month = f.date.slice(0, 7); put("fin", f); $("m-amt").value = ""; $("m-com").value = ""; };
$("m-ops").onclick = e => { const b = e.target.closest("[data-fdel]"); if (b) askTwice(b, "Удалить?", () => remove("fin", b.dataset.fdel)); };

/* ---------------- summary, tabs ---------------- */
function sum() {
  if (ymd(S.day) === ymd(new Date()) && token) {
    const ev = EV.filter(e => e.start?.dateTime), n = ev.length;
    $("s-day").textContent = n + " " + (n % 10 === 1 && n % 100 !== 11 ? "событие" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "события" : "событий");
    const nx = ev.find(e => new Date(e.start.dateTime) > new Date()); $("s-next").textContent = nx ? `дальше: ${hm(nx.start.dateTime)} ${nx.summary || ""}` : "на сегодня всё";
  }
  const gs = live("goals"); $("s-goal").textContent = gs.length ? Math.round(gs.reduce((s, g) => s + prog(g), 0) / gs.length) + "%" : "—"; $("s-goal2").textContent = gs.length ? `${gs.length} целей, выполнено ${gs.filter(g => prog(g) >= 100).length}` : "целей пока нет";
  const cm = ymd(new Date()).slice(0, 7), ops = live("fin").filter(f => String(f.date).slice(0, 7) === cm);
  const inc = ops.filter(o => o.type === "Доход").reduce((s, o) => s + num(o.amount), 0), out = ops.filter(o => o.type !== "Доход").reduce((s, o) => s + num(o.amount), 0);
  $("s-bal").textContent = money(inc - out); $("s-bal2").textContent = `доходы ${money(inc)} · расходы ${money(out)}`;
  const ns = live("notes"); $("s-notes").textContent = ns.length; const last = [...ns].sort((a, b) => String(b.updated).localeCompare(String(a.updated)))[0]; $("s-notes2").textContent = last?.title ? "последняя: " + last.title : "\u00a0";
}
function render() { renderNotes(); renderGoals(); renderMoney(); sum(); }
function route() {
  const t = (location.hash || "#day").slice(1); S.tab = ["day", "goals", "money", "notes"].includes(t) ? t : "day";
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("on", v.id === "v-" + S.tab));
  document.querySelectorAll("nav.tabs a").forEach(a => a.dataset.t === S.tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
}
addEventListener("hashchange", route);

/* ---------------- install (PWA) ---------------- */
let deferred = null;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferred = e; $("install").hidden = false; });
$("install").onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $("install").hidden = true; };
if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));

/* ---------------- start ---------------- */
$("today").textContent = fmtDay(new Date());
$("m-date").value = ymd(new Date());
route(); render(); loadDay();
initGis();
})();
