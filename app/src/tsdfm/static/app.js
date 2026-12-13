// Unidirectional data flow, deliberately:
//
//   server message ─▶ setState() ─▶ render(state) ─▶ DOM
//   user action    ─▶ send()     ─▶ server
//
// Renderers read `state` and nothing else - never the DOM, never a stashed previous
// value - so the screen is always a pure function of the last known state. Actions
// never touch the DOM. This replaced a pile of cross-talking globals where a stale
// flag in one handler could contradict what another had just drawn.

// ---------------------------------------------------------------- pure helpers

const PLACEHOLDER_ART = "data:image/svg+xml;utf8," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
  '<rect width="24" height="24" fill="#262834"/>' +
  '<path d="M12 3V13.55C11.41 13.21 10.73 13 10 13C7.79 13 6 14.79 6 17S7.79 21 10 21 14 19.21 14 17V7H18V3H12Z" fill="#8b8fa3"/>' +
  '</svg>'
);

// Inline MDI (pictogrammers.com/library/mdi) icons - kept as raw SVG rather than
// pulling in an icon font/CDN.
const ICONS = {
  volumeOff: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12,4L9.91,6.09L12,8.18M4.27,3L3,4.27L7.73,9H3V15H7L12,20V13.27L16.25,17.53C15.58,18.04 14.83,18.46 14,18.7V20.77C15.38,20.45 16.63,19.82 17.68,18.96L19.73,21L21,19.73L12,10.73M19,12C19,12.94 18.8,13.82 18.46,14.64L19.97,16.15C20.62,14.91 21,13.5 21,12C21,7.72 18,4.14 14,3.23V5.29C16.89,6.15 19,8.83 19,12M16.5,12C16.5,10.23 15.5,8.71 14,7.97V10.18L16.45,12.63C16.5,12.43 16.5,12.21 16.5,12Z" /></svg>',
  volumeHigh: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M14,3.23V5.29C16.89,6.15 19,8.83 19,12C19,15.17 16.89,17.84 14,18.7V20.77C18,19.86 21,16.28 21,12C21,7.72 18,4.14 14,3.23M16.5,12C16.5,10.23 15.5,8.71 14,7.97V16C15.5,15.29 16.5,13.76 16.5,12M3,9V15H7L12,20V4L7,9H3Z" /></svg>',
  play: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8,5.14V19.14L19,12.14L8,5.14Z" /></svg>',
  pause: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M14,19H18V5H14M6,19H10V5H6V19Z" /></svg>',
  close: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z" /></svg>',
  plus: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19,13H13V19H11V13H5V11H11V5H13V11H19V13Z" /></svg>',
};

const AVATAR_EMOJI = [
  "😀", "😎", "🤠", "🥳", "🤖", "👽", "🐶", "🐱",
  "🦊", "🐼", "🐵", "🦁", "🐸", "🐙", "🦄", "🐧",
  "🍕", "🎧", "🎸", "⚡", "🔥", "🌟", "👑", "💀",
];

// Palette themes. `colors` is only the picker swatch - the values that actually
// paint the UI live in style.css under :root[data-theme="<key>"]. `ember` is the
// default and matches the bare :root block there.
const THEMES = [
  { key: "ember", label: "Midnight Ember", colors: ["#000000", "#233d4d", "#fe7f2d", "#eaecf0"] },
  { key: "lagoon", label: "Lagoon", colors: ["#224248", "#325e6a", "#44a1a4", "#ff9a00"] },
  { key: "pine", label: "Pine", colors: ["#092328", "#12544f", "#2a835f", "#8bbb92"] },
  { key: "daylight", label: "Daylight", colors: ["#f5f5f5", "#76abae", "#303841", "#ff5722"] },
];
const DEFAULT_THEME = "ember";

const $ = (id) => document.getElementById(id);

function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

