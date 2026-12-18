(() => {
  "use strict";

  const core = globalThis.DailyCore;
  const elements = {
    sitesSummary: document.getElementById("sites-summary"),
    sites: document.getElementById("sites"),
    notice: document.getElementById("notice"),
    runStatus: document.getElementById("run-status"),
    runAll: document.getElementById("run-all"),
    stopRun: document.getElementById("stop-run"),
    autoRun: document.getElementById("auto-run"),
    dailyTime: document.getElementById("daily-time"),
    catchUp: document.getElementById("catch-up"),
    settingsStatus: document.getElementById("settings-status"),
    nextRun: document.getElementById("next-run"),
    saveSettings: document.getElementById("save-settings"),
    refreshState: document.getElementById("refresh-state"),
    logs: document.getElementById("logs"),
    emptyLogs: document.getElementById("empty-logs"),
  };
  const siteElements = new Map();
  const statusLabels = {
    pending: "В очереди",
    running: "Выполняется",
    manual: "Нужен ваш вход",
    success: "Выполнено",
    error: "Ошибка",
    cancelled: "Остановлено",
  };
  let currentState = null;
  let settingsLoaded = false;
  let settingsDirty = false;
  let requestPending = false;
  let refreshPending = false;
  let refreshQueued = false;

  function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function showNotice(message, kind = "info") {
    elements.notice.textContent = message;
    elements.notice.dataset.kind = kind;
    elements.notice.hidden = !message;
  }

  function isRunning() {
    return currentState?.run?.status === "running";
  }

  function selectedSiteIds() {
    return [...siteElements.entries()]
      .filter(([, refs]) => refs.choice.checked)
      .map(([siteId]) => siteId);
  }

  function formSettings() {
    return core.normalizeSettings({
      ...currentState?.settings,
      enabledSites: selectedSiteIds(),
      autoRun: elements.autoRun.checked,
      dailyTime: elements.dailyTime.value,
      catchUp: elements.catchUp.checked,
    });
  }

  function markDirty() {
    settingsDirty = true;
    renderControls();
  }

  function renderControls() {
    const running = isRunning();
    const unavailable = requestPending || !settingsLoaded;
    elements.runAll.disabled = unavailable || running || !selectedSiteIds().length;
    elements.runAll.textContent = running ? "Запуск выполняется…" : "Запустить выбранные";
    elements.stopRun.hidden = !running;
    elements.stopRun.disabled = unavailable;
    elements.saveSettings.disabled = unavailable || !settingsDirty;
    elements.refreshState.disabled = requestPending || refreshPending;
    elements.settingsStatus.textContent = settingsDirty ? "Есть изменения" : "";
    elements.autoRun.disabled = unavailable;
    elements.dailyTime.disabled = unavailable || !elements.autoRun.checked;
    elements.catchUp.disabled = unavailable || !elements.autoRun.checked;
    for (const refs of siteElements.values()) {
      refs.choice.disabled = unavailable;
      refs.run.disabled = unavailable || running;
      refs.open.disabled = unavailable;
      refs.resume.disabled = unavailable;
    }
  }

  function applySettings(settings) {
    const normalized = core.normalizeSettings(settings);
    for (const [siteId, refs] of siteElements) {
      refs.choice.checked = normalized.enabledSites.includes(siteId);
    }
    elements.autoRun.checked = normalized.autoRun;
    elements.dailyTime.value = normalized.dailyTime;
    elements.catchUp.checked = normalized.catchUp;
    settingsLoaded = true;
    settingsDirty = false;
  }

  function renderRun() {
    const run = currentState?.run;
    const manual = run?.jobs?.some((job) => job.status === "manual");
    elements.runStatus.dataset.status = manual ? "manual" : run?.status || "ready";
    elements.runStatus.textContent = manual ? "Нужен вход" : isRunning() ? "В работе" : run?.status === "stopped" ? "Остановлено" : run ? "Завершено" : "Готово";
    for (const [siteId, refs] of siteElements) {
      const job = run?.jobs?.find((item) => item.siteId === siteId);
      refs.status.textContent = job ? statusLabels[job.status] || job.status : "Не запущено";
      refs.status.dataset.status = job?.status || "idle";
      refs.message.textContent = job?.message || "";
      refs.message.hidden = !job?.message;
      refs.resume.hidden = job?.status !== "manual";
    }
  }

  function renderSchedule() {
    if (!currentState?.settings?.autoRun) {
      elements.nextRun.textContent = "Автозапуск выключен";
      return;
    }
    const next = currentState.nextRunAt;
    if (typeof next === "number" && Number.isFinite(next)) {
      const when = new Date(next).toLocaleString("ru-RU", {
        day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
      });
      elements.nextRun.textContent = `Следующий запуск: ${when}. Chrome должен быть открыт.`;
    } else {
      elements.nextRun.textContent = `Каждый день в ${currentState.settings.dailyTime}, по времени компьютера. Chrome должен быть открыт.`;
    }
  }

  function renderLogs() {
    const logs = Array.isArray(currentState?.logs) ? currentState.logs : [];
    elements.logs.replaceChildren();
    elements.emptyLogs.hidden = logs.length > 0;
    for (const log of logs.slice(-12).reverse()) {
      const item = makeElement("li", "log");
      item.dataset.level = log.level || "info";
      const time = makeElement("time");
      const date = new Date(log.at);
      if (!Number.isNaN(date.getTime())) {
        time.dateTime = date.toISOString();
        time.textContent = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
        time.title = date.toLocaleString("ru-RU");
      } else {
        time.textContent = "—";
      }
      const siteName = core.SITES.find((site) => site.id === log.siteId)?.name;
      const message = makeElement("span", "log-message", `${siteName ? `${siteName}: ` : ""}${log.message || ""}`);
      item.append(time, message);
      elements.logs.append(item);
    }
  }

  function renderState(state, forceSettings = false) {
    currentState = state;
    if (!settingsLoaded || forceSettings || !settingsDirty) applySettings(state.settings);
    renderRun();
    renderSchedule();
    renderLogs();
    renderControls();
  }

  async function sendMessage(message) {
    const result = await chrome.runtime.sendMessage(message);
    if (!result?.ok) throw new Error(result?.error || "Расширение не ответило. Обновите панель.");
    return result;
  }

  async function refreshState() {
    if (refreshPending) {
      refreshQueued = true;
      return;
    }
    refreshPending = true;
    renderControls();
    try {
      do {
        refreshQueued = false;
        const state = await sendMessage({ type: "GET_STATE" });
        renderState(state);
      } while (refreshQueued);
    } catch (error) {
      showNotice(error.message || "Не удалось прочитать состояние расширения.", "error");
    } finally {
      refreshPending = false;
      renderControls();
    }
  }

  async function mutate(type, payload = {}, successMessage = "") {
    if (requestPending) return;
    requestPending = true;
    showNotice("");
    renderControls();
    try {
      const result = await sendMessage({ type, ...payload });
      if (result.settings) renderState(result, type === "SAVE_SETTINGS");
      else await refreshState();
      if (successMessage) showNotice(successMessage);
    } catch (error) {
      showNotice(error.message || "Не удалось выполнить действие.", "error");
    } finally {
      requestPending = false;
      renderControls();
    }
  }

  function formatSitesCount(count) {
    const mod10 = count % 10;
    const mod100 = count % 100;
    const word = mod10 === 1 && mod100 !== 11
      ? "сайт"
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? "сайта"
        : "сайтов";
    return `${count} ${word} · один запуск`;
  }

  function buildSites() {
    if (elements.sitesSummary) {
      elements.sitesSummary.textContent = formatSitesCount(core.SITES.length);
    }
    for (const site of core.SITES) {
      const card = makeElement("article", "site");
      const top = makeElement("div", "site-top");
      const label = makeElement("label", "site-choice");
      const choice = document.createElement("input");
      choice.type = "checkbox";
      choice.value = site.id;
      choice.setAttribute("aria-label", `Включить ${site.name} в выбранные сайты`);
      choice.addEventListener("change", markDirty);
      label.append(choice, makeElement("span", "site-name", site.name));
      const status = makeElement("span", "site-status", "Не запущено");
      top.append(label, status);
      const task = makeElement("p", "site-task", site.task);
      const message = makeElement("p", "site-message");
      message.hidden = true;
      const actions = makeElement("div", "site-actions");
      const run = makeElement("button", "text-button", "Запуск");
      run.type = "button";
      run.title = `Запустить только ${site.name}`;
      run.setAttribute("aria-label", `Запустить только ${site.name}`);
      run.addEventListener("click", () => mutate("START_RUN", { siteIds: [site.id] }));
      const resume = makeElement("button", "text-button", "Продолжить");
      resume.type = "button";
      resume.hidden = true;
      resume.title = "Продолжить после ручного входа во вкладке сайта";
      resume.setAttribute("aria-label", `Продолжить ${site.name} после ручного входа`);
      resume.addEventListener("click", () => mutate("RESUME_JOB", { siteId: site.id }));
      const open = makeElement("button", "text-button", "Открыть ↗");
      open.type = "button";
      open.title = site.url;
      open.setAttribute("aria-label", `Открыть ${site.name}`);
      open.addEventListener("click", () => mutate("OPEN_SITE", { siteId: site.id }));
      actions.append(run, resume, open);
      card.append(top, task, message, actions);
      elements.sites.append(card);
      siteElements.set(site.id, { choice, status, message, run, resume, open });
    }
  }

  buildSites();
  elements.autoRun.addEventListener("change", markDirty);
  elements.dailyTime.addEventListener("input", markDirty);
  elements.catchUp.addEventListener("change", markDirty);
  elements.runAll.addEventListener("click", () => mutate("START_RUN", { siteIds: selectedSiteIds() }));
  elements.stopRun.addEventListener("click", () => mutate("STOP_RUN"));
  elements.refreshState.addEventListener("click", () => refreshState());
  elements.saveSettings.addEventListener("click", () => {
    if (!elements.dailyTime.checkValidity() || !/^\d{2}:\d{2}$/.test(elements.dailyTime.value)) {
      showNotice("Укажите время ежедневного запуска.", "error");
      elements.dailyTime.reportValidity();
      return;
    }
    if (elements.autoRun.checked && !selectedSiteIds().length) {
      showNotice("Выберите хотя бы один сайт для ежедневного запуска.", "error");
      return;
    }
    mutate("SAVE_SETTINGS", { settings: formSettings() }, "Настройки сохранены.");
  });
  chrome.storage.onChanged.addListener((_changes, areaName) => {
    if (areaName === "local") refreshState();
  });
  refreshState();
})();
