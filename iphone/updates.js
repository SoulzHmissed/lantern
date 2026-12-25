/* ==========================================================================
   Lantern for iPhone — updates.js
   Official app-update announcements and a direct line to @lantern_official
   for feedback. Pull-only (one query on open / refresh / mutation) so it
   stays well inside Supabase's free tier; never a realtime listener.
   ========================================================================== */

'use strict';

function freshUpdatesState() {
  return {
    items: [],
    loading: false,
    loaded: false,
    error: null,
    startingFeedback: false,
    feedbackError: null,
    seq: 0
  };
}

function freshUpdateCompose() {
  return { id: null, title: '', body: '', important: false, saving: false, error: null };
}

/** Replace the current bottom sheet without touching browser history. */
function swapSheet(sheet) {
  if (!sheet) return;
  state.sheet = Object.assign({ confirm: null }, sheet);
  renderSheet();
}

function currentUpdate(id) {
  return state.updates.items.find((a) => a.id === id) || null;
}

/* ---- Open / refresh the Updates sheet ---------------------------------- */

function openUpdatesSheet() {
  if (!state.profile) return;
  if (state.sheet && state.sheet.type === 'updates') return;
  state.updates.feedbackError = null;
  openSheet({ type: 'updates' });
  if (state.online) refreshUpdates();
}

async function refreshUpdates() {
  const u = state.updates;
  if (!state.profile || !state.session || u.loading) return;
  if (!state.online) {
    u.loaded = false;
    u.error = null;
    if (state.sheet && state.sheet.type === 'updates') renderSheet({ restoreFocus: true });
    return;
  }
  const seq = ++u.seq;
  u.loading = true;
  u.error = null;
  if (state.sheet && state.sheet.type === 'updates') renderSheet({ restoreFocus: true });
  try {
    const rows = await api(
      '/rest/v1/announcements?select=*&order=created_at.desc&limit=' + ANNOUNCEMENTS_LIMIT,
      { fallback: 'Couldn’t load updates.' }
    );
    if (seq !== u.seq) return;
    u.items = (Array.isArray(rows) ? rows : [])
      .map(announcementFromRow)
      .filter((a) => a && !a.deleted)
      .sort((a, b) => b.createdAt - a.createdAt);
    u.loaded = true;
    u.error = null;
  } catch (err) {
    if (seq !== u.seq) return;
    if (err instanceof SessionExpiredError) return;
    u.loaded = true;
    u.error = err.message || 'Couldn’t load updates.';
  } finally {
    if (seq === u.seq) {
      u.loading = false;
      if (state.sheet && state.sheet.type === 'updates') renderSheet({ restoreFocus: true });
    }
  }
}

/* ---- Updates & feedback sheet ------------------------------------------ */

function updatesFeedMarkup() {
  const u = state.updates;
  const official = isOfficialAccount(state.profile);

  if (!state.online && !u.loaded) {
    return '<div class="card"><div class="empty-state updates-empty">' +
      '<div class="empty-icon">' + ICONS.cloud + '</div>' +
      '<h2 class="empty-title">Updates are paused</h2>' +
      '<p class="empty-copy">Turn Online on to load official news from Lantern.</p>' +
      '</div></div>';
  }

  let html = '';
  if (u.error && u.items.length === 0) {
    html += '<div class="card"><div class="updates-error">' +
      inlineMsg('error', u.error) +
      '<button type="button" class="btn secondary compact" data-action="updates-refresh"' + (u.loading ? ' disabled' : '') + '>' +
        ICONS.refresh + '<span>Try again</span></button>' +
      '</div></div>';
    if (u.loading) html = '<div class="loading-block"><span class="spinner small dark"></span>Loading updates…</div>' + html;
    return html;
  }

  if (u.loading && u.items.length === 0) {
    return '<div class="loading-block"><span class="spinner small dark"></span>Loading updates…</div>';
  }

  if (u.loaded && u.items.length === 0) {
    return '<div class="card"><div class="empty-state updates-empty">' +
      '<div class="empty-icon">' + ICONS.campaign + '</div>' +
      '<h2 class="empty-title">No updates yet</h2>' +
      '<p class="empty-copy">' + (official
        ? 'Tap “New update” to publish your first announcement.'
        : 'Official app-update news from Lantern will appear here.') + '</p>' +
      '</div></div>';
  }

  if (u.error) {
    html += '<div class="updates-stale-error">' +
      inlineMsg('error', u.error) +
      '<button type="button" class="btn secondary compact" data-action="updates-refresh"' + (u.loading ? ' disabled' : '') + '>' +
        ICONS.refresh + '<span>Try again</span></button>' +
      '</div>';
  }

  if (u.items.length) html += u.items.map(updateCardMarkup).join('');
  return html;
}