function formatTime(seconds) {
  seconds = Math.max(0, Math.floor(seconds));
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

// Wall-clock HH:MM in the viewer's locale, from an epoch-seconds timestamp.
function formatClock(epochSeconds) {
  return new Date(epochSeconds * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Calendar-day identity (viewer's local time) for grouping chat messages into day separators.
function chatDayKey(epochSeconds) {
  const d = new Date(epochSeconds * 1000);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

// "Today" / "Yesterday" / full date label for a chat day separator.
function formatChatDay(epochSeconds) {
  const d = new Date(epochSeconds * 1000);
  const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString([], {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
  });
}

function setArt(imgEl, url) {
  imgEl.onerror = () => {
    imgEl.onerror = null;
    imgEl.src = PLACEHOLDER_ART;
  };
  imgEl.src = url || PLACEHOLDER_ART;
}

function trackRow(track) {
  const li = document.createElement("li");
  const img = document.createElement("img");
  img.className = "art art-sm";
  img.alt = "";
  img.draggable = false;   // don't let the thumbnail hijack a row drag
  setArt(img, track.art_url);
  li.appendChild(img);
  const label = document.createElement("span");
  label.textContent = `${track.artist} – ${track.title}`;
  li.appendChild(label);
  const plays = track.plays || 0, likes = track.likes || 0, favs = track.favorites || 0;
  if (plays > 0 || likes > 0 || favs > 0) {
    const stats = document.createElement("span");
    stats.className = "track-stats";
    stats.textContent = [
      plays > 0 && `▶ ${plays}`,
      likes > 0 && `♥ ${likes}`,
      favs > 0 && `★ ${favs}`,
    ].filter(Boolean).join(" · ");
    stats.title = [
      `Played ${plays}× in the room`,
      likes > 0 && `${likes} like${likes === 1 ? "" : "s"}`,
      favs > 0 && `favourited ${favs}×`,
    ].filter(Boolean).join(" · ");
    li.appendChild(stats);
  }
  return li;
}

// ------------------------------------------------------------------- identity

const INVITE_KEY = "tsdfm_invite";
const CLIENT_ID_KEY = "tsdfm_client_id";
const NAME_KEY = "tsdfm_name";
const AVATAR_KEY = "tsdfm_avatar";
const THEME_KEY = "tsdfm_theme";
const HQ_KEY = "tsdfm_hq";
const VOLUME_KEY = "tsdfm_volume";

// The lossless mount is offered only when the server configured one *and* this
// browser can decode Ogg/FLAC from a stream - Safari can't, so it never sees the toggle.
const HQ_STREAM_URL = document.getElementById("radio-audio")?.dataset.hqSrc || "";
const MP3_STREAM_URL = document.getElementById("radio-audio")?.getAttribute("src") || "";
const HQ_SUPPORTED = Boolean(HQ_STREAM_URL)
  && document.createElement("audio").canPlayType('audio/ogg; codecs="flac"') !== "";

function resolveInvite() {
  const url = new URL(location.href);
  const fromUrl = url.searchParams.get("invite");
  if (fromUrl) {
    localStorage.setItem(INVITE_KEY, fromUrl);
    url.searchParams.delete("invite");
    history.replaceState({}, "", url.pathname + url.search);
  }
  return localStorage.getItem(INVITE_KEY);
}

function resolveClientId() {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

function resolveTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  return THEMES.some((t) => t.key === saved) ? saved : DEFAULT_THEME;
}

const invite = resolveInvite();
const clientId = resolveClientId();

// --------------------------------------------------------------------- state

const HISTORY_PAGE_SIZE = 10;
const state = {
  // "need-invite" | "naming" | "connecting" | "live" | "disconnected"
  phase: "connecting",
  me: {
    id: null,
    name: localStorage.getItem(NAME_KEY) || "",
    avatar: localStorage.getItem(AVATAR_KEY) || "",
  },
  draftAvatar: AVATAR_EMOJI[Math.floor(Math.random() * AVATAR_EMOJI.length)],
  editingProfile: false,
  theme: resolveTheme(),
  themeMenuOpen: false,

  nowPlaying: null,      // server's record, plus on_air/remaining
  remainingAt: 0,        // when `remaining` was received, for smooth local ticking
  lag: 0,                // seconds this listener's audio runs behind the broadcast
  djs: [],
  upNext: [],
  listeners: [],
  chat: [],
  history: [],           // recently played, oldest first (as sent by the server)
  historyPage: 0,
  logs: [],
  votes: { skip: 0, skipNeeded: 1, like: 0 },
  favorited: false,      // current track starred in Navidrome
  djBreaksEnabled: false, // room-wide: AI DJ patter between songs
  hq: HQ_SUPPORTED && localStorage.getItem(HQ_KEY) === "1", // per-listener: lossless mount
  view: "room",
  libraryDraft: "",
  library: { kind: "random", query: "", offset: 0, albums: [], album: null, songs: [], artists: [], artist: null, stats: null, loading: false, loaded: false, error: "" },
  search: { status: "", error: "", results: [] },
  upload: { busy: false, status: "", error: "" },
  toast: null,          // { text } - transient confirmation, cleared on a timer
  justQueued: null,     // { id } - row to flash after a queue action; cleared on a timer
};

function setState(patch) {
  Object.assign(state, patch);
  state.historyPage = Math.max(0, Math.min(state.historyPage, Math.ceil(state.history.length / HISTORY_PAGE_SIZE) - 1));
  render();
}

// Derived, never stored: the countdown interpolated between server ticks. The
// server remains the authority - every `progress` message resets the baseline.
function remainingNow() {
  const np = state.nowPlaying;
  if (!np || !np.on_air || np.remaining == null) return null;
  // What is left to hear, not what is left to broadcast.
  return Math.max(0, np.remaining - (Date.now() - state.remainingAt) / 1000 + state.lag);
}

function myQueue() {
  return state.djs.find((d) => d.id === state.me.id)?.queue || [];
}

// --------------------------------------------------------------------- render

// Private to the render layer: lets list renderers animate only genuinely new rows
// instead of replaying every entrance on unrelated state changes. Never read by
// anything outside render().
const memo = {
  myQueueLength: 0,
  libQueueLength: 0,
  chatCount: 0,
  logCount: 0,
  chatTopDay: null,
  chatTopDaySeparator: null,
};

function render() {
  document.documentElement.dataset.theme = state.theme;
  renderOverlay();
  if (state.phase !== "live") return;
  renderProfile();
  renderTheme();
  renderNowPlaying();
  renderNavStrip();
  renderUpNext();
  renderMyQueue();
  renderListeners();
  renderHistory();
  renderChat();
  renderLogs();
  renderSearch();
  renderUpload();
  renderVotes();
  renderDjBreaks();
  renderHq();
  renderLibrary();
  renderLibraryQueue();
  renderToast();
  syncAudio();
}

function renderOverlay() {
  const overlay = $("join-overlay");
  const box = $("join-box");
  const app = $("app");

  if (state.phase === "live") {
    overlay.style.display = "none";
    app.classList.add("visible");
    return;
  }
  app.classList.remove("visible");
  overlay.style.display = "flex";

  if (state.phase === "naming") {
    // Only (re)build the form when it isn't already up, or typing would be wiped
    // out from under the user on every render.
    if (!$("name-input")) {
      box.innerHTML = `<strong>tsdfm</strong>
        <div class="avatar-grid" id="join-avatar-grid"></div>
        <input id="name-input" placeholder="Your name" maxlength="30" />
        <button id="name-submit" type="button">Join</button>`;
      $("name-submit").addEventListener("click", submitName);
      $("name-input").addEventListener("keydown", (e) => {
        if (e.key === "Enter") submitName();
      });
    }
    renderAvatarGrid($("join-avatar-grid"), state.draftAvatar, (emoji) =>
      setState({ draftAvatar: emoji })
    );
    return;
  }

  const messages = {
    "need-invite": "You need an invite link to join - ask the host for one.",
    connecting: "Connecting…",
    disconnected: "Disconnected - reconnecting…",
  };
  box.innerHTML = `<strong>tsdfm</strong><p id="join-message">${messages[state.phase]}</p>`;
}

function renderAvatarGrid(container, selected, onPick) {
  container.innerHTML = AVATAR_EMOJI.map(
    (emoji) =>
      `<button type="button" class="avatar-choice${emoji === selected ? " selected" : ""}" data-emoji="${emoji}">${emoji}</button>`
  ).join("");
  container.querySelectorAll(".avatar-choice").forEach((btn) => {
    btn.addEventListener("click", () => onPick(btn.dataset.emoji));
  });
}

function renderProfile() {
  $("profile-avatar").textContent = state.me.avatar || "🙂";
  $("profile-name").textContent = state.me.name;
  $("profile-display").style.display = state.editingProfile ? "none" : "flex";
  $("profile-edit-form").style.display = state.editingProfile ? "flex" : "none";
  if (state.editingProfile && !$("profile-name-input").value) {
    $("profile-name-input").value = state.me.name;
    renderAvatarGrid($("profile-avatar-grid"), state.draftAvatar, (emoji) =>
      setState({ draftAvatar: emoji })
    );
  }
}

const swatchHtml = (colors) => colors.map((c) => `<i style="background:${c}"></i>`).join("");

// Built once (the palette list is static); render() only syncs open/selected.
function buildThemeMenu() {
  const menu = $("theme-menu");
  if (!menu) return;
  menu.innerHTML = THEMES.map(
    (t) =>
      `<button type="button" class="theme-option" role="option" data-theme-key="${t.key}" title="${t.label}" aria-label="${t.label}">` +
        `<span class="theme-swatch" aria-hidden="true">${swatchHtml(t.colors)}</span>` +
        `<span class="theme-option-name">${t.label}</span>` +
      `</button>`
  ).join("");
  menu.querySelectorAll(".theme-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      localStorage.setItem(THEME_KEY, btn.dataset.themeKey);
      setState({ theme: btn.dataset.themeKey, themeMenuOpen: false });
    });
  });
  $("theme-trigger").addEventListener("click", () =>
    setState({ themeMenuOpen: !state.themeMenuOpen })
  );
  // Dismiss on an outside click or Escape.
  document.addEventListener("click", (e) => {
    if (state.themeMenuOpen && !e.target.closest("#theme-picker")) {
      setState({ themeMenuOpen: false });
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.themeMenuOpen) setState({ themeMenuOpen: false });
  });
}

function renderTheme() {
  const theme = THEMES.find((t) => t.key === state.theme);
  const swatch = $("theme-swatch");
  if (swatch && swatch.dataset.theme !== state.theme) {
    swatch.dataset.theme = state.theme;
    swatch.innerHTML = swatchHtml(theme ? theme.colors : []);
  }
  $("theme-trigger-name").textContent = theme ? theme.label : "";
  $("theme-trigger").setAttribute("aria-expanded", String(state.themeMenuOpen));
  $("theme-menu").hidden = !state.themeMenuOpen;
  $("theme-menu").querySelectorAll(".theme-option").forEach((btn) => {
    btn.setAttribute("aria-selected", String(btn.dataset.themeKey === state.theme));
  });
}

function renderNowPlaying() {
  const np = state.nowPlaying;
  const title = $("np-title");
  const meta = $("np-meta");
  const art = $("np-art");
  const liveDot = $("live-dot");
  const pos = $("np-position");
  const fill = $("np-progress-fill");

  if (!np) {
    title.textContent = "Nothing playing";
    meta.textContent = "Queue a track to get things started.";
    art.style.display = "none";
    liveDot.style.display = "none";
    pos.textContent = "";
    fill.style.width = "0%";
    return;
  }

  if (np.kind === "break") {
    // An AI DJ line between songs - no artwork, no progress against a track duration.
    title.textContent = "📻 DJ break";
    meta.textContent = np.text || "";
    art.style.display = "none";
    liveDot.style.display = np.on_air ? "inline-block" : "none";
    pos.textContent = "";
    fill.style.width = "0%";
    return;
  }

  title.textContent = np.title;
  art.style.display = "block";
  setArt(art, np.art_url);

  if (!np.on_air) {
    // Liquidsoap has the request but hasn't started decoding it. Showing a running
    // clock here is the lie that made the room look broken.
    meta.textContent = `${np.artist} — cueing up…`;
    liveDot.style.display = "none";
    pos.textContent = "buffering…";
    fill.style.width = "0%";
    return;
  }

  meta.textContent = `${np.artist} — spun by ${np.dj_name}`;
  liveDot.style.display = "inline-block";

  const remaining = remainingNow();
  const duration = np.duration || 0;
  if (remaining == null || duration <= 0) {
    pos.textContent = "";
    fill.style.width = "0%";
    return;
  }
  const elapsed = Math.max(0, duration - remaining);
  pos.textContent = `${formatTime(elapsed)} / ${formatTime(duration)}`;
  fill.style.width = `${Math.min(100, (elapsed / duration) * 100)}%`;
}

// Every view but the Radio room drops the full On Air panel, so what's playing collapses to a
// one-liner in the nav bar. It doubles as a shortcut back to the Radio room.
function renderNavStrip() {
  const strip = $("nav-now-playing");
  const np = state.nowPlaying;
  const show = state.view !== "room" && Boolean(np);
  strip.hidden = !show;
  if (!show) return;
  setArt($("nav-np-art"), np.art_url);
  $("nav-np-text").textContent = np.on_air
    ? `${np.title} — ${np.artist}`
    : `${np.title} — cueing up…`;
  $("nav-live-dot").hidden = !np.on_air;
}

// Everyone's tracks in the order they will actually play; the server works it out.
function renderUpNext() {
  // Rebuilt only on change, or the countdown's renders would keep resetting the scroll.
  const key = JSON.stringify(state.upNext);
  if (memo.upNextKey === key) return;
  memo.upNextKey = key;
  const list = $("up-next-list");
  list.innerHTML = "";
  if (state.upNext.length === 0) {
    list.innerHTML = '<li class="meta">Nothing is queued.</li>';
    return;
  }
  for (const track of state.upNext) {
    const li = trackRow(track);
    const by = document.createElement("span");
    by.className = "queued-by";
    by.textContent = `${track.avatar} ${track.by}`;
    li.appendChild(by);
    li.title = `${track.artist} – ${track.title}`;
    list.appendChild(li);
  }
}

// Both queue views (the Radio room's "Up next", the Library's right rail) draw
// the same list from the same state - this keeps them from drifting. memoKey
// names this view's own row-count baseline so entrance animations fire only on
// genuinely new rows, independently per view.
function renderQueueInto(list, memoKey, emptyText) {
  const queue = myQueue();
  list.innerHTML = "";
  if (queue.length === 0) {
    list.innerHTML = `<li class="meta">${emptyText}</li>`;
    memo[memoKey] = 0;
    return;
  }
  queue.forEach((track, index) => {
    const li = trackRow(track);
    li.classList.add("queue-row");
    if (index >= memo[memoKey]) li.classList.add("enter");

    // Drag the whole row to reorder. Drop lands the track where the target row is.
    li.draggable = true;
    li.addEventListener("dragstart", (e) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(index));
      li.classList.add("dragging");
    });
    li.addEventListener("dragend", () => li.classList.remove("dragging"));
    li.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      li.classList.add("drop-target");
    });
    li.addEventListener("dragleave", () => li.classList.remove("drop-target"));
    li.addEventListener("drop", (e) => {
      e.preventDefault();
      li.classList.remove("drop-target");
      const from = Number(e.dataTransfer.getData("text/plain"));
      if (Number.isInteger(from) && from !== index) send({ type: "move_track", from, to: index });
    });

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "icon-btn";
    removeBtn.innerHTML = ICONS.close;
    removeBtn.setAttribute("aria-label", `Remove ${track.title}`);
    removeBtn.addEventListener("click", () => send({ type: "remove_track", index }));
    li.appendChild(removeBtn);
    list.appendChild(li);
  });
  memo[memoKey] = queue.length;
}

