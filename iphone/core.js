/* ==========================================================================
   Lantern for iPhone — core.js
   Config, Supabase REST client (auth + PostgREST), helpers, icons and badges.
   Loaded before app.js. No dependencies, no build step.
   ========================================================================== */

'use strict';

const CFG = window.LANTERN_CONFIG || {};
const SUPABASE_URL = String(CFG.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = String(CFG.SUPABASE_ANON_KEY || '');
const APP_VERSION = String(CFG.APP_VERSION || '1.0.0');

const SESSION_KEY = 'lantern.session.v2';
const ONLINE_KEY = 'lantern.online';
const THEME_KEY = 'lantern.theme';
const INSTALL_KEY = 'lantern.installDismissed';
const LAST_EMAIL_KEY = 'lantern.lastEmail';

const CODE_LENGTH = 6;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 72;
const PAGE_SIZE = 30;
const SEARCH_LIMIT = 20;
const MESSAGE_MAX = 2000;
const HEARTBEAT_MS = 45000;
const POLL_MS = 4000;
const PRESENCE_STALE_MS = 150000;
const OTP_COOLDOWN_MS = 60000;

/* Mirrors Android CloudSyncManager / AvatarRules / OfficialAccounts. */
const UPDATE_TITLE_MAX = 120;
const UPDATE_BODY_MAX = 2000;
const ANNOUNCEMENTS_LIMIT = 50;
const AVATAR_MAX_CHARS = 38000;
const AVATAR_PREFIX = 'data:image/jpeg;base64,';
const OFFICIAL_USERNAMES = new Set(['lantern_official', 'hsoulz']);
const OFFICIAL_FEEDBACK_ID = '7328a0ab-efe8-448e-aa88-af519ab18213';
const OFFICIAL_FEEDBACK_USERNAME = 'lantern_official';
const THEME_MODES = ['system', 'light', 'dark'];

const RESERVED_USERNAMES = new Set([
  'admin', 'administrator', 'lantern', 'support', 'help', 'system',
  'owner', 'moderator', 'mod', 'root', 'me', 'you', 'everyone', 'all'
]);

const IS_IOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_STANDALONE = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
  window.navigator.standalone === true;
if (IS_STANDALONE) document.documentElement.classList.add('standalone');

function onlineConfigured() {
  return SUPABASE_URL.length > 0 && SUPABASE_KEY.length > 0;
}

/* ---- Storage (never throws in private mode) ----------------------------- */

function storageGet(key) {
  try { return window.localStorage.getItem(key); } catch (_) { return null; }
}

function storageSet(key, value) {
  try { window.localStorage.setItem(key, value); } catch (_) { /* ignore */ }
}

function storageRemove(key) {
  try { window.localStorage.removeItem(key); } catch (_) { /* ignore */ }
}

/* ---- Appearance (System / Light / Dark) --------------------------------- */

function normalizeTheme(raw) {
  const value = String(raw || '').trim().toLowerCase();
  return THEME_MODES.indexOf(value) >= 0 ? value : 'system';
}

function readThemePref() {
  return normalizeTheme(storageGet(THEME_KEY));
}

function prefersDarkScheme() {
  try {
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch (_) {
    return false;
  }
}

function effectiveTheme(mode) {
  const clean = normalizeTheme(mode);
  if (clean === 'dark') return 'dark';
  if (clean === 'light') return 'light';
  return prefersDarkScheme() ? 'dark' : 'light';
}

/** Apply the saved theme to <html> and keep the Safari toolbar colour in step. */
function applyTheme(mode, opts = {}) {
  const clean = normalizeTheme(mode);
  const root = document.documentElement;
  if (clean === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', clean);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', effectiveTheme(clean) === 'dark' ? '#081310' : '#f4f7f2');
  if (opts.persist) storageSet(THEME_KEY, clean);
}

function saveSession(session) {
  if (!session) return;
  storageSet(SESSION_KEY, JSON.stringify(session));
}

function readSavedSession() {
  const raw = storageGet(SESSION_KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    if (s && typeof s.access_token === 'string' && typeof s.refresh_token === 'string' &&
        s.user && typeof s.user.id === 'string') {
      return s;
    }
  } catch (_) { /* ignore */ }
  storageRemove(SESSION_KEY);
  return null;
}

function clearSavedSession() {
  storageRemove(SESSION_KEY);
}

function sessionFromAuth(data, fallbackEmail, previous) {
  const user = data.user || (previous && previous.user) || {};
  const expiresIn = Number(data.expires_in) || 3600;
  const expiresAt = Number(data.expires_at) ||
    Math.floor(Date.now() / 1000) + expiresIn;
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token || (previous && previous.refresh_token) || '',
    expires_at: expiresAt,
    user: {
      id: user.id || (previous && previous.user && previous.user.id) || '',
      email: user.email || (previous && previous.user && previous.user.email) || fallbackEmail || ''
    }
  };
}

/* ---- Errors ------------------------------------------------------------- */

class ApiError extends Error {
  constructor(message, status = 0, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

class SessionExpiredError extends Error {
  constructor() {
    super('Your session expired. Sign in again with your email.');
    this.name = 'SessionExpiredError';
    this.sessionExpired = true;
  }
}

const NETWORK_MESSAGE = 'Couldn’t reach the server. Check your internet connection.';

function payloadText(payload) {
  if (payload == null) return '';
  if (typeof payload === 'string') return payload;
  if (typeof payload !== 'object') return String(payload);
  return [
    payload.msg, payload.message, payload.error_description, payload.error,
    payload.details, payload.hint, payload.code, payload.error_code
  ].filter((v) => v != null && v !== '').join(' | ');
}

function friendlyError(payload, status, fallback) {
  const raw = payloadText(payload);
  const low = raw.toLowerCase();

  let message;
  if (low.includes('username_lower') || low.includes('duplicate key') || low.includes('23505')) {
    message = 'That username is already taken.';
  } else if (low.includes('usernames cannot be changed')) {
    message = 'Usernames can’t be changed.';
  } else if (low.includes('group name must')) {
    message = 'Group names need 2–60 characters.';
  } else if (low.includes('only the group owner')) {
    message = 'Only the group owner can add members.';
  } else if (low.includes('at most 50 members')) {
    message = 'Groups can have at most 50 members.';
  } else if (low.includes('pick another person')) {
    message = 'Pick someone else to chat with.';
  } else if (low.includes('no longer exists')) {
    message = 'That account no longer exists.';
  } else if (low.includes('invalid format') || low.includes('unable to validate email') ||
             low.includes('invalid_email')) {
    message = 'Enter a valid email address.';
  } else if (low.includes('signups not allowed')) {
    message = 'New sign-ups are switched off right now.';
  } else if (low.includes('security purposes') || low.includes('only request this after')) {
    message = 'Please wait a moment before requesting another code.';
  } else if (low.includes('invalid login credentials')) {
    message = 'That email and password don’t match. Try again.';
  } else if (low.includes('email not confirmed') || low.includes('email_not_confirmed')) {
    message = 'Verify your email with a code first, then set your password.';
  } else if (low.includes('messages can only be edited or deleted')) {
    message = 'Messages can only be edited or deleted.';
  } else if (low.includes('message was deleted')) {
    message = 'This message was already deleted.';
  } else if (low.includes('messages need 1')) {
    message = 'Messages need 1–2000 characters.';
  } else if (low.includes('updates need a title')) {
    message = 'Titles need 1–120 characters.';
  } else if (low.includes('updates need 1-2000')) {
    message = 'Details need 1–2000 characters.';
  } else if (low.includes('updates can only be edited or deleted') ||
             low.includes('announcements can only be edited or deleted')) {
    message = 'Updates can only be edited or deleted.';
  } else if (low.includes('announcement was already deleted')) {
    message = 'This update was already deleted.';
  } else if (low.includes('can publish updates') || low.includes('only lantern') && low.includes('official')) {
    message = 'Only Lantern’s official accounts can publish updates.';
  } else if (low.includes('profiles_avatar_check')) {
    message = 'That photo is too large. Pick a smaller image.';
  } else if (low.includes('same_password') || low.includes('should be different from the old') ||
             low.includes('different from your old password')) {
    message = 'That’s already your password. Pick a new one.';
  } else if (low.includes('weak_password') || low.includes('weak password') ||
             low.includes('password should be') || low.includes('password is too short') ||
             low.includes('password must be')) {
    message = 'Use a password with at least ' + PASSWORD_MIN + ' characters.';
  } else if (low.includes('expired') || low.includes('invalid_otp') ||
             (low.includes('otp') && low.includes('invalid')) || low.includes('forbidden')) {
    message = 'That code is wrong or has expired.';
  } else if (low.includes('over_email_send_rate_limit') || low.includes('rate limit') ||
             low.includes('429') || low.includes('too many')) {
    message = 'Too many tries. Wait a minute and try again.';
  } else if (low.includes('already registered') || low.includes('already exists')) {
    message = 'That already exists. Try signing in instead.';
  } else if (low.includes('failed to fetch') || low.includes('networkerror') ||
             low.includes('load failed') || low.includes('network request failed')) {
    message = NETWORK_MESSAGE;
  } else {
    message = fallback || 'Something went wrong. Try again.';
  }
  return new ApiError(message, status, payload);
}

/* ---- Session refresh + REST client ------------------------------------- */

let refreshPromise = null;
let sessionExpiredNotified = false;

async function refreshSession() {
  if (refreshPromise) return refreshPromise;
  const current = state.session;
  if (!current || !current.refresh_token) {
    return Promise.reject(new SessionExpiredError());
  }
  refreshPromise = (async () => {
    let res;
    try {
      res = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: current.refresh_token })
      });
    } catch (_) {
      throw new ApiError(NETWORK_MESSAGE, 0);
    }
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch (_) { data = text; } }
    if (res.status === 400 || res.status === 401) {
      throw new SessionExpiredError();
    }
    if (!res.ok || !data || !data.access_token) {
      throw friendlyError(data, res.status, 'Couldn’t refresh your session. Try again.');
    }
    const next = sessionFromAuth(data, current.user && current.user.email, current);
    state.session = next;
    saveSession(next);
    return next;
  })().finally(() => { refreshPromise = null; });
  return refreshPromise;
}