function updatesSheetBody() {
  const u = state.updates;
  const official = isOfficialAccount(state.profile);
  const busy = u.startingFeedback;
  const offline = !state.online;

  return '' +
    '<div class="updates-official">' +
      '<div class="updates-official-head">' +
        avatarHtml('Lantern', OFFICIAL_FEEDBACK_ID, 's46') +
        '<div class="updates-official-info">' +
          '<div class="updates-official-handle"><span>@' + escapeHtml(OFFICIAL_FEEDBACK_USERNAME) + '</span>' + verifiedIcon(16) + '</div>' +
          '<div class="updates-official-tag">' + makerTag('Maker of Lantern') + '</div>' +
        '</div>' +
      '</div>' +
      '<p class="updates-official-copy">The official Lantern account. Send feedback, report a problem or ask for help — your message goes straight to the maker.</p>' +
      (offline
        ? '<div class="updates-paused" role="status"><span class="grow">Online is paused. Turn it on to load official updates and send feedback.</span>' +
            '<button type="button" data-action="online-on">Turn on</button></div>'
        : '') +
      (u.feedbackError ? inlineMsg('error', u.feedbackError) : '') +
      '<button type="button" class="btn primary updates-feedback-btn" data-action="updates-feedback"' + (busy || offline ? ' disabled' : '') + '>' +
        (busy
          ? '<span class="btn-spinner"></span><span>Opening chat…</span>'
          : ICONS.message + '<span>Send feedback</span>') +
      '</button>' +
    '</div>' +
    '<div class="updates-feed-head">' +
      '<div class="section-label">Latest updates</div>' +
      '<div class="updates-feed-actions">' +
        '<button type="button" class="updates-refresh-btn" data-action="updates-refresh" aria-label="Refresh updates"' + (u.loading || offline ? ' disabled' : '') + '>' +
          (u.loading ? '<span class="spinner small dark"></span>' : ICONS.refresh) +
        '</button>' +
        (official
          ? '<button type="button" class="section-action" data-action="update-new">' + ICONS.plus + '<span>New update</span></button>'
          : '') +
      '</div>' +
    '</div>' +
    '<div class="updates-feed" id="updates-feed">' + updatesFeedMarkup() + '</div>';
}

