/* ==========================================================================
   Lantern for iPhone — chat.js
   Open conversation overlay, message loading, realtime-by-polling while the
   chat is open + Online is on + app is in the foreground, presence heartbeat,
   sending, pagination and group member lookup.
   ========================================================================== */

'use strict';

function currentConversation(id = state.activeChatId) {
  return state.conversations.find((c) => c.id === id) || null;
}

function findKnownProfile(id) {
  if (!id) return null;
  if (state.profile && state.profile.id === id) return state.profile;
  const pools = [
    state.people.results, state.chatMembers,
    state.groupDraft.results, state.groupDraft.selected,
    state.addMember.results
  ];
  for (const pool of pools) {
    const hit = (pool || []).find((p) => p && p.id === id);
    if (hit) return hit;
  }
  for (const c of state.conversations) {
    if (c.kind === 'dm' && c.otherId === id) return convPeerProfile(c);
  }
  return null;
}

/* ---- Open / close overlay ---------------------------------------------- */

function openChat(id, opts = {}) {
  if (!id || !state.profile || !state.session) return;
  if (state.sheet) closeSheet();
  if (state.activeChatId === id && document.getElementById('chat-screen')) {
    return;
  }
  if (state.activeChatId) {
    detachActiveChat({ markOffline: true });
  }

  state.activeChatId = id;
  state.chatMessages = [];
  state.chatHasMore = false;
  state.chatLoadingOlder = false;
  state.chatPresence = [];
  state.chatMembers = [];
  state.groupMembersLoaded = false;
  state.groupMembersLoading = false;
  state.groupMembersError = null;
  state.chatLoading = false;
  state.chatError = null;
  state.attachedId = null;
  state.syncing = false;
  state.sending = false;
  state.pollInFlight = false;
  state.pollTick = 0;
  state.attachToken += 1;
  clearChatTimers();

  if (!opts.fromPopState) {
    try {
      const hs = window.history.state;
      if (hs && hs.lantern === 'chat') {
        if (hs.id !== id) window.history.replaceState({ lantern: 'chat', id }, '');
      } else if (hs && hs.lantern === 'sheet') {
        // A chat opened from a sheet replaces the sheet entry.
        window.history.replaceState({ lantern: 'chat', id }, '');
      } else {
        window.history.pushState({ lantern: 'chat', id }, '');
      }
    } catch (_) { /* history may be unavailable in odd webviews */ }
  }

  const overlay = document.getElementById('chat-overlay');
  if (!overlay) return;
  if (!overlay.querySelector('.chat-screen')) {
    overlay.innerHTML = chatOverlayMarkup();
  }
  renderActiveChat();
  syncActiveChat();
}

function chatOverlayMarkup() {
  return '' +
    '<div class="chat-screen" id="chat-screen" role="dialog" aria-label="Chat">' +
      '<header class="chat-head" id="chat-head"></header>' +
      '<div class="chat-body">' +
        '<div id="chat-paused"></div>' +
        '<div class="chat-scroll" id="chat-scroll"></div>' +
      '</div>' +
      '<div class="chat-composer">' +
        '<textarea id="composer-input" class="composer-input" rows="1" maxlength="' + MESSAGE_MAX +
          '" placeholder="Message…" enterkeyhint="send" autocomplete="off" autocapitalize="sentences" spellcheck="true"></textarea>' +
        '<button type="button" class="composer-send" id="composer-send" data-action="send-message" aria-label="Send message">' +
          ICONS.send +
        '</button>' +
      '</div>' +
    '</div>';
}

function doCloseChat() {
  detachActiveChat({ markOffline: true });
  state.activeChatId = null;
  state.chatMessages = [];
  state.chatHasMore = false;
  state.chatLoadingOlder = false;
  state.chatPresence = [];
  state.chatMembers = [];
  state.chatError = null;
  state.chatLoading = false;
  state.syncing = false;
  state.sending = false;
  state.groupMembersLoaded = false;
  state.groupMembersLoading = false;
  state.groupMembersError = null;
  if (state.sheet) closeSheet();
  const overlay = document.getElementById('chat-overlay');
  if (overlay) overlay.innerHTML = '';
  if (state.profile) {
    renderTabContent({ keepScroll: true });
    if (state.online) loadConversations();
  }
}

