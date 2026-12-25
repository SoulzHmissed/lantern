/* ==========================================================================
   Lantern for iPhone — app.js
   State, app shell, tabs (Chats / People / Settings), conversation list,
   people search, display-name editing, Online switch, toasts, input/click
   routing, viewport handling and startup.
   ========================================================================== */

'use strict';

const state = {
  session: null,
  profile: null,
  online: true,
  installDismissed: false,
  expiring: false,
  theme: 'system',
  photo: { busy: false, error: null },
  updates: freshUpdatesState(),
  updateCompose: freshUpdateCompose(),

  tab: 'chats',
  conversations: [],
  conversationsLoading: false,
  conversationsError: null,
  conversationsLoadedAt: 0,

  people: { query: '', results: [], loading: false, error: null, searched: false, lastQuery: '', seq: 0 },

  sheet: null,
  sheetHistoryPushed: false,

  groupDraft: {
    title: '', selected: [], results: [], query: '',
    loading: false, error: null, searched: false, creating: false, seq: 0
  },
  addMember: { query: '', results: [], loading: false, error: null, searched: false, addingId: null, seq: 0 },

  editName: { editing: false, value: '', saving: false, error: null },
  pw: { value: '', confirm: '', saving: false, error: null },
  msgEdit: { value: '', saving: false, error: null },
  auth: freshAuth(),
  authTimer: null,

  // Chat overlay state (used by chat.js)
  activeChatId: null,
  attachToken: 0,
  attachedId: null,
  chatMessages: [],
  chatHasMore: false,
  chatLoadingOlder: false,
  chatLoading: false,
  chatError: null,
  chatPresence: [],
  chatMembers: [],
  groupMembersLoaded: false,
  groupMembersLoading: false,
  groupMembersError: null,
  syncing: false,
  sending: false,
  pollTimer: null,
  heartbeatTimer: null,
  pollInFlight: false,
  pollTick: 0
};

let convLoadPromise = null;

/* ---- Toasts ------------------------------------------------------------- */

function toast(message) {
  const stack = document.getElementById('toasts');
  if (!stack || !message) return;
  while (stack.children.length >= 3) stack.removeChild(stack.firstElementChild);
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = ICONS.info + '<span>' + escapeHtml(message) + '</span>';
  stack.appendChild(el);
  window.setTimeout(() => {
    el.classList.add('leaving');
    window.setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 230);
  }, 3000);
}

/* ---- Online preference -------------------------------------------------- */

function readOnlinePref() {
  return storageGet(ONLINE_KEY) !== '0';
}

function setOnline(next) {
  const on = !!next;
  if (state.online === on) return;
  state.online = on;
  storageSet(ONLINE_KEY, on ? '1' : '0');

  if (!on) {
    detachActiveChat({ markOffline: true });
    state.people.loading = false;
    state.people.results = [];
    state.people.searched = false;
    state.people.error = null;
    state.people.lastQuery = '';
    state.people.seq += 1;
    if (state.groupDraft) { state.groupDraft.loading = false; state.groupDraft.seq += 1; }
    if (state.addMember) { state.addMember.loading = false; state.addMember.seq += 1; }
    if (state.updates) {
      state.updates.loading = false;
      state.updates.error = null;
      state.updates.startingFeedback = false;
      state.updates.feedbackError = null;
      state.updates.seq += 1;
    }
    if (state.updateCompose && state.updateCompose.saving) state.updateCompose.saving = false;
    if (state.sheet && (state.sheet.type === 'new-group' || state.sheet.type === 'group-add' ||
        state.sheet.type === 'update-compose' || state.sheet.type === 'update-delete')) {
      closeSheet();
    }
    if (state.activeChatId) renderActiveChat();
  } else {
    if (state.activeChatId) syncActiveChat();
  }

  if (document.getElementById('tab-view')) {
    renderTabContent({ keepScroll: true });
  }

  if (state.sheet && state.sheet.type === 'updates') {
    renderSheet({ restoreFocus: true });
    if (on) refreshUpdates();
  }

  if (on) {
    loadConversations();
    if (state.tab === 'people') {
      const q = normalizeUsername(state.people.query);
      if (q.length >= 3) runPeopleSearch();
    }
  }
}

/* ---- App shell ---------------------------------------------------------- */

const TABS = [
  { id: 'chats', label: 'Chats', icon: 'chat' },
  { id: 'people', label: 'People', icon: 'users' },
  { id: 'settings', label: 'Settings', icon: 'user' }
];

function renderAppShell() {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = '' +
    '<div class="app-column">' +
      '<div class="status-cap" aria-hidden="true"></div>' +
      '<div class="screen" id="main-screen">' +
        '<div class="scroll-area" id="tab-scroll"><div id="tab-view">' + tabMarkup() + '</div></div>' +
        tabBarMarkup() +
      '</div>' +
      '<div id="chat-overlay"></div>' +
    '</div>';
}

function renderRoot() {
  if (state.profile) {
    if (document.getElementById('tab-view')) renderTabContent({ keepScroll: false });
    else renderAppShell();
  } else if (state.session) {
    renderSplash();
  } else {
    renderAuth();
  }
}

function tabBarMarkup() {
  return '<nav class="tab-bar" role="tablist" aria-label="Lantern sections">' +
    TABS.map((t) => {
      const active = state.tab === t.id;
      return '<button type="button" role="tab" class="tab-btn' + (active ? ' active' : '') + '" ' +
        'aria-selected="' + (active ? 'true' : 'false') + '" data-action="tab" data-tab="' + t.id + '">' +
        (ICONS[t.icon] || '') + '<span>' + t.label + '</span></button>';
    }).join('') +
    '</nav>';
}

function tabMarkup() {
  if (state.tab === 'people') return peopleTabMarkup();
  if (state.tab === 'settings') return settingsTabMarkup();
  return chatsTabMarkup();
}

function renderTabContent(opts = {}) {
  const view = document.getElementById('tab-view');
  if (!view) {
    if (state.profile) renderAppShell();
    return;
  }
  const sc = document.getElementById('tab-scroll');
  const top = (opts.keepScroll && sc) ? sc.scrollTop : 0;
  view.innerHTML = tabMarkup();
  const bar = document.querySelector('.tab-bar');
  if (bar) bar.outerHTML = tabBarMarkup();
  if (sc) {
    if (opts.keepScroll) sc.scrollTop = top;
    else sc.scrollTop = 0;
  }
}

function enterApp() {
  state.tab = 'chats';
  // A previous session may have left chat/sheet entries in history; start clean
  // so the browser back button never re-opens an old chat after signing in.
  try {
    if (window.history.state && window.history.state.lantern) {
      window.history.replaceState(null, '');
    }
  } catch (_) { /* history may be unavailable in odd webviews */ }
  state.editName = { editing: false, value: '', saving: false, error: null };
  state.photo = { busy: false, error: null };
  state.updates = freshUpdatesState();
  state.updateCompose = freshUpdateCompose();
  state.people = { query: '', results: [], loading: false, error: null, searched: false, lastQuery: '', seq: state.people.seq + 1 };
  state.conversations = [];
  state.conversationsLoading = false;
  state.conversationsError = null;
  state.conversationsLoadedAt = 0;
  convLoadPromise = null;
  if (state.sheet) {
    state.sheet = null;
    state.sheetHistoryPushed = false;
    renderSheet();
  }
  renderAppShell();
  if (state.online) loadConversations();
}

