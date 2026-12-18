(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SiteActions = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const CONTROLS = 'button, a[href], [role="button"], [role="menuitem"], .semi-dropdown-item, input[type="submit"], input[type="button"]';
  const LOGOUT = /^(?:log\s*out|sign\s*out|logout|quit|выйти|выход|выйти из (?:аккаунта|профиля)|退出登录|退出登錄|退出|登出|注销)$/iu;
  const SIGN_IN = /(?:sign\s*in|log\s*in|login|войти|вход|авторизац|登录|登入)/iu;
  const CHECK_IN_TITLE = /^(?:daily\s*check[\s-]*in|每日签到|每日簽到|每日打卡|ежедневн(?:ая|ый)\s+(?:отметка|бонус|вход))$/iu;
  const CLAIMED = /^(?:claimed\s*today|checked\s*in\s*today|already\s*(?:claimed|checked\s*in)(?:\s*today)?|今日已签到|今天已签到|已签到|今日已簽到|今日已领取|今日已領取|已领取|сегодня\s*(?:получено|получен)|уже\s*получен(?:о)?(?:\s*сегодня)?|бонус\s*получен)$/iu;
  const CLAIM = /^(?:claim(?:\s+(?:today|now|reward|bonus|daily\s+(?:reward|bonus)))?|check[\s-]*in(?:\s*(?:today|now)|\s+for\s+[\d.,\s]+(?:\s*(?:quota|credits?|tokens?))?)?|daily\s*check[\s-]*in|签到(?:领取)?|立即签到|(?:签到领|簽到領)\s*[\d.,\s]+(?:额度|配额)?|领取(?:奖励|今日奖励)?|每日签到|簽到|получить(?:\s+(?:бонус|награду))?|отметиться)$/iu;
  const API12ZX_CLAIM = /^(?:(?:今日可领\s*)?(?:全站|立即|每日)?\s*(?:签到|簽到)|(?:(?:platform|daily)\s+)?check[\s-]*in(?:\s+now)?)(?:\s*[+＋]\s*\d+(?:[.,]\d+)?)?$/iu;
  const API12ZX_CLAIMED = /^(?:今日\s*已\s*(?:签|簽)到?|checked\s+in\s+today|already\s+checked\s+in(?:\s+today)?)$/iu;

  function clean(value) {
    return String(value || '').replace(/\s+/gu, ' ').trim();
  }

  function label(element) {
    return clean(element.textContent || element.value || element.getAttribute('aria-label'));
  }

  function visible(element, doc) {
    if (!element || !element.isConnected) return false;
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      if (node.hidden || node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('inert')) return false;
      const style = doc.defaultView && doc.defaultView.getComputedStyle(node);
      if (style && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse')) return false;
    }
    // Layout-less DOM implementations are also supported by the unit tests.
    if (doc.documentElement.getClientRects().length && !element.getClientRects().length) return false;
    return true;
  }

  function disabled(element) {
    return Boolean(element.disabled || element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true' || element.hasAttribute('data-disabled'));
  }

  function controls(doc, scope) {
    return [...(scope || doc).querySelectorAll(CONTROLS)].filter(element => visible(element, doc));
  }

  function unique(elements) {
    return elements.length === 1 ? elements[0] : null;
  }

  function wait(message) {
    return { kind: 'wait', message, delayMs: 900 };
  }

  function action(element, message, nextPhase) {
    return { kind: 'action', element, message, ...(nextPhase ? { nextPhase } : {}), delayMs: 900 };
  }

  function pagePath(doc) {
    try { return new URL(doc.location.href).pathname; } catch (_) { return ''; }
  }

  function loginRoute(doc) {
    return /\/(?:login|signin|sign-in|auth\/(?:login|signin|sign-in))(?:\/|$)/iu.test(pagePath(doc));
  }

  function dashboardRoute(siteId, doc) {
    const path = pagePath(doc);
    return siteId === 'agentrouter' ? /^\/console(?:\/|$)/u.test(path) : /^\/dashboard(?:\/|$)/u.test(path);
  }

  function profileButton(siteId, doc) {
    const buttons = [...doc.querySelectorAll('button, [role="button"]')].filter(element => visible(element, doc));
    const semantic = buttons.filter(element => /^(?:user\s*menu|account\s*menu|profile\s*menu|меню\s*(?:пользователя|профиля)|用户菜单|用户中心)$/iu.test(clean(element.getAttribute('aria-label'))));
    if (semantic.length) return unique(semantic);
    if (siteId === 'agentrouter') {
      return unique(buttons.filter(element => element.matches('[aria-haspopup]') && element.querySelector('.semi-avatar') && element.querySelector('[aria-label="chevron_down"], .semi-icon-chevron_down')));
    }
    if (siteId === 'freegg') {
      const candidates = buttons.filter(element => element.matches('[data-slot="dropdown-menu-trigger"][aria-haspopup="menu"]'));
      const avatars = candidates.filter(element => element.querySelector('[data-slot="avatar"], [data-slot="avatar-fallback"], [data-slot="avatar-image"]'));
      if (avatars.length) return unique(avatars);
      return unique(candidates.filter(element => !element.getAttribute('aria-label') && /^[\p{L}\p{N}]{1,3}$/u.test(label(element)) && !element.querySelector('.lucide-languages, .lucide-globe')));
    }
    return null;
  }

  function githubLogin(doc) {
    const isLoginPage = loginRoute(doc) || Boolean(doc.querySelector('form input[type="password"]'));
    const matches = controls(doc).filter(element => {
      if (disabled(element)) return false;
      const text = clean([label(element), element.getAttribute('aria-label')].join(' '));
      if (!/github/iu.test(text)) return false;
      if (element.tagName === 'A') {
        let url;
        try { url = new URL(element.href, doc.location.href); } catch (_) { return false; }
        if (url.hostname === 'github.com') return /^\/(?:login\/oauth\/authorize|login)(?:\/|$)/u.test(url.pathname);
        return url.origin === doc.location.origin && /(?:auth|oauth|login|signin).*github|github.*(?:auth|oauth|login|signin)/iu.test(url.pathname);
      }
      return isLoginPage && (/^(?:github\s*){1,2}$/iu.test(text) || SIGN_IN.test(text) || /(?:continue\s*with|使用|通过|через|продолжить)/iu.test(text));
    });
    return { element: unique(matches), ambiguous: matches.length > 1 };
  }

  function legalAgreementBlocker(doc) {
    if (!loginRoute(doc)) return null;
    const blockedGithub = controls(doc).some(element => disabled(element) && /github/iu.test(clean([label(element), element.getAttribute('aria-label')].join(' '))));
    if (!blockedGithub) return null;
    for (const checkbox of doc.querySelectorAll('input[type="checkbox"], [role="checkbox"]')) {
      if (!visible(checkbox, doc)) continue;
      const unchecked = checkbox.matches('input') ? !checkbox.checked : checkbox.getAttribute('aria-checked') === 'false' || checkbox.getAttribute('data-state') === 'unchecked';
      if (!unchecked) continue;
      const associated = [...doc.querySelectorAll('label')].filter(element => (checkbox.id && element.htmlFor === checkbox.id) || element.contains(checkbox));
      const named = clean(checkbox.getAttribute('aria-labelledby')).split(/\s+/u).filter(Boolean).map(id => doc.getElementById(id)).filter(Boolean);
      const text = clean([checkbox.getAttribute('aria-label'), ...associated.filter(element => visible(element, doc)).map(element => element.textContent), ...named.filter(element => visible(element, doc)).map(element => element.textContent)].join(' '));
      if (/(?:terms(?:\s*of\s*(?:service|use))?|user\s*agreement|legal\s*(?:terms|agreement)|privacy\s*policy|пользовательск[а-я]+\s*соглашени|условия\s*использования|политик[а-я]*\s*конфиденциальности|用户协议|用户協議|隐私政策|隱私政策)/iu.test(text)) {
        return { kind: 'manual', message: 'На странице входа требуется подтверждение условий или политики конфиденциальности. Ознакомьтесь с ними и завершите вход в открытой вкладке, затем нажмите «Продолжить».' };
      }
    }
    return null;
  }

  function signedOut(doc) {
    if (loginRoute(doc)) return true;
    return Boolean(doc.querySelector('form input[type="password"]') && controls(doc).some(element => SIGN_IN.test(label(element))));
  }

  function announcement(doc) {
    for (const dialog of doc.querySelectorAll('[role="dialog"], dialog[open]')) {
      if (!visible(dialog, doc)) continue;
      const text = clean(dialog.textContent);
      if (!/(?:system\s*notice|announcements?|系统公告|系统通知|системн(?:ое|ые)\s*(?:объявлени|уведомлени))/iu.test(text)) continue;
      if (/(?:terms\s*of\s*service|accept\s*(?:terms|agreement)|условия\s*использования|用户协议)/iu.test(text)) continue;
      const buttons = controls(doc, dialog).filter(element => !disabled(element));
      const preferred = unique(buttons.filter(element => /^(?:close\s*notice|关闭公告|关闭通知|закрыть\s*объявление)$/iu.test(label(element))));
      const close = preferred || unique(buttons.filter(element => /^(?:close|关闭|закрыть)$/iu.test(label(element))));
      if (close) return action(close, 'Закрываю системное объявление.');
    }
    return null;
  }

  function accountLogoutButtons(siteId, doc, profile) {
    if (!profile || !dashboardRoute(siteId, doc)) return [];
    const linkedIds = [profile.getAttribute('aria-controls'), profile.getAttribute('data-popupid')].filter(Boolean);
    const linked = linkedIds.map(id => doc.getElementById(id)).filter(element => element && visible(element, doc));
    const menus = linked.length ? linked : [...doc.querySelectorAll('[role="menu"], [data-slot="dropdown-menu-content"], .semi-dropdown-menu, .semi-dropdown-content')]
      .filter(menu => visible(menu, doc) && (!menu.getAttribute('aria-labelledby') || menu.getAttribute('aria-labelledby').split(/\s+/u).includes(profile.id)));
    const buttons = menus.flatMap(menu => controls(doc, menu)).filter(element => LOGOUT.test(label(element)) && !disabled(element));
    return [...new Set(buttons)];
  }

  function logoutConfirmation(doc) {
    for (const dialog of doc.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')) {
      if (!visible(dialog, doc) || !/(?:log\s*out|sign\s*out|выйти|выход|退出登录|退出登錄)/iu.test(clean(dialog.textContent))) continue;
      const confirm = unique(controls(doc, dialog).filter(element => !disabled(element) && /^(?:confirm|yes|ok|log\s*out|sign\s*out|выйти|да|подтвердить|确认|确定|是|退出登录)$/iu.test(label(element))));
      if (confirm) return action(confirm, 'Подтверждаю выход из профиля.');
    }
    return null;
  }

  function authentication(siteId, phase, doc) {
    const notice = announcement(doc);
    if (notice) return notice;
    if (phase === 'logout') {
      if (signedOut(doc)) return { kind: 'advance', nextPhase: 'login', message: 'Профиль уже вышел. Перехожу к входу через GitHub.' };
      const profile = profileButton(siteId, doc);
      const logoutButtons = accountLogoutButtons(siteId, doc, profile);
      const logout = unique(logoutButtons);
      if (logout) return action(logout, 'Выхожу из профиля.', 'login');
      if (logoutButtons.length > 1) return wait('Найдено несколько элементов выхода. Жду однозначное меню профиля.');
      if (profile && profile.getAttribute('aria-expanded') !== 'true') return action(profile, 'Открываю меню профиля.');
      return wait('Жду загрузки меню профиля и кнопки выхода.');
    }
    if (phase === 'login') {
      const confirmation = logoutConfirmation(doc);
      if (confirmation) return confirmation;
      const legal = legalAgreementBlocker(doc);
      if (legal) return legal;
      const github = githubLogin(doc);
      if (github.element) return action(github.element, 'Запускаю вход через GitHub.', 'verify');
      if (github.ambiguous) return wait('Найдено несколько кнопок входа через GitHub.');
      if (signedOut(doc) && controls(doc).some(element => SIGN_IN.test(label(element)))) {
        return wait('Жду доступную кнопку входа через GitHub.');
      }
      return wait('Жду страницу входа и кнопку GitHub.');
    }
    if (phase === 'verify') {
      if (dashboardRoute(siteId, doc) && profileButton(siteId, doc)) {
        if (siteId === 'freegg') return {kind: 'advance', nextPhase: 'wallet', message: 'Вход подтверждён. Открываю кошелёк FreeGG.'};
        return { kind: 'advance', nextPhase: 'bonus', message: 'Вход подтверждён. Проверяю суточное начисление.' };
      }
      if (signedOut(doc) && doc.querySelector('input[type="password"], input[name="otp"], input[autocomplete="one-time-code"]')) {
        return { kind: 'manual', message: 'Для входа требуется ваше действие. Завершите авторизацию в открытой вкладке и нажмите «Продолжить».' };
      }
      return wait('Жду завершения GitHub OAuth и подтверждения входа в кабинет.');
    }
    if (siteId === 'freegg' && phase === 'wallet') {
      if (signedOut(doc)) return {kind: 'manual', message: 'Для доступа к кошельку войдите в FreeGG и нажмите «Продолжить».'};
      const main = doc.querySelector('main, [role="main"]');
      if (/^\/wallet\/?$/u.test(pagePath(doc)) && main && visible(main, doc) && clean(main.textContent) && !main.querySelector('[aria-busy="true"]')) {
        return {kind: 'advance', nextPhase: 'bonus', message: 'Кошелёк открыт. Проверяю журнал FreeGG.'};
      }
      return wait('Жду загрузки кошелька FreeGG.');
    }
    return { kind: 'error', message: 'Неизвестный этап авторизации.' };
  }

  function todayKey(context) {
    if (context && /^\d{4}-\d{2}-\d{2}$/u.test(context.todayKey || '')) return context.todayKey;
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  function rowDate(text) {
    const date = text.match(/(?:^|[^\d])(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/u);
    return date ? `${date[1]}-${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}` : null;
  }

  function bonus(siteId, doc, context) {
    if (signedOut(doc)) return { kind: 'manual', message: 'Для проверки суточного бонуса нужен вход. Завершите авторизацию и нажмите «Продолжить».' };
    const path = pagePath(doc);
    if (!(siteId === 'freegg' ? /^\/usage-logs\/common(?:\/|$)/u : /^\/console\/log(?:\/|$)/u).test(path)) {
      return wait('Открываю журнал для проверки суточного начисления.');
    }
    const marker = siteId === 'freegg' ? /daily\s*allowance/iu : /每日签到成功|每日簽到成功|daily\s*(?:check[\s-]*in|sign[\s-]*in)(?:\s+(?:was|is))?\s*(?:success(?:ful(?:ly)?)?|succeeded)/iu;
    const day = todayKey(context);
    const rows = [...doc.querySelectorAll('tr, [role="row"], .semi-table-row, [data-slot="data-table-card"], .bg-card > div.border-b')].filter(row => visible(row, doc));
    for (const row of rows) {
      const text = clean(row.textContent);
      if (rowDate(text) !== day || !marker.test(text)) continue;
      const amount = text.match(/([-−]?)\s*[$＄]\s*([+\-−]?)\s*(\d+(?:[.,]\d+)?)/u);
      if (amount && (amount[1] || /[-−]/u.test(amount[2]) || Number(amount[3].replace(',', '.')) <= 0)) continue;
      const formatted = amount ? ` $${Number(amount[3].replace(',', '.'))}` : '';
      return { kind: 'done', message: `Суточный бонус${formatted} уже начислен за ${day}; запись подтверждена в журнале.` };
    }
    return wait(`Проверяю журнал: жду запись о суточном начислении за ${day}.`);
  }

  function checkInCard(doc) {
    const titles = [...doc.querySelectorAll('p, h1, h2, h3, h4, span, [data-testid]')].filter(element => visible(element, doc) && CHECK_IN_TITLE.test(label(element)));
    const cards = [];
    for (const title of titles) {
      for (let parent = title.parentElement, depth = 0; parent && parent !== doc.body && depth < 5; parent = parent.parentElement, depth++) {
        if (parent.querySelector('button, [role="button"]')) {
          if (!cards.includes(parent)) cards.push(parent);
          break;
        }
      }
    }
    return unique(cards);
  }

  function claim(doc) {
    if (signedOut(doc)) return { kind: 'manual', message: 'Войдите в XingchiAPI в открытой вкладке, затем нажмите «Продолжить».' };
    if (!dashboardRoute('xingchi', doc)) return wait('Жду страницу Dashboard XingchiAPI.');
    const card = checkInCard(doc);
    if (!card) return wait('Жду раздел Daily Check-in.');
    const buttons = controls(doc, card).filter(element => element.tagName !== 'A');
    const claimed = buttons.filter(element => CLAIMED.test(label(element)));
    if (claimed.length === 1) return { kind: 'done', message: 'Ежедневный бонус уже получен: Claimed today.' };
    // The card description is a second authoritative marker, used by translations
    // whose button label does not contain the check-in status.
    if (/(?:claimed\s*today\.?\s*come\s*back\s*after\s*midnight|今日已签到|今日已簽到)/iu.test(clean(card.textContent))) {
      return { kind: 'done', message: 'Ежедневный бонус уже получен сегодня.' };
    }
    const available = buttons.filter(element => CLAIM.test(label(element)) && !disabled(element));
    const button = unique(available);
    if (button) return action(button, 'Получаю ежедневный бонус. Жду подтверждения Claimed today.');
    if (available.length > 1) return wait('В разделе Daily Check-in несколько доступных кнопок.');
    if (buttons.some(element => CLAIM.test(label(element)) && disabled(element))) return wait('Кнопка бонуса недоступна. Жду подтверждения результата.');
    return wait('Жду доступную кнопку получения ежедневного бонуса.');
  }

  function openMindsClaim(doc) {
    if (signedOut(doc)) return {kind: 'manual', message: 'Войдите в OpenMinds в открытой вкладке, затем нажмите «Продолжить».'};
    if (pagePath(doc) !== '/custom/claim') return wait('Жду страницу ежедневной награды OpenMinds.');
    const frame = [...doc.querySelectorAll('iframe')].find(candidate => {
      try { return new URL(candidate.src, doc.location.href).origin === doc.location.origin && new URL(candidate.src, doc.location.href).pathname === '/claim/'; }
      catch { return false; }
    });
    let claimDoc;
    try { claimDoc = frame?.contentDocument; } catch { return wait('Жду встроенную форму ежедневной награды OpenMinds.'); }
    if (!claimDoc?.body) return wait('Жду загрузки формы ежедневной награды OpenMinds.');
    const heading = [...claimDoc.querySelectorAll('h1, h2, h3')].find(element => /^(?:每日免费额度|daily\s+free\s+quota|daily\s+allowance)$/iu.test(clean(element.textContent)));
    if (!heading) {
      if (/登录已过期|login has expired|please log in/iu.test(clean(claimDoc.body.textContent))) {
        return {kind: 'manual', message: 'Сеанс OpenMinds истёк. Войдите в сайт и нажмите «Продолжить».'};
      }
      return wait('Жду карточку ежедневной награды OpenMinds.');
    }
    const button = claimDoc.querySelector('#b1');
    if (!button || !visible(button, claimDoc)) return wait('Жду кнопку получения дневного лимита OpenMinds.');
    const availableText = clean(claimDoc.querySelector('#avail')?.textContent);
    const statusText = clean(claimDoc.querySelector('#m1')?.textContent);
    if (/今日额度已补满|daily\s+quota\s+(?:is\s+)?full|claimed\s+today|已领取/iu.test(availableText + ' ' + statusText) || /^明天再来$/u.test(label(button))) {
      return {kind: 'done', message: 'Ежедневная награда OpenMinds уже получена. Страница показывает, что дневной лимит пополнен.'};
    }
    if (disabled(button)) return wait('Кнопка OpenMinds пока недоступна. Жду подтверждение награды.');
    if (/^(?:领取|claim)$/iu.test(label(button))) {
      const amount = availableText.match(/(?:可领|claimable)\s*[$＄]\s*(\d+(?:[.,]\d+)?)/iu);
      if (!amount || Number(amount[1].replace(',', '.')) <= 0) return wait('На странице OpenMinds сейчас нет доступной суммы награды.');
      return action(button, `Получаю ежедневную награду OpenMinds $${amount[1].replace(',', '.')}.`, undefined);
    }
    return wait('Жду доступную кнопку получения OpenMinds.');
  }

  function api12zxClaim(doc) {
    if (signedOut(doc)) return {kind: 'manual', message: 'Войдите в 12ZX API в открытой вкладке, затем нажмите «Продолжить».'};
    if (!/^\/dashboard(?:\/|$)/u.test(pagePath(doc))) return wait('Жду страницу Dashboard 12ZX API.');
    const scope = doc.querySelector('main, [role="main"]') || doc.body;
    // After check-in the dashboard replaces the button with a static div > svg + span.
    const buttons = [];
    for (const el of scope.querySelectorAll('span, button, [role="button"], input[type="button"], input[type="submit"]')) {
      const text = label(el);
      const claimed = API12ZX_CLAIMED.test(text);
      if (!claimed && !API12ZX_CLAIM.test(text)) continue;
      if (el.closest('a, nav, aside, [role="navigation"], [role="menu"], [role="dialog"], dialog, template') || !visible(el, doc)) continue;
      if (claimed) return {kind: 'done', message: '12ZX API: отметка за сегодня подтверждена.'};
      if (el.matches('button, [role="button"], input')) buttons.push(el);
    }
    const available = buttons.filter(element => !disabled(element));
    const button = unique(available);
    if (button) return action(button, 'Получаю ежедневную отметку 12ZX API. Жду подтверждения сегодня.');
    if (available.length > 1) return wait('На странице 12ZX API найдено несколько доступных кнопок отметки.');
    if (buttons.length) {
      return wait('Кнопка ежедневной отметки 12ZX API пока недоступна. Жду подтверждение результата.');
    }
    return wait('12ZX API: ищу кнопку или подтверждение отметки за сегодня.');
  }

  function turboRouterClaim(doc) {
    if (signedOut(doc)) return {kind: 'manual', message: 'Войдите в TurboRouter в открытой вкладке, затем нажмите «Продолжить».'};
    if (!/^\/wallet\/?$/u.test(pagePath(doc))) return wait('Жду кошелёк TurboRouter.');
    for (const dialog of doc.querySelectorAll('[role="dialog"], dialog[open]')) {
      if (visible(dialog, doc) && /security check|complete the security check|安全验证|安全驗證|проверка безопасности|проверку безопасности/iu.test(clean(dialog.textContent))) {
        return {kind: 'manual', message: 'TurboRouter: завершите проверку безопасности в открытой вкладке и нажмите «Продолжить».'};
      }
    }
    const card = doc.getElementById('daily-free-credits');
    if (!card || !visible(card, doc)) return wait('Жду раздел ежедневных кредитов TurboRouter в кошельке.');
    const buttons = controls(doc, card).filter(el => el.matches('button, [role="button"]') && !el.hasAttribute('aria-expanded'));
    // This disabled button is the current-day status; calendar entries also say "Checked in".
    if (buttons.some(el => /^(?:checked in|已签到|已簽到|зарегистрирован)$/iu.test(label(el)))) {
      return {kind: 'done', message: 'TurboRouter: ежедневные кредиты за сегодня получены.'};
    }
    const text = clean(card.textContent);
    if (/link your github account to claim rewards|请绑定 GitHub 账号后领取奖励|請綁定 GitHub 帳號後領取獎勵|привяжите аккаунт GitHub/iu.test(text)) {
      return {kind: 'manual', message: 'TurboRouter требует привязать GitHub для получения награды. Завершите привязку на сайте и нажмите «Продолжить».'};
    }
    if (/failed to fetch checkin status|获取签到状态失败|獲取簽到狀態失敗/iu.test(text)) {
      return {kind: 'error', message: 'TurboRouter не загрузил статус ежедневных кредитов. Проверьте кошелёк и повторите запуск.'};
    }
    const available = buttons.filter(el => !disabled(el) && /^(?:claim daily credits|claim .{1,40} free credits|领取每日额度|领取\s*.{1,40}\s*免费额度|領取每日額度|領取\s*.{1,40}\s*免費額度|получить ежедневные кредиты|получить .{1,40} бесплатных кредитов)$/iu.test(label(el)));
    const button = unique(available);
    if (button) return action(button, 'Получаю ежедневные кредиты TurboRouter. Жду подтверждения сайта.');
    return wait('TurboRouter: жду доступную кнопку или подтверждение ежедневных кредитов.');
  }

  function inspect(siteId, phase, doc, context) {
    if (!doc || !doc.body) return wait('Жду загрузки страницы.');
    if (siteId === 'xingchi') return phase === 'claim' ? claim(doc) : { kind: 'error', message: 'Неизвестный этап получения бонуса.' };
    if (siteId === 'openminds') return phase === 'claim' ? openMindsClaim(doc) : { kind: 'error', message: 'Неизвестный этап получения награды.'};
    if (siteId === 'api12zx') return phase === 'claim' ? api12zxClaim(doc) : { kind: 'error', message: 'Неизвестный этап ежедневной отметки.'};
    if (siteId === 'turborouter') return phase === 'claim' ? turboRouterClaim(doc) : {kind: 'error', message: 'Неизвестный этап ежедневных кредитов TurboRouter.'};
    if (siteId === 'freegg' || siteId === 'agentrouter') return phase === 'bonus' ? bonus(siteId, doc, context) : authentication(siteId, phase, doc);
    return { kind: 'error', message: 'Этот сайт не поддерживается.' };
  }

  return { inspect };
});