async function ensureFreshSession() {
  const current = state.session;
  if (!current) throw new SessionExpiredError();
  if (current.expires_at && current.expires_at * 1000 > Date.now() + 30000) {
    return current;
  }
  try {
    return await refreshSession();
  } catch (err) {
    if (err instanceof SessionExpiredError) {
      notifySessionExpired();
    }
    throw err;
  }
}

function notifySessionExpired() {
  if (sessionExpiredNotified) return;
  sessionExpiredNotified = true;
  try { expireSession(); } finally { sessionExpiredNotified = false; }
}

async function authRequest(path, body, fallback) {
  let res;
  try {
    res = await fetch(SUPABASE_URL + path, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch (_) {
    throw new ApiError(NETWORK_MESSAGE, 0);
  }
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (_) { data = text; } }
  if (!res.ok) throw friendlyError(data, res.status, fallback);
  return data;
}

/**
 * Update the signed-in account (Supabase Auth: PUT /auth/v1/user).
 * Used to save a password without sending the user back to their inbox.
 */
async function updateAuthUser(body) {
  const session = await ensureFreshSession();
  let res;
  try {
    res = await fetch(SUPABASE_URL + '/auth/v1/user', {
      method: 'PUT',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: 'Bearer ' + session.access_token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
  } catch (_) {
    throw new ApiError(NETWORK_MESSAGE, 0);
  }
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (_) { data = text; } }
  if (!res.ok) {
    if (res.status === 401) {
      notifySessionExpired();
      throw new SessionExpiredError();
    }
    throw friendlyError(data, res.status, 'Couldn’t update your account.');
  }
  return data;
}

/**
 * Authenticated PostgREST call. Attaches the publishable key + bearer token,
 * refreshes once on 401, and turns failures into friendly ApiError messages.
 */
async function api(path, opts = {}) {
  const method = opts.method || 'GET';
  const fallback = opts.fallback || 'Something went wrong. Try again.';
  const prefer = opts.prefer || '';
  const keepalive = opts.keepalive === true;

  for (let attempt = 0; attempt < 2; attempt++) {
    let session;
    try {
      session = await ensureFreshSession();
    } catch (err) {
      if (err instanceof SessionExpiredError) throw err;
      throw err;
    }

    const headers = {
      apikey: SUPABASE_KEY,
      Authorization: 'Bearer ' + session.access_token
    };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;

    let res;
    try {
      res = await fetch(SUPABASE_URL + path, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        keepalive
      });
    } catch (_) {
      throw new ApiError(NETWORK_MESSAGE, 0);
    }

    if (res.status === 401 && attempt === 0) {
      try {
        await refreshSession();
        continue;
      } catch (err) {
        if (err instanceof SessionExpiredError) {
          notifySessionExpired();
          throw err;
        }
        throw err;
      }
    }

    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch (_) { data = text; } }

    if (!res.ok) {
      if (res.status === 401) {
        notifySessionExpired();
        throw new SessionExpiredError();
      }
      throw friendlyError(data, res.status, fallback);
    }
    return data;
  }
  throw new ApiError(fallback, 401);
}

