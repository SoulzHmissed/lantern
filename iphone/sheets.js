/* ==========================================================================
   Lantern for iPhone — sheets.js
   Bottom sheets: person profile, new group composer, chat menu, group info,
   add members and sign-out confirmation. Replaces #sheet-root content.
   ========================================================================== */

'use strict';

/* ---- Open / close ------------------------------------------------------- */

/**
 * Open a sheet. Sheets opened over the base screen push a history entry so the
 * browser back gesture closes them; sheets over an open chat share the chat's
 * history entry (the chat itself is already one entry above the base screen).
 */
function openSheet(sheet) {
  if (!sheet) return;
  state.sheet = Object.assign({ confirm: null }, sheet);
  renderSheet();
  if (state.activeChatId) {
    state.sheetHistoryPushed = false;
    return;
  }
  const hs = window.history.state;
  if (hs && hs.lantern === 'sheet') {
    state.sheetHistoryPushed = true;
    return;
  }
  try {
    window.history.pushState({ lantern: 'sheet' }, '');
    state.sheetHistoryPushed = true;
  } catch (_) {
    state.sheetHistoryPushed = false;
  }
}

function closeSheet(opts = {}) {
  if (!state.sheet) return;
  const wasPushed = state.sheetHistoryPushed;
  state.sheet = null;
  state.sheetHistoryPushed = false;
  renderSheet();
  if (wasPushed && !opts.fromPopState && !opts.skipHistory) {
    const hs = window.history.state;
    if (hs && hs.lantern === 'sheet') {
      try { window.history.back(); } catch (_) { /* ignore */ }
    }
  }
}

function openPersonSheet(profile) {
  if (!profile || !profile.id) return;
  openSheet({ type: 'person', profile });
}

function openChatMenuSheet() {
  const conv = currentConversation();
  if (!conv) return;
  openSheet({ type: 'chat-menu', convId: conv.id });
}

function openGroupInfoSheet(convId) {
  const conv = currentConversation(convId);
  if (!conv || conv.kind !== 'group') return;
  openSheet({ type: 'group-info', convId });
  if (!state.groupMembersLoaded && !state.groupMembersLoading) {
    loadGroupDetails(convId);
  }
}

function openGroupAddSheet() {
  const conv = currentConversation();
  if (!conv || conv.kind !== 'group' || !state.profile) return;
  if (conv.ownerId !== state.profile.id) {
    toast('Only the group owner can add members.');
    return;
  }
  if (!state.online) {
    toast('Turn Online on to add group members.');
    return;
  }
  state.addMember = {
    query: '', results: [], loading: false, error: null,
    searched: false, addingId: null, seq: 0
  };
  openSheet({ type: 'group-add', convId: conv.id });
  focusSoon('add-member-search-input');
}

function openNewGroupSheet() {
  if (!state.online) {
    toast('Turn Online on to start a group.');
    return;
  }
  state.groupDraft = {
    title: '', selected: [], results: [], query: '',
    loading: false, error: null, searched: false, creating: false, seq: 0
  };
  openSheet({ type: 'new-group' });
  focusSoon('group-name-input');
}

function openSignOutSheet() {
  openSheet({ type: 'signout' });
}

function focusSoon(id) {
  window.requestAnimationFrame(() => {
    const el = document.getElementById(id);
    if (el) {
      try { el.focus({ preventScroll: true }); } catch (_) { el.focus(); }
    }
  });
}

/* ---- Render shell ------------------------------------------------------- */

function sheetMeta(sheet) {
  switch (sheet.type) {
    case 'person': return { title: 'Profile', body: personSheetBody(sheet.profile) };
    case 'new-group': return { title: 'New group', body: newGroupSheetBody() };
    case 'chat-menu': return { title: 'Chat options', body: chatMenuSheetBody(sheet.convId) };
    case 'group-info': return { title: 'Group info', body: groupInfoSheetBody(sheet.convId) };
    case 'group-add': return { title: 'Add members', body: groupAddSheetBody() };
    case 'signout': return { title: 'Sign out', body: signOutSheetBody() };
    case 'password': return { title: 'Password', body: passwordSheetBody() };
    case 'message-menu': return { title: 'Message', body: messageMenuSheetBody(sheet) };
    case 'message-edit': return { title: 'Edit message', body: messageEditSheetBody(sheet) };
    case 'photo-remove': return { title: 'Remove photo', body: photoRemoveSheetBody() };
    case 'updates': return { title: 'Updates & feedback', body: updatesSheetBody() };
    case 'update-compose': return {
      title: state.updateCompose && state.updateCompose.id ? 'Edit update' : 'New update',
      body: updateComposeSheetBody()
    };
    case 'update-delete': return { title: 'Delete update', body: updateDeleteSheetBody(sheet) };
    default: return { title: 'Lantern', body: '' };
  }
}