function setTab(tab) {
  if (tab !== 'chats' && tab !== 'people' && tab !== 'settings') return;
  if (state.sheet) closeSheet();
  const changed = state.tab !== tab;
  state.tab = tab;
  renderTabContent({ keepScroll: !changed });
  if (tab === 'chats') {
    if (state.online) loadConversations();
  } else if (tab === 'people') {
    if (state.online) {
      const q = normalizeUsername(state.people.query);
      if (q.length >= 3 && !state.people.searched && !state.people.loading) runPeopleSearch();
    }
  }
}

function topRowMarkup() {
  const p = state.profile;
  return '' +
    '<div class="top-row">' +
      '<div class="brand-mini"><img src="./icon-192.png" alt="" width="30" height="30"><span>Lantern</span></div>' +
      '<button type="button" class="me-button" data-action="tab" data-tab="settings" aria-label="Your profile and settings">' +
        (p ? avatarHtml(profileName(p), p.username, 's36', '', p.avatar) : '') +
      '</button>' +
    '</div>';
}

/* ---- Chats tab ---------------------------------------------------------- */

function accountCardMarkup() {
  const p = state.profile;
  if (!p) return '';
  const status = state.online
    ? 'Online — syncs while Lantern is open.'
    : 'Paused — nothing syncs until you turn Online on.';
  return '' +
    '<div class="account-card on-dark">' +
      '<div class="account-main">' +
        avatarHtml(profileName(p), p.username, 's52', 'account-avatar', p.avatar) +
        '<div class="account-info">' +
          '<div class="account-handle-row">' +
            '<span class="account-handle">@' + escapeHtml(p.username) + '</span>' +
            (p.verified ? verifiedIcon(17) : '') +
          '</div>' +
          '<div class="account-name">' + escapeHtml(profileName(p)) + ' · you</div>' +
          (p.nametag ? '<div class="account-tag">' + makerTag(p.nametag) + '</div>' : '') +
        '</div>' +
      '</div>' +
      '<div class="account-foot">' +
        '<div class="account-status' + (state.online ? '' : ' paused') + '">' +
          '<span class="dot"></span><span>' + escapeHtml(status) + '</span>' +
        '</div>' +
        '<button type="button" class="acct-link" data-action="tab" data-tab="settings">Profile</button>' +
        '<div class="account-toggle">' +
          '<button type="button" class="switch on-dark" role="switch" aria-checked="' + (state.online ? 'true' : 'false') + '" ' +
            'aria-label="Online" data-action="toggle-online"></button>' +
          '<span aria-hidden="true">Online</span>' +
        '</div>' +
      '</div>' +
    '</div>';
}

function installHintMarkup() {
  if (!IS_IOS || IS_STANDALONE || state.installDismissed) return '';
  return '' +
    '<div class="install-hint">' +
      '<span class="share-ico" aria-hidden="true">' + ICONS.share + '</span>' +
      '<span class="grow"><b>Install Lantern:</b> tap <b>Share</b> in Safari, then <b>Add to Home Screen</b>.</span>' +
      '<button type="button" class="hint-x" data-action="dismiss-install" aria-label="Dismiss install tip">' + ICONS.x + '</button>' +
    '</div>';
}

function updatesEntryMarkup() {
  return '' +
    '<button type="button" class="updates-entry" data-action="open-updates">' +
      '<span class="updates-entry-icon" aria-hidden="true">' + ICONS.campaign + '</span>' +
      '<span class="updates-entry-text">' +
        '<span class="updates-entry-title">Updates &amp; feedback</span>' +
        '<span class="updates-entry-sub">Official news from Lantern · send feedback</span>' +
      '</span>' +
      '<span class="updates-entry-arrow" aria-hidden="true">' + ICONS.chevronRight + '</span>' +
    '</button>';
}

function convRowMarkup(c) {
  const isGroup = c.kind === 'group';
  const name = convName(c);
  const seed = convSeed(c);
  const verified = !isGroup && c.otherVerified === true;
  const tag = !isGroup ? (c.otherNametag || null) : null;
  const time = c.lastAt > 0 ? formatRelativeTime(c.lastAt) : '';
  const sub = isGroup ? convSubtitle(c) : (c.otherUsername ? '@' + c.otherUsername : 'Direct chat');
  const mine = state.profile && c.lastSenderId === state.profile.id;
  const avatar = isGroup ? null : (c.otherAvatar || null);

  let preview;
  if (c.lastText != null && c.lastText !== '') {
    preview = '<span class="conv-preview' + (mine ? ' you' : '') + '">' +
      (mine ? '<b>You:</b> ' : '') + escapeHtml(c.lastText) + '</span>';
  } else {
    preview = '<span class="conv-preview empty">No messages yet</span>';
  }

  return '' +
    '<button type="button" class="list-row conv-row" data-action="open-chat" data-id="' + escapeAttr(c.id) + '">' +
      avatarHtml(name, seed, 's48', '', avatar) +
      '<span class="conv-main">' +
        '<span class="conv-top">' +
          '<span class="conv-name">' + escapeHtml(name) + '</span>' +
          (verified ? verifiedIcon(15) : '') +
          (time ? '<span class="conv-time">' + escapeHtml(time) + '</span>' : '') +
        '</span>' +
        '<span class="conv-sub"><span class="handle">' + escapeHtml(sub) + '</span></span>' +
        (tag ? '<span class="conv-tag">' + makerTag(tag) + '</span>' : '') +
        preview +
      '</span>' +
    '</button>';
}

function chatsListMarkup() {
  const list = state.conversations;

  if (!state.online && list.length === 0) {
    return '' +
      '<div class="card"><div class="empty-state">' +
        '<div class="empty-icon">' + ICONS.cloud + '</div>' +
        '<h2 class="empty-title">Online is paused</h2>' +
        '<p class="empty-copy">Turn Online on to load your chats. Lantern only syncs while the app is open and Online is on.</p>' +
        '<button type="button" class="btn primary" data-action="online-on">Turn Online on</button>' +
      '</div></div>';
  }

  if (state.conversationsLoading && list.length === 0) {
    return '<div class="loading-block"><span class="spinner small"></span>Loading chats…</div>';
  }

  if (state.conversationsError && list.length === 0 && state.online) {
    return '' +
      '<div class="card"><div class="empty-state">' +
        '<div class="empty-icon">' + ICONS.alert + '</div>' +
        '<h2 class="empty-title">Couldn’t load chats</h2>' +
        '<p class="empty-copy">' + escapeHtml(state.conversationsError) + '</p>' +
        '<button type="button" class="btn primary" data-action="refresh-chats">' + ICONS.refresh + '<span>Try again</span></button>' +
      '</div></div>';
  }

  if (list.length === 0) {
    return '' +
      '<div class="card"><div class="empty-state">' +
        '<div class="empty-icon">' + ICONS.chatPlus + '</div>' +
        '<h2 class="empty-title">No chats yet</h2>' +
        '<p class="empty-copy">Find someone by username to start a 1:1 chat, or start a group with a few friends.</p>' +
        '<button type="button" class="btn primary" data-action="tab" data-tab="people">' + ICONS.search + '<span>Find people</span></button>' +
      '</div></div>';
  }

  return '<div class="list-card">' + list.map(convRowMarkup).join('') + '</div>';
}