/* ---- Field validators (mirror Android Username.kt) ---------------------- */

function isValidEmail(value) {
  const v = String(value || '').trim();
  return v.length >= 5 && v.length <= 254 && !/\s/.test(v) &&
    /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(v);
}

function normalizeUsername(raw) {
  return String(raw || '').trim().replace(/^@+/, '').toLowerCase().slice(0, 21);
}

/** Rules for a new password. Sign-in only checks that it isn't empty. */
function passwordProblem(value) {
  const v = String(value == null ? '' : value);
  if (!v) return 'Enter a password.';
  if (!v.trim()) return 'Passwords can’t be only spaces.';
  if (v.length < PASSWORD_MIN) return 'Passwords need at least ' + PASSWORD_MIN + ' characters.';
  if (v.length > PASSWORD_MAX) return 'Passwords can be at most ' + PASSWORD_MAX + ' characters.';
  return null;
}

function usernameProblem(raw) {
  const value = normalizeUsername(raw);
  if (!value) return 'Pick a username.';
  if (value.length < 3) return 'Usernames need at least 3 characters.';
  if (value.length > 20) return 'Usernames can be at most 20 characters.';
  if (!/^[a-z]/.test(value)) return 'Usernames start with a letter.';
  if (!/^[a-z][a-z0-9_]{2,19}$/.test(value)) return 'Use lowercase letters, numbers and _ only.';
  if (RESERVED_USERNAMES.has(value)) return 'That username is reserved.';
  return null;
}