function renderMyQueue() {
  renderQueueInto($("my-queue-list"), "myQueueLength",
    "Nothing queued yet - search above and click a track to add it.");
}

function renderLibraryQueue() {
  renderQueueInto($("library-queue-list"), "libQueueLength", "Nothing queued yet - click a track to add it.");
}

function renderListeners() {
  $("listeners").textContent =
    state.listeners.map((u) => `${u.avatar} ${u.name}`).join(", ") || "Just you.";
}

// Everything that's been on air, newest first. Click any row to drop it
// back on your own queue (same click-to-queue contract as the library).
function renderHistory() {
  const list = $("history-list");
  const pageSize = HISTORY_PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(state.history.length / pageSize));
  const entries = state.history.slice().reverse().slice(state.historyPage * pageSize, (state.historyPage + 1) * pageSize);
  $("history-pagination").hidden = pages === 1;
  $("history-page").textContent = `Page ${state.historyPage + 1} of ${pages}`;
  $("history-prev").disabled = state.historyPage === 0;
  $("history-next").disabled = state.historyPage >= pages - 1;
  // Keep the scroll position and focused rows intact during unrelated updates.
  const key = JSON.stringify([entries, state.historyPage, state.justQueued?.id]);
  if (memo.historyKey === key) return;
  memo.historyKey = key;
  list.innerHTML = "";
  if (state.history.length === 0) {
    list.innerHTML = '<li class="meta">Nothing has played yet.</li>';
    return;
  }
  for (const h of entries) {
    const track = {
      id: h.navidrome_id, title: h.title, artist: h.artist,
      duration: h.duration, art_url: h.art_url,
    };
    const li = trackRow(track);
    li.classList.add("history-row");
    if (state.justQueued?.id === h.navidrome_id) li.classList.add("flash");
    // An uploaded file is deleted once it has played, so there is nothing to queue again.
    const replayable = !h.navidrome_id?.startsWith("upload:");
    if (replayable) {
      li.classList.add("queueable");
      li.setAttribute("role", "button");
      li.title = "Add to your queue";
      li.setAttribute("aria-label", `Queue ${h.title} again`);
      const add = document.createElement("button");
      add.type = "button";
      add.className = "icon-btn";
      add.tabIndex = -1;
      add.innerHTML = ICONS.plus;
      li.appendChild(add);
    }
    if (replayable) li.addEventListener("click", () => queueTrack(track, li));
    list.appendChild(li);
  }
  if (memo.historyPage !== state.historyPage) list.scrollTop = 0;
  memo.historyPage = state.historyPage;
}

// Chat and logs only ever grow, so they prepend rather than rebuild - rebuilding
// would restart every entrance animation and fight the user's scroll position.
// Newest entries render at the top, so each new batch is prepended in order.
// A separator only ever needs to move (not be recreated) when a new message
// extends the day-group currently at the top of the list, since messages
// arrive in chronological order and `prepend` always lands above it.
function renderChat() {
  const log = $("chat-log");
  if (state.chat.length < memo.chatCount) {
    log.innerHTML = "";
    memo.chatCount = 0;
    memo.chatTopDay = null;
    memo.chatTopDaySeparator = null;
  }
  for (const msg of state.chat.slice(memo.chatCount)) {
    const li = document.createElement("li");
    li.className = "enter";
    const avatar = msg.avatar ? `${msg.avatar} ` : "";
    let stamp = "";
    if (msg.ts) {
      const d = new Date(msg.ts * 1000);
      stamp = `<time class="chat-ts" datetime="${d.toISOString()}" title="${escapeHtml(d.toLocaleString())}">${escapeHtml(formatClock(msg.ts))}</time> `;
    }
    li.innerHTML = `${stamp}<span class="user">${avatar}${escapeHtml(msg.user)}</span>${escapeHtml(msg.text)}`;
    log.prepend(li);

    if (msg.ts) {
      const day = chatDayKey(msg.ts);
      if (day === memo.chatTopDay && memo.chatTopDaySeparator) {
        log.prepend(memo.chatTopDaySeparator);
      } else {
        const sep = document.createElement("li");
        sep.className = "chat-day-separator enter";
        sep.textContent = formatChatDay(msg.ts);
        log.prepend(sep);
        memo.chatTopDay = day;
        memo.chatTopDaySeparator = sep;
      }
    }
  }
  if (state.chat.length !== memo.chatCount) log.scrollTop = 0;
  memo.chatCount = state.chat.length;
}