function requestCloseChat() {
  if (window.history.state && window.history.state.lantern === 'chat') {
    window.history.back();
  } else {
    doCloseChat();
  }
}

/** Close the chat overlay and pop the history entry without relying on popstate. */
function forceCloseChat() {
  const hadChatHistory = !!(window.history.state && window.history.state.lantern === 'chat');
  doCloseChat();
  if (hadChatHistory) {
    try { window.history.back(); } catch (_) { /* ignore */ }
  }
}

/* ---- Rendering: overlay, header, messages, composer --------------------- */

function renderActiveChat() {
  const overlay = document.getElementById('chat-overlay');
  if (!overlay) return;
  if (!state.activeChatId) {
    overlay.innerHTML = '';
    return;
  }
  if (!overlay.querySelector('.chat-screen')) {
    overlay.innerHTML = chatOverlayMarkup();
  }
  renderChatHeader();
  renderChatBody();
  updateComposerState();
}

function renderChatHeader() {
  const head = document.getElementById('chat-head');
  if (!head) return;
  const conv = currentConversation();
  if (!conv) {
    head.innerHTML = '';
    return;
  }

  const isGroup = conv.kind === 'group';
  let name;
  let handle = '';
  let verified = false;
  let tag = null;
  let seed;
  let avatar = null;
  let subHtml = '';
  let onlineNow = false;

  if (isGroup) {
    name = convName(conv);
    seed = 'group:' + conv.id;
    const members = state.chatMembers;
    const memberIds = new Set(members.map((m) => m.id));
    const now = Date.now();
    const onlineCount = members.length
      ? state.chatPresence.filter((p) => memberIds.has(p.userId) && isPresenceOnline(p, now)).length
      : 0;
    subHtml = '<span class="handle">' + escapeHtml(convSubtitle(conv)) + '</span>';
    if (onlineCount > 0) {
      subHtml += '<span class="presence-dot on"></span><span class="presence-text on">' +
        onlineCount + ' online</span>';
    }
  } else {
    name = convName(conv);
    handle = convHandle(conv);
    verified = conv.otherVerified === true;
    tag = conv.otherNametag || null;
    seed = conv.otherId || conv.id;
    avatar = conv.otherAvatar || null;
    const peerPresence = state.chatPresence.find((p) => p.userId === conv.otherId);
    onlineNow = isPresenceOnline(peerPresence);
    subHtml = '<span class="handle">' + escapeHtml(handle || 'Direct chat') + '</span>' +
      (verified ? verifiedIcon(13) : '');
    if (onlineNow) {
      subHtml += '<span class="presence-dot on"></span><span class="presence-text on">Online</span>';
    }
  }

  head.innerHTML = '' +
    '<button type="button" class="icon-btn" data-action="close-chat" aria-label="Back to chats">' + ICONS.back + '</button>' +
    '<div class="chat-peer">' +
      avatarHtml(name, seed, 's42', '', avatar) +
      '<div class="chat-peer-info">' +
        '<div class="chat-peer-name"><span class="name-text">' + escapeHtml(name) + '</span>' +
          (verified ? verifiedIcon(16) : '') +
        '</div>' +
        '<div class="chat-peer-sub">' + subHtml + '</div>' +
        (tag ? '<div class="chat-peer-tag">' + makerTag(tag) + '</div>' : '') +
      '</div>' +
    '</div>' +
    '<button type="button" class="icon-btn" data-action="chat-menu" aria-label="Chat options">' + ICONS.dots + '</button>';
}