function chatsTabMarkup() {
  const count = state.conversations.length;
  return '' +
    topRowMarkup() +
    '<div class="page-head">' +
      '<h1 class="page-title">Chats</h1>' +
      '<p class="page-sub">Message anyone, from any network.</p>' +
    '</div>' +
    '<div class="stack" style="margin-top:11px">' +
      accountCardMarkup() +
      installHintMarkup() +
      updatesEntryMarkup() +
    '</div>' +
    '<div class="section-head" style="margin-top:14px">' +
      '<div class="section-label">Your chats' + (count ? '<span class="count">' + count + '</span>' : '') + '</div>' +
      '<button type="button" class="section-action" data-action="new-group">' + '+ New group</button>' +
    '</div>' +
    '<div class="stack" style="margin-top:8px">' + chatsListMarkup() + '</div>';
}

function refreshChatsUi() {
  if (!state.profile) return;
  if (state.tab !== 'chats') return;
  if (!document.getElementById('tab-view')) return;
  renderTabContent({ keepScroll: true });
}

function loadConversations() {
  if (!state.profile || !state.session || !state.online) return Promise.resolve(false);
  if (convLoadPromise) return convLoadPromise;

  state.conversationsLoading = true;
  state.conversationsError = null;
  refreshChatsUi();

  convLoadPromise = (async () => {
    try {
      const rows = await api('/rest/v1/my_conversations?select=*&limit=200', {
        fallback: 'Couldn’t load your chats.'
      });
      if (!state.profile) return false;
      const list = (Array.isArray(rows) ? rows : []).map(conversationFromRow);
      sortConversations(list);
      state.conversations = list;
      state.conversationsError = null;
      state.conversationsLoadedAt = Date.now();
      return true;
    } catch (err) {
      if (!(err instanceof SessionExpiredError)) {
        state.conversationsError = err.message || 'Couldn’t load your chats.';
      }
      return false;
    } finally {
      state.conversationsLoading = false;
      convLoadPromise = null;
      refreshChatsUi();
    }
  })();

  return convLoadPromise;
}

/* ---- People tab --------------------------------------------------------- */

function peopleTabMarkup() {
  const p = state.people;
  const offline = !state.online;
  const q = p.query || '';
  return '' +
    topRowMarkup() +
    '<div class="page-head">' +
      '<h1 class="page-title">People</h1>' +
      '<p class="page-sub">Find someone by username, then start a 1:1 chat.</p>' +
    '</div>' +
    '<div class="stack" style="margin-top:12px">' +
      '<div class="search-box">' +
        ICONS.search +
        '<input id="people-search-input" class="input" type="text" placeholder="Search @username" ' +
          'autocapitalize="none" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" ' +
          'maxlength="21" aria-label="Search by username" value="' + escapeAttr(q) + '"' + (offline ? ' disabled' : '') + '>' +
        '<span class="search-spinner spinner small' + (p.loading && state.online ? '' : ' hidden') + '" id="people-spinner"></span>' +
        '<button type="button" class="search-clear' + (q && !p.loading && state.online ? '' : ' hidden') + '" id="people-clear" ' +
          'data-action="people-clear" aria-label="Clear search">' + ICONS.x + '</button>' +
      '</div>' +
      '<div id="people-results">' + renderPeopleResults() + '</div>' +
    '</div>';
}

function personRowMarkup(p) {
  const name = profileName(p);
  const id = escapeAttr(p.id);
  return '' +
    '<div class="list-row person-row">' +
      '<button type="button" class="person-link person-avatar" data-action="view-profile" data-id="' + id + '" ' +
        'aria-label="View @' + escapeAttr(p.username) + '’s profile">' +
        avatarHtml(name, p.username || p.id, 's42', '', p.avatar) +
      '</button>' +
      '<button type="button" class="person-link person-main" data-action="view-profile" data-id="' + id + '">' +
        '<span class="person-top">' +
          '<span class="person-name">' + escapeHtml(name) + '</span>' +
          (p.verified ? verifiedIcon(14) : '') +
        '</span>' +
        '<span class="person-handle-row"><span class="person-handle">@' + escapeHtml(p.username) + '</span></span>' +
        (p.nametag ? '<span class="person-tag">' + makerTag(p.nametag) + '</span>' : '') +
      '</button>' +
      '<div class="person-action">' +
        '<button type="button" class="btn primary compact" data-action="start-dm" data-id="' + id + '">' +
          ICONS.chat + '<span>Message</span>' +
        '</button>' +
      '</div>' +
    '</div>';
}

function renderPeopleResults() {
  const p = state.people;
  const q = normalizeUsername(p.query);

  if (!state.online) {
    return '' +
      '<div class="card"><div class="empty-state">' +
        '<div class="empty-icon">' + ICONS.cloud + '</div>' +
        '<h2 class="empty-title">Online is paused</h2>' +
        '<p class="empty-copy">Turn Online on to search for people. Nothing is sent while Online is off.</p>' +
        '<button type="button" class="btn primary" data-action="online-on">Turn Online on</button>' +
      '</div></div>';
  }

  if (!q) {
    return '' +
      '<div class="card"><div class="empty-state">' +
        '<div class="empty-icon">' + ICONS.search + '</div>' +
        '<h2 class="empty-title">Find people</h2>' +
        '<p class="empty-copy">Type at least 3 characters. Usernames match from the beginning, like @hassan.</p>' +
      '</div></div>';
  }

  if (q.length < 3) {
    return '<p class="field-hint" style="padding:2px 4px">Type at least 3 characters — usernames match from the start.</p>';
  }

  if (p.loading && p.results.length === 0) {
    return '<div class="loading-block"><span class="spinner small"></span>Searching @' + escapeHtml(q) + '…</div>';
  }

  if (p.error) {
    return inlineMsg('error', p.error) +
      '<button type="button" class="btn secondary compact" data-action="people-retry" style="margin-top:8px">Try again</button>';
  }

  if (p.searched && p.results.length === 0) {
    return '' +
      '<div class="card"><div class="empty-state">' +
        '<div class="empty-icon">' + ICONS.user + '</div>' +
        '<h2 class="empty-title">No one found with @' + escapeHtml(q) + '</h2>' +
        '<p class="empty-copy">Usernames have to match from the start. Check the spelling and try again.</p>' +
      '</div></div>';
  }

  if (!p.results.length) return '';

  return '<div class="list-card" style="margin-top:12px">' + p.results.map(personRowMarkup).join('') + '</div>';
}