function renderLogs() {
  const panel = $("log-panel");
  if (state.logs.length < memo.logCount) {
    panel.innerHTML = "";
    memo.logCount = 0;
  }
  for (const entry of state.logs.slice(memo.logCount)) {
    const li = document.createElement("li");
    li.className = `level-${entry.level} enter`;
    const time = new Date(entry.ts * 1000).toLocaleTimeString();
    li.innerHTML = `<span class="log-time">${time}</span>${escapeHtml(entry.message)}`;
    panel.prepend(li);
  }
  if (state.logs.length !== memo.logCount) panel.scrollTop = 0;
  memo.logCount = state.logs.length;
}

function renderUpload() {
  const open = state.view === "upload";
  $("app").classList.toggle("upload-view", open);
  $("upload-panel").hidden = !open;
  $("upload-tab").setAttribute("aria-pressed", String(open));
  $("upload-btn").disabled = state.upload.busy;
  $("upload-status").textContent = state.upload.busy ? "Uploading…" : state.upload.status;
  $("upload-error").textContent = state.upload.error;
}

function renderSearch() {
  $("search-status").textContent = state.search.status;
  $("search-error").textContent = state.search.error;
  const list = $("search-results");
  list.innerHTML = "";
  for (const track of state.search.results) {
    const li = trackRow(track);
    if (state.justQueued?.id === track.id) li.classList.add("flash");
    const duration = document.createElement("span");
    duration.className = "track-duration";
    duration.textContent = Number.isFinite(track.duration) && track.duration > 0
      ? formatTime(track.duration) : "—";
    duration.title = "Track duration";
    li.appendChild(duration);
    li.style.cursor = "pointer";
    li.addEventListener("click", () => queueTrack(track, li));
    list.appendChild(li);
  }
}

const LIBRARY_VIEWS = [
  ["alphabeticalByName", "All albums"], ["alphabeticalByArtist", "By artist"],
  ["songs", "Songs"],
  ["random", "Random"],
  ["starredSongs", "Favourite songs"], ["starred", "Favourite albums"],
  ["highestSongs", "Top rated songs"], ["highest", "Top rated albums"],
  ["newest", "Recently added"], ["recent", "Recently played"], ["frequent", "Most played"],
];

const isSongView = kind => ["songs", "starredSongs", "highestSongs"].includes(kind);

// A library track row: title + art (via trackRow) plus a duration and a
// queue affordance. Shared by album detail and the flat Songs list.
function libraryTrackRow(track) {
  const row = trackRow(track);
  if (state.justQueued?.id === track.id) row.classList.add("flash");
  const duration = document.createElement("span");
  duration.className = "track-duration";
  duration.textContent = track.duration > 0 ? formatTime(track.duration) : "—";
  const hint = document.createElement("span");
  hint.className = "track-add-hint";
  const queued = myQueue().some(t => t.id === track.id);
  row.classList.add("queueable");
  hint.textContent = queued ? "✓ In queue" : "+ Queue";
  row.setAttribute("role", "button");
  row.setAttribute("aria-label", `Queue ${track.title}`);
  row.addEventListener("click", () => queueTrack(track, row));
  row.append(duration, hint);
  return row;
}

function renderLibrary() {
  const lib = state.library;
  const browsing = state.view === "library";
  $("app").classList.toggle("library-view", browsing);
  $("library-panel").hidden = !browsing;
  $("room-tab").setAttribute("aria-pressed", String(state.view === "room"));
  $("library-tab").setAttribute("aria-pressed", String(browsing));
  $("library-query").value = state.libraryDraft;
  // Keep album nodes stable during playback ticks, including keyboard focus.
  const key = JSON.stringify([lib, myQueue().map(t => t.id), state.justQueued?.id]);
  if (memo.library === key) return;
  memo.library = key;
  const mode = lib.album ? "albumDetail"
    : isSongView(lib.kind) ? "songList"
    : (lib.kind === "alphabeticalByArtist" && !lib.query && !lib.artist) ? "artistList"
    : "albumGrid";
  // Only the plain album grid and the flat song list paginate - not an artist's
  // discography, not search results.
  const paged = (mode === "albumGrid" && !lib.artist) || mode === "songList";

  $("library-query").placeholder = mode === "songList" ? "Search songs…" : "Search albums…";

  $("library-filters").replaceChildren(...LIBRARY_VIEWS.map(([kind, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-pressed", String(lib.kind === kind && !lib.query));
    button.addEventListener("click", () =>
      kind === "alphabeticalByArtist" ? showArtists()
        : isSongView(kind) ? loadSongs({ kind, query: "", offset: 0 })
        : loadAlbums({ kind, query: "", offset: 0 }));
    return button;
  }));

  let status = "";
  if (lib.loading) status = "Loading…";
  else if (mode === "albumDetail")
    status = "Choose songs to add to your queue.";
  else if (mode === "songList")
    status = !lib.songs.length ? (lib.loaded ? "No songs found." : "")
      : lib.query ? `${lib.songs.length} song${lib.songs.length === 1 ? "" : "s"} matching “${lib.query}”`
      : `Songs ${lib.offset + 1}–${lib.offset + lib.songs.length}`;
  else if (mode === "artistList")
    status = lib.artists.length
      ? `${lib.artists.length} artists · ${lib.stats ? lib.stats.albumCount : "…"} albums`
      : lib.loaded ? "No artists found." : "";
  else if (lib.artist)
    status = `${lib.artist.name || "Artist"} · ${lib.albums.length} ${lib.albums.length === 1 ? "album" : "albums"}`;
  else if (!lib.loaded) status = "";
  else if (!lib.albums.length) status = "No albums found.";
  else if (lib.query)
    status = `${lib.albums.length} album${lib.albums.length === 1 ? "" : "s"} matching “${lib.query}”`;
  else
    status = `Albums ${lib.offset + 1}–${lib.offset + lib.albums.length}${lib.stats && lib.kind === "alphabeticalByName" ? ` of ${lib.stats.albumCount}` : ""}`;
  $("library-status").textContent = status;
  $("library-error").textContent = lib.error;

  $("library-back").hidden = !(lib.album || lib.artist);
  $("library-back").textContent = lib.album ? "← Back to albums" : "← All artists";
  $("album-grid").hidden = mode !== "albumGrid";
  $("artist-list").hidden = mode !== "artistList";
  $("song-list").hidden = mode !== "songList";
  $("library-prev").disabled = !paged || lib.loading || lib.offset === 0 || lib.kind === "random" && !lib.query;
  $("library-next").disabled = !paged || lib.loading || lib.kind === "random" && !lib.query
    || (mode === "songList" ? lib.songs.length < 48
        : lib.albums.length < 48);
  $("library-refresh").disabled = lib.loading;
  $("library-page").textContent = paged && !lib.query ? `Page ${lib.offset / 48 + 1}` : "";

  $("artist-list").replaceChildren(...lib.artists.map(a => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "artist-row";
    const name = document.createElement("span");
    name.className = "artist-name";
    name.textContent = a.name;
    const count = document.createElement("span");
    count.className = "artist-count";
    count.textContent = `${a.album_count} ${a.album_count === 1 ? "album" : "albums"}`;
    button.append(name, count);
    button.addEventListener("click", () => { pushNav(); loadArtist(a.id, a.name); });
    return button;
  }));

  $("album-grid").replaceChildren(...lib.albums.map(album => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "album-card";
    button.title = `${album.name} — ${album.artist}`;
    const img = document.createElement("img");
    img.alt = "";
    img.loading = "lazy";
    setArt(img, album.art_url);
    const title = document.createElement("strong");
    title.textContent = album.name;
    const artist = document.createElement("span");
    artist.textContent = album.artist;
    const meta = document.createElement("small");
    meta.textContent = [album.year, `${album.song_count} tracks`].filter(Boolean).join(" · ");
    button.append(img, title, artist, meta);
    button.addEventListener("click", () => { pushNav(); loadAlbum(album.id); });
    return button;
  }));
  $("song-list").replaceChildren(...lib.songs.map(libraryTrackRow));

  const detail = $("album-detail");
  detail.replaceChildren();
  if (!lib.album) return;
  const album = lib.album;
  const header = document.createElement("div");
  header.className = "album-header";
  const art = document.createElement("img");
  art.alt = "";
  setArt(art, album.art_url);
  const info = document.createElement("div");
  const title = document.createElement("h2");
  title.textContent = album.name;
  const meta = document.createElement("p");
  const facts = [album.year, `${album.tracks.length} tracks`, album.duration > 0 ? formatTime(album.duration) : ""].filter(Boolean).join(" · ");
  if (album.artist_id) {
    const artist = document.createElement("button");
    artist.type = "button";
    artist.className = "artist-link";
    artist.textContent = album.artist;
    artist.addEventListener("click", () => { pushNav(); loadArtist(album.artist_id, album.artist); });
    meta.append(artist, ` · ${facts}`);
  } else meta.textContent = `${album.artist} · ${facts}`;
  info.append(title, meta);
  header.append(art, info);
  const tracks = document.createElement("ol");
  tracks.className = "album-tracks";
  for (const track of album.tracks) tracks.appendChild(libraryTrackRow(track));
  detail.append(header, tracks);
}

