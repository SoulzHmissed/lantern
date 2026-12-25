/* ==========================================================================
   Lantern for iPhone — auth.js
   Sign in with email + password, or a one-time email code. First-time
   accounts verify their email, pick a username and create a password.
   ========================================================================== */

'use strict';

function lastEmail() {
  return storageGet(LAST_EMAIL_KEY) || '';
}

function rememberEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (isValidEmail(clean)) storageSet(LAST_EMAIL_KEY, clean);
}

function freshAuth() {
  return {
    step: 'signin',            // signin | email | code | claim | set-password
    intent: 'code',            // code (sign in / new account) | reset (forgot password)
    email: lastEmail(),
    password: '',
    confirm: '',
    passwordSavedFor: '',
    code: '',
    username: '',
    displayName: '',
    reset: false,
    busy: false,
    error: null,
    info: null,
    cooldownUntil: 0
  };
}

function renderSplash() {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = '' +
    '<div class="app-column"><div class="splash">' +
      '<img src="./icon-192.png" alt="" width="88" height="88">' +
      '<div class="splash-name">Lantern</div>' +
      '<div class="spinner" role="status" aria-label="Loading"></div>' +
    '</div></div>';
}

function renderConfigError() {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = '' +
    '<div class="app-column"><div class="auth-screen auth-error-screen"><div class="auth-inner" style="justify-content:center">' +
      '<div class="auth-hero">' +
        '<div class="auth-logo"><img src="./icon-192.png" alt=""></div>' +
        '<h1 class="auth-brand">Lantern</h1>' +
      '</div>' +
      '<div class="auth-card">' +
        '<h2 class="auth-step-title">Almost there</h2>' +
        '<p class="auth-step-copy">This copy of Lantern isn’t connected to its chat server yet. Add the project URL and publishable key to <strong>config.js</strong> and reload.</p>' +
      '</div>' +
    '</div></div></div>';
}

function renderBootError(message) {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = '' +
    '<div class="app-column"><div class="auth-screen auth-error-screen"><div class="auth-inner" style="justify-content:center">' +
      '<div class="auth-hero">' +
        '<div class="auth-logo"><img src="./icon-192.png" alt=""></div>' +
        '<h1 class="auth-brand">Lantern</h1>' +
      '</div>' +
      '<div class="auth-card">' +
        '<h2 class="auth-step-title">Can’t reach Lantern</h2>' +
        '<p class="auth-step-copy">' + escapeHtml(message || NETWORK_MESSAGE) + '</p>' +
        '<div class="auth-form">' +
          '<button type="button" class="btn primary" data-action="boot-retry">' + ICONS.refresh + '<span>Try again</span></button>' +
          '<button type="button" class="btn ghost" data-action="auth-change-email">Sign in with a different email</button>' +
        '</div>' +
      '</div>' +
    '</div></div></div>';
}

/* ---- Auth screen markup ------------------------------------------------- */

function authMessageInner() {
  const a = state.auth;
  if (a.error) return inlineMsg('error', a.error);
  if (a.info) return inlineMsg('info', a.info);
  return '';
}

function authMessageBlock() {
  const inner = authMessageInner();
  return '<div id="auth-msg"' + (inner ? '' : ' class="hidden"') + '>' + inner + '</div>';
}

function setAuthMessage(error, info) {
  const a = state.auth;
  a.error = error || null;
  a.info = info || null;
  const box = document.getElementById('auth-msg');
  if (!box) return;
  const inner = authMessageInner();
  box.innerHTML = inner;
  box.classList.toggle('hidden', !inner);
}

function cooldownLeftMs() {
  return Math.max(0, (state.auth.cooldownUntil || 0) - Date.now());
}

function authHeroMarkup() {
  return '' +
    '<div class="auth-hero">' +
      '<div class="auth-logo"><img src="./icon-192.png" alt="Lantern" width="92" height="92"></div>' +
      '<h1 class="auth-brand">Lantern</h1>' +
      '<p class="auth-tagline">Message anyone, from any network.</p>' +
    '</div>';
}

function authEmailFieldMarkup(a, label) {
  return '' +
    '<div class="field">' +
      '<label for="auth-email">' + escapeHtml(label || 'Email address') + '</label>' +
      '<input id="auth-email" class="input" type="email" inputmode="email" autocomplete="username" ' +
        'autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="you@example.com" ' +
        'value="' + escapeAttr(a.email) + '">' +
    '</div>';
}