function renderPeopleResultsInto() {
  if (state.tab !== 'people') return;
  const box = document.getElementById('people-results');
  if (box) box.innerHTML = renderPeopleResults();
}

function syncPeopleControls() {
  const input = document.getElementById('people-search-input');
  const clear = document.getElementById('people-clear');
  const spin = document.getElementById('people-spinner');
  const p = state.people;
  if (input) input.disabled = !state.online;
  if (spin) spin.classList.toggle('hidden', !(p.loading && state.online));
  if (clear) clear.classList.toggle('hidden', !(p.query && !p.loading && state.online));
}

function schedulePeopleSearch() {
  if (peopleTimer) window.clearTimeout(peopleTimer);
  const p = state.people;
  const q = normalizeUsername(p.query);
  if (!state.online) { syncPeopleControls(); return; }
  if (q.length < 3) {
    p.loading = false;
    p.results = [];
    p.searched = false;
    p.error = null;
    p.lastQuery = '';
    p.seq += 1;
    syncPeopleControls();
    renderPeopleResultsInto();
    return;
  }
  if (p.lastQuery !== q) {
    p.results = [];
    p.searched = false;
  }
  p.lastQuery = q;
  p.loading = true;
  p.error = null;
  syncPeopleControls();
  renderPeopleResultsInto();
  peopleTimer = window.setTimeout(() => { runPeopleSearch(); }, 320);
}

let peopleTimer = null;

async function runPeopleSearch() {
  if (!state.online || !state.profile) return;
  const p = state.people;
  const q = normalizeUsername(p.query);
  if (q.length < 3) {
    p.loading = false;
    syncPeopleControls();
    renderPeopleResultsInto();
    return;
  }
  const seq = ++p.seq;
  p.loading = true;
  p.error = null;
  syncPeopleControls();
  renderPeopleResultsInto();
  try {
    const rows = await api('/rest/v1/rpc/search_profiles', {
      method: 'POST',
      body: { p_prefix: q, p_exclude: state.profile.id, p_limit: SEARCH_LIMIT },
      fallback: 'Couldn’t search right now.'
    });
    if (seq !== state.people.seq) return;
    p.results = (Array.isArray(rows) ? rows : []).map(profileFromRow).filter(Boolean);
    p.searched = true;
    p.error = null;
  } catch (err) {
    if (seq !== state.people.seq) return;
    if (err instanceof SessionExpiredError) return;
    p.results = [];
    p.error = err.message || 'Couldn’t search right now.';
    p.searched = true;
  } finally {
    if (seq === state.people.seq) {
      p.loading = false;
      syncPeopleControls();
      renderPeopleResultsInto();
    }
  }
}

function clearPeopleSearch() {
  const p = state.people;
  window.clearTimeout(peopleTimer);
  p.query = '';
  p.results = [];
  p.searched = false;
  p.error = null;
  p.loading = false;
  p.lastQuery = '';
  p.seq += 1;
  renderTabContent({ keepScroll: true });
  if (state.tab === 'people') focusSoon('people-search-input');
}

/* ---- Settings tab ------------------------------------------------------- */

function themeSummary(mode) {
  if (mode === 'light') return 'Always use the light look.';
  if (mode === 'dark') return 'Always use the dark look.';
  return 'Follows your iPhone setting — currently ' + (prefersDarkScheme() ? 'Dark' : 'Light') + '.';
}

function themePickerMarkup() {
  const current = normalizeTheme(state.theme);
  const options = [
    { id: 'system', label: 'System', icon: ICONS.monitor },
    { id: 'light', label: 'Light', icon: ICONS.sun },
    { id: 'dark', label: 'Dark', icon: ICONS.moon }
  ];
  return '' +
    '<div class="settings-label">Appearance</div>' +
    '<div class="settings-group">' +
      '<div class="theme-row">' +
        '<div class="theme-row-head">' +
          '<span class="setting-icon">' + ICONS.sun + '</span>' +
          '<div class="setting-text">' +
            '<p class="setting-title">Theme</p>' +
            '<p class="setting-sub">' + escapeHtml(themeSummary(current)) + '</p>' +
          '</div>' +
        '</div>' +
        '<div class="theme-seg" role="radiogroup" aria-label="Theme">' +
          options.map((o) => {
            const active = current === o.id;
            return '<button type="button" class="theme-opt' + (active ? ' active' : '') + '" role="radio" ' +
              'aria-checked="' + (active ? 'true' : 'false') + '" data-action="set-theme" data-theme-mode="' + o.id + '">' +
              o.icon + '<span>' + o.label + '</span></button>';
          }).join('') +
        '</div>' +
      '</div>' +
    '</div>';
}

function settingsProfileHeroMarkup(p, displayName, email) {
  const busy = state.photo.busy;
  const has = !!normalizeAvatar(p.avatar);
  return '' +
    '<div class="card" style="margin-top:12px">' +
      '<div class="profile-hero">' +
        '<div class="profile-photo-wrap">' +
          avatarHtml(displayName, p.username, 's80', '', p.avatar) +
          '<button type="button" class="photo-edit-btn" data-action="choose-profile-photo" ' +
            'aria-label="' + (has ? 'Change profile photo' : 'Add profile photo') + '"' + (busy ? ' disabled' : '') + '>' +
            (busy ? '<span class="photo-spinner" aria-hidden="true"></span>' : ICONS.camera) +
          '</button>' +
        '</div>' +
        '<h2 class="profile-name">' +
          '<span class="truncate">' + escapeHtml(displayName) + '</span>' +
          (p.verified ? verifiedIcon(18) : '') +
        '</h2>' +
        '<div class="profile-handle-row"><span>@' + escapeHtml(p.username) + '</span></div>' +
        (p.nametag ? '<div class="profile-tag">' + makerTag(p.nametag) + '</div>' : '') +
        (email ? '<div class="profile-email">' + escapeHtml(email) + '</div>' : '') +
        '<div class="photo-actions">' +
          '<button type="button" class="photo-link" data-action="choose-profile-photo"' + (busy ? ' disabled' : '') + '>' +
            (busy ? 'Saving photo…' : (has ? 'Change photo' : 'Add photo')) + '</button>' +
          (has && !busy
            ? '<button type="button" class="photo-link danger" data-action="photo-remove-ask">Remove</button>'
            : '') +
        '</div>' +
        (state.photo.error ? '<div class="profile-photo-error">' + inlineMsg('error', state.photo.error) + '</div>' : '') +
      '</div>' +
    '</div>';
}