function updateCardMarkup(a) {
  const official = OFFICIAL_USERNAMES.has(String(a.authorUsername || '').toLowerCase());
  const mine = !!(state.profile && a.authorId === state.profile.id);
  const authorName = a.authorName || a.authorUsername || 'Lantern';
  const handle = a.authorUsername ? '@' + a.authorUsername : '@lantern';
  const time = a.createdAt ? formatRelativeTime(a.createdAt) : '';
  const meta = handle + (time ? ' · ' + time : '') + (a.editedAt ? ' · Edited' : '');

  return '' +
    '<article class="update-card' + (a.important ? ' important' : '') + '">' +
      '<div class="update-card-head">' +
        avatarHtml(authorName, a.authorId, 's36') +
        '<div class="update-card-by">' +
          '<div class="update-card-name"><span class="truncate">' + escapeHtml(authorName) + '</span>' +
            (official ? verifiedIcon(15) : '') + '</div>' +
          '<div class="update-card-meta">' + escapeHtml(meta) + '</div>' +
        '</div>' +
        (a.important ? '<span class="update-badge">Important</span>' : '') +
      '</div>' +
      (official ? '<div class="update-card-tag">' + makerTag('Maker of Lantern') + '</div>' : '') +
      '<h3 class="update-card-title">' + escapeHtml(a.title) + '</h3>' +
      '<p class="update-card-body">' + escapeHtml(a.body) + '</p>' +
      '<div class="update-card-foot">' +
        '<span class="update-card-posted">' + ICONS.campaign +
          '<span>' + (mine ? 'Posted by you' : escapeHtml(handle)) + '</span></span>' +
        (mine
          ? '<span class="update-card-actions">' +
              '<button type="button" class="update-link" data-action="update-edit" data-id="' + escapeAttr(a.id) + '">Edit</button>' +
              '<button type="button" class="update-link danger" data-action="update-delete-ask" data-id="' + escapeAttr(a.id) + '">Delete</button>' +
            '</span>'
          : '') +
      '</div>' +
    '</article>';
}

/* ---- Send feedback ------------------------------------------------------ */

async function startFeedbackDm() {
  const u = state.updates;
  if (u.startingFeedback) return;
  if (!state.online) {
    u.feedbackError = 'Turn Online on to send feedback.';
    if (state.sheet && state.sheet.type === 'updates') renderSheet({ restoreFocus: true });
    return;
  }
  u.startingFeedback = true;
  u.feedbackError = null;
  if (state.sheet && state.sheet.type === 'updates') renderSheet({ restoreFocus: true });
  try {
    await startDmWith(OFFICIAL_FEEDBACK_ID);
  } finally {
    u.startingFeedback = false;
    if (state.sheet && (state.sheet.type === 'updates' || state.sheet.type === 'update-compose' || state.sheet.type === 'update-delete')) {
      renderSheet({ restoreFocus: true });
    }
  }
}

/* ---- Composer (official accounts only) --------------------------------- */

function openUpdateCompose(existing) {
  if (!isOfficialAccount(state.profile)) {
    toast('Only Lantern’s official accounts can publish updates.');
    return;
  }
  if (!state.online) {
    toast(existing ? 'Turn Online on to edit updates.' : 'Turn Online on to publish an update.');
    return;
  }
  state.updateCompose = existing
    ? {
        id: existing.id,
        title: existing.title || '',
        body: existing.body || '',
        important: existing.important === true,
        saving: false,
        error: null
      }
    : freshUpdateCompose();
  swapSheet({ type: 'update-compose' });
  focusSoon('update-title-input');
}

function backToUpdatesSheet() {
  if (state.updateCompose && state.updateCompose.saving) return;
  state.updateCompose = freshUpdateCompose();
  swapSheet({ type: 'updates' });
  if (state.online && !state.updates.loaded && !state.updates.loading) refreshUpdates();
}