function authPasswordFieldsMarkup(a, opts = {}) {
  const newPw = opts.newPassword !== false;
  const label = opts.label || (newPw ? 'Password' : 'Your password');
  const placeholder = opts.placeholder || (newPw ? 'At least ' + PASSWORD_MIN + ' characters' : 'Your password');
  const auto = opts.autocomplete || (newPw ? 'new-password' : 'current-password');
  let html = '' +
    '<div class="field">' +
      '<label for="auth-password">' + escapeHtml(label) + '</label>' +
      '<input id="auth-password" class="input" type="password" autocomplete="' + auto + '" ' +
        'enterkeyhint="' + (opts.enterKey || 'go') + '" placeholder="' + escapeAttr(placeholder) + '" ' +
        'maxlength="' + PASSWORD_MAX + '" value="' + escapeAttr(a.password) + '">' +
    '</div>';
  if (opts.confirm) {
    html += '' +
      '<div class="field">' +
        '<label for="auth-confirm">Confirm password</label>' +
        '<input id="auth-confirm" class="input" type="password" autocomplete="new-password" ' +
          'enterkeyhint="go" placeholder="Type it again" maxlength="' + PASSWORD_MAX + '" ' +
          'value="' + escapeAttr(a.confirm) + '">' +
      '</div>';
  }
  return html;
}

function authSigninStepMarkup(a) {
  return '' +
    '<div class="auth-card">' +
      '<h2 class="auth-step-title">Sign in</h2>' +
      '<p class="auth-step-copy">Use your email and the password you chose. No code needed.</p>' +
      '<form class="auth-form" id="auth-form" novalidate>' +
        authEmailFieldMarkup(a) +
        authPasswordFieldsMarkup(a, { newPassword: false, label: 'Password', placeholder: 'Your password', autocomplete: 'current-password' }) +
        authMessageBlock() +
        '<button class="btn primary" type="submit" id="auth-submit">Sign in</button>' +
        '<div class="auth-alt">' +
          '<button type="button" class="link-btn" data-action="auth-code-mode">Email me a one-time code instead</button>' +
          '<button type="button" class="link-btn" data-action="auth-forgot">Forgot password?</button>' +
        '</div>' +
      '</form>' +
      '<p class="field-hint" style="margin-top:10px;text-align:center">New to Lantern? Tap “Email me a one-time code instead” to create your account.</p>' +
    '</div>';
}

function authEmailStepMarkup(a) {
  const reset = a.intent === 'reset';
  return '' +
    '<div class="auth-card">' +
      '<button type="button" class="auth-back" data-action="auth-back-to-signin">' + ICONS.back + '<span>Back to sign in</span></button>' +
      '<h2 class="auth-step-title">' + (reset ? 'Reset your password' : 'Sign in with a code') + '</h2>' +
      '<p class="auth-step-copy">' + (reset
        ? 'Enter your email and we’ll send a 6-digit code so you can choose a new password.'
        : 'Enter your email and we’ll send a 6-digit code. New to Lantern? Your account is set up right after you verify.') + '</p>' +
      '<form class="auth-form" id="auth-form" novalidate>' +
        authEmailFieldMarkup(a, 'Email address') +
        authMessageBlock() +
        '<button class="btn primary" type="submit" id="auth-submit">Email me a code</button>' +
      '</form>' +
    '</div>';
}

function authCodeStepMarkup(a) {
  return '' +
    '<div class="auth-card">' +
      '<button type="button" class="auth-back" data-action="auth-back">' + ICONS.back + '<span>Use a different email</span></button>' +
      '<h2 class="auth-step-title">Check your email</h2>' +
      '<p class="auth-step-copy">We sent a 6-digit code to <strong>' + escapeHtml(a.email) + '</strong>. It should arrive within a minute — check spam if you don’t see it.</p>' +
      '<form class="auth-form" id="auth-form" novalidate>' +
        '<div class="field">' +
          '<label for="auth-code">Verification code</label>' +
          '<input id="auth-code" class="input code-input" type="text" inputmode="numeric" pattern="[0-9]*" ' +
            'autocomplete="one-time-code" maxlength="' + CODE_LENGTH + '" placeholder="••••••" ' +
            'value="' + escapeAttr(a.code) + '">' +
        '</div>' +
        authMessageBlock() +
        '<button class="btn primary" type="submit" id="auth-submit">Verify &amp; continue</button>' +
        '<button type="button" class="link-btn" id="auth-resend" data-action="auth-resend">Resend code</button>' +
        '<button type="button" class="link-btn" data-action="auth-to-signin">Sign in with password instead</button>' +
      '</form>' +
    '</div>';
}