function renderChatBody(opts = {}) {
  const scroll = document.getElementById('chat-scroll');
  const paused = document.getElementById('chat-paused');
  if (!scroll || !paused) return;

  const forceScroll = opts.forceScroll === true;
  const skipAutoScroll = opts.skipAutoScroll === true;
  const prevTop = scroll.scrollTop;
  const nearBottom = (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight) < 140;

  const conv = currentConversation();
  const isGroup = !!(conv && conv.kind === 'group');

  let banner = '';
  if (state.chatError) {
    banner = '<div class="paused-banner" role="status"><span class="grow">' +
      escapeHtml(state.chatError) + '</span>' +
      '<button type="button" data-action="retry-chat">Retry</button></div>';
  } else if (!state.online) {
    banner = '<div class="paused-banner" role="status"><span class="grow">Online is paused. Turn Online on to sync and send messages.</span>' +
      '<button type="button" data-action="online-on">Turn on</button></div>';
  }
  paused.innerHTML = banner;

  let html = '';
  if (state.chatLoading && state.chatMessages.length === 0) {
    html = '<div class="chat-empty"><div class="empty-icon">' + ICONS.chat + '</div>' +
      '<h3>Loading messages…</h3><p>Syncing just this chat while it’s open.</p></div>';
  } else if (state.chatMessages.length === 0) {
    let title;
    let copy;
    let icon;
    if (state.chatError) {
      title = 'Couldn’t load this chat';
      copy = 'Check your connection and tap Retry above.';
      icon = ICONS.alert;
    } else if (!state.online) {
      title = 'Online is paused';
      copy = 'Turn Online on to load messages and send new ones.';
      icon = ICONS.cloud;
    } else if (!state.attachedId) {
      title = 'Connecting…';
      copy = 'Lantern will load this chat in a moment.';
      icon = ICONS.chat;
    } else if (isGroup) {
      title = 'Start the group chat';
      copy = 'Send the first message to everyone in this group.';
      icon = ICONS.users;
    } else {
      title = 'Say hello';
      copy = 'This is the start of your chat with ' + escapeHtml(convName(conv)) + '.';
      icon = ICONS.chat;
    }
    html = '<div class="chat-empty"><div class="empty-icon">' + icon + '</div>' +
      '<h3>' + title + '</h3><p>' + copy + '</p></div>';
  } else {
    if (state.chatHasMore) {
      html += '<button type="button" class="load-older" data-action="load-older"' +
        (state.chatLoadingOlder ? ' disabled' : '') + '>' +
        (state.chatLoadingOlder ? 'Loading older messages…' : ICONS.chevronUp + 'Load older messages') +
        '</button>';
    }

    const memberMap = new Map(state.chatMembers.map((m) => [m.id, m]));
    let lastDayKey = null;

    for (const msg of state.chatMessages) {
      const d = new Date(msg.createdAt);
      const dayKey = d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
      if (dayKey !== lastDayKey) {
        html += '<div class="day-sep">' + escapeHtml(formatDayLabel(msg.createdAt)) + '</div>';
        lastDayKey = dayKey;
      }

      const mine = msg.senderId === state.profile.id;
      let row = '<div class="msg-row' + (mine ? ' mine' : '') + '">';

      if (isGroup && !mine) {
        const member = memberMap.get(msg.senderId);
        const sender = member || {
          displayName: msg.senderName || 'Member',
          username: '',
          verified: false,
          nametag: null
        };
        const senderName = (sender.displayName && sender.displayName.trim()) ||
          (sender.username ? '@' + sender.username : (msg.senderName || 'Member'));
        row += '<div class="msg-sender"><span class="sender-name">' + escapeHtml(senderName) + '</span>' +
          (sender.verified ? verifiedIcon(13) : '') +
          (sender.nametag ? makerTag(sender.nametag) : '') +
          '</div>';
      }

      if (msg.deleted) {
        row += '<div class="bubble deleted">' +
          '<div class="msg-text">This message was deleted</div>' +
          '<div class="msg-meta"><span>' + escapeHtml(formatTime(msg.createdAt)) + '</span></div></div></div>';
        html += row;
        continue;
      }

      const canManage = mine && state.online;
      const meta = (msg.editedAt ? 'Edited · ' : '') + formatTime(msg.createdAt);
      const moreBtn = canManage
        ? '<button type="button" class="msg-more" data-action="message-menu" data-id="' + escapeAttr(msg.id) + '" aria-label="Edit or delete message">' + ICONS.dots + '</button>'
        : '';
      row += '<div class="bubble' + (canManage ? ' mine-manageable' : '') + '"' +
        (canManage ? ' role="button" tabindex="0" data-action="message-menu" data-id="' + escapeAttr(msg.id) + '" aria-label="Message options"' : '') + '>' +
        '<div class="msg-text">' + escapeHtml(msg.text) + '</div>' +
        '<div class="msg-meta"><span>' + escapeHtml(meta) + '</span>' + moreBtn + '</div></div></div>';
      html += row;
    }
  }

  scroll.innerHTML = html;

  const shouldStick = forceScroll || (!skipAutoScroll && nearBottom);
  if (shouldStick) {
    scroll.scrollTop = scroll.scrollHeight;
  } else {
    scroll.scrollTop = prevTop;
  }
}