function updateComposeSheetBody() {
  const e = state.updateCompose || freshUpdateCompose();
  const editing = !!e.id;
  const canSave = !e.saving && state.online &&
    !updateProblem(cleanUpdateTitle(e.title), cleanUpdateBody(e.body));
  const length = String(e.body || '').length;

  return '' +
    '<div class="sheet-note">' + (editing
      ? 'Changes show “Edited” in the feed. Only you can edit or delete your own update.'
      : 'Everyone signed in to Lantern sees official updates. Your check mark and “Maker of Lantern” tag are added by the server.') + '</div>' +
    '<form class="sheet-form" id="update-compose-form" novalidate>' +
      '<div class="field">' +
        '<label for="update-title-input">Title</label>' +
        '<input id="update-title-input" class="input" type="text" maxlength="' + UPDATE_TITLE_MAX + '" ' +
          'placeholder="e.g. Version 1.1 is here" autocomplete="off" enterkeyhint="next" ' +
          'value="' + escapeAttr(e.title) + '"' + (e.saving ? ' disabled' : '') + '>' +
      '</div>' +
      '<div class="field">' +
        '<label for="update-body-input">Details</label>' +
        '<textarea id="update-body-input" class="input sheet-textarea" rows="5" maxlength="' + UPDATE_BODY_MAX + '" ' +
          'placeholder="What’s new, fixed or coming next…"' + (e.saving ? ' disabled' : '') + '>' + escapeHtml(e.body) + '</textarea>' +
        '<p class="field-hint update-counter" id="update-body-count">' + length + '/' + UPDATE_BODY_MAX + '</p>' +
      '</div>' +
      '<button type="button" class="update-important-toggle" data-action="update-important-toggle" role="switch" ' +
        'aria-checked="' + (e.important ? 'true' : 'false') + '"' + (e.saving ? ' disabled' : '') + '>' +
        '<span class="update-important-text">' +
          '<span class="update-important-title">Mark as important</span>' +
          '<span class="update-important-sub">Adds an IMPORTANT badge so people notice big changes.</span>' +
        '</span>' +
        '<span class="switch" aria-hidden="true"></span>' +
      '</button>' +
      (e.error ? inlineMsg('error', e.error) : '') +
      '<div class="sheet-actions">' +
        '<button type="submit" class="btn primary" id="update-save-btn"' + (canSave ? '' : ' disabled') + '>' +
          (e.saving ? (editing ? 'Saving…' : 'Publishing…') : (editing ? 'Save changes' : 'Publish update')) + '</button>' +
        '<button type="button" class="btn secondary" data-action="update-compose-back"' + (e.saving ? ' disabled' : '') + '>Cancel</button>' +
      '</div>' +
      '<p class="field-hint">Titles 1–' + UPDATE_TITLE_MAX + ' characters · details 1–' + UPDATE_BODY_MAX + ' characters.</p>' +
    '</form>';
}

function updateUpdateComposeControls() {
  const e = state.updateCompose;
  if (!e) return;
  const btn = document.getElementById('update-save-btn');
  if (btn) {
    btn.disabled = e.saving || !state.online ||
      !!updateProblem(cleanUpdateTitle(e.title), cleanUpdateBody(e.body));
  }
  const count = document.getElementById('update-body-count');
  if (count) count.textContent = String(e.body || '').length + '/' + UPDATE_BODY_MAX;
}

function toggleUpdateImportant() {
  const e = state.updateCompose;
  if (!e || e.saving) return;
  e.important = !e.important;
  e.error = null;
  renderSheet({ restoreFocus: true });
}

async function saveUpdateCompose() {
  const e = state.updateCompose;
  if (!e || e.saving) return;
  if (!isOfficialAccount(state.profile)) {
    e.error = 'Only Lantern’s official accounts can publish updates.';
    renderSheet();
    return;
  }
  if (!state.online) {
    e.error = 'Turn Online on to publish updates.';
    renderSheet();
    return;
  }
  const title = cleanUpdateTitle(e.title);
  const body = cleanUpdateBody(e.body);
  const problem = updateProblem(title, body);
  if (problem) {
    e.error = problem;
    renderSheet();
    return;
  }
  const editing = !!e.id;
  e.title = title;
  e.body = body;
  e.saving = true;
  e.error = null;
  renderSheet();

  try {
    let rows;
    if (editing) {
      rows = await api('/rest/v1/announcements?id=eq.' + encodeURIComponent(e.id) + '&select=*', {
        method: 'PATCH',
        prefer: 'return=representation',
        body: { title, body, important: e.important === true },
        fallback: 'Couldn’t edit that update.'
      });
    } else {
      rows = await api('/rest/v1/announcements?select=*', {
        method: 'POST',
        prefer: 'return=representation',
        body: { author_id: state.profile.id, title, body, important: e.important === true },
        fallback: 'Couldn’t publish that update.'
      });
    }
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row || !row.id) {
      throw new ApiError(editing
        ? 'You can only edit your own updates.'
        : 'Only Lantern’s official accounts can publish updates.');
    }
    const saved = announcementFromRow(row);
    if (!saved) throw new ApiError('Couldn’t save that update.');
    const u = state.updates;
    if (saved.deleted) u.items = u.items.filter((a) => a.id !== saved.id);
    else if (editing) u.items = u.items.map((a) => a.id === saved.id ? saved : a);
    else u.items = [saved].concat(u.items.filter((a) => a.id !== saved.id));
    u.items.sort((a, b) => b.createdAt - a.createdAt);
    u.loaded = true;
    u.error = null;
    e.saving = false;
    state.updateCompose = freshUpdateCompose();
    swapSheet({ type: 'updates' });
    toast(editing ? 'Update saved.' : 'Update published.');
  } catch (err) {
    e.saving = false;
    if (err instanceof SessionExpiredError) return;
    e.error = err.message || (editing ? 'Couldn’t edit that update.' : 'Couldn’t publish that update.');
    if (state.sheet && state.sheet.type === 'update-compose') renderSheet();
  }
}