function authClaimStepMarkup(a) {
  return '' +
    '<div class="auth-card">' +
      '<button type="button" class="auth-back" data-action="auth-change-email">' + ICONS.back + '<span>Use a different email</span></button>' +
      '<h2 class="auth-step-title">Create your account</h2>' +
      '<p class="auth-step-copy">Email verified: <strong>' + escapeHtml(a.email || (state.session && state.session.user.email) || 'your email') + '</strong>. Pick a username and a password — next time you’ll sign in with just those.</p>' +
      '<form class="auth-form" id="auth-form" novalidate>' +
        '<div class="field">' +
          '<label for="auth-username">Username</label>' +
          '<div class="username-wrap">' +
            '<span class="username-at" aria-hidden="true">@</span>' +
            '<input id="auth-username" type="text" placeholder="username" autocapitalize="none" ' +
              'autocomplete="username" autocorrect="off" spellcheck="false" maxlength="' + 20 + '" ' +
              'aria-describedby="auth-username-hint" value="' + escapeAttr(a.username) + '">' +
          '</div>' +
          '<p class="field-hint" id="auth-username-hint"></p>' +
        '</div>' +
        '<div class="field">' +
          '<label for="auth-display">Display name <span style="font-weight:500;opacity:.78">(optional)</span></label>' +
          '<input id="auth-display" class="input" type="text" maxlength="40" autocomplete="name" ' +
            'placeholder="How your name appears next to messages" value="' + escapeAttr(a.displayName) + '">' +
        '</div>' +
        authPasswordFieldsMarkup(a, { confirm: true, label: 'Create a password', placeholder: 'At least ' + PASSWORD_MIN + ' characters', enterKey: 'next' }) +
        authMessageBlock() +
        '<button class="btn primary" type="submit" id="auth-submit">Create account</button>' +
      '</form>' +
      '<p class="field-hint" style="margin-top:12px">Usernames are unique and can’t be changed later (3–20 characters: lowercase letters, numbers and underscores, starting with a letter). Passwords need at least ' + PASSWORD_MIN + ' characters.</p>' +
    '</div>';
}

function authSetPasswordStepMarkup(a) {
  const reset = a.reset === true;
  return '' +
    '<div class="auth-card">' +
      '<button type="button" class="auth-back" data-action="auth-change-email">' + ICONS.back + '<span>Use a different email</span></button>' +
      '<h2 class="auth-step-title">' + (reset ? 'Choose a new password' : 'Create your password') + '</h2>' +
      '<p class="auth-step-copy">' + (reset
        ? 'Email verified for <strong>' + escapeHtml(a.email) + '</strong>. Pick a new password — you’ll use it with your email from now on.'
        : 'Email verified for <strong>' + escapeHtml(a.email) + '</strong>. Set a password and next time you can sign in with just your email and password — no code needed.') + '</p>' +
      '<form class="auth-form" id="auth-form" novalidate>' +
        authPasswordFieldsMarkup(a, { confirm: true, label: reset ? 'New password' : 'Password', placeholder: 'At least ' + PASSWORD_MIN + ' characters' }) +
        authMessageBlock() +
        '<button class="btn primary" type="submit" id="auth-submit">Save password</button>' +
      '</form>' +
      '<p class="field-hint" style="margin-top:12px">8–72 characters. Your password is checked by the server and never stored on this device.</p>' +
    '</div>';
}