function normalizeGroupName(raw) {
  return String(raw || '').trim().replace(/\s+/g, ' ');
}

function groupNameProblem(raw) {
  const value = normalizeGroupName(raw);
  if (value.length < 2) return 'Group name must be 2–60 characters.';
  if (value.length > 60) return 'Group name must be 2–60 characters.';
  return null;
}

function emojiSafeText(value) {
  // Keep emoji and all printable characters; trim line ends and cap at MESSAGE_MAX.
  return String(value == null ? '' : value).replace(/\r\n/g, '\n').trim().slice(0, MESSAGE_MAX);
}

/* ---- Row normalizers ---------------------------------------------------- */

function normalizeAvatar(value) {
  const clean = String(value == null ? '' : value).trim();
  if (!clean || clean.length > AVATAR_MAX_CHARS) return null;
  if (!/^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/i.test(clean)) return null;
  return clean;
}

function profileFromRow(row) {
  if (!row || !row.id || !row.username) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || '',
    verified: row.verified === true,
    nametag: row.nametag || null,
    passwordSet: row.password_set === true,
    avatar: normalizeAvatar(row.avatar)
  };
}

function conversationFromRow(row) {
  const kind = row.kind === 'group' ? 'group' : 'dm';
  const created = Date.parse(row.created_at || '') || 0;
  const last = row.last_at ? (Date.parse(row.last_at) || 0) : 0;
  let memberCount = Number(row.member_count);
  if (!Number.isFinite(memberCount) || memberCount < 1) memberCount = 1;
  return {
    id: row.id,
    kind,
    title: row.title || '',
    ownerId: row.owner_id || '',
    memberCount,
    otherId: row.other_id || null,
    otherUsername: row.other_username || null,
    otherDisplayName: row.other_display_name || null,
    lastText: row.last_text || null,
    lastSenderId: row.last_sender_id || null,
    lastAt: last,
    createdAt: created,
    otherVerified: row.other_verified === true,
    otherNametag: row.other_nametag || null,
    otherAvatar: normalizeAvatar(row.other_avatar)
  };
}