function updateComposerState() {
  const ta = document.getElementById('composer-input');
  const btn = document.getElementById('composer-send');
  if (!ta || !btn) return;
  const blocked = !state.online || !!state.chatError;
  const canType = !blocked && !!state.profile;
  ta.disabled = !canType;
  ta.placeholder = state.chatError ? 'Messages unavailable' :
    (!state.online ? 'Turn Online on to send…' : 'Message…');
  const hasText = ta.value.trim().length > 0;
  btn.disabled = !canType || !state.attachedId || !state.syncing || state.sending || !hasText;
}

function autoSizeComposer(ta) {
  if (!ta) return;
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 116) + 'px';
  updateComposerState();
}

/* ---- Sync lifecycle ----------------------------------------------------- */

function isAttached(id, token) {
  return state.activeChatId === id &&
    state.attachedId === id &&
    state.attachToken === token &&
    state.online === true &&
    !document.hidden;
}

function syncActiveChat() {
  const id = state.activeChatId;
  if (!id) return;
  const shouldSync = !!(state.profile && state.session && state.online && !document.hidden);

  if (shouldSync) {
    if (state.attachedId !== id) {
      if (state.attachedId) detachActiveChat({ markOffline: true });
      attachChat(id);
    }
  } else if (state.attachedId) {
    detachActiveChat({ markOffline: true });
    renderActiveChat();
  } else if (document.getElementById('chat-screen')) {
    updateComposerState();
    if (!state.chatError) renderChatBody({ skipAutoScroll: true });
  }
}

function attachChat(id) {
  clearChatTimers();
  const token = ++state.attachToken;
  state.attachedId = id;
  state.syncing = true;
  state.chatError = null;
  state.chatLoading = state.chatMessages.length === 0;
  state.pollInFlight = false;
  state.pollTick = 0;
  renderActiveChat();

  // Presence heartbeat + initial presence read.
  setPresenceOnline(id).then((ok) => {
    if (ok && isAttached(id, token)) refreshPresence(id);
  });
  refreshPresence(id);
  startChatTimers(id);

  (async () => {
    const conv = currentConversation(id);
    const isGroup = !!(conv && conv.kind === 'group');
    const results = await Promise.allSettled([
      loadInitialMessages(id, token),
      isGroup ? loadGroupDetails(id) : Promise.resolve(true)
    ]);
    if (!isAttached(id, token)) return;
    state.chatLoading = false;
    const msgResult = results[0];
    if (msgResult.status === 'rejected') {
      const err = msgResult.reason;
      if (err instanceof SessionExpiredError) return;
      state.chatError = err.message || 'Couldn’t load this chat.';
      detachActiveChat({ markOffline: true });
      renderActiveChat();
      return;
    }
    state.syncing = true;
    renderActiveChat();
  })().catch(() => { /* transient errors are handled by the next poll */ });
}

function detachActiveChat({ markOffline = true } = {}) {
  clearChatTimers();
  const attached = state.attachedId;
  if (attached && markOffline) markPresenceOffline(attached);
  state.attachedId = null;
  state.syncing = false;
  state.pollInFlight = false;
  state.attachToken += 1;
}

function startChatTimers(id) {
  clearChatTimers();
  state.pollTimer = window.setInterval(() => {
    if (state.activeChatId === id && state.attachedId === id) pollChat(id);
  }, POLL_MS);
  state.heartbeatTimer = window.setInterval(() => {
    if (state.activeChatId !== id || state.attachedId !== id || document.hidden || !state.online) return;
    setPresenceOnline(id).then((ok) => {
      if (ok && state.activeChatId === id && state.attachedId === id) refreshPresence(id);
    });
  }, HEARTBEAT_MS);
}