function renderAuth(opts = {}) {
  const app = document.getElementById('app');
  if (!app || !state.auth) return;
  const a = state.auth;
  let card;
  if (a.step === 'email') card = authEmailStepMarkup(a);
  else if (a.step === 'code') card = authCodeStepMarkup(a);
  else if (a.step === 'claim') card = authClaimStepMarkup(a);
  else if (a.step === 'set-password') card = authSetPasswordStepMarkup(a);
  else card = authSigninStepMarkup(a);

  const foot = IS_STANDALONE ? '' : ('' +
    '<div class="auth-foot">' +
      (IS_IOS
        ? 'Online chat works anywhere. Install Lantern from Safari: tap Share, then “Add to Home Screen”.'
        : 'On iPhone, open this page in Safari and tap Share → “Add to Home Screen” to install Lantern.') +
    '</div>');

  app.innerHTML = '' +
    '<div class="app-column"><div class="auth-screen">' +
      '<div class="auth-inner">' +
        authHeroMarkup() + card + foot +
      '</div>' +
    '</div></div>';

  startAuthTimer();
  updateAuthControls();
  if (opts.focus) {
    let target = 'auth-email';
    if (a.step === 'signin') target = String(a.email || '').trim() ? 'auth-password' : 'auth-email';
    else if (a.step === 'code') target = 'auth-code';
    else if (a.step === 'claim') target = 'auth-username';
    else if (a.step === 'set-password') target = 'auth-password';
    focusSoon(target);
  }
}

function startAuthTimer() {
  if (state.authTimer) {
    window.clearInterval(state.authTimer);
    state.authTimer = null;
  }
  if (state.auth.step !== 'code') return;
  state.authTimer = window.setInterval(() => {
    if (state.auth.step !== 'code') {
      window.clearInterval(state.authTimer);
      state.authTimer = null;
      return;
    }
    updateAuthControls();
    if (cooldownLeftMs() <= 0) {
      window.clearInterval(state.authTimer);
      state.authTimer = null;
    }
  }, 500);
}

/** Sync button labels/disabled state and the username hint without re-rendering. */
function updateAuthControls() {
  const a = state.auth;
  if (!a) return;
  const busy = a.busy;

  ['auth-email', 'auth-code', 'auth-username', 'auth-display', 'auth-password', 'auth-confirm'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.disabled = busy;
  });

  ['auth-back', 'auth-back-to-signin', 'auth-to-signin', 'auth-code-mode', 'auth-forgot', 'auth-change-email'].forEach((action) => {
    document.querySelectorAll('[data-action="' + action + '"]').forEach((el) => {
      el.disabled = !!busy;
      if (el.classList) el.classList.toggle('busy', !!busy);
    });
  });

  const submit = document.getElementById('auth-submit');
  if (submit) {
    const email = String(a.email || '').trim();
    const pw = String(a.password || '');
    const confirm = String(a.confirm || '');
    const pwProblem = passwordProblem(pw);
    if (a.step === 'signin') {
      submit.disabled = busy || !email || !pw;
      submit.textContent = busy ? 'Signing in…' : 'Sign in';
    } else if (a.step === 'email') {
      submit.disabled = busy;
      submit.textContent = busy ? 'Sending code…' : 'Email me a code';
    } else if (a.step === 'code') {
      submit.disabled = busy || String(a.code || '').length !== CODE_LENGTH;
      submit.textContent = busy ? 'Verifying…' : 'Verify & continue';
    } else if (a.step === 'claim') {
      submit.disabled = busy || !!usernameProblem(a.username) || !!pwProblem || confirm !== pw;
      submit.textContent = busy ? 'Creating account…' : 'Create account';
    } else if (a.step === 'set-password') {
      submit.disabled = busy || !!pwProblem || confirm !== pw;
      submit.textContent = busy ? 'Saving…' : 'Save password';
    }
  }

  const resend = document.getElementById('auth-resend');
  if (resend) {
    const left = cooldownLeftMs();
    resend.disabled = busy || left > 0;
    resend.textContent = left > 0 ? ('Resend code in ' + Math.ceil(left / 1000) + 's') : 'Resend code';
  }

  const hint = document.getElementById('auth-username-hint');
  if (hint) {
    const raw = normalizeUsername(a.username);
    if (!raw) {
      hint.textContent = '3–20 characters: lowercase letters, numbers and underscores.';
      hint.style.color = '';
      hint.style.opacity = '';
    } else {
      const problem = usernameProblem(raw);
      if (problem) {
        hint.textContent = problem;
        hint.style.color = '#ffb4a8';
        hint.style.opacity = '1';
      } else {
        hint.textContent = 'You’ll be found as @' + raw;
        hint.style.color = '';
        hint.style.opacity = '';
      }
    }
  }
}

/* ---- Auth actions ------------------------------------------------------- */