/* ---- Delete confirmation ------------------------------------------------ */

function openUpdateDelete(id) {
  const item = currentUpdate(id);
  if (!item) return;
  if (!isOfficialAccount(state.profile) || !state.profile || item.authorId !== state.profile.id) {
    toast('You can only delete your own updates.');
    return;
  }
  if (!state.online) {
    toast('Turn Online on to delete updates.');
    return;
  }
  swapSheet({ type: 'update-delete', updateId: id, deleting: false, error: null });
}

function updateDeleteSheetBody(sheet) {
  const item = currentUpdate(sheet.updateId);
  if (!item) return '<p class="sheet-copy">This update is no longer available.</p>';
  const deleting = sheet.deleting === true;
  return '' +
    '<div class="sheet-quote"><strong>' + escapeHtml(item.title) + '</strong>\n' + escapeHtml(item.body) + '</div>' +
    '<div class="sheet-note"><strong>Delete this update?</strong> It will be removed from the updates feed for everyone. This can’t be undone.</div>' +
    (sheet.error ? inlineMsg('error', sheet.error) : '') +
    '<div class="sheet-actions">' +
      '<button type="button" class="btn danger" data-action="update-delete-confirm"' + (deleting ? ' disabled' : '') + '>' +
        ICONS.trash + '<span>' + (deleting ? 'Deleting…' : 'Delete update') + '</span></button>' +
      '<button type="button" class="btn secondary" data-action="update-delete-cancel"' + (deleting ? ' disabled' : '') + '>Cancel</button>' +
    '</div>';
}

async function confirmDeleteUpdate() {
  const sheet = state.sheet;
  if (!sheet || sheet.type !== 'update-delete' || sheet.deleting) return;
  if (!state.online) {
    sheet.error = 'Turn Online on to delete updates.';
    renderSheet();
    return;
  }
  const id = sheet.updateId;
  sheet.deleting = true;
  sheet.error = null;
  renderSheet();
  try {
    const rows = await api('/rest/v1/announcements?id=eq.' + encodeURIComponent(id) + '&select=*', {
      method: 'PATCH',
      prefer: 'return=representation',
      body: { deleted_at: new Date().toISOString() },
      fallback: 'Couldn’t delete that update.'
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row || !row.id) throw new ApiError('You can only delete your own updates.');
    state.updates.items = state.updates.items.filter((a) => a.id !== id);
    toast('Update deleted.');
    swapSheet({ type: 'updates' });
  } catch (err) {
    sheet.deleting = false;
    if (err instanceof SessionExpiredError) return;
    sheet.error = err.message || 'Couldn’t delete that update.';
    if (state.sheet && state.sheet.type === 'update-delete') renderSheet();
  }
}