function announcementFromRow(row) {
  if (!row || !row.id) return null;
  return {
    id: row.id,
    authorId: row.author_id || '',
    authorName: row.author_name || '',
    authorUsername: row.author_username || '',
    title: row.title || '',
    body: row.body || '',
    important: row.important === true,
    createdAt: Date.parse(row.created_at || '') || 0,
    editedAt: row.edited_at ? (Date.parse(row.edited_at) || 0) : 0,
    deletedAt: row.deleted_at ? (Date.parse(row.deleted_at) || 0) : 0,
    deleted: !!row.deleted_at
  };
}

function isOfficialAccount(profile) {
  return !!(profile && OFFICIAL_USERNAMES.has(String(profile.username || '').toLowerCase()));
}

function cleanUpdateTitle(raw) {
  return String(raw == null ? '' : raw).trim().replace(/\s+/g, ' ').slice(0, UPDATE_TITLE_MAX);
}

function cleanUpdateBody(raw) {
  return String(raw == null ? '' : raw).replace(/\r\n/g, '\n').trim().slice(0, UPDATE_BODY_MAX);
}

function updateProblem(title, body) {
  if (!title) return 'Add a short title for the update.';
  if (title.length > UPDATE_TITLE_MAX) return 'Titles can be at most ' + UPDATE_TITLE_MAX + ' characters.';
  if (!body) return 'Add the details people should know.';
  if (body.length > UPDATE_BODY_MAX) return 'Details can be at most ' + UPDATE_BODY_MAX + ' characters.';
  return null;
}

function messageFromRow(row) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    senderName: row.sender_name || '',
    text: row.body || '',
    createdAt: Date.parse(row.created_at || '') || Date.now(),
    editedAt: row.edited_at ? (Date.parse(row.edited_at) || 0) : 0,
    deletedAt: row.deleted_at ? (Date.parse(row.deleted_at) || 0) : 0,
    deleted: !!row.deleted_at
  };
}

function presenceFromRow(row) {
  return {
    userId: row.user_id,
    displayName: row.display_name || '',
    online: row.online === true,
    lastSeen: Date.parse(row.last_seen || '') || 0
  };
}

function isPresenceOnline(p, now = Date.now()) {
  return !!p && p.online === true && now - p.lastSeen <= PRESENCE_STALE_MS;
}

function sortConversations(list) {
  return list.sort((a, b) => (b.lastAt - a.lastAt) || (b.createdAt - a.createdAt));
}

function compareMessages(a, b) {
  return (a.createdAt - b.createdAt) || String(a.id).localeCompare(String(b.id));
}

/* ---- Display helpers ---------------------------------------------------- */

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const escapeAttr = escapeHtml;

function profileName(p) {
  if (!p) return 'Someone';
  return (p.displayName && p.displayName.trim()) || p.username || 'Someone';
}