async function sendEmailCode(email, advance) {
  const a = state.auth;
  a.busy = true;
  updateAuthControls();
  try {
    await authRequest('/auth/v1/otp', { email, create_user: true }, 'Couldn’t send the code. Try again.');
    a.busy = false;
    a.cooldownUntil = Date.now() + OTP_COOLDOWN_MS;
    if (advance) {
      a.step = 'code';
      a.code = '';
      a.error = null;
      a.info = null;
      renderAuth({ focus: true });
    } else {
      setAuthMessage(null, 'A new code is on its way to ' + email + '.');
      updateAuthControls();
    }
  } catch (err) {
    a.busy = false;
    updateAuthControls();
    if (err instanceof SessionExpiredError) return;
    setAuthMessage(err.message || 'Couldn’t send the code. Try again.');
  }
}

async function submitPasswordSignin(a) {
  const email = String(a.email || '').trim().toLowerCase();
  a.email = email;
  const password = String(a.password || '');
  if (!isValidEmail(email)) {
    setAuthMessage('Enter a valid email address.');
    return;
  }
  if (!password) {
    setAuthMessage('Enter your password.');
    return;
  }
  setAuthMessage(null, null);
  a.busy = true;
  updateAuthControls();
  try {
    const data = await authRequest(
      '/auth/v1/token?grant_type=password',
      { email, password },
      'That email and password don’t match. Try again.'
    );
    if (!data || !data.access_token) {
      throw new ApiError('That email and password don’t match. Try again.', 400, data);
    }
    a.busy = false;
    a.password = '';
    a.confirm = '';
    const next = sessionFromAuth(data, email, null);
    state.session = next;
    saveSession(next);
    rememberEmail(email);
    await finishSignIn();
  } catch (err) {
    a.busy = false;
    updateAuthControls();
    if (err instanceof SessionExpiredError) return;
    setAuthMessage(err.message || 'That email and password don’t match. Try again.');
  }
}

async function handleAuthSubmit() {
  const a = state.auth;
  if (!a || a.busy) return;

  if (a.step === 'signin') {
    await submitPasswordSignin(a);
    return;
  }

  if (a.step === 'email') {
    const email = String(a.email || '').trim().toLowerCase();
    a.email = email;
    if (!isValidEmail(email)) {
      setAuthMessage('Enter a valid email address.');
      return;
    }
    setAuthMessage(null, null);
    await sendEmailCode(email, true);
    return;
  }

  if (a.step === 'code') {
    const code = String(a.code || '').replace(/\D/g, '').slice(0, CODE_LENGTH);
    a.code = code;
    if (code.length !== CODE_LENGTH) {
      setAuthMessage('Enter the ' + CODE_LENGTH + '-digit code from your email.');
      return;
    }
    const email = String(a.email || '').trim().toLowerCase();
    const wasReset = a.intent === 'reset';
    setAuthMessage(null, null);
    a.busy = true;
    updateAuthControls();
    try {
      const data = await authRequest('/auth/v1/verify', { type: 'email', email, token: code },
        'That code is wrong or has expired.');
      if (!data || !data.access_token) {
        throw new ApiError('That code is wrong or has expired.', 400, data);
      }
      a.busy = false;
      const next = sessionFromAuth(data, email, null);
      state.session = next;
      saveSession(next);
      rememberEmail(email);
      await finishSignIn({ mode: wasReset ? 'reset' : 'code' });
    } catch (err) {
      a.busy = false;
      updateAuthControls();
      if (err instanceof SessionExpiredError) return;
      setAuthMessage(err.message || 'That code is wrong or has expired.');
    }
    return;
  }

  if (a.step === 'claim') {
    const username = normalizeUsername(a.username);
    const problem = usernameProblem(username);
    if (problem) {
      setAuthMessage(problem);
      return;
    }
    const displayName = String(a.displayName || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (displayName.length === 1) {
      setAuthMessage('Display names need at least 2 characters, or leave it blank.');
      return;
    }
    const password = String(a.password || '');
    const pwProblem = passwordProblem(password);
    if (pwProblem) {
      setAuthMessage(pwProblem);
      return;
    }
    if (password !== String(a.confirm || '')) {
      setAuthMessage('Passwords don’t match. Type them again.');
      return;
    }
    setAuthMessage(null, null);
    a.busy = true;
    updateAuthControls();
    try {
      // 1) Save the password on the verified account (skip if retrying after a
      //    taken username with the same password — the server rejects "same password").
      if (a.passwordSavedFor !== password) {
        await updateAuthUser({ password });
        a.passwordSavedFor = password;
      }
      // 2) Claim the username. The password was saved above.
      const rows = await api('/rest/v1/profiles', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          id: state.session.user.id,
          username,
          username_lower: username,
          display_name: displayName || username,
          password_set: true
        },
        fallback: 'Couldn’t claim that username.'
      });
      const row = Array.isArray(rows) ? rows[0] : rows;
      a.busy = false;
      state.profile = profileFromRow(row) || {
        id: state.session.user.id, username,
        displayName: displayName || username,
        verified: false, nametag: null, passwordSet: true
      };
      state.profile.passwordSet = true;
      rememberEmail(a.email || (state.session.user && state.session.user.email) || '');
      state.auth = freshAuth();
      enterApp();
      toast('@' + username + ' is yours.');
    } catch (err) {
      a.busy = false;
      updateAuthControls();
      if (err instanceof SessionExpiredError) return;
      setAuthMessage(err.message || 'Couldn’t create your account.');
    }
    return;
  }

  if (a.step === 'set-password') {
    const password = String(a.password || '');
    const pwProblem = passwordProblem(password);
    if (pwProblem) {
      setAuthMessage(pwProblem);
      return;
    }
    if (password !== String(a.confirm || '')) {
      setAuthMessage('Passwords don’t match. Type them again.');
      return;
    }
    setAuthMessage(null, null);
    a.busy = true;
    updateAuthControls();
    try {
      await updateAuthUser({ password });
      // Mark the profile so future sign-ins with the code go straight to the app.
      if (state.profile && state.profile.id) {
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
      }
      const wasReset = a.reset === true;
      a.busy = false;
      a.password = '';
      a.confirm = '';
      rememberEmail(a.email || (state.session.user && state.session.user.email) || '');
      state.auth = freshAuth();
      enterApp();
      toast(wasReset ? 'Password updated. Use it next time you sign in.' : 'Password saved. Use it next time you sign in.');
    } catch (err) {
      a.busy = false;
      updateAuthControls();
      if (err instanceof SessionExpiredError) return;
      setAuthMessage(err.message || 'Couldn’t save your password. Try again.');
    }
  }
}

