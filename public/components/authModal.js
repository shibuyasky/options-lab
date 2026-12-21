import {feedback, node} from '../ui.js';
import {carryOver} from '../accountSync.js';
import {accountId, setAccountId} from '../userScope.js';

async function request(path, body) {
  const response = await fetch('/api/auth/' + path, {credentials: 'same-origin', cache: 'no-store',
    ...(body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {})});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = response.status === 429 ? 'Too many attempts. Wait a few minutes and try again.' : data.error || 'Accounts are unavailable. Try again.';
    throw Object.assign(new Error(message), {field: data.field});
  }
  return data;
}

/** A fresh page drops everything the previous person had on screen: Paper trades, balances and timers. */
export function switchAccount(id) {
  setAccountId(id);
  location.replace('/');
}

const fields = {
  login: [['identifier', 'Username or email', 'username'], ['password', 'Password', 'current-password']],
  register: [['displayName', 'Display name', 'name', 'e.g. Bruce'], ['username', 'Username', 'username', 'e.g. bruce'],
    ['email', 'Email (optional)', 'email'], ['password', 'Password (8 or more characters)', 'new-password'],
    ['confirm', 'Confirm password', 'new-password'], ['ownerCode', 'Owner setup code', 'one-time-code']],
};

function createModal(visitorState) {
  const dialog = node('dialog', undefined, 'auth-modal');
  dialog.id = 'auth-modal';
  dialog.setAttribute('aria-label', 'Options Lab account');
  const tabs = node('div', undefined, 'auth-tabs');
  tabs.setAttribute('role', 'tablist');
  const close = node('button', '✕');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close');
  close.onclick = () => dialog.close();
  const heading = node('div', undefined, 'auth-heading');
  heading.append(tabs, close);
  const note = node('p', undefined, 'auth-note');
  dialog.append(heading, note);
  const forms = {};

  function show(mode) {
    for (const [name, {form, tab}] of Object.entries(forms)) {
      form.hidden = name !== mode;
      tab.setAttribute('aria-selected', String(name === mode));
      tab.tabIndex = name === mode ? 0 : -1;
    }
  }
  for (const [mode, title] of [['login', 'Sign In'], ['register', 'Create Account']]) {
    const form = node('form'), tab = node('button', title), status = node('p', undefined, 'feedback'), submit = node('button', title, 'button-primary');
    form.id = 'auth-' + mode;
    submit.type = 'submit';
    form.noValidate = true;
    form.setAttribute('role', 'tabpanel');
    form.setAttribute('aria-label', title);
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', form.id);
    tab.onclick = () => show(mode);
    tab.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const other = mode === 'login' ? 'register' : 'login';
      show(other);
      forms[other].tab.focus();
    };
    status.setAttribute('role', 'alert');
    const inputs = {}, errors = {};
    for (const [name, text, autocomplete, placeholder = ''] of fields[mode]) {
      const label = node('label', text), input = node('input'), error = node('small', '', 'field-error'), row = node('span', undefined, 'auth-input');
      const secret = ['password', 'confirm', 'ownerCode'].includes(name);
      Object.assign(input, {name, autocomplete, placeholder, type: secret ? 'password' : name === 'email' ? 'email' : 'text',
        maxLength: secret ? 128 : 200, autocapitalize: 'none', spellcheck: false});
      error.id = form.id + '-' + name;
      input.setAttribute('aria-describedby', error.id);
      input.oninput = () => fail(name, '');
      row.append(input);
      if (secret) {
        const toggle = node('button', 'Show');
        toggle.type = 'button';
        toggle.setAttribute('aria-label', 'Show ' + text.replace(/ \(.*/, '').toLowerCase());
        toggle.setAttribute('aria-pressed', 'false');
        toggle.onclick = () => {
          const visible = input.type === 'password';
          input.type = visible ? 'text' : 'password';
          toggle.textContent = visible ? 'Hide' : 'Show';
          toggle.setAttribute('aria-pressed', String(visible));
        };
        row.append(toggle);
      }
      label.append(row, error);
      label.hidden = name === 'ownerCode';
      form.append(label);
      inputs[name] = input;
      errors[name] = error;
    }
    function fail(name, message) {
      errors[name].textContent = message;
      inputs[name].setAttribute('aria-invalid', String(Boolean(message)));
    }
    function check() {
      const value = name => inputs[name]?.value.trim() ?? '';
      const problems = mode === 'login' ? {
        identifier: !value('identifier') && 'Enter your username or email.', password: !inputs.password.value && 'Enter your password.',
      } : {
        displayName: value('displayName').length < 2 && 'Use at least 2 characters.',
        username: !/^[a-z0-9_.-]{3,24}$/i.test(value('username')) && 'Use 3 to 24 letters, numbers, dots, dashes or underscores.',
        email: value('email') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value('email')) && 'Enter a valid email or leave it blank.',
        password: inputs.password.value.length < 8 && 'Use at least 8 characters.',
        confirm: inputs.confirm.value !== inputs.password.value && 'The passwords do not match.',
      };
      for (const [name, message] of Object.entries(problems)) fail(name, message || '');
      const first = Object.keys(problems).find(name => problems[name]);
      if (first) inputs[first].focus();
      return !first;
    }
    form.onsubmit = async event => {
      event.preventDefault();
      feedback(status);
      if (!check()) return;
      submit.disabled = true;
      try {
        const body = Object.fromEntries(new FormData(form));
        delete body.confirm;
        const {user} = await request(mode, body);
        if (mode === 'register') await carryOver(visitorState()).catch(error => alert(error.message));
        switchAccount(user.id);
      } catch (error) {
        submit.disabled = false;
        if (inputs[error.field]) {
          inputs[error.field].closest('label').hidden = false;
          fail(error.field, error.message);
          inputs[error.field].focus();
        } else feedback(status, error.message, 'error');
      }
    };
    form.append(status, submit);
    tabs.append(tab);
    dialog.append(form);
    forms[mode] = {form, tab, inputs};
  }
  // Close on the backdrop only: a press that starts inside (selecting text) must not dismiss the form.
  let outside = false;
  const beyond = ({target, clientX: x, clientY: y}) => {
    const box = dialog.getBoundingClientRect();
    return target === dialog && (x < box.left || x > box.right || y < box.top || y > box.bottom);
  };
  dialog.onpointerdown = event => { outside = beyond(event); };
  dialog.onclick = event => { if (outside && beyond(event)) dialog.close(); };
  dialog.addEventListener('close', () => {
    for (const {form} of Object.values(forms)) {
      form.reset();
      feedback(form.querySelector('.feedback'));
      for (const error of form.querySelectorAll('.field-error')) error.textContent = '';
      for (const input of form.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
    }
  });
  document.body.append(dialog);
  return (mode, reason = '') => {
    note.textContent = reason;
    note.hidden = !reason;
    show(mode);
    if (!dialog.open) dialog.showModal();
    forms[mode].inputs[fields[mode][0][0]].focus();
  };
}