function renderSheet(opts = {}) {
  const root = document.getElementById('sheet-root');
  if (!root) return;
  if (!state.sheet) {
    root.innerHTML = '';
    return;
  }

  // Keep the keyboard open across refreshes (e.g. after picking a member).
  let activeId = null;
  let selStart = null;
  let selEnd = null;
  if (opts.restoreFocus && document.activeElement && document.activeElement.id) {
    activeId = document.activeElement.id;
    try {
      selStart = document.activeElement.selectionStart;
      selEnd = document.activeElement.selectionEnd;
    } catch (_) { /* not a text input */ }
  }
  const alreadyOpen = !!root.querySelector('.sheet-backdrop.open');
  const meta = sheetMeta(state.sheet);

  root.innerHTML = '' +
    '<div class="sheet-backdrop' + (alreadyOpen ? ' open' : '') + '" data-sheet-backdrop>' +
      '<div class="sheet" role="dialog" aria-modal="true" aria-label="' + escapeAttr(meta.title) + '">' +
        '<div class="sheet-handle"></div>' +
        '<div class="sheet-head">' +
          '<h2 class="sheet-title">' + escapeHtml(meta.title) + '</h2>' +
          '<button type="button" class="sheet-close" data-action="sheet-close" aria-label="Close">' + ICONS.x + '</button>' +
        '</div>' +
        '<div class="sheet-body" id="sheet-body">' + meta.body + '</div>' +
      '</div>' +
    '</div>';

  const backdrop = root.querySelector('.sheet-backdrop');
  if (backdrop && !alreadyOpen) {
    window.requestAnimationFrame(() => backdrop.classList.add('open'));
  }

  if (activeId) {
    const el = document.getElementById(activeId);
    if (el && el.offsetParent !== null) {
      try { el.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
      try {
        if (selStart != null && selEnd != null) el.setSelectionRange(selStart, selEnd);
      } catch (_) { /* ignore */ }
    }
  }
}

/* ---- Person profile sheet ----------------------------------------------- */

function personSheetBody(p) {
  if (!p) return '';
  const isMe = !!(state.profile && p.id === state.profile.id);
  const live = isMe ? state.profile : p;
  const name = profileName(live);
  const hasPhoto = !!normalizeAvatar(live.avatar);
  const busy = state.photo.busy;
  return '' +
    '<div class="sheet-profile">' +
      avatarHtml(name, live.username || live.id, 's80', '', live.avatar) +
      '<h3 class="sheet-profile-name"><span class="truncate">' + escapeHtml(name) + '</span></h3>' +
      '<div class="sheet-profile-handle"><span>@' + escapeHtml(live.username || '') + '</span>' +
        (live.verified ? verifiedIcon(15) : '') + '</div>' +
      (live.nametag ? makerTag(live.nametag) : '') +
      '<p class="sheet-profile-note">' +
        (isMe
          ? 'This is your account. Your username is permanent, and your badges are set by Lantern.'
          : 'Usernames are permanent. Start a 1:1 chat or add @' + escapeHtml(live.username || '') + ' to a group.') +
      '</p>' +
    '</div>' +
    (isMe
      ? '<div class="sheet-photo-actions">' +
          '<button type="button" class="btn secondary compact" data-action="choose-profile-photo"' + (busy ? ' disabled' : '') + '>' +
            ICONS.camera + '<span>' + (busy ? 'Saving photo…' : (hasPhoto ? 'Change photo' : 'Add photo')) + '</span>' +
          '</button>' +
          (hasPhoto && !busy
            ? '<button type="button" class="btn ghost compact" data-action="photo-remove-ask">' + ICONS.trash + '<span>Remove</span></button>'
            : '') +
          (state.photo.error ? inlineMsg('error', state.photo.error) : '') +
        '</div>'
      : '') +
    (isMe ? '' :
      '<div class="sheet-actions">' +
        '<button type="button" class="btn primary" data-action="sheet-start-dm" data-id="' + escapeAttr(live.id) + '">' +
          ICONS.chat + '<span>Message @' + escapeHtml(live.username || '') + '</span>' +
        '</button>' +
      '</div>');
}

/* ---- Chat menu ---------------------------------------------------------- */

function chatMenuSheetBody(convId) {
  const conv = currentConversation(convId);
  if (!conv) return '<p class="sheet-copy">This chat is no longer available.</p>';
  const isGroup = conv.kind === 'group';
  const isOwner = isGroup && state.profile && conv.ownerId === state.profile.id;

  if (!isGroup) {
    const peer = convPeerProfile(conv);
    return '' +
      '<button type="button" class="menu-row" data-action="menu-view-peer" data-id="' + escapeAttr(peer ? peer.id : '') + '">' +
        ICONS.user + '<span>View ' + escapeHtml(convName(conv)) + '’s profile</span>' +
      '</button>' +
      '<div class="sheet-note">Direct messages stay in this chat. Lantern only syncs messages while this chat is open, Online is on, and the app is in the foreground.</div>';
  }

  return '' +
    '<button type="button" class="menu-row" data-action="menu-group-info">' +
      ICONS.info + '<span>Group info<small>' + escapeHtml(convSubtitle(conv)) + '</small></span>' +
    '</button>' +
    (isOwner
      ? '<button type="button" class="menu-row" data-action="sheet-group-add">' +
          ICONS.userPlus + '<span>Add members<small>Invite people to this group</small></span>' +
        '</button>'
      : '') +
    '<button type="button" class="menu-row danger" data-action="group-leave-ask">' +
      ICONS.leave + '<span>Leave group<small>Stop receiving its messages</small></span>' +
    '</button>' +
    (isOwner
      ? '<button type="button" class="menu-row danger" data-action="group-delete-ask">' +
          ICONS.trash + '<span>Delete group<small>Remove it for everyone, including messages</small></span>' +
        '</button>'
      : '');
}

/* ---- New group composer ------------------------------------------------- */

function selectedGroupIds() {
  return state.groupDraft.selected.map((p) => p.id);
}

function newGroupSheetBody() {
  const g = state.groupDraft;
  const problem = g.title ? groupNameProblem(g.title) : null;
  const canCreate = !g.creating && !groupNameProblem(g.title) && state.online;

  let chips = '';
  if (g.selected.length) {
    chips = '<div class="sheet-section-label">Members (' + (g.selected.length + 1) + ' including you)</div>' +
      '<div class="chips">' + g.selected.map((p) =>
        '<span class="chip"><span>' + escapeHtml(profileName(p)) + '</span>' +
        '<button type="button" data-action="group-remove-pick" data-id="' + escapeAttr(p.id) + '" aria-label="Remove ' + escapeAttr(profileName(p)) + '">' +
          ICONS.x + '</button></span>'
      ).join('') + '</div>';
  }

  return '' +
    '<div class="sheet-search">' +
      '<div class="field">' +
        '<label for="group-name-input">Group name</label>' +
        '<input id="group-name-input" class="input" type="text" maxlength="60" placeholder="e.g. Weekend crew" ' +
          'autocomplete="off" enterkeyhint="done" value="' + escapeAttr(g.title) + '">' +
        '<p class="field-hint' + (problem ? '' : ' hidden') + '" id="group-name-hint"' +
          (problem ? ' style="color:var(--danger)"' : '') + '>' + escapeHtml(problem || '') + '</p>' +
      '</div>' +
      chips +
      '<div class="sheet-section-label">Add people</div>' +
      '<div class="search-box">' +
        ICONS.search +
        '<input id="group-search-input" class="input" type="text" placeholder="Search @username" ' +
          'autocapitalize="none" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" ' +
          'maxlength="21" value="' + escapeAttr(g.query) + '">' +
        '<span class="search-spinner spinner small' + (g.loading ? '' : ' hidden') + '" id="group-search-spinner"></span>' +
      '</div>' +
      '<div id="group-search-results">' + renderGroupSearchResults() + '</div>' +
    '</div>' +
    (g.error ? inlineMsg('error', g.error) : '') +
    '<div class="sheet-actions">' +
      '<button type="button" class="btn primary" id="group-create-btn" data-action="group-create"' + (canCreate ? '' : ' disabled') + '>' +
        ICONS.usersPlus + '<span>' + (g.creating ? 'Creating…' : 'Create group') + '</span>' +
      '</button>' +
    '</div>';
}

function groupSearchHint() {
  const q = normalizeUsername(state.groupDraft.query);
  if (q.length < 3) return '<p class="field-hint">Type at least 3 characters to find people. Usernames match from the start.</p>';
  return '';
}

function renderGroupSearchResults() {
  const g = state.groupDraft;
  const q = normalizeUsername(g.query);
  if (q.length < 3) return groupSearchHint();
  if (g.loading && g.results.length === 0) {
    return '<div class="loading-block"><span class="spinner small dark"></span>Searching @' + escapeHtml(q) + '…</div>';
  }
  if (g.error) return inlineMsg('error', g.error);
  if (g.searched && g.results.length === 0) {
    return '<p class="field-hint">No one found with @' + escapeHtml(q) + ' yet. Usernames have to match from the start.</p>';
  }
  if (!g.results.length) return groupSearchHint();

  const picked = new Set(selectedGroupIds());
  return '<div class="sheet-people">' + g.results.map((p) => {
    const added = picked.has(p.id);
    return '' +
      '<button type="button" class="sheet-person" data-action="group-pick-person" data-id="' + escapeAttr(p.id) + '" aria-pressed="' + (added ? 'true' : 'false') + '">' +
        avatarHtml(profileName(p), p.username || p.id, 's36', '', p.avatar) +
        '<span class="person-main">' +
          '<span class="person-top"><span class="person-name">' + escapeHtml(profileName(p)) + '</span>' +
            (p.verified ? verifiedIcon(14) : '') + '</span>' +
          '<span class="person-handle-row"><span class="person-handle">@' + escapeHtml(p.username) + '</span></span>' +
          (p.nametag ? '<span class="person-tag">' + makerTag(p.nametag) + '</span>' : '') +
        '</span>' +
        '<span class="add-person-btn' + (added ? ' added' : '') + '">' + (added ? ICONS.check : ICONS.plus) + '</span>' +
      '</button>';
  }).join('') + '</div>';
}

let groupSearchTimer = null;

function scheduleGroupSearch() {
  if (groupSearchTimer) window.clearTimeout(groupSearchTimer);
  const g = state.groupDraft;
  const q = normalizeUsername(g.query);
  if (q.length < 3) {
    g.results = [];
    g.searched = false;
    g.loading = false;
    g.error = null;
    g.seq += 1;
    updateGroupSearchDom();
    return;
  }
  groupSearchTimer = window.setTimeout(() => { runGroupSearch(); }, 320);
}

function updateGroupSearchDom() {
  const wrap = document.getElementById('group-search-results');
  if (wrap) wrap.innerHTML = renderGroupSearchResults();
  const spin = document.getElementById('group-search-spinner');
  if (spin) spin.classList.toggle('hidden', !state.groupDraft.loading);
}

async function runGroupSearch() {
  const g = state.groupDraft;
  if (!state.sheet || state.sheet.type !== 'new-group') return;
  const prefix = normalizeUsername(g.query);
  if (prefix.length < 3) { updateGroupSearchDom(); return; }
  if (!state.online) {
    g.loading = false;
    g.error = null;
    g.results = [];
    g.searched = true;
    updateGroupSearchDom();
    return;
  }
  const seq = ++g.seq;
  g.loading = true;
  g.error = null;
  updateGroupSearchDom();
  try {
    const rows = await api('/rest/v1/rpc/search_profiles', {
      method: 'POST',
      body: { p_prefix: prefix, p_exclude: state.profile.id, p_limit: SEARCH_LIMIT },
      fallback: 'Couldn’t search right now.'
    });
    if (seq !== state.groupDraft.seq || !state.sheet || state.sheet.type !== 'new-group') return;
    g.results = (Array.isArray(rows) ? rows : []).map(profileFromRow).filter(Boolean);
    g.searched = true;
  } catch (err) {
    if (seq !== state.groupDraft.seq) return;
    if (err instanceof SessionExpiredError) return;
    g.results = [];
    g.error = err.message || 'Couldn’t search right now.';
    g.searched = true;
  } finally {
    if (seq === state.groupDraft.seq) {
      g.loading = false;
      updateGroupSearchDom();
    }
  }
}

function toggleGroupPick(id) {
  if (!id || !state.sheet || state.sheet.type !== 'new-group') return;
  const g = state.groupDraft;
  const idx = g.selected.findIndex((p) => p.id === id);
  if (idx >= 0) {
    g.selected.splice(idx, 1);
  } else {
    const person = g.results.find((p) => p.id === id);
    if (!person) return;
    if (g.selected.length >= 49) {
      toast('Groups can have at most 50 members.');
      return;
    }
    g.selected.push(person);
  }
  g.error = null;
  renderSheet({ restoreFocus: true });
}

function removeGroupPick(id) {
  const g = state.groupDraft;
  g.selected = g.selected.filter((p) => p.id !== id);
  renderSheet({ restoreFocus: true });
}

async function createGroupFromDraft() {
  const g = state.groupDraft;
  if (g.creating || !state.sheet || state.sheet.type !== 'new-group') return;
  if (!state.online) {
    toast('Turn Online on to start a group.');
    return;
  }
  const title = normalizeGroupName(g.title);
  const problem = groupNameProblem(g.title);
  if (problem) {
    g.error = problem === 'Group names need 2–60 characters.' ? 'Enter a group name (2–60 characters).' : problem;
    renderSheet();
    return;
  }
  const selected = g.selected.slice();
  g.creating = true;
  g.error = null;
  renderSheet();

  try {
    const result = await api('/rest/v1/rpc/create_group', {
      method: 'POST',
      body: { p_title: title, p_member_ids: selected.map((p) => p.id) },
      fallback: 'Couldn’t create that group.'
    });
    const convId = typeof result === 'string' ? result : '';
    if (!convId) throw new ApiError('Couldn’t create that group.');
    g.creating = false;
    if (state.sheet && state.sheet.type === 'new-group') closeSheet();
    await loadConversations();
    if (state.profile && !state.conversations.some((c) => c.id === convId)) {
      state.conversations.unshift({
        id: convId, kind: 'group', title, ownerId: state.profile.id,
        memberCount: selected.length + 1,
        otherId: null, otherUsername: null, otherDisplayName: null,
        lastText: null, lastSenderId: null, lastAt: 0, createdAt: Date.now(),
        otherVerified: false, otherNametag: null
      });
    }
    state.tab = 'chats';
    if (document.getElementById('tab-view')) renderTabContent({ keepScroll: false });
    openChat(convId);
  } catch (err) {
    g.creating = false;
    if (err instanceof SessionExpiredError) return;
    g.error = err.message || 'Couldn’t create that group.';
    renderSheet();
  }
}

/* ---- Group info --------------------------------------------------------- */

function groupInfoSheetBody(convId) {
  const conv = currentConversation(convId) ||
    state.conversations.find((c) => c.id === convId) || null;
  if (!conv || conv.kind !== 'group') {
    return '<p class="sheet-copy">This group is no longer available.</p>';
  }
  const me = state.profile;
  const isOwner = !!me && conv.ownerId === me.id;
  const title = convName(conv);
  const loaded = state.groupMembersLoaded && state.chatMembers.length > 0;

  let membersHtml = '';
  if (state.groupMembersError && !loaded) {
    membersHtml = inlineMsg('error', state.groupMembersError) +
      '<button type="button" class="btn secondary compact" data-action="group-retry-info">Try again</button>';
  } else if (!loaded) {
    membersHtml = '<div class="loading-block"><span class="spinner small dark"></span>Loading members…</div>';
  } else {
    membersHtml = '<div class="sheet-people">' + state.chatMembers.map((m) => {
      const role = m.id === conv.ownerId ? 'Owner' : (me && m.id === me.id ? 'You' : '');
      return '' +
        '<div class="sheet-person static">' +
          avatarHtml(profileName(m), m.username || m.id, 's36', '', m.avatar) +
          '<span class="person-main">' +
            '<span class="person-top"><span class="person-name">' + escapeHtml(profileName(m)) + '</span>' +
              (m.verified ? verifiedIcon(14) : '') + '</span>' +
            '<span class="person-handle-row"><span class="person-handle">@' + escapeHtml(m.username) + '</span></span>' +
            (m.nametag ? '<span class="person-tag">' + makerTag(m.nametag) + '</span>' : '') +
          '</span>' +
          (role ? '<span class="member-role">' + role + '</span>' : '') +
        '</div>';
    }).join('') + '</div>';
  }

  let footer = '';
  if (state.sheet && state.sheet.confirm === 'leave') {
    footer = '' +
      '<div class="sheet-note"><strong>Leave ' + escapeHtml(title) + '?</strong> You’ll stop getting its messages. You can only rejoin if someone adds you back.</div>' +
      '<div class="sheet-actions">' +
        '<button type="button" class="btn danger" data-action="group-leave-confirm">' + ICONS.leave + '<span>Leave group</span></button>' +
        '<button type="button" class="btn secondary" data-action="sheet-confirm-cancel">Cancel</button>' +
      '</div>';
  } else if (state.sheet && state.sheet.confirm === 'delete') {
    footer = '' +
      '<div class="sheet-note"><strong>Delete ' + escapeHtml(title) + '?</strong> This removes the group and its messages for everyone. This can’t be undone.</div>' +
      '<div class="sheet-actions">' +
        '<button type="button" class="btn danger" data-action="group-delete-confirm">' + ICONS.trash + '<span>Delete group</span></button>' +
        '<button type="button" class="btn secondary" data-action="sheet-confirm-cancel">Cancel</button>' +
      '</div>';
  } else {
    footer = '<div class="sheet-actions">' +
      (isOwner
        ? '<button type="button" class="btn primary" data-action="sheet-group-add">' + ICONS.userPlus + '<span>Add members</span></button>'
        : '') +
      '<button type="button" class="btn ' + (isOwner ? 'secondary' : 'danger') + '" data-action="group-leave-ask">' +
        ICONS.leave + '<span>Leave group</span></button>' +
      (isOwner
        ? '<button type="button" class="btn danger" data-action="group-delete-ask">' + ICONS.trash + '<span>Delete group</span></button>'
        : '') +
      '</div>';
  }

  return '' +
    '<div class="sheet-profile">' +
      avatarHtml(title, 'group:' + conv.id, 's64') +
      '<h3 class="sheet-profile-name"><span class="truncate">' + escapeHtml(title) + '</span></h3>' +
      '<p class="sheet-profile-note">' + escapeHtml(convSubtitle(conv)) + '</p>' +
    '</div>' +
    '<div class="sheet-section-label">Members' + (loaded ? ' (' + state.chatMembers.length + ')' : '') + '</div>' +
    membersHtml +
    footer;
}

async function leaveGroup(convId, confirm) {
  const conv = currentConversation(convId) || state.conversations.find((c) => c.id === convId);
  if (!conv || conv.kind !== 'group') return;
  if (!confirm) {
    if (!state.sheet) openGroupInfoSheet(convId);
    if (state.sheet) { state.sheet.confirm = 'leave'; renderSheet(); }
    return;
  }
  try {
    await api('/rest/v1/rpc/leave_conversation', {
      method: 'POST',
      body: { p_conv: convId },
      fallback: 'Couldn’t leave the group.'
    });
    finishGroupExit(convId, 'left', convName(conv));
  } catch (err) {
    if (err instanceof SessionExpiredError) return;
    toast(err.message || 'Couldn’t leave the group.');
  }
}

async function deleteGroup(convId, confirm) {
  const conv = currentConversation(convId) || state.conversations.find((c) => c.id === convId);
  if (!conv || conv.kind !== 'group') return;
  if (!state.profile || conv.ownerId !== state.profile.id) {
    toast('Only the group owner can delete this group.');
    return;
  }
  if (!confirm) {
    if (!state.sheet) openGroupInfoSheet(convId);
    if (state.sheet) { state.sheet.confirm = 'delete'; renderSheet(); }
    return;
  }
  try {
    await api('/rest/v1/rpc/delete_group', {
      method: 'POST',
      body: { p_conv: convId },
      fallback: 'Couldn’t delete the group.'
    });
    finishGroupExit(convId, 'deleted', convName(conv));
  } catch (err) {
    if (err instanceof SessionExpiredError) return;
    toast(err.message || 'Couldn’t delete the group.');
  }
}

/** Clean up after leaving or deleting the group currently open in chat. */
function finishGroupExit(convId, verb, title) {
  const wasActive = state.activeChatId === convId;
  state.chatMessages = [];
  state.conversations = state.conversations.filter((c) => c.id !== convId);

  // Drop the sheet without touching the history entry; it belongs to the chat.
  state.sheet = null;
  state.sheetHistoryPushed = false;
  renderSheet();

  if (wasActive) {
    doCloseChat(); // also clears the chat overlay and re-renders the Chats tab
    const hs = window.history.state;
    if (hs && hs.lantern === 'chat') {
      try { window.history.back(); } catch (_) { /* ignore */ }
    }
  } else if (state.profile) {
    renderTabContent({ keepScroll: true });
  }

  toast(verb === 'deleted' ? 'Deleted “' + title + '”.' : 'You left “' + title + '”.');
  if (state.online && state.profile) loadConversations();
}

/* ---- Add group members -------------------------------------------------- */

function groupMemberIds() {
  return new Set(state.chatMembers.map((m) => m.id));
}

function groupAddSheetBody() {
  const a = state.addMember;
  return '' +
    '<p class="sheet-copy">Search for someone by username and add them to <strong>' +
      escapeHtml(convName(currentConversation()) || 'this group') + '</strong>. Groups can hold up to 50 members.</p>' +
    '<div class="sheet-search">' +
      '<div class="search-box">' +
        ICONS.search +
        '<input id="add-member-search-input" class="input" type="text" placeholder="Search @username" ' +
          'autocapitalize="none" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" ' +
          'maxlength="21" value="' + escapeAttr(a.query) + '">' +
        '<span class="search-spinner spinner small' + (a.loading ? '' : ' hidden') + '" id="add-member-spinner"></span>' +
      '</div>' +
      '<div id="add-member-results">' + renderAddMemberResults() + '</div>' +
    '</div>';
}

function renderAddMemberResults() {
  const a = state.addMember;
  const q = normalizeUsername(a.query);
  if (q.length < 3) {
    return '<p class="field-hint">Type at least 3 characters. Usernames match from the start.</p>';
  }
  if (a.loading && a.results.length === 0) {
    return '<div class="loading-block"><span class="spinner small dark"></span>Searching @' + escapeHtml(q) + '…</div>';
  }
  if (a.error) return inlineMsg('error', a.error);
  if (!a.searched) return '<p class="field-hint">Type at least 3 characters. Usernames match from the start.</p>';
  if (a.results.length === 0) {
    return '<p class="field-hint">No one found with @' + escapeHtml(q) + ' yet. Usernames have to match from the start.</p>';
  }

  const members = groupMemberIds();
  const rows = a.results.map((p) => {
    const already = members.has(p.id);
    const busy = a.addingId === p.id;
    const right = already
      ? '<span class="add-person-btn added" aria-label="Already in group">' + ICONS.check + '</span>'
      : '<button type="button" class="add-person-btn" data-action="group-add-person" data-id="' + escapeAttr(p.id) + '" ' +
          'aria-label="Add ' + escapeAttr(profileName(p)) + '"' + (a.addingId ? ' disabled' : '') + '>' +
          (busy ? '<span class="spinner small dark"></span>' : ICONS.plus) + '</button>';
    return '' +
      '<div class="sheet-person static">' +
        avatarHtml(profileName(p), p.username || p.id, 's36', '', p.avatar) +
        '<span class="person-main">' +
          '<span class="person-top"><span class="person-name">' + escapeHtml(profileName(p)) + '</span>' +
            (p.verified ? verifiedIcon(14) : '') + '</span>' +
          '<span class="person-handle-row"><span class="person-handle">@' + escapeHtml(p.username) + '</span></span>' +
          (p.nametag ? '<span class="person-tag">' + makerTag(p.nametag) + '</span>' : '') +
        '</span>' +
        right +
      '</div>';
  }).join('');

  const allMembers = a.results.every((p) => members.has(p.id));
  return '<div class="sheet-people">' + rows + '</div>' +
    (allMembers
      ? '<p class="field-hint">Everyone found is already in this group. Search another username to add more people.</p>'
      : '');
}

function updateAddMemberSheet() {
  const wrap = document.getElementById('add-member-results');
  if (wrap && state.sheet && state.sheet.type === 'group-add') {
    wrap.innerHTML = renderAddMemberResults();
  }
  const spin = document.getElementById('add-member-spinner');
  if (spin) spin.classList.toggle('hidden', !state.addMember.loading);
}

let addMemberTimer = null;

function scheduleAddMemberSearch() {
  if (addMemberTimer) window.clearTimeout(addMemberTimer);
  const a = state.addMember;
  const q = normalizeUsername(a.query);
  if (q.length < 3) {
    a.results = [];
    a.searched = false;
    a.loading = false;
    a.error = null;
    a.seq += 1;
    updateAddMemberSheet();
    return;
  }
  addMemberTimer = window.setTimeout(() => { runAddMemberSearch(); }, 320);
}

async function runAddMemberSearch() {
  const a = state.addMember;
  if (!state.sheet || state.sheet.type !== 'group-add' || !state.online) {
    if (state.sheet && state.sheet.type === 'group-add') updateAddMemberSheet();
    return;
  }
  const prefix = normalizeUsername(a.query);
  if (prefix.length < 3) { updateAddMemberSheet(); return; }
  const seq = ++a.seq;
  a.loading = true;
  a.error = null;
  updateAddMemberSheet();
  try {
    const rows = await api('/rest/v1/rpc/search_profiles', {
      method: 'POST',
      body: { p_prefix: prefix, p_exclude: state.profile.id, p_limit: SEARCH_LIMIT },
      fallback: 'Couldn’t search right now.'
    });
    if (seq !== state.addMember.seq || !state.sheet || state.sheet.type !== 'group-add') return;
    a.results = (Array.isArray(rows) ? rows : []).map(profileFromRow).filter(Boolean);
    a.searched = true;
  } catch (err) {
    if (seq !== state.addMember.seq) return;
    if (err instanceof SessionExpiredError) return;
    a.results = [];
    a.error = err.message || 'Couldn’t search right now.';
    a.searched = true;
  } finally {
    if (seq === state.addMember.seq) {
      a.loading = false;
      updateAddMemberSheet();
    }
  }
}

async function addGroupMember(targetId) {
  const a = state.addMember;
  const convId = state.activeChatId;
  if (!convId || !targetId || a.addingId) return;
  if (!state.online) {
    toast('Turn Online on to add group members.');
    return;
  }
  const person = a.results.find((p) => p.id === targetId);
  a.addingId = targetId;
  updateAddMemberSheet();
  try {
    await api('/rest/v1/rpc/add_group_member', {
      method: 'POST',
      body: { p_conv: convId, p_target: targetId },
      fallback: 'Couldn’t add that person.'
    });
    a.addingId = null;
    state.groupMembersLoaded = false;
    await loadGroupDetails(convId);
    updateAddMemberSheet();
    const conv = currentConversation(convId);
    if (conv && conv.memberCount) conv.memberCount = state.chatMembers.length || conv.memberCount;
    toast((person ? profileName(person) : 'They') + ' was added to the group.');
  } catch (err) {
    a.addingId = null;
    updateAddMemberSheet();
    if (err instanceof SessionExpiredError) return;
    toast(err.message || 'Couldn’t add that person.');
  }
}

/* ---- Small shared markup ------------------------------------------------ */

function inlineMsg(kind, text) {
  const icon = kind === 'error' ? ICONS.alert : (kind === 'success' ? ICONS.check : ICONS.info);
  return '<div class="inline-msg ' + kind + '" role="' + (kind === 'error' ? 'alert' : 'status') + '">' +
    icon + '<span>' + escapeHtml(text) + '</span></div>';
}

function signOutSheetBody() {
  const handle = state.profile ? '@' + state.profile.username : 'your account';
  return '' +
    '<p class="sheet-copy">Sign out of <strong>' + escapeHtml(handle) + '</strong> on this iPhone? Online will pause. ' +
      'Your chats stay safe — sign back in with your email and password.</p>' +
    '<div class="sheet-actions">' +
      '<button type="button" class="btn danger" data-action="signout-confirm">' + ICONS.logout + '<span>Sign out</span></button>' +
      '<button type="button" class="btn secondary" data-action="sheet-close">Stay signed in</button>' +
    '</div>';
}

/* ---- Password sheet ------------------------------------------------------ */

function openPasswordSheet() {
  if (!state.profile) return;
  if (!state.online) {
    toast('Turn Online on to change your password.');
    return;
  }
  state.pw = { value: '', confirm: '', saving: false, error: null };
  openSheet({ type: 'password' });
  focusSoon('password-new');
}

function passwordSheetBody() {
  const pw = state.pw;
  const has = !!(state.profile && state.profile.passwordSet);
  const canSave = !pw.saving && !passwordProblem(pw.value) && pw.value === pw.confirm;
  const errHtml = pw.error
    ? inlineMsg('error', pw.error)
    : ((pw.confirm && pw.value !== pw.confirm) ? inlineMsg('error', 'Passwords don’t match yet.') : '');
  return '' +
    '<p class="sheet-copy">' + (has
      ? 'Choose a new password for <strong>@' + escapeHtml(state.profile.username) + '</strong>. You’ll use it with your email the next time you sign in.'
      : 'Set a password for <strong>@' + escapeHtml(state.profile.username) + '</strong> so you can sign in with just your email and password — no email code needed.') + '</p>' +
    '<form class="sheet-form" id="password-form" novalidate>' +
      '<div class="field">' +
        '<label for="password-new">' + (has ? 'New password' : 'Password') + '</label>' +
        '<input id="password-new" class="input" type="password" autocomplete="new-password" maxlength="' + PASSWORD_MAX + '" ' +
          'placeholder="At least ' + PASSWORD_MIN + ' characters" value="' + escapeAttr(pw.value) + '"' + (pw.saving ? ' disabled' : '') + '>' +
      '</div>' +
      '<div class="field">' +
        '<label for="password-confirm">Confirm password</label>' +
        '<input id="password-confirm" class="input" type="password" autocomplete="new-password" maxlength="' + PASSWORD_MAX + '" ' +
          'placeholder="Type it again" value="' + escapeAttr(pw.confirm) + '"' + (pw.saving ? ' disabled' : '') + '>' +
      '</div>' +
      '<div id="password-error">' + errHtml + '</div>' +
      '<div class="sheet-actions">' +
        '<button type="submit" class="btn primary" id="password-save-btn"' + (canSave ? '' : ' disabled') + '>' +
          (pw.saving ? 'Saving…' : 'Save password') + '</button>' +
        '<button type="button" class="btn secondary" data-action="sheet-close"' + (pw.saving ? ' disabled' : '') + '>Cancel</button>' +
      '</div>' +
      '<p class="field-hint">8–72 characters. Your password is checked by the server and never stored on this device.</p>' +
    '</form>';
}

function updatePasswordSheetControls() {
  const pw = state.pw;
  if (!pw) return;
  const btn = document.getElementById('password-save-btn');
  if (btn) btn.disabled = pw.saving || !!passwordProblem(pw.value) || pw.value !== pw.confirm;
  const err = document.getElementById('password-error');
  if (err) {
    let html = '';
    if (pw.error) html = inlineMsg('error', pw.error);
    else if (pw.confirm && pw.value !== pw.confirm) html = inlineMsg('error', 'Passwords don’t match yet.');
    err.innerHTML = html;
  }
}

async function savePasswordFromSheet() {
  const pw = state.pw;
  const sheet = state.sheet;
  if (!pw || pw.saving || !sheet || sheet.type !== 'password' || !state.profile) return;
  if (!state.online) {
    pw.error = 'Turn Online on to change your password.';
    updatePasswordSheetControls();
    return;
  }
  const problem = passwordProblem(pw.value);
  if (problem) {
    pw.error = problem;
    updatePasswordSheetControls();
    return;
  }
  if (pw.value !== pw.confirm) {
    pw.error = 'Passwords don’t match. Type them again.';
    updatePasswordSheetControls();
    return;
  }
  pw.saving = true;
  pw.error = null;
  renderSheet();
  try {
    await updateAuthUser({ password: pw.value });
    try {
      await api('/rest/v1/profiles?id=eq.' + encodeURIComponent(state.profile.id), {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { password_set: true },
        fallback: 'Couldn’t finish saving your password.'
      });
    } catch (err) {
      if (err instanceof SessionExpiredError) throw err;
    }
    state.profile.passwordSet = true;
    pw.saving = false;
    pw.value = '';
    pw.confirm = '';
    if (state.sheet && state.sheet.type === 'password') closeSheet();
    if (state.tab === 'settings') renderTabContent({ keepScroll: true });
    toast('Password saved. Use it next time you sign in.');
  } catch (err) {
    pw.saving = false;
    if (err instanceof SessionExpiredError) return;
    pw.error = err.message || 'Couldn’t save your password.';
    if (state.sheet && state.sheet.type === 'password') renderSheet();
  }
}

/* ---- Message menu + edit sheet ------------------------------------------ */

function canManageMessage(msg) {
  return !!(msg && !msg.deleted && state.profile && msg.senderId === state.profile.id);
}

function openMessageMenuSheet(msgId) {
  const msg = state.chatMessages.find((m) => m.id === msgId);
  if (!msg || msg.deleted) return;
  if (!canManageMessage(msg)) {
    toast('You can only edit or delete your own messages.');
    return;
  }
  if (!state.online) {
    toast('Turn Online on to edit or delete messages.');
    return;
  }
  if (!state.sheet) openSheet({ type: 'message-menu', msgId });
}

function messageQuoteMarkup(text) {
  const clean = String(text || '');
  const shown = clean.length > 180 ? clean.slice(0, 180).trimEnd() + '…' : clean;
  return '<div class="sheet-quote">' + escapeHtml(shown) + '</div>';
}

function messageMenuSheetBody(sheet) {
  const msg = state.chatMessages.find((m) => m.id === sheet.msgId);
  if (!msg || msg.deleted) return '<p class="sheet-copy">This message is no longer available.</p>';
  if (sheet.confirm === 'delete') {
    return messageQuoteMarkup(msg.text) +
      '<div class="sheet-note"><strong>Delete this message?</strong> Everyone in this chat will see “This message was deleted” instead.</div>' +
      (sheet.error ? inlineMsg('error', sheet.error) : '') +
      '<div class="sheet-actions">' +
        '<button type="button" class="btn danger" data-action="message-delete-confirm"' + (sheet.deleting ? ' disabled' : '') + '>' +
          ICONS.trash + '<span>' + (sheet.deleting ? 'Deleting…' : 'Delete message') + '</span></button>' +
        '<button type="button" class="btn secondary" data-action="sheet-confirm-cancel"' + (sheet.deleting ? ' disabled' : '') + '>Cancel</button>' +
      '</div>';
  }
  return messageQuoteMarkup(msg.text) +
    (sheet.error ? inlineMsg('error', sheet.error) : '') +
    '<div class="sheet-actions">' +
      '<button type="button" class="btn secondary" data-action="message-edit-open">' + ICONS.edit + '<span>Edit message</span></button>' +
      '<button type="button" class="btn danger" data-action="message-delete-ask">' + ICONS.trash + '<span>Delete message</span></button>' +
    '</div>';
}

function openMessageEditSheet(msgId) {
  const msg = state.chatMessages.find((m) => m.id === msgId);
  if (!msg || !canManageMessage(msg)) return;
  if (!state.sheet || state.sheet.type !== 'message-menu') {
    openSheet({ type: 'message-edit', msgId });
  } else {
    state.sheet = Object.assign({ confirm: null }, { type: 'message-edit', msgId });
    renderSheet();
  }
  state.msgEdit = { value: msg.text, saving: false, error: null };
  renderSheet();
  focusSoon('message-edit-input');
}

function messageEditDraft() {
  return emojiSafeText(state.msgEdit ? state.msgEdit.value : '');
}

function messageEditDirty(sheet) {
  const msg = state.chatMessages.find((m) => m.id === (sheet && sheet.msgId));
  if (!msg || msg.deleted) return false;
  return messageEditDraft() !== msg.text;
}

function messageEditSheetBody(sheet) {
  const msg = state.chatMessages.find((m) => m.id === sheet.msgId);
  if (!msg || msg.deleted) return '<p class="sheet-copy">This message is no longer available.</p>';
  const e = state.msgEdit || { value: msg.text, saving: false, error: null };
  const text = emojiSafeText(e.value);
  const canSave = !e.saving && !!text && text !== msg.text && state.online;
  const over = String(e.value || '').length > MESSAGE_MAX;
  return '' +
    '<form class="sheet-form" id="message-edit-form" novalidate>' +
      '<div class="field">' +
        '<label for="message-edit-input">Message</label>' +
        '<textarea id="message-edit-input" class="input sheet-textarea" rows="3" maxlength="' + MESSAGE_MAX + '" ' +
          'enterkeyhint="done"' + (e.saving ? ' disabled' : '') + '>' + escapeHtml(e.value) + '</textarea>' +
      '</div>' +
      (e.error ? inlineMsg('error', e.error) : '') +
      '<div class="sheet-actions">' +
        '<button type="submit" class="btn primary" id="message-edit-save"' + (canSave ? '' : ' disabled') + '>' +
          (e.saving ? 'Saving…' : 'Save changes') + '</button>' +
        '<button type="button" class="btn secondary" data-action="sheet-close"' + (e.saving ? ' disabled' : '') + '>Cancel</button>' +
      '</div>' +
      '<p class="field-hint">Edited messages show “Edited” next to the time.</p>' +
    '</form>';
}

function updateMessageEditControls() {
  const sheet = state.sheet;
  if (!sheet || sheet.type !== 'message-edit' || !state.msgEdit) return;
  const msg = state.chatMessages.find((m) => m.id === sheet.msgId);
  const btn = document.getElementById('message-edit-save');
  const e = state.msgEdit;
  const text = emojiSafeText(e.value);
  const canSave = !e.saving && !!msg && !msg.deleted && !!text && text !== msg.text && state.online;
  if (btn) btn.disabled = !canSave;
  const ta = document.getElementById('message-edit-input');
  if (ta && ta.value !== e.value) ta.value = e.value;
}

function replaceMessageLocal(updated) {
  if (!updated || !updated.id) return;
  const idx = state.chatMessages.findIndex((m) => m.id === updated.id);
  if (idx >= 0) state.chatMessages[idx] = updated;
  const conv = currentConversation();
  if (conv) {
    const newest = state.chatMessages.length ? state.chatMessages[state.chatMessages.length - 1] : null;
    if (newest && newest.id === updated.id) {
      if (updated.deleted) {
        conv.lastText = ""; // the list reload below finds the previous visible message
      } else {
        conv.lastText = updated.text;
      }
    }
  }
  renderChatBody({ skipAutoScroll: true });
  if (state.online) loadConversations();
}

async function saveMessageEdit() {
  const sheet = state.sheet;
  const e = state.msgEdit;
  if (!sheet || sheet.type !== 'message-edit' || !e || e.saving) return;
  const msg = state.chatMessages.find((m) => m.id === sheet.msgId);
  if (!msg || msg.deleted) return;
  if (!canManageMessage(msg)) {
    toast('You can only edit your own messages.');
    return;
  }
  if (!state.online) {
    e.error = 'Turn Online on to edit messages.';
    renderSheet();
    return;
  }
  const text = emojiSafeText(e.value);
  if (!text) {
    e.error = 'Type a message first.';
    renderSheet();
    return;
  }
  if (text === msg.text) {
    closeSheet();
    return;
  }
  e.saving = true;
  e.error = null;
  renderSheet();
  try {
    const rows = await api('/rest/v1/messages?id=eq.' + encodeURIComponent(msg.id) + '&select=*', {
      method: 'PATCH',
      prefer: 'return=representation',
      body: { body: text },
      fallback: 'Couldn’t edit that message.'
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row || !row.id) {
      throw new ApiError('You can only edit your own messages.', 403);
    }
    const updated = messageFromRow(row);
    e.saving = false;
    replaceMessageLocal(updated);
    if (state.sheet && state.sheet.type === 'message-edit') closeSheet();
    toast('Message updated.');
  } catch (err) {
    e.saving = false;
    if (err instanceof SessionExpiredError) return;
    e.error = err.message || 'Couldn’t edit that message.';
    if (state.sheet && state.sheet.type === 'message-edit') renderSheet();
    else toast(e.error);
  }
}

function askDeleteMessage() {
  if (!state.sheet || state.sheet.type !== 'message-menu') return;
  state.sheet.confirm = 'delete';
  state.sheet.error = null;
  state.sheet.deleting = false;
  renderSheet();
}

async function deleteMessage(msgId, confirm) {
  const msg = state.chatMessages.find((m) => m.id === msgId);
  if (!msg || msg.deleted) return;
  if (!canManageMessage(msg)) {
    toast('You can only delete your own messages.');
    return;
  }
  if (!state.online) {
    toast('Turn Online on to delete messages.');
    return;
  }
  if (!confirm) {
    if (state.sheet && state.sheet.type === 'message-menu') {
      state.sheet.confirm = 'delete';
      state.sheet.error = null;
      renderSheet();
    }
    return;
  }
  const sheet = state.sheet;
  if (sheet && sheet.type === 'message-menu') {
    if (sheet.deleting) return;
    sheet.deleting = true;
    sheet.error = null;
    renderSheet();
  }
  try {
    const rows = await api('/rest/v1/messages?id=eq.' + encodeURIComponent(msg.id) + '&select=*', {
      method: 'PATCH',
      prefer: 'return=representation',
      body: { deleted_at: new Date().toISOString() },
      fallback: 'Couldn’t delete that message.'
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row || !row.id) {
      throw new ApiError('You can only delete your own messages.', 403);
    }
    const updated = messageFromRow(row);
    replaceMessageLocal(updated);
    if (state.sheet && state.sheet.type === 'message-menu') closeSheet();
    toast('Message deleted.');
  } catch (err) {
    if (sheet) {
      sheet.deleting = false;
      sheet.error = err.message || 'Couldn’t delete that message.';
    }
    if (err instanceof SessionExpiredError) return;
    if (state.sheet && state.sheet.type === 'message-menu') renderSheet();
    else toast(err.message || 'Couldn’t delete that message.');
  }
}
