import {node} from './ui.js';

export function setupMobileShell(icons, addIcon) {
  const byId = id => document.getElementById(id);
  const phone = matchMedia('(max-width: 767px)');
  const menu = byId('mobile-menu'), account = byId('account-controls');
  const balance = byId('balance-toggle');
  balance.onclick = () => balance.setAttribute('aria-expanded', String(balance.getAttribute('aria-expanded') !== 'true'));

  // Other views start with the balance and watchlist folded into one line.
  byId('main-content').addEventListener('stackchange', () => balance.setAttribute('aria-expanded','false'));

  // Reuse the actual account buttons. Auth and owner checks stay with their original handlers.
  const home = new Map();
  const move = id => {
    const element = byId(id);
    if (!element) return;
    const anchor = document.createComment(id);
    element.before(anchor);
    home.set(element,anchor);
    byId('menu-account').append(element);
  };
  const dismiss = () => {
    for (const [element,anchor] of home) anchor.replaceWith(element);
    home.clear();
    menu.close();
  };
  menu.oncancel = event => { event.preventDefault(); dismiss(); };
  menu.onclick = event => {
    if (event.target === menu || event.target.closest('button:not(#refresh-toggle),a')) dismiss();
  };
  const show = () => {
    const nav = menu.querySelector('nav');
    nav.replaceChildren();
    const live = byId('main-content').dataset.mode === 'live';
    const entries = live ? [...document.querySelectorAll('.workspace-tabs [role=tab]:not(.front-tab)')] : [byId('stack-tab-admin')];
    for (const target of [byId('open-option-lab'), ...entries]) {
      if (!target) continue;
      const button = node('button', target.getAttribute('aria-label') || target.textContent.trim());
      button.dataset.target = target.id;
      button.onclick = () => { dismiss(); target.click(); };
      nav.append(button);
    }
    const research = node('a','Options research ↗');
    research.href = '/research/';
    nav.append(research);
    for (const id of [account.id,'session-controls','feed-status','session-pill','refresh-toggle']) move(id);
    menu.showModal();
  };
  byId('menu-trigger').onclick = show;
  for (const bar of [byId('stack-tabs'), document.querySelector('.workspace-tabs')]) {
    const paper = bar.id === 'stack-tabs';
    const names = paper ? ['paper','scanner','chain','leaderboard'] : ['portfolio','scanner','strategy','leaderboard'];
    const labels = [paper ? 'Paper' : 'Overview','Scanner','Builder','Leaders'];
    names.forEach((name,index) => {
      const tab = byId((paper ? 'stack-tab-' : 'tab-') + name);
      const label = tab.lastChild, full = label.textContent;
      tab.classList.add('front-tab');
      tab.setAttribute('aria-label',full);
      if (paper) addIcon(tab, icons[['portfolio','scanner','strategy','leaderboard'][index]]);
      const update = () => { label.textContent = phone.matches ? labels[index] : full; };
      phone.addEventListener('change',update);
      update();
    });
    const more = node('button','More','phone-only mobile-more');
    more.type = 'button';
    more.setAttribute('aria-haspopup','dialog');
    addIcon(more,'M4 6h16 M4 12h16 M4 18h16');
    more.onclick = show;
    bar.append(more);
  }
  phone.addEventListener('change', () => { if (menu.open) dismiss(); });
}