function clearChatTimers() {
  if (state.pollTimer) {
    window.clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
  if (state.heartbeatTimer) {
    window.clearInterval(state.heartbeatTimer);
    state.heartbeatTimer = null;
  }
}

function markPresenceOffline(convId) {
  const session = state.session;
  const profile = state.profile;
  if (!convId || !session || !profile || !SUPABASE_URL) return;
  try {
    fetch(SUPABASE_URL + '/rest/v1/presence?on_conflict=conversation_id,user_id', {
      method: 'POST',
      keepalive: true,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: 'Bearer ' + session.access_token,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify({
        conversation_id: convId,
        user_id: profile.id,
        display_name: profileName(profile),
        online: false,
        last_seen: new Date().toISOString()
      })
    }).catch(() => {});
  } catch (_) { /* best effort */ }
}

async function setPresenceOnline(convId) {
  const profile = state.profile;
  if (!convId || !profile) return false;
  try {
    await api('/rest/v1/presence?on_conflict=conversation_id,user_id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: {
        conversation_id: convId,
        user_id: profile.id,
        display_name: profileName(profile),
        online: true,
        last_seen: new Date().toISOString()
      },
      fallback: 'Couldn’t update online status.'
    });
    return true;
  } catch (_) {
    return false;
  }
}

async function refreshPresence(convId) {
  if (!convId || !state.session) return;
  try {
    const rows = await api(
      '/rest/v1/presence?conversation_id=eq.' + encodeURIComponent(convId) +
      '&select=user_id,display_name,online,last_seen',
      { fallback: 'Couldn’t load online status.' }
    );
    if (state.activeChatId !== convId) return;
    state.chatPresence = (Array.isArray(rows) ? rows : []).map(presenceFromRow);
    if (document.getElementById('chat-head')) renderChatHeader();
  } catch (_) { /* presence is best-effort */ }
}

/* ---- Messages ----------------------------------------------------------- */

function messagesUrl(convId, limit) {
  return '/rest/v1/messages?conversation_id=eq.' + encodeURIComponent(convId) +
    '&kind=eq.MESSAGE&select=*&order=created_at.desc&limit=' + limit;
}

function mergeMessageLists(existing, incoming) {
  const map = new Map();
  for (const m of existing) map.set(m.id, m);
  for (const m of incoming) map.set(m.id, m);
  return Array.from(map.values()).sort(compareMessages);
}

async function loadInitialMessages(convId, token) {
  const rows = await api(messagesUrl(convId, PAGE_SIZE), { fallback: 'Couldn’t load this chat.' });
  if (!isAttached(convId, token)) return;
  const list = (Array.isArray(rows) ? rows : []).map(messageFromRow).sort(compareMessages);
  state.chatMessages = list;
  state.chatHasMore = list.length >= PAGE_SIZE;
  if (list.length) touchConversationWithMessage(convId, list[list.length - 1]);
}

async function pollChat(convId) {
  if (state.pollInFlight || document.hidden || !state.online ||
      state.activeChatId !== convId || state.attachedId !== convId) return;
  state.pollInFlight = true;
  try {
    const rows = await api(messagesUrl(convId, PAGE_SIZE), { fallback: 'Couldn’t refresh messages.' });
    if (state.activeChatId !== convId || state.attachedId !== convId ||
        !state.online || document.hidden) return;
    const incoming = (Array.isArray(rows) ? rows : []).map(messageFromRow);
    const existing = new Map(state.chatMessages.map((m) => [m.id, m]));
    let changed = false;
    for (const m of incoming) {
      const old = existing.get(m.id);
      if (!old) { changed = true; break; }
      // Edits and soft deletes arrive as changed copies of known messages.
      if (old.deleted !== m.deleted || old.text !== m.text || old.editedAt !== m.editedAt) {
        changed = true;
        break;
      }
    }
    if (changed) {
      const added = incoming.some((m) => !existing.has(m.id));
      state.chatMessages = mergeMessageLists(state.chatMessages, incoming);
      if (added) {
        const newest = state.chatMessages.filter((m) => !m.deleted).slice(-1)[0];
        if (newest) touchConversationWithMessage(convId, newest);
      }
      renderChatBody();
    }
    state.pollTick += 1;
    if (state.pollTick % 2 === 0) refreshPresence(convId);
  } catch (err) {
    if (err instanceof SessionExpiredError) return;
    // Keep polling quietly; the next tick can recover from a dropped connection.
  } finally {
    state.pollInFlight = false;
  }
}