// A request token prevents a slow response from replacing a newer selection.
let libraryRequest = 0;
async function libraryFetch(url, patch, merge) {
  const request = ++libraryRequest;
  setState({ library: { ...state.library, ...patch, loading: true, error: "" } });
  try {
    const response = await fetch(url);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Library unavailable. Please try again.");
    if (request !== libraryRequest) return;
    setState({ library: { ...state.library, loading: false, loaded: true, ...merge(body) } });
  } catch (error) {
    if (request !== libraryRequest) return;
    setState({ library: { ...state.library, loading: false, error: error.message } });
  }
}

function loadAlbums(patch = {}) {
  const lib = { ...state.library, ...patch };
  if (patch.query !== undefined) setState({ libraryDraft: patch.query });
  return libraryFetch(`/api/albums?${new URLSearchParams({ kind: lib.kind, q: lib.query, offset: lib.offset })}`,
    { ...patch, album: null, artist: null, albums: [] }, body => ({ albums: body }));
}

function loadSongs(patch = {}) {
  const lib = { ...state.library, ...patch };
  const kind = { starredSongs: "starred", highestSongs: "highest" }[lib.kind] || "all";
  if (patch.query !== undefined) setState({ libraryDraft: patch.query });
  return libraryFetch(`/api/songs?${new URLSearchParams({ kind, q: lib.query, offset: lib.offset })}`,
    { ...patch, album: null, artist: null, songs: [] }, body => ({ songs: body }));
}

function loadAlbum(id) {
  return libraryFetch(`/api/album?${new URLSearchParams({ id })}`, {}, body => ({ album: body }));
}

// Also reachable from an album in any view, so it switches to "By artist" itself:
// that's where the back button leads.
function loadArtist(id, name = "") {
  setState({ libraryDraft: "" });
  return libraryFetch(`/api/artist?${new URLSearchParams({ id })}`,
    { kind: "alphabeticalByArtist", query: "", offset: 0, artist: { id, name }, album: null, albums: [] },
    body => ({ artist: { id: body.id, name: body.name }, albums: body.albums }));
}

// The artist index is also the only cheap source of library-wide totals, so it's
// fetched on entry (interactive=false, totals only) and again when "By artist" is
// opened without a cached copy (interactive=true, drives the loading state).
async function fetchArtists(interactive) {
  const request = interactive ? ++libraryRequest : libraryRequest;
  try {
    const response = await fetch("/api/artists");
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Library unavailable. Please try again.");
    if (interactive && request !== libraryRequest) return;
    setState({ library: { ...state.library, loaded: true, artists: body.artists,
      stats: { albumCount: body.album_count, artistCount: body.artist_count },
      ...(interactive ? { loading: false } : {}) } });
  } catch (error) {
    if (interactive && request === libraryRequest)
      setState({ library: { ...state.library, loading: false, error: error.message } });
  }
}

function showArtists() {
  const cached = state.library.artists.length > 0;
  ++libraryRequest;
  setState({
    libraryDraft: "",
    library: { ...state.library, kind: "alphabeticalByArtist", query: "", offset: 0,
      artist: null, album: null, albums: [], loading: !cached, error: "" },
  });
  if (!cached) fetchArtists(true);
}

function renderVotes() {
  $("skip-count").textContent = state.votes.skip;
  $("skip-needed").textContent = state.votes.skipNeeded;
  $("like-count").textContent = state.votes.like;
  const fav = $("fav-btn");
  // Favouriting is a Navidrome track property - meaningless for a DJ break or an upload.
  fav.hidden = state.nowPlaying?.kind === "break"
    || Boolean(state.nowPlaying?.navidrome_id?.startsWith("upload:"));
  fav.classList.toggle("active", state.favorited);
  fav.setAttribute("aria-pressed", state.favorited ? "true" : "false");
}

// Room-wide toggle, any listener can flip it. Same thumbs up / thumbs down then act on
// the break itself (thumbs-down is a one-click skip, handy if a clip hangs).
function renderDjBreaks() {
  const btn = $("dj-breaks-btn");
  btn.classList.toggle("active", state.djBreaksEnabled);
  btn.setAttribute("aria-pressed", state.djBreaksEnabled ? "true" : "false");
}

// Per-listener, unlike DJ breaks: it only picks which mount this <audio> pulls.
function renderHq() {
  const btn = $("hq-btn");
  btn.hidden = !HQ_SUPPORTED;
  btn.classList.toggle("active", state.hq);
  btn.setAttribute("aria-pressed", state.hq ? "true" : "false");
}

// Fire-and-forget actions (queueing a track) get no echo of their own from the
// server, so this is their acknowledgement. The dismiss timer lives outside
// render() - render only mirrors whether state.toast is currently set, and keeps
// the last text through the fade-out so it doesn't blank mid-transition.
let toastTimer = null;
function renderToast() {
  const el = $("toast");
  if (state.toast) {
    el.textContent = state.toast.text;
    // Kept through the fade-out, like the text, so it can't flip colour mid-transition.
    el.classList.toggle("deny", state.toast.kind === "deny");
  }
  el.classList.toggle("show", Boolean(state.toast));
}
function showToast(text, kind = "ok") {
  setState({ toast: { text, kind } });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setState({ toast: null }), 2400);
}

// The countdown is the only thing that changes without a server message.
setInterval(() => {
  if (state.phase === "live" && state.nowPlaying?.on_air) renderNowPlaying();
}, 1000);

// --------------------------------------------------------------- on-air timing
//
// The server announces a track the moment it goes on air, but the sound reaches this
// listener seconds later, mostly because the browser buffers before it starts. So whatever
// describes the track on air waits here until it can be heard. Chat, listeners and your
// own queue are not held back.

const ON_AIR_FIELDS = ["nowPlaying", "remainingAt", "upNext", "history", "votes", "favorited"];
let pendingOnAir = [];       // [{ at, onAir }], oldest first
let onAirReceived = false;