function settingsTabMarkup() {
  const p = state.profile;
  if (!p) return '';
  const e = state.editName;
  const email = (state.session && state.session.user && state.session.user.email) || '';
  const displayName = profileName(p);

  const nameRow = e.editing
    ? '' +
      '<form class="edit-name-form" id="edit-name-form" novalidate>' +
        '<div class="field">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<label for="edit-name-input">Display name</label>' +
            '<button type="button" data-action="edit-name-cancel" ' +
              'style="border:none;background:transparent;color:var(--primary);font-size:12.5px;font-weight:700;padding:0">Cancel</button>' +
          '</div>' +
          '<input id="edit-name-input" class="input" type="text" maxlength="40" autocomplete="name" ' +
            'placeholder="Display name" value="' + escapeAttr(e.value) + '"' + (e.saving ? ' disabled' : '') + '>' +
        '</div>' +
        '<button type="submit" class="btn primary" id="edit-name-save"' + (e.saving ? ' disabled' : '') + '>' +
          (e.saving ? 'Saving…' : 'Save') +
        '</button>' +
      '</form>' +
      (e.error ? '<div style="padding:0 14px 13px">' + inlineMsg('error', e.error) + '</div>' : '')
    : '' +
      '<div class="setting-row">' +
        '<span class="setting-icon">' + ICONS.edit + '</span>' +
        '<div class="setting-text">' +
          '<p class="setting-title">Display name</p>' +
          '<p class="setting-sub">Shown as “' + escapeHtml(displayName) + '” next to your messages.</p>' +
        '</div>' +
        '<button type="button" class="btn secondary compact" data-action="edit-name-open">Edit</button>' +
      '</div>';

  return '' +
    topRowMarkup() +
    '<div class="page-head">' +
      '<h1 class="page-title">Settings</h1>' +
      '<p class="page-sub">Your account and this iPhone.</p>' +
    '</div>' +

    settingsProfileHeroMarkup(p, displayName, email) +

    '<div class="settings-label">Account</div>' +
    '<div class="settings-group">' +
      nameRow +
      '<div class="setting-row">' +
        '<span class="setting-icon">' + ICONS.user + '</span>' +
        '<div class="setting-text">' +
          '<p class="setting-title">Username</p>' +
          '<p class="setting-sub">@' + escapeHtml(p.username) + ' · permanent, so people can always find you.</p>' +
        '</div>' +
      '</div>' +
      '<div class="setting-row">' +
        '<span class="setting-icon">' + ICONS.lock + '</span>' +
        '<div class="setting-text">' +
          '<p class="setting-title">Password</p>' +
          '<p class="setting-sub">' + (p.passwordSet
            ? 'Set — sign in with your email and password instead of waiting for a code.'
            : 'Not set yet — add one to sign in with your email and password, no code needed.') + '</p>' +
        '</div>' +
        '<button type="button" class="btn secondary compact" data-action="open-password">' + (p.passwordSet ? 'Change' : 'Set') + '</button>' +
      '</div>' +
      '<div class="setting-row">' +
        '<span class="setting-icon">' + ICONS.cloud + '</span>' +
        '<div class="setting-text">' +
          '<p class="setting-title">Online</p>' +
          '<p class="setting-sub">' + (state.online
            ? 'On — syncs only while Lantern is open and you’re in a chat. No background data.'
            : 'Paused — nothing syncs. Turn on to send and receive messages.') + '</p>' +
        '</div>' +
        '<button type="button" class="switch" role="switch" aria-checked="' + (state.online ? 'true' : 'false') + '" ' +
          'aria-label="Online" data-action="toggle-online"></button>' +
      '</div>' +
    '</div>' +

    themePickerMarkup() +

    '<div class="settings-label">Lantern</div>' +
    '<div class="settings-group">' +
      '<div class="setting-row">' +
        '<span class="setting-icon">' + ICONS.campaign + '</span>' +
        '<div class="setting-text">' +
          '<p class="setting-title">Updates &amp; feedback</p>' +
          '<p class="setting-sub">Official app-update news — and send feedback straight to @' + escapeHtml(OFFICIAL_FEEDBACK_USERNAME) + '.</p>' +
        '</div>' +
        '<button type="button" class="btn secondary compact" data-action="open-updates">Open</button>' +
      '</div>' +
      (IS_STANDALONE ? '' : '<div class="setting-row">' +
        '<span class="setting-icon">' + ICONS.share + '</span>' +
        '<div class="setting-text">' +
          '<p class="setting-title">Install Lantern</p>' +
          '<p class="setting-sub">In Safari, tap Share → Add to Home Screen. Lantern then opens full screen from your Home Screen like an app.</p>' +
        '</div>' +
      '</div>') +
      '<div class="setting-row">' +
        '<span class="setting-icon">' + ICONS.chat + '</span>' +
        '<div class="setting-text">' +
          '<p class="setting-title">Online chat</p>' +
          '<p class="setting-sub">Messages anyone over the internet with an email-verified account. Local Wi-Fi rooms stay in the Android app — phone browsers can’t scan nearby Wi-Fi devices.</p>' +
        '</div>' +
      '</div>' +
      '<div class="setting-row">' +
        '<span class="setting-icon gold">' + ICONS.shield + '</span>' +
        '<div class="setting-text">' +
          '<p class="setting-title">Verified badges</p>' +
          '<p class="setting-sub">The blue check and “Maker of Lantern” tag are set by the server for Lantern’s official accounts only. Nobody can edit them from the app.</p>' +
        '</div>' +
      '</div>' +
    '</div>' +

    '<button type="button" class="btn danger" data-action="open-signout" style="margin-top:14px">' +
      ICONS.logout + '<span>Sign out</span>' +
    '</button>' +

    '<div class="settings-foot">Lantern for iPhone · v' + escapeHtml(APP_VERSION) + '<br>Free-tier Online chat — no ads, no tracking, no background sync.</div>';
}

/* ---- Display name ------------------------------------------------------- */

function beginEditName() {
  if (!state.profile) return;
  if (!state.online) {
    toast('Turn Online on to change your display name.');
    return;
  }
  state.editName = {
    editing: true,
    value: state.profile.displayName || state.profile.username || '',
    saving: false,
    error: null
  };
  renderTabContent({ keepScroll: true });
  window.requestAnimationFrame(() => {
    const el = document.getElementById('edit-name-input');
    if (el) {
      try { el.focus({ preventScroll: true }); el.select(); } catch (_) { el.focus(); }
    }
  });
}

function cancelEditName() {
  state.editName = { editing: false, value: '', saving: false, error: null };
  renderTabContent({ keepScroll: true });
}