async function loadOlderMessages() {
  const convId = state.activeChatId;
  if (!convId || state.chatLoadingOlder || !state.attachedId || !state.online || !state.chatHasMore) return;
  const oldest = state.chatMessages.reduce((min, m) => Math.min(min, m.createdAt), Infinity);
  if (!Number.isFinite(oldest)) return;

  state.chatLoadingOlder = true;
  renderChatBody({ skipAutoScroll: true });
  const before = document.getElementById('chat-scroll');
  const prevHeight = before ? before.scrollHeight : 0;
  const prevTop = before ? before.scrollTop : 0;

  try {
    // +1 ms compensates for timestamptz microsecond precision; duplicates are ignored by id.
    const iso = new Date(oldest + 1).toISOString();
    const rows = await api(
      '/rest/v1/messages?conversation_id=eq.' + encodeURIComponent(convId) +
      '&kind=eq.MESSAGE&created_at=lt.' + encodeURIComponent(iso) +
      '&select=*&order=created_at.desc&limit=' + PAGE_SIZE,
      { fallback: 'Couldn’t load older messages.' }
    );
    if (state.activeChatId !== convId) return;
    const older = (Array.isArray(rows) ? rows : []).map(messageFromRow);
    state.chatMessages = mergeMessageLists(state.chatMessages, older);
    state.chatHasMore = older.length >= PAGE_SIZE;
    state.chatLoadingOlder = false;
    renderChatBody({ skipAutoScroll: true });
    const after = document.getElementById('chat-scroll');
    if (after) after.scrollTop = prevTop + (after.scrollHeight - prevHeight);
  } catch (err) {
    state.chatLoadingOlder = false;
    if (state.activeChatId !== convId) return;
    renderChatBody({ skipAutoScroll: true });
    if (!(err instanceof SessionExpiredError)) toast(err.message || 'Couldn’t load older messages.');
  }
}

function touchConversationWithMessage(convId, message) {
  if (!message || message.deleted) return;
  const conv = state.conversations.find((c) => c.id === convId);
  if (!conv) return;
  if (conv.lastAt && message.createdAt < conv.lastAt) return;
  conv.lastText = message.text;
  conv.lastSenderId = message.senderId;
  conv.lastAt = message.createdAt;
  sortConversations(state.conversations);
}

async function sendCurrentMessage() {
  const convId = state.activeChatId;
  const ta = document.getElementById('composer-input');
  if (!convId || !ta || state.sending) return;
  const text = emojiSafeText(ta.value);
  if (!text) return;

  if (!state.online) {
    toast('Online is paused. Turn Online on to send.');
    return;
  }
  if (state.chatError) {
    toast(state.chatError);
    return;
  }
  if (!state.attachedId || !state.syncing) {
    toast('Still connecting… try again in a moment.');
    return;
  }
  const profile = state.profile;
  if (!profile) return;

  const rawBefore = ta.value;
  state.sending = true;
  updateComposerState();

  try {
    const data = await api('/rest/v1/messages', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        conversation_id: convId,
        sender_id: profile.id,
        sender_name: profileName(profile),
        body: text
      },
      fallback: 'Message couldn’t be sent.'
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (row && row.id && state.activeChatId === convId) {
      const message = messageFromRow(row);
      if (!state.chatMessages.some((m) => m.id === message.id)) {
        state.chatMessages.push(message);
        state.chatMessages.sort(compareMessages);
        touchConversationWithMessage(convId, message);
      }
      renderChatBody({ forceScroll: true });
    }
    const liveTa = document.getElementById('composer-input');
    if (liveTa && liveTa.value === rawBefore) {
      liveTa.value = '';
      autoSizeComposer(liveTa);
    }
    state.sending = false;
    updateComposerState();
  } catch (err) {
    state.sending = false;
    updateComposerState();
    if (!(err instanceof SessionExpiredError)) toast(err.message || 'Message couldn’t be sent.');
  }
}

/* ---- Group details ------------------------------------------------------ */