const onAirKey = (onAir) => `${onAir.nowPlaying?.id}|${onAir.nowPlaying?.on_air}`;
const shownOnAir = () => Object.fromEntries(ON_AIR_FIELDS.map((field) => [field, state[field]]));
const latestOnAir = () => pendingOnAir.at(-1)?.onAir || shownOnAir();

function receiveOnAir(onAir) {
  const sameTrack = onAirKey(onAir) === onAirKey(latestOnAir());
  if (pendingOnAir.length && sameTrack) {
    pendingOnAir.at(-1).onAir = onAir;
  } else if (sameTrack || !onAirReceived) {
    onAirReceived = true;
    setState(onAir);
  } else {
    pendingOnAir.push({ at: Date.now(), onAir });
    releaseOnAir();
  }
}

function releaseOnAir() {
  state.lag = streamLag();
  while (pendingOnAir.length && Date.now() - pendingOnAir[0].at >= state.lag * 1000) {
    setState(pendingOnAir.shift().onAir);
  }
}
setInterval(releaseOnAir, 250);

// Skip, like and favourite act on the track being heard. If the broadcast has already
// moved on, the click must not land on the next one; the server checks the id as well.
function actOnTrack(type) {
  const heard = state.nowPlaying?.id;
  if (latestOnAir().nowPlaying?.id !== heard) {
    showToast("This track is already over - the next one is on its way", "deny");
    return;
  }
  send({ type, track: heard });
}

// ------------------------------------------------------------------ transport

let ws = null;

function send(message) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