async function saveDisplayName() {
  const e = state.editName;
  if (!e.editing || e.saving || !state.profile) return;
  const value = String(e.value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  e.value = value;
  if (value.length < 2) {
    e.error = 'Display names need at least 2 characters.';
    renderTabContent({ keepScroll: true });
    focusSoon('edit-name-input');
    return;
  }
  if (value === (state.profile.displayName || '')) {
    e.editing = false;
    e.error = null;
    renderTabContent({ keepScroll: true });
    return;
  }
  if (!state.online) {
    e.error = 'Turn Online on to change your display name.';
    renderTabContent({ keepScroll: true });
    return;
  }

  e.saving = true;
  e.error = null;
  renderTabContent({ keepScroll: true });
  try {
    const rows = await api('/rest/v1/profiles?id=eq.' + encodeURIComponent(state.profile.id), {
      method: 'PATCH',
      prefer: 'return=representation',
      body: { display_name: value },
      fallback: 'Couldn’t update your display name.'
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (row && row.username) {
      state.profile = profileFromRow(row);
    } else {
      state.profile.displayName = value;
    }
    state.conversations.forEach((c) => {
      if (c.kind === 'dm' && c.otherId === state.profile.id) c.otherDisplayName = state.profile.displayName;
    });
    e.editing = false;
    e.saving = false;
    e.error = null;
    e.value = state.profile.displayName;
    renderTabContent({ keepScroll: true });
    toast('Display name updated.');
  } catch (err) {
    e.saving = false;
    if (err instanceof SessionExpiredError) return;
    e.error = err.message || 'Couldn’t update your display name.';
    renderTabContent({ keepScroll: true });
    focusSoon('edit-name-input');
  }
}

function updateGroupCreateControls() {
  const g = state.groupDraft;
  if (!g) return;
  const problem = g.title ? groupNameProblem(g.title) : null;
  const btn = document.getElementById('group-create-btn');
  if (btn) btn.disabled = g.creating || !state.online || !!groupNameProblem(g.title);
  const hint = document.getElementById('group-name-hint');
  if (hint) {
    hint.textContent = problem || '';
    hint.classList.toggle('hidden', !problem);
  }
}

/* ---- Theme (System / Light / Dark) ------------------------------------- */

function setTheme(mode) {
  const next = normalizeTheme(mode);
  if (next === state.theme) return;
  state.theme = next;
  applyTheme(next, { persist: true });
  if (state.tab === 'settings') renderTabContent({ keepScroll: true });
  toast(next === 'system'
    ? 'Theme follows your iPhone.'
    : (next === 'light' ? 'Light theme on.' : 'Dark theme on.'));
}

/* ---- Profile photo ------------------------------------------------------ */

function refreshSettingsUi() {
  if (state.profile && document.getElementById('tab-view')) {
    renderTabContent({ keepScroll: true });
  }
  if (state.sheet && state.sheet.type === 'person' && state.sheet.profile &&
      state.profile && state.sheet.profile.id === state.profile.id) {
    renderSheet({ restoreFocus: true });
  }
}

function chooseProfilePhoto() {
  if (!state.profile || state.photo.busy) return;
  if (!state.online) {
    state.photo.error = 'Turn Online on to change your profile photo.';
    refreshSettingsUi();
    return;
  }
  const input = document.getElementById('photo-input');
  if (!input) return;
  state.photo.error = null;
  refreshSettingsUi();
  input.value = '';
  input.click();
}

function handlePhotoInputChange(el) {
  if (!el || el.id !== 'photo-input') return;
  const file = el.files && el.files[0] ? el.files[0] : null;
  el.value = '';
  if (file) saveProfilePhotoFromFile(file);
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
      resolve(img);
    };
    img.onerror = () => {
      try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
      reject(new Error('Could not read that photo.'));
    };
    img.src = url;
  });
}

/**
 * Downscale to at most 192 px, then lower JPEG quality (and size if needed)
 * until the data URL fits Android's 38,000-character profile-photo budget.
 */
async function prepareAvatarDataUrl(file) {
  let img;
  try { img = await loadImageFile(file); } catch (_) { return null; }
  const w0 = img.naturalWidth || img.width;
  const h0 = img.naturalHeight || img.height;
  if (!w0 || !h0) return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx) return null;
  let dimen = 192;
  for (let pass = 0; pass < 5; pass++) {
    const scale = Math.min(dimen / w0, dimen / h0, 1);
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    for (let q = 0.8; q >= 0.3001; q -= 0.08) {
      let dataUrl = '';
      try { dataUrl = canvas.toDataURL('image/jpeg', q); } catch (_) { return null; }
      if (dataUrl.indexOf(AVATAR_PREFIX) === 0 && dataUrl.length <= AVATAR_MAX_CHARS) return dataUrl;
    }
    dimen = Math.max(64, Math.round(dimen * 0.72));
  }
  return null;
}

async function patchMyAvatar(value) {
  const rows = await api('/rest/v1/profiles?id=eq.' + encodeURIComponent(state.profile.id), {
    method: 'PATCH',
    prefer: 'return=representation',
    body: { avatar: value },
    fallback: 'Couldn’t update your profile photo.'
  });
  const row = Array.isArray(rows) ? rows[0] : rows;
  const updated = row ? profileFromRow(row) : null;
  if (!updated) throw new ApiError('Couldn’t update your profile photo.');
  state.profile = updated;
  if (Array.isArray(state.chatMembers)) {
    state.chatMembers = state.chatMembers.map((m) => m.id === updated.id ? Object.assign({}, m, { avatar: updated.avatar }) : m);
  }
}

async function saveProfilePhotoFromFile(file) {
  if (!state.profile || state.photo.busy) return;
  if (!state.online) {
    state.photo.error = 'Turn Online on to change your profile photo.';
    refreshSettingsUi();
    return;
  }
  if (!file || !/^image\//i.test(file.type || '')) {
    state.photo.error = 'Choose a photo from your library.';
    refreshSettingsUi();
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    state.photo.error = 'That photo is too large to open. Pick a smaller image.';
    refreshSettingsUi();
    return;
  }
  state.photo.busy = true;
  state.photo.error = null;
  refreshSettingsUi();
  try {
    const dataUrl = await prepareAvatarDataUrl(file);
    if (!dataUrl) throw new ApiError('That photo couldn’t be used. Pick a different image.');
    await patchMyAvatar(dataUrl);
    toast('Profile photo updated.');
  } catch (err) {
    if (!(err instanceof SessionExpiredError)) {
      state.photo.error = err.message || 'Couldn’t update your profile photo.';
    }
  } finally {
    state.photo.busy = false;
    refreshSettingsUi();
  }
}

function photoRemoveSheetBody() {
  const p = state.profile;
  if (!p) return '';
  const busy = state.photo.busy;
  return '' +
    '<div class="sheet-profile">' + avatarHtml(profileName(p), p.username, 's80', '', p.avatar) + '</div>' +
    '<p class="sheet-copy">Remove your profile photo? Everyone will see your initials instead. You can add a new photo any time.</p>' +
    (state.photo.error ? inlineMsg('error', state.photo.error) : '') +
    '<div class="sheet-actions">' +
      '<button type="button" class="btn danger" data-action="photo-remove-confirm"' + (busy ? ' disabled' : '') + '>' +
        ICONS.trash + '<span>' + (busy ? 'Removing…' : 'Remove photo') + '</span></button>' +
      '<button type="button" class="btn secondary" data-action="sheet-close"' + (busy ? ' disabled' : '') + '>Cancel</button>' +
    '</div>';
}