/** Header account controls. Resolves with the signed-in account, or null. `visitorState()` is what to keep when a visitor signs up. */
export async function setupAccount({signOut, visitorState, auth0Only = false}) {
  const controls = document.getElementById('account-controls');
  let user;
  try { ({user = null} = await request('me')); }
  catch { return null; } // Without the account service the app works as it did before accounts existed.
  if (accountId() !== (user?.id ?? null)) {
    setAccountId(user?.id);
    // The page loaded another person's saved settings. Skip the reload when storage is off, or it would repeat forever.
    if (accountId() === (user?.id ?? null)) { location.reload(); return new Promise(() => {}); }
  }
  if (user) {
    const pill = node('span', undefined, 'user-pill');
    pill.append(node('strong', user.displayName), node('span', '(@' + user.username + ')', 'user-handle'));
    pill.title = user.displayName + ' (@' + user.username + ')';
    if (user.role === 'owner') pill.append(node('span', 'OWNER', 'owner-badge'));
    const leave = node('button', 'Sign Out', 'button-quiet');
    leave.type = 'button';
    leave.id = 'account-signout';
    leave.onclick = signOut;
    controls.append(pill, leave);
    document.body.dataset.account = user.role;
  } else if (auth0Only) {
    return null; // Preview: the Live workspace's Auth0 sign-in is the only way in, so no app-account buttons.
  } else {
    const open = createModal(visitorState);
    const enter = node('button', 'Sign In', 'button-quiet'), create = node('button', 'Create Account', 'button-primary');
    enter.id = 'account-signin';
    create.id = 'account-create';
    enter.type = create.type = 'button';
    enter.onclick = () => open('login');
    create.onclick = () => open('register');
    controls.append(enter, create);
    document.getElementById('mode-live').addEventListener('click', event => {
      event.stopImmediatePropagation(); // Live needs an account, so the workspace switch must not run.
      open('register', 'Create a free account or sign in to unlock Live mode and connect your brokerage.');
    }, true);
  }
  controls.hidden = false;
  return user;
}