async function loadGroupDetails(convId) {
  const conv = currentConversation(convId);
  if (!conv || conv.kind !== 'group') return false;
  if (state.groupMembersLoading) return false;

  state.groupMembersLoading = true;
  state.groupMembersError = null;
  try {
    const members = await api(
      '/rest/v1/conversation_members?conversation_id=eq.' + encodeURIComponent(convId) +
      '&select=user_id,role,joined_at&order=joined_at.asc',
      { fallback: 'Couldn’t load group members.' }
    );
    if (state.activeChatId !== convId) return false;
    const memberRows = Array.isArray(members) ? members : [];
    const ids = memberRows.map((m) => m.user_id).filter(Boolean);

    let profileRows = [];
    if (ids.length) {
      const params = new URLSearchParams();
      params.set('select', 'id,username,display_name,verified,nametag,avatar');
      params.set('id', 'in.(' + ids.join(',') + ')');
      profileRows = await api('/rest/v1/profiles?' + params.toString(), {
        fallback: 'Couldn’t load group members.'
      });
    }
    if (state.activeChatId !== convId) return false;

    const profileMap = new Map();
    for (const row of (Array.isArray(profileRows) ? profileRows : [])) {
      const p = profileFromRow(row);
      if (p) profileMap.set(p.id, p);
    }
    const loaded = [];
    for (const m of memberRows) {
      const p = profileMap.get(m.user_id);
      if (p) {
        loaded.push(Object.assign({}, p, { role: m.role || 'member', joinedAt: m.joined_at || '' }));
      }
    }
    const owner = loaded.find((m) => m.id === conv.ownerId);
    state.chatMembers = owner ? [owner].concat(loaded.filter((m) => m.id !== owner.id)) : loaded;
    state.groupMembersLoaded = true;
    conv.memberCount = memberRows.length || 1;

    renderChatHeader();
    renderChatBody({ skipAutoScroll: true });

    if (state.sheet && state.sheet.type === 'group-info') {
      renderSheet();
    } else if (state.sheet && state.sheet.type === 'group-add') {
      updateAddMemberSheet();
    }
    return true;
  } catch (err) {
    if (!(err instanceof SessionExpiredError)) {
      state.groupMembersError = err.message || 'Couldn’t load group members.';
      if (state.sheet && state.sheet.type === 'group-info') renderSheet();
    }
    return false;
  } finally {
    state.groupMembersLoading = false;
    if (state.sheet && state.sheet.type === 'group-info' && state.groupMembersError) {
      renderSheet();
    }
  }
}

/* ---- Start a DM --------------------------------------------------------- */

async function fetchProfileById(id) {
  if (!id) return null;
  const rows = await api(
    '/rest/v1/profiles?id=eq.' + encodeURIComponent(id) +
    '&select=id,username,display_name,verified,nametag,avatar&limit=1',
    { fallback: 'Couldn’t load that profile.' }
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  return row ? profileFromRow(row) : null;
}

async function startDmWith(targetId) {
  if (!state.profile || !state.session || !targetId) return;
  if (targetId === state.profile.id) {
    toast('That’s you! Pick someone else to chat with.');
    return;
  }
  let target = findKnownProfile(targetId);
  if (state.sheet) closeSheet();
  if (!target) {
    try {
      target = await fetchProfileById(targetId);
    } catch (err) {
      if (err instanceof SessionExpiredError) return;
    }
  }
  try {
    const result = await api('/rest/v1/rpc/start_dm', {
      method: 'POST',
      body: { p_target: targetId },
      fallback: 'Couldn’t start that chat.'
    });
    const convId = typeof result === 'string' ? result : '';
    if (!convId) throw new ApiError('Couldn’t start that chat.');
    await loadConversations();
    if (!currentConversation(convId) && target) {
      state.conversations.unshift({
        id: convId,
        kind: 'dm',
        title: '',
        ownerId: state.profile.id,
        memberCount: 2,
        otherId: target.id,
        otherUsername: target.username,
        otherDisplayName: target.displayName || '',
        lastText: null,
        lastSenderId: null,
        lastAt: 0,
        createdAt: Date.now(),
        otherVerified: target.verified === true,
        otherNametag: target.nametag || null,
        otherAvatar: target.avatar || null
      });
    }
    state.tab = 'chats';
    if (document.getElementById('tab-view')) {
      renderTabContent({ keepScroll: false });
    } else {
      renderRoot();
    }
    openChat(convId);
  } catch (err) {
    if (!(err instanceof SessionExpiredError)) toast(err.message || 'Couldn’t start that chat.');
  }
}