function openPhotoRemoveSheet() {
  if (!state.profile || state.photo.busy) return;
  if (!normalizeAvatar(state.profile.avatar)) return;
  if (!state.online) {
    state.photo.error = 'Turn Online on to remove your profile photo.';
    refreshSettingsUi();
    return;
  }
  state.photo.error = null;
  openSheet({ type: 'photo-remove' });
}

async function removeProfilePhoto() {
  if (!state.profile || state.photo.busy) return;
  if (!state.online) {
    state.photo.error = 'Turn Online on to remove your profile photo.';
    if (state.sheet && state.sheet.type === 'photo-remove') renderSheet();
    else refreshSettingsUi();
    return;
  }
  state.photo.busy = true;
  state.photo.error = null;
  if (state.sheet && state.sheet.type === 'photo-remove') renderSheet();
  refreshSettingsUi();
  try {
    await patchMyAvatar(null);
    if (state.sheet && state.sheet.type === 'photo-remove') closeSheet();
    toast('Profile photo removed.');
  } catch (err) {
    if (!(err instanceof SessionExpiredError)) {
      state.photo.error = err.message || 'Couldn’t remove your profile photo.';
    }
  } finally {
    state.photo.busy = false;
    refreshSettingsUi();
    if (state.sheet && state.sheet.type === 'photo-remove') renderSheet();
  }
}

/* ---- Event handling ----------------------------------------------------- */

function handleClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const backdrop = target.closest('[data-sheet-backdrop]');
  if (backdrop && target === backdrop) {
    closeSheet();
    return;
  }

  const node = target.closest('[data-action]');
  if (!node) return;
  const action = node.getAttribute('data-action');
  const id = node.getAttribute('data-id') || '';

  switch (action) {
    case 'tab':
      setTab(node.getAttribute('data-tab'));
      break;
    case 'toggle-online':
      setOnline(!state.online);
      break;
    case 'online-on':
      setOnline(true);
      break;

    case 'open-chat':
      openChat(id);
      break;
    case 'close-chat':
      requestCloseChat();
      break;
    case 'chat-menu':
      openChatMenuSheet();
      break;
    case 'message-menu':
      openMessageMenuSheet(id);
      break;
    case 'retry-chat':
      state.chatError = null;
      state.attachedId = null;
      if (state.activeChatId) {
        syncActiveChat();
        if (!state.attachedId) renderActiveChat();
      }
      break;
    case 'load-older':
      loadOlderMessages();
      break;
    case 'send-message':
      sendCurrentMessage();
      break;
    case 'menu-view-peer': {
      const conv = currentConversation();
      const peer = conv ? convPeerProfile(conv) : null;
      if (peer) openPersonSheet(peer);
      else toast('That profile isn’t available right now.');
      break;
    }
    case 'menu-group-info':
      if (state.activeChatId) openGroupInfoSheet(state.activeChatId);
      break;

    case 'dismiss-install':
      storageSet(INSTALL_KEY, '1');
      state.installDismissed = true;
      renderTabContent({ keepScroll: true });
      break;
    case 'set-theme':
      setTheme(node.getAttribute('data-theme-mode'));
      break;
    case 'choose-profile-photo':
      chooseProfilePhoto();
      break;
    case 'photo-remove-ask':
      openPhotoRemoveSheet();
      break;
    case 'photo-remove-confirm':
      removeProfilePhoto();
      break;
    case 'open-updates':
      openUpdatesSheet();
      break;
    case 'updates-refresh':
      refreshUpdates();
      break;
    case 'updates-feedback':
      startFeedbackDm();
      break;
    case 'update-new':
      openUpdateCompose(null);
      break;
    case 'update-edit':
      openUpdateCompose(currentUpdate(id));
      break;
    case 'update-delete-ask':
      openUpdateDelete(id);
      break;
    case 'update-delete-confirm':
      confirmDeleteUpdate();
      break;
    case 'update-delete-cancel':
      if (state.sheet && state.sheet.type === 'update-delete' && !state.sheet.deleting) {
        swapSheet({ type: 'updates' });
      }
      break;
    case 'update-compose-back':
      backToUpdatesSheet();
      break;
    case 'update-important-toggle':
      toggleUpdateImportant();
      break;
    case 'new-group':
      openNewGroupSheet();
      break;
    case 'refresh-chats':
      loadConversations();
      break;

    case 'people-retry':
      runPeopleSearch();
      break;
    case 'people-clear':
      clearPeopleSearch();
      break;
    case 'view-profile': {
      const p = findKnownProfile(id);
      if (p) openPersonSheet(p);
      break;
    }
    case 'start-dm':
      startDmWith(id);
      break;

    case 'sheet-close':
      closeSheet();
      break;
    case 'sheet-start-dm':
      startDmWith(id);
      break;

    case 'sheet-group-info':
      if (state.activeChatId) openGroupInfoSheet(state.activeChatId);
      break;
    case 'sheet-group-add':
      openGroupAddSheet();
      break;
    case 'group-pick-person':
      toggleGroupPick(id);
      break;
    case 'group-remove-pick':
      removeGroupPick(id);
      break;
    case 'group-create':
      createGroupFromDraft();
      break;
    case 'group-retry-info': {
      const cid = state.activeChatId;
      if (cid) {
        state.groupMembersLoaded = false;
        state.groupMembersError = null;
        loadGroupDetails(cid).then(() => {
          if (state.sheet && state.sheet.type === 'group-info') renderSheet();
        });
      }
      break;
    }
    case 'group-add-person':
      addGroupMember(id);
      break;
    case 'group-leave-ask': {
      const cid = (state.sheet && state.sheet.convId) || state.activeChatId;
      if (cid) leaveGroup(cid, false);
      break;
    }
    case 'group-leave-confirm': {
      const cid = (state.sheet && state.sheet.convId) || state.activeChatId;
      if (cid) leaveGroup(cid, true);
      break;
    }
    case 'group-delete-ask': {
      const cid = (state.sheet && state.sheet.convId) || state.activeChatId;
      if (cid) deleteGroup(cid, false);
      break;
    }
    case 'group-delete-confirm': {
      const cid = (state.sheet && state.sheet.convId) || state.activeChatId;
      if (cid) deleteGroup(cid, true);
      break;
    }
    case 'sheet-confirm-cancel':
      if (state.sheet) {
        state.sheet.confirm = null;
        renderSheet({ restoreFocus: true });
      }
      break;

    case 'open-signout':
      openSignOutSheet();
      break;
    case 'signout-confirm':
      performSignOut();
      break;

    case 'edit-name-open':
      beginEditName();
      break;
    case 'edit-name-cancel':
      cancelEditName();
      break;

    case 'open-password':
      openPasswordSheet();
      break;

    case 'message-edit-open':
      if (state.sheet && state.sheet.msgId) openMessageEditSheet(state.sheet.msgId);
      break;
    case 'message-delete-ask':
      askDeleteMessage();
      break;
    case 'message-delete-confirm':
      if (state.sheet && state.sheet.msgId) deleteMessage(state.sheet.msgId, true);
      break;

    case 'auth-back':
      authBackToEmail();
      break;
    case 'auth-resend':
      resendCode();
      break;
    case 'auth-change-email':
      authUseDifferentEmail();
      break;
    case 'auth-code-mode':
      authCodeMode();
      break;
    case 'auth-forgot':
      authForgot();
      break;
    case 'auth-back-to-signin':
    case 'auth-to-signin':
      authBackToSignin();
      break;
    case 'boot-retry':
      if (state.session) finishSignIn();
      else renderAuth();
      break;

    default:
      break;
  }
}