function resendCode() {
  const a = state.auth;
  if (!a || a.busy || a.step !== 'code') return;
  if (cooldownLeftMs() > 0) return;
  const email = String(a.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) {
    setAuthMessage('Enter a valid email address.');
    return;
  }
  sendEmailCode(email, false);
}

/* ---- Mode switches ------------------------------------------------------ */

function authCodeMode() {
  const a = state.auth;
  if (!a || a.busy) return;
  state.auth = Object.assign(freshAuth(), { step: 'email', email: a.email, intent: 'code' });
  renderAuth({ focus: true });
}

function authForgot() {
  const a = state.auth;
  if (!a || a.busy) return;
  state.auth = Object.assign(freshAuth(), { step: 'email', email: a.email, intent: 'reset' });
  renderAuth({ focus: true });
}

function authBackToSignin() {
  const a = state.auth;
  if (!a || a.busy) return;
  state.auth = Object.assign(freshAuth(), { step: 'signin', email: a.email });
  renderAuth({ focus: true });
}

function authBackToEmail() {
  const a = state.auth;
  if (!a || a.busy) return;
  a.step = 'email';
  a.code = '';
  a.error = null;
  a.info = null;
  renderAuth({ focus: true });
}

/** Leave the current flow, sign out any half-finished session, start over. */
function authUseDifferentEmail() {
  const a = state.auth;
  if (!a || a.busy) return;
  const session = state.session;
  if (session && session.access_token) {
    try {
      fetch(SUPABASE_URL + '/auth/v1/logout?scope=local', {
        method: 'POST',
        keepalive: true,
        headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token }
      }).catch(() => {});
    } catch (_) { /* best effort */ }
    state.session = null;
    clearSavedSession();
  }
  state.profile = null;
  state.auth = freshAuth();
  state.auth.email = '';
  state.auth.info = 'Use another email to sign in.';
  renderAuth({ focus: true });
}

/* ---- Session bootstrap -------------------------------------------------- */

async function fetchMyProfile() {
  const uid = state.session && state.session.user && state.session.user.id;
  if (!uid) return null;
  const rows = await api(
    '/rest/v1/profiles?id=eq.' + encodeURIComponent(uid) +
    '&select=id,username,display_name,verified,nametag,password_set,avatar',
    { fallback: 'Couldn’t load your account.' }
  );
  const row = Array.isArray(rows) ? rows[0] : rows;
  return row ? profileFromRow(row) : null;
}