async function connect() {
  if (!(await establishSession())) return;
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${location.host}/ws`);

  ws.addEventListener("open", () => {
    send({ type: "join", invite, client_id: clientId, name: state.me.name, avatar: state.me.avatar });
  });

  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === "you") {
      setState({ me: { ...state.me, id: msg.id } });
    } else if (msg.type === "state") {
      setState({
        phase: "live",
        djs: msg.dj_order,
        listeners: msg.users,
        chat: msg.chat_history,
        djBreaksEnabled: !!msg.dj_breaks_enabled,
      });
      receiveOnAir({
        nowPlaying: msg.now_playing,
        remainingAt: Date.now(),
        upNext: msg.up_next || [],
        history: msg.play_history || [],
        votes: {
          skip: msg.skip_votes,
          skipNeeded: msg.skip_votes_needed,
          like: msg.like_votes,
        },
        favorited: !!msg.favorited,
      });
    } else if (msg.type === "progress") {
      // Countdown only - carries no track identity, so patch rather than replace.
      const latest = latestOnAir();
      if (!latest.nowPlaying) return;
      receiveOnAir({
        ...latest,
        nowPlaying: { ...latest.nowPlaying, remaining: msg.remaining, on_air: msg.on_air },
        remainingAt: Date.now(),
      });
    } else if (msg.type === "chat") {
      setState({ chat: [...state.chat, msg] });
    } else if (msg.type === "log") {
      setState({ logs: [...state.logs, msg] });
    } else if (msg.type === "error") {
      alert(msg.message);
    }
  });

  ws.addEventListener("close", () => {
    setState({ phase: "disconnected" });
    setTimeout(connect, 2000);
  });
}

// --------------------------------------------------------------------- actions

function submitName() {
  const name = $("name-input").value.trim();
  if (!name) return;
  localStorage.setItem(NAME_KEY, name);
  localStorage.setItem(AVATAR_KEY, state.draftAvatar);
  setState({
    me: { ...state.me, name, avatar: state.draftAvatar },
    phase: "connecting",
  });
  // Clicking Join is a real user gesture, so audible autoplay is permitted here.
  startPlayback();
  connect();
}

function saveProfile() {
  const name = $("profile-name-input").value.trim();
  if (!name) return;
  localStorage.setItem(NAME_KEY, name);
  localStorage.setItem(AVATAR_KEY, state.draftAvatar);
  setState({ me: { ...state.me, name, avatar: state.draftAvatar }, editingProfile: false });
  // The server treats a re-join with the same client_id as an update, not a new join.
  send({ type: "join", invite, client_id: clientId, name, avatar: state.draftAvatar });
}

function sendChat() {
  const input = $("chat-input");
  const text = input.value.trim();
  if (!text) return;
  send({ type: "chat", text });
  input.value = "";
}

let justQueuedTimer = null;
function queueTrack(track, rowEl) {
  send({ type: "queue_track", ...track });
  showToast(`Added “${track.title}” to your queue`);
  if (rowEl) flyFromRow(rowEl, track);
  // State-driven so the flash survives the list rebuild the server response
  // triggers; the fly-up above is a detached node and needs no such help.
  setState({ justQueued: { id: track.id } });
  clearTimeout(justQueuedTimer);
  justQueuedTimer = setTimeout(() => setState({ justQueued: null }), 600);
}

// Presentational flourish, side-effect only - driven by an action, never by
// render(). Reads nothing, writes nothing back to state (same rationale as the
// audio module): a label detached onto <body> that flies up from the clicked
// row so the click has a visible origin and direction.
function flyFromRow(rowEl, track) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const rect = rowEl.getBoundingClientRect();
  const fly = document.createElement("div");
  fly.className = "queue-fly";
  fly.textContent = `＋ ${track.title}`;
  fly.style.left = `${rect.left + 44}px`;
  fly.style.top = `${rect.top + 8}px`;
  fly.style.maxWidth = `${Math.max(80, rect.width - 140)}px`;
  document.body.appendChild(fly);
  requestAnimationFrame(() => {
    // Up and slightly toward the queue rail on the right.
    fly.style.transform = "translate(24px, -56px)";
    fly.style.opacity = "0";
  });
  setTimeout(() => fly.remove(), 650);
}

async function runSearch() {
  const q = $("search-input").value.trim();
  if (!q) return;
  setState({ search: { status: "Searching…", error: "", results: [] } });

  let resp, body;
  try {
    resp = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
    body = await resp.json();
  } catch (err) {
    setState({ search: { status: "", error: `Search request failed: ${err.message}`, results: [] } });
    return;
  }
  if (!resp.ok) {
    setState({
      search: { status: "", error: body.error || `Search failed (${resp.status})`, results: [] },
    });
    return;
  }
  setState({
    search: {
      status: body.length === 0 ? "No matches." : "",
      error: "",
      results: body,
    },
  });
}

// For the odd track the library lacks: store the listener's own file, then queue it like any other.
async function uploadFile(file) {
  // Checked here too: Cloudflare cuts off anything over 100 MB itself, after a long upload
  // and without our error message.
  const maxMb = Number($("upload-input").dataset.maxMb);
  const mb = file.size / (1024 * 1024);
  if (mb > maxMb) {
    const error = `The file is too big: ${Math.ceil(mb)} MB, the limit is ${maxMb} MB. An MP3 is much smaller than FLAC or WAV.`;
    setState({ upload: { busy: false, status: "", error } });
    return;
  }
  setState({ upload: { busy: true, status: "", error: "" } });
  try {
    const resp = await fetch(`/api/upload?name=${encodeURIComponent(file.name.slice(-300))}`,
      { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(body.error || `Upload failed (${resp.status})`);
    setState({ upload: { busy: false, status: `“${body.title}” is in your queue.`, error: "" } });
    queueTrack(body);
  } catch (err) {
    setState({ upload: { busy: false, status: "", error: err.message } });
  }
}

async function loadLogHistory() {
  try {
    const resp = await fetch("/api/logs");
    setState({ logs: await resp.json() });
  } catch {
    // best-effort; the panel just stays empty if this fails
  }
}

// ----------------------------------------------------------------------- audio
//
// A media element is inherently imperative, so it stays a side-effect module. It is
// *driven* by state (syncAudio) but never writes to it.

const radioAudio = $("radio-audio");
const muteBtn = $("mute-btn");
const pauseBtn = $("pause-btn");
const volumeSlider = $("volume-slider");
const LIVE_LAG_TOLERANCE = 20;  // seconds of buffered backlog before we chase the live edge
const STALL_RELOAD_MS = 8000;   // how long a stall must persist before we reconnect the stream
let lastSyncedTrackId = null;
let hiccupSinceTrackChange = false;
let stallTimer = null;
let userPaused = false;         // paused on purpose: nothing but the listener may restart the stream

function setVolume(v) {
  volumeSlider.value = String(v);
  radioAudio.volume = v;
  // Once the visualizer has tapped the element, `.volume` no longer reaches the
  // speakers in any browser - this is what actually changes the level then.
  window.tsdfmSetGain?.(v);
}

// Applied on load, so the slider and the actual level agree from the first second.
// Without a saved level it's the slider's default from index.html.
const savedVolume = parseFloat(localStorage.getItem(VOLUME_KEY));
setVolume(savedVolume >= 0 && savedVolume <= 1 ? savedVolume : parseFloat(volumeSlider.defaultValue));

function audioIsAudible() {
  // "Sound is reaching the listener" - all three have to be true. A blocked
  // autoplay leaves the element paused with muted still false, so checking
  // `muted` alone would show "on" while nothing is playing.
  // A deliberate pause has its own button, so there the speaker shows only mute/volume.
  return (userPaused || !radioAudio.paused) && !radioAudio.muted && radioAudio.volume > 0;
}

function syncMuteIcon() {
  const audible = audioIsAudible();
  muteBtn.innerHTML = audible ? ICONS.volumeHigh : ICONS.volumeOff;
  muteBtn.setAttribute("aria-label", audible ? "Mute" : "Unmute");
}

// The icon follows the element's own events rather than our assumptions, so it can
// never show "on" while the browser has actually left the stream silent - whether
// that is an explicit mute, zero volume, or a play() the browser refused.
for (const event of ["volumechange", "play", "playing", "pause", "waiting", "stalled"]) {
  radioAudio.addEventListener(event, syncMuteIcon);
}
syncMuteIcon();

// How far the sound is behind the broadcast, by the clock: time since the connection
// opened minus time played. The element's own buffer can't tell - Chrome reports ~2.5 s
// when it is 7 s behind, and doesn't notice what a network freeze adds.
const ICECAST_BURST_SECONDS = 1.6;  // past audio sent on connect: burst-size at 320 kbps
const MAX_LAG_SECONDS = 60;
let streamStartedAt = null;
let lastLag = 0;
radioAudio.addEventListener("emptied", () => { streamStartedAt = null; });
// Timed from the request, not from loadedmetadata: Chrome fires that only ~5 s in.
for (const event of ["loadstart", "play"]) {
  radioAudio.addEventListener(event, () => {
    if (radioAudio.readyState === radioAudio.HAVE_NOTHING) streamStartedAt = Date.now();
  });
}

function streamLag() {
  if (radioAudio.paused) return 0;  // nothing to hear: show what is on air right now
  if (streamStartedAt !== null) {
    const lag = ICECAST_BURST_SECONDS + (Date.now() - streamStartedAt) / 1000 - radioAudio.currentTime;
    lastLag = Math.min(MAX_LAG_SECONDS, Math.max(0, lag));
  }
  return lastLag;
}

function ensurePlaying() {
  // Unless the listener paused it, a live broadcast should be running - if it stopped
  // (blocked autoplay, a network blip), get it going again.
  if (userPaused) return;
  if (radioAudio.paused) radioAudio.play().catch(() => {});
}

function liveLagSeconds() {
  try {
    const buffered = radioAudio.buffered;
    if (!buffered.length) return 0;
    return buffered.end(buffered.length - 1) - radioAudio.currentTime;
  } catch {
    return 0;
  }
}

function reloadStream() {
  // Tearing the Icecast connection down and reopening it is the only thing that
  // actually catches a live <audio> up - but on reconnect Icecast replays its
  // burst buffer (~1.5s of whatever it last sent), so a routine track change must
  // never reach here or a skip sounds like the previous song playing again.
  const wasMuted = radioAudio.muted;
  radioAudio.load();
  radioAudio.muted = wasMuted;
  ensurePlaying();
}

function resyncToLiveEdge() {
  // Sitting in an idle room means buffering silence. If playback then hiccups it
  // can resume well behind live, and the next real track is heard late. Try a
  // cheap gapless seek first, reconnect only if that can't move us.
  if (liveLagSeconds() <= LIVE_LAG_TOLERANCE) return;
  try {
    radioAudio.currentTime = radioAudio.buffered.end(radioAudio.buffered.length - 1);
    if (liveLagSeconds() <= LIVE_LAG_TOLERANCE) return;
  } catch {
    // Live streams usually aren't seekable; fall through and reconnect instead.
  }
  reloadStream();
}

// A stall that clears within a few seconds is just a track boundary rebuffering
// and is left alone. One that persists means the connection is wedged - reconnect
// even if no new track has been announced.
for (const event of ["waiting", "stalled", "error"]) {
  radioAudio.addEventListener(event, () => {
    hiccupSinceTrackChange = true;
    if (stallTimer !== null) return;
    stallTimer = setTimeout(() => {
      stallTimer = null;
      if (radioAudio.readyState < radioAudio.HAVE_FUTURE_DATA) reloadStream();
    }, STALL_RELOAD_MS);
  });
}
for (const event of ["playing", "timeupdate"]) {
  radioAudio.addEventListener(event, () => {
    if (stallTimer === null) return;
    clearTimeout(stallTimer);
    stallTimer = null;
  });
}

function syncStreamSource() {
  if (userPaused) return;  // no source until the listener presses play
  // Both mounts carry the same program, so switching is just a reconnect to the
  // other one - keep playing (and muted-ness) across it, like reloadStream().
  const wanted = state.hq ? HQ_STREAM_URL : MP3_STREAM_URL;
  if (radioAudio.getAttribute("src") === wanted) return;
  const wasPlaying = !radioAudio.paused;
  const wasMuted = radioAudio.muted;
  radioAudio.setAttribute("src", wanted);
  radioAudio.load();
  radioAudio.muted = wasMuted;
  if (wasPlaying) ensurePlaying();
}

// If the lossless mount fails (not routed, Liquidsoap not feeding it, a browser that
// claimed support but chokes), drop back to MP3 for this page load. Not persisted, so
// a transient outage doesn't silently turn someone's preference off for good.
radioAudio.addEventListener("error", () => {
  if (!state.hq || radioAudio.getAttribute("src") !== HQ_STREAM_URL) return;
  setState({ hq: false });
  showToast("HQ stream unavailable - back to MP3", "deny");
});

function syncAudio() {
  syncStreamSource();
  const np = state.nowPlaying;
  const id = np && np.on_air ? np.id : null;
  if (id && id !== lastSyncedTrackId) {
    lastSyncedTrackId = id;
    // Only chase the live edge if playback actually hiccuped while the last track
    // was on. A clean track change or skip is left completely alone, so it no
    // longer forces an Icecast reconnect (and the burst-buffer replay with it).
    if (hiccupSinceTrackChange) resyncToLiveEdge();
    hiccupSinceTrackChange = false;
  }
  if (!id) lastSyncedTrackId = null;
}

function syncPauseIcon() {
  const playing = !radioAudio.paused;
  pauseBtn.innerHTML = playing ? ICONS.pause : ICONS.play;
  pauseBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
  pauseBtn.title = playing ? "Pause the stream (only for you)" : "Play live";
}
for (const event of ["play", "playing", "pause", "emptied"]) {
  radioAudio.addEventListener(event, syncPauseIcon);
}
syncPauseIcon();
// However playback was resumed (this button, media keys), the pause is over.
radioAudio.addEventListener("play", () => {
  userPaused = false;
  syncStreamSource();
});

function pauseStream() {
  userPaused = true;
  clearTimeout(stallTimer);
  stallTimer = null;
  const wasMuted = radioAudio.muted;
  radioAudio.pause();
  // The broadcast goes on without us. Dropping the source closes the Icecast connection
  // and the buffer, so playing again joins live, not where we left. (load() alone reopens
  // the stream in Chrome and keeps downloading.)
  radioAudio.removeAttribute("src");
  radioAudio.load();
  radioAudio.muted = wasMuted;
}

async function startPlayback() {
  if (userPaused) return;
  // Default to audible: unmuted is what people expect from a radio.
  radioAudio.muted = false;
  try {
    await radioAudio.play();
  } catch {
    // Browsers refuse audible autoplay until the page has been interacted with. A
    // muted start is always allowed, so fall back to that; the mute button's own
    // click is a real user gesture and will unmute it.
    //
    // Deliberately NOT wired to "any click anywhere": that made unmuting look
    // random - clicking chat would silently turn sound on with no visible cause.
    radioAudio.muted = true;
    ensurePlaying();
  }
}

// ------------------------------------------------------------------ navigation
//
// Tabs, albums and artists each get a browser history entry, so Back and Forward work.
// The URL names only the view (#library, #upload). What the library was showing is kept
// in memory per entry, so going back is instant and Random keeps the same selection;
// after a reload an entry opens its view afresh.

const VIEW_HASH = { room: "", library: "#library", upload: "#upload" };
const navSnapshots = new Map();  // entry id -> { view, library, libraryDraft }
let navId = crypto.randomUUID();

const viewFromUrl = () =>
  Object.keys(VIEW_HASH).find(view => VIEW_HASH[view] && VIEW_HASH[view] === location.hash) || "room";

function rememberNav() {
  navSnapshots.set(navId, { view: state.view, library: state.library, libraryDraft: state.libraryDraft });
}

// Call before the change it records, so the current entry keeps what is on screen now.
function pushNav(view = state.view) {
  rememberNav();
  navId = crypto.randomUUID();
  history.pushState({ nav: navId }, "", location.pathname + location.search + VIEW_HASH[view]);
}

function showView(view) {
  setState({ view });
  if (view !== "library") return;
  if (!state.library.loaded && !state.library.loading) loadAlbums();
  if (!state.library.stats) fetchArtists(false);
}

function openView(view) {
  if (view === state.view) return;
  pushNav(view);
  showView(view);
}

function onPopState(event) {
  rememberNav();
  navId = event.state?.nav || crypto.randomUUID();
  const snapshot = navSnapshots.get(navId);
  const view = snapshot?.view || viewFromUrl();
  if (view !== "library" || !snapshot) return showView(view);
  ++libraryRequest;  // whatever is still loading belongs to the entry we just left
  const { artists, stats } = state.library;
  setState({ view, libraryDraft: snapshot.libraryDraft, library: { ...snapshot.library, artists, stats } });
  if (snapshot.library.loading) refreshLibrary();
}

// ---------------------------------------------------------------------- wiring

$("history-prev").addEventListener("click", () => setState({ historyPage: state.historyPage - 1 }));
$("history-next").addEventListener("click", () => setState({ historyPage: state.historyPage + 1 }));

pauseBtn.addEventListener("click", () => {
  if (!radioAudio.paused) return pauseStream();
  userPaused = false;
  syncStreamSource();
  ensurePlaying();
});

muteBtn.addEventListener("click", () => {
  if (audioIsAudible()) {
    radioAudio.muted = true;
    return;
  }
  // Whatever silent state we are in - muted, zeroed volume, or a paused stream
  // the browser blocked - one click of a real user gesture puts sound back. The
  // gesture makes an audible play() allowed, so this never needs a second click.
  radioAudio.muted = false;
  if (radioAudio.volume === 0) {
    setVolume(1);
    localStorage.setItem(VOLUME_KEY, "1");
  }
  ensurePlaying();
});

volumeSlider.addEventListener("input", () => {
  const v = parseFloat(volumeSlider.value);
  setVolume(v);
  localStorage.setItem(VOLUME_KEY, String(v));
  // Dragging the slider up is an unambiguous "I want sound".
  if (v > 0) radioAudio.muted = false;
  ensurePlaying();
});

$("room-tab").addEventListener("click", () => openView("room"));
$("upload-tab").addEventListener("click", () => openView("upload"));
$("nav-now-playing").addEventListener("click", () => openView("room"));
$("library-tab").addEventListener("click", () => openView("library"));
window.addEventListener("popstate", onPopState);
$("library-query").addEventListener("input", event => setState({ libraryDraft: event.target.value }));
$("library-search").addEventListener("submit", event => {
  event.preventDefault();
  const patch = { query: $("library-query").value.trim(), offset: 0 };
  (isSongView(state.library.kind) ? loadSongs : loadAlbums)(patch);
});
const libraryPager = () => isSongView(state.library.kind) ? loadSongs : loadAlbums;
$("library-prev").addEventListener("click", () => libraryPager()({ offset: Math.max(0, state.library.offset - 48) }));
$("library-next").addEventListener("click", () => libraryPager()({ offset: state.library.offset + 48 }));
function refreshLibrary() {
  const lib = state.library;
  if (lib.album) loadAlbum(lib.album.id);
  else if (lib.artist) loadArtist(lib.artist.id, lib.artist.name);
  else if (isSongView(lib.kind)) loadSongs();
  else if (lib.kind === "alphabeticalByArtist" && !lib.query) {
    setState({ library: { ...lib, loading: true, error: "" } });
    fetchArtists(true);
  } else loadAlbums();
}
$("library-refresh").addEventListener("click", refreshLibrary);
$("library-back").addEventListener("click", () => {
  pushNav();
  ++libraryRequest;
  const lib = state.library;
  setState({ library: lib.album
    ? { ...lib, album: null, loading: false, error: "" }
    : { ...lib, artist: null, albums: [], loading: false, error: "" } });
});

$("skip-btn").addEventListener("click", () => actOnTrack("vote_skip"));
$("like-btn").addEventListener("click", () => actOnTrack("vote_like"));
$("fav-btn").addEventListener("click", () => actOnTrack("toggle_favorite"));
$("dj-breaks-btn").addEventListener("click", () => send({ type: "toggle_dj_breaks" }));
$("hq-btn").addEventListener("click", () => {
  const hq = !state.hq;
  localStorage.setItem(HQ_KEY, hq ? "1" : "0");
  setState({ hq });
});
$("chat-send").addEventListener("click", sendChat);
$("chat-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendChat();
});
$("search-btn").addEventListener("click", runSearch);
$("upload-btn").addEventListener("click", () => $("upload-input").click());
$("upload-input").addEventListener("change", (e) => {
  const [file] = e.target.files;
  e.target.value = "";  // so picking the same file again still fires
  if (file) uploadFile(file);
});
$("search-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") runSearch();
});
$("profile-edit-btn").addEventListener("click", () =>
  setState({ editingProfile: true, draftAvatar: state.me.avatar || state.draftAvatar })
);
$("profile-save-btn").addEventListener("click", saveProfile);
$("profile-cancel-btn").addEventListener("click", () => setState({ editingProfile: false }));

buildThemeMenu();

// ------------------------------------------------------------------- bootstrap

async function establishSession() {
  if (!invite) {
    setState({ phase: "need-invite" });
    return false;
  }
  try {
    const response = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invite }),
    });
    if (response.status === 401) {
      setState({ phase: "need-invite" });
      return false;
    }
    if (!response.ok) throw new Error("Session unavailable");
    return true;
  } catch {
    setState({ phase: "disconnected" });
    setTimeout(bootstrap, 2000);
    return false;
  }
}

async function bootstrap() {
  if (!(await establishSession())) return;
  history.replaceState({ nav: navId }, "");
  showView(viewFromUrl());
  startPlayback();
  loadLogHistory();
  if (!state.me.name) {
    setState({ phase: "naming" });
  } else {
    setState({ phase: "connecting" });
    connect();
  }
}

bootstrap();