function handleInput(event) {
  const el = event.target;
  if (!el || !el.id) return;
  const value = el.value;

  switch (el.id) {
    case 'auth-email':
      state.auth.email = value;
      updateAuthControls();
      break;
    case 'auth-code': {
      const digits = String(value).replace(/\D/g, '').slice(0, CODE_LENGTH);
      if (digits !== value) el.value = digits;
      state.auth.code = digits;
      updateAuthControls();
      break;
    }
    case 'auth-username': {
      const clean = String(value).replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
      if (clean !== value) el.value = clean;
      state.auth.username = clean;
      updateAuthControls();
      break;
    }
    case 'auth-display':
      state.auth.displayName = value;
      break;
    case 'auth-password':
      state.auth.password = value;
      updateAuthControls();
      break;
    case 'auth-confirm':
      state.auth.confirm = value;
      updateAuthControls();
      break;
    case 'password-new':
      if (state.pw) state.pw.value = value;
      updatePasswordSheetControls();
      break;
    case 'password-confirm':
      if (state.pw) state.pw.confirm = value;
      updatePasswordSheetControls();
      break;
    case 'message-edit-input':
      if (state.msgEdit) state.msgEdit.value = value;
      updateMessageEditControls();
      break;
    case 'people-search-input':
      state.people.query = value;
      schedulePeopleSearch();
      break;
    case 'group-name-input':
      state.groupDraft.title = value;
      updateGroupCreateControls();
      break;
    case 'group-search-input':
      state.groupDraft.query = value;
      scheduleGroupSearch();
      break;
    case 'add-member-search-input':
      state.addMember.query = value;
      scheduleAddMemberSearch();
      break;
    case 'edit-name-input':
      if (state.editName) state.editName.value = value;
      break;
    case 'update-title-input':
      if (state.updateCompose) {
        state.updateCompose.title = value;
        state.updateCompose.error = null;
        updateUpdateComposeControls();
      }
      break;
    case 'update-body-input':
      if (state.updateCompose) {
        state.updateCompose.body = value;
        state.updateCompose.error = null;
        updateUpdateComposeControls();
      }
      break;
    case 'composer-input':
      autoSizeComposer(el);
      break;
    default:
      break;
  }
}

function handleSubmit(event) {
  const form = event.target;
  if (!form || !form.id) return;
  if (form.id === 'auth-form') {
    event.preventDefault();
    handleAuthSubmit();
  } else if (form.id === 'edit-name-form') {
    event.preventDefault();
    saveDisplayName();
  } else if (form.id === 'password-form') {
    event.preventDefault();
    savePasswordFromSheet();
  } else if (form.id === 'message-edit-form') {
    event.preventDefault();
    saveMessageEdit();
  } else if (form.id === 'update-compose-form') {
    event.preventDefault();
    saveUpdateCompose();
  }
}

function handleChange(event) {
  const el = event.target;
  if (el && el.id === 'photo-input') handlePhotoInputChange(el);
}

function handleKeydown(event) {
  const el = event.target;
  if (event.key === 'Escape') {
    if (state.sheet) closeSheet();
    else if (state.activeChatId) requestCloseChat();
    return;
  }
  if (el && el.id === 'composer-input' && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    if (String(el.value || '').trim()) {
      event.preventDefault();
      sendCurrentMessage();
    }
    return;
  }
  if ((event.key === 'Enter' || event.key === ' ') && el && el.getAttribute && el.getAttribute('role') === 'button' && el.dataset.action) {
    event.preventDefault();
    el.click();
  }
}

function handlePopState() {
  const hs = window.history.state || {};
  if (state.sheet && hs.lantern !== 'sheet') {
    closeSheet({ fromPopState: true });
  }
  if (state.activeChatId && hs.lantern !== 'chat') {
    doCloseChat();
  } else if (!state.activeChatId && hs.lantern === 'chat' && hs.id && state.profile) {
    openChat(hs.id, { fromPopState: true });
  }
}

function handleVisibility() {
  if (document.hidden) {
    if (state.attachedId) {
      detachActiveChat({ markOffline: true });
      if (state.activeChatId) renderActiveChat();
    }
    return;
  }
  if (!state.profile || !state.session) return;
  if (state.activeChatId) syncActiveChat();
  if (state.tab === 'chats' && state.online) {
    loadConversations();
  } else if (state.tab === 'people' && state.online) {
    const q = normalizeUsername(state.people.query);
    if (q.length >= 3 && state.people.error) runPeopleSearch();
  }
}

function handlePageHide() {
  if (state.attachedId) detachActiveChat({ markOffline: true });
}

function setupViewport() {
  const apply = () => {
    const vv = window.visualViewport;
    const h = Math.round(vv ? vv.height : window.innerHeight);
    document.documentElement.style.setProperty('--app-height', h + 'px');
    const active = document.activeElement;
    if (state.activeChatId && active && active.id === 'composer-input') {
      const sc = document.getElementById('chat-scroll');
      if (sc) sc.scrollTop = sc.scrollHeight;
    }
  };
  apply();
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => window.setTimeout(apply, 150));
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', apply);
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:') return; // keep local testing cache-free
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  });
}

function bindGlobalEvents() {
  document.addEventListener('click', handleClick);
  document.addEventListener('input', handleInput);
  document.addEventListener('change', handleChange);
  document.addEventListener('submit', handleSubmit);
  document.addEventListener('keydown', handleKeydown);
  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('popstate', handlePopState);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && state.profile && state.session) {
      if (state.activeChatId) syncActiveChat();
      if (state.tab === 'chats' && state.online) loadConversations();
    }
  });
}

function init() {
  state.online = readOnlinePref();
  state.installDismissed = storageGet(INSTALL_KEY) === '1';
  state.theme = readThemePref();
  applyTheme(state.theme);
  if (window.matchMedia) {
    try {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onSchemeChange = () => { if (state.theme === 'system') applyTheme('system'); };
      if (mq.addEventListener) mq.addEventListener('change', onSchemeChange);
      else if (mq.addListener) mq.addListener(onSchemeChange);
    } catch (_) { /* very old browsers */ }
  }
  setupViewport();
  bindGlobalEvents();
  registerServiceWorker();

  if (!onlineConfigured()) {
    renderConfigError();
    return;
  }

  const saved = readSavedSession();
  if (!saved) {
    renderAuth();
    return;
  }
  state.session = saved;
  state.auth.email = (saved.user && saved.user.email) || '';
  renderSplash();
  finishSignIn();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