function profileHandle(p) {
  if (!p || !p.username) return '';
  return '@' + p.username;
}

function convName(c) {
  if (!c) return 'Chat';
  if (c.kind === 'group') return (c.title && c.title.trim()) || 'Group';
  return (c.otherDisplayName && c.otherDisplayName.trim()) ||
    (c.otherUsername ? '@' + c.otherUsername : 'Direct chat');
}

function convHandle(c) {
  if (!c || c.kind === 'group' || !c.otherUsername) return '';
  return '@' + c.otherUsername;
}

function convSeed(c) {
  if (!c) return '';
  return c.kind === 'group' ? 'group:' + c.id : (c.otherId || c.id);
}

function convSubtitle(c) {
  if (!c) return '';
  if (c.kind === 'group') {
    return c.memberCount <= 1 ? 'Group · just you' : 'Group · ' + c.memberCount + ' members';
  }
  return convHandle(c) || 'Direct chat';
}

function convPeerProfile(c) {
  if (!c || c.kind === 'group' || !c.otherId || !c.otherUsername) return null;
  return {
    id: c.otherId,
    username: c.otherUsername,
    displayName: c.otherDisplayName || '',
    verified: c.otherVerified === true,
    nametag: c.otherNametag || null,
    avatar: normalizeAvatar(c.otherAvatar)
  };
}

/* ---- Avatar + badges ---------------------------------------------------- */

const AVATAR_GRADIENTS = [
  ['#0F766E', '#2DD4BF'],
  ['#C2600A', '#FBBF24'],
  ['#D1493A', '#FF9A7B'],
  ['#4F46E5', '#8B8CF8'],
  ['#0369A1', '#38BDF8'],
  ['#BE185D', '#FB7185'],
  ['#4D7C0F', '#A3E635'],
  ['#7C3AED', '#C4B5FD']
];