/**
 * After a code was verified or a password sign-in succeeded: load the profile,
 * ask new accounts for a username + password, or ask accounts without a
 * password (and password resets) to choose one before entering the app.
 */
async function finishSignIn(opts = {}) {
  renderSplash();
  try {
    const profile = await fetchMyProfile();
    const email = (state.session && state.session.user && state.session.user.email) || state.auth.email || '';
    if (profile) {
      state.profile = profile;
      if (opts.mode === 'reset' || !profile.passwordSet) {
        state.auth = Object.assign(freshAuth(), {
          step: 'set-password', email, reset: opts.mode === 'reset'
        });
        renderAuth({ focus: true });
        return;
      }
      state.auth = freshAuth();
      rememberEmail(email);
      enterApp();
      return;
    }
    state.profile = null;
    state.auth = Object.assign(freshAuth(), { step: 'claim', email });
    renderAuth({ focus: true });
  } catch (err) {
    if (err instanceof SessionExpiredError) return;
    renderBootError(err.message || NETWORK_MESSAGE);
  }
}

/* ---- Sign out / expiry -------------------------------------------------- */

function resetToSignedOut(info) {
  if (state.authTimer) {
    window.clearInterval(state.authTimer);
    state.authTimer = null;
  }
  clearChatTimers();
  state.attachToken += 1;
  state.attachedId = null;
  state.activeChatId = null;
  state.session = null;
  state.profile = null;
  state.conversations = [];
  state.conversationsLoading = false;
  state.conversationsError = null;
  state.conversationsLoadedAt = 0;
  state.chatMessages = [];
  state.chatHasMore = false;
  state.chatLoadingOlder = false;
  state.chatLoading = false;
  state.chatError = null;
  state.chatPresence = [];
  state.chatMembers = [];
  state.groupMembersLoaded = false;
  state.groupMembersLoading = false;
  state.groupMembersError = null;
  state.syncing = false;
  state.sending = false;
  state.pollInFlight = false;
  state.sheet = null;
  state.sheetHistoryPushed = false;
  state.people = { query: '', results: [], loading: false, error: null, searched: false, seq: (state.people.seq || 0) + 1 };
  state.editName = { editing: false, value: '', saving: false, error: null };
  state.photo = { busy: false, error: null };
  state.updates = freshUpdatesState();
  state.updateCompose = freshUpdateCompose();
  state.pw = { value: '', confirm: '', saving: false, error: null };
  state.msgEdit = { value: '', saving: false, error: null };
  state.auth = freshAuth();
  state.auth.info = info || null;
  clearSavedSession();
  if (state.activeChatId) state.activeChatId = null;
  const overlay = document.getElementById('chat-overlay');
  if (overlay) overlay.innerHTML = '';
  renderSheet();
  renderAuth();
}

/** Called by core.js when a refresh token is rejected. */
function expireSession() {
  if (state.expiring) return;
  state.expiring = true;
  try {
    detachActiveChat({ markOffline: true });
    const hs = window.history.state;
    const needsPop = !!(hs && (hs.lantern === 'chat' || hs.lantern === 'sheet'));
    resetToSignedOut('Your session expired. Sign in again with your email and password.');
    if (needsPop) {
      try { window.history.back(); } catch (_) { /* ignore */ }
    }
  } finally {
    state.expiring = false;
  }
}

/** Sign out for real, after the confirm sheet. */
function performSignOut() {
  const session = state.session;
  const hadSheetHistory = state.sheetHistoryPushed;
  state.sheet = null;
  state.sheetHistoryPushed = false;
  renderSheet();

  detachActiveChat({ markOffline: true });
  if (session && session.access_token) {
    try {
      fetch(SUPABASE_URL + '/auth/v1/logout?scope=local', {
        method: 'POST',
        keepalive: true,
        headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token }
      }).catch(() => {});
    } catch (_) { /* best effort */ }
  }

  resetToSignedOut('Signed out. Sign in again with your email and password — no code needed.');
  if (hadSheetHistory) {
    const hs = window.history.state;
    if (hs && hs.lantern === 'sheet') {
      try { window.history.back(); } catch (_) { /* ignore */ }
    }
  }
}