function hashSeed(seed) {
  const text = String(seed || '');
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function avatarInitials(name) {
  const clean = String(name || '').replace(/^@+/, '').trim();
  if (!clean) return '?';
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function avatarHtml(name, seed, sizeClass = 's48', extraClass = '', photo = null) {
  const clean = normalizeAvatar(photo);
  const cls = ('avatar ' + sizeClass + ' ' + extraClass + (clean ? ' has-photo' : '')).trim();
  if (clean) {
    return '<div class="' + cls + '" aria-hidden="true"><img src="' + escapeAttr(clean) + '" alt="" decoding="async"></div>';
  }
  const pair = AVATAR_GRADIENTS[hashSeed(seed || name) % AVATAR_GRADIENTS.length];
  return '<div class="' + cls + '" style="background:linear-gradient(135deg,' + pair[0] + ',' + pair[1] + ')" aria-hidden="true">' +
    escapeHtml(avatarInitials(name)) + '</div>';
}

function verifiedIcon(size = 15) {
  return '<svg class="verified-icon" width="' + size + '" height="' + size +
    '" viewBox="0 0 24 24" role="img" aria-label="Verified"><path d="M23 12l-2.44-2.79.34-3.69-3.61-.82-1.89-3.2L12 2.96 8.6 1.5 6.71 4.69l-3.61.82.34 3.69L1 12l2.44 2.79-.34 3.7 3.61.82L8.6 22.5l3.4-1.46 3.4 1.46 1.89-3.19 3.61-.82-.34-3.69L23 12zm-12.91 4.72l-3.8-3.81 1.48-1.48 2.32 2.33 5.85-5.87 1.48 1.48-7.33 7.35z"/></svg>';
}

function makerTag(text) {
  if (!text) return '';
  return '<span class="maker-tag"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.82 5.72 6.31.92-4.57 4.45 1.08 6.29L12 17l-5.64 2.98 1.08-6.29L2.87 9.24l6.31-.92L12 2.6z"/></svg>' +
    escapeHtml(text) + '</span>';
}

/* ---- Time formatting ---------------------------------------------------- */

const TIME_FMT = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const DATE_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const DATE_YEAR_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function formatTime(ms) {
  if (!ms) return '';
  try { return TIME_FMT.format(new Date(ms)); } catch (_) { return ''; }
}

function sameLocalDay(a, b) {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate();
}

function formatDayLabel(ms, now = Date.now()) {
  if (sameLocalDay(ms, now)) return 'Today';
  const yesterday = now - 86400000;
  if (sameLocalDay(ms, yesterday)) return 'Yesterday';
  const d = new Date(ms);
  const n = new Date(now);
  return d.getFullYear() === n.getFullYear() ? DATE_FMT.format(d) : DATE_YEAR_FMT.format(d);
}

function formatRelativeTime(ms, now = Date.now()) {
  if (!ms) return '';
  const diff = Math.max(0, now - ms);
  if (diff < 60000) return 'now';
  if (diff < 3600000) return Math.floor(diff / 60000) + 'm';
  if (sameLocalDay(ms, now)) return Math.floor(diff / 3600000) + 'h';
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (sameLocalDay(ms, y.getTime())) return 'Yesterday';
  const d = new Date(ms);
  const n = new Date(now);
  return d.getFullYear() === n.getFullYear() ? DATE_FMT.format(d) : DATE_YEAR_FMT.format(d);
}

/* ---- Inline SVG icons (stroke style, rounded) --------------------------- */

function strokeSvg(body) {
  return '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>';
}

const ICONS = {
  back: strokeSvg('<path d="M15 18l-6-6 6-6"/>'),
  dots: strokeSvg('<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>'),
  send: strokeSvg('<path d="M12 19V5"/><path d="M5 12l7-7 7 7"/>'),
  search: strokeSvg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
  x: strokeSvg('<path d="M18 6L6 18"/><path d="M6 6l12 12"/>'),
  plus: strokeSvg('<path d="M12 5v14"/><path d="M5 12h14"/>'),
  check: strokeSvg('<path d="M20 6L9 17l-5-5"/>'),
  users: strokeSvg('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'),
  usersPlus: strokeSvg('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/>'),
  user: strokeSvg('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'),
  userPlus: strokeSvg('<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><path d="M20 8v6"/><path d="M23 11h-6"/>'),
  chat: strokeSvg('<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>'),
  chatPlus: strokeSvg('<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/><path d="M12 8v6"/><path d="M9 11h6"/>'),
  cloud: strokeSvg('<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>'),
  shield: strokeSvg('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>'),
  share: strokeSvg('<path d="M12 16V3"/><path d="M8 7l4-4 4 4"/><path d="M8 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-2"/>'),
  info: strokeSvg('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'),
  alert: strokeSvg('<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>'),
  mail: strokeSvg('<rect x="2" y="4" width="20" height="16" rx="3"/><path d="M22 7l-10 6L2 7"/>'),
  lock: strokeSvg('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  refresh: strokeSvg('<path d="M23 4v6h-6"/><path d="M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10"/><path d="M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>'),
  trash: strokeSvg('<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>'),
  logout: strokeSvg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>'),
  leave: strokeSvg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>'),
  edit: strokeSvg('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4 11.5-11.5z"/>'),
  chevronUp: strokeSvg('<path d="M18 15l-6-6-6 6"/>'),
  chevronRight: strokeSvg('<path d="M9 18l6-6-6-6"/>'),
  message: strokeSvg('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'),
  campaign: strokeSvg('<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6l-5 4H4a1 1 0 0 0-1 1z"/><path d="M14 8a5 5 0 0 1 0 8"/><path d="M17.5 5a9 9 0 0 1 0 14"/>'),
  camera: strokeSvg('<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>'),
  sun: strokeSvg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="M4.93 4.93l1.41 1.41"/><path d="M17.66 17.66l1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="M4.93 19.07l1.41-1.41"/><path d="M17.66 6.34l1.41-1.41"/>'),
  moon: strokeSvg('<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>'),
  monitor: strokeSvg('<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>')
};
