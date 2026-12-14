/* Tasks are stored by calendar date; the built-in weekday examples remain the fallback. */
(function () {
  'use strict';
  const prefix = 'pir-diary-tasks-v1:';
  let initialized = false;
  let dialog;
  let form;
  let editing = null;
  let editingDate = '';

  function dateKey(monday, index) { return isoDate(monday + index * dayMs); }
  function defaults(index) {
    return days[index].tasks.map((item, i) => ({
      id: 'example-' + i, title: item.title, subject: item.subject,
      due: item.due || '', done: Boolean(item.done)
    }));
  }
  function tasksForDay(monday, index) {
    try {
      const raw = diaryStore.getItem(prefix + dateKey(monday, index));
      if (raw !== null) {
        const list = JSON.parse(raw);
        if (Array.isArray(list) && list.every(item => item && typeof item.id === 'string' &&
          typeof item.title === 'string' && typeof item.subject === 'string' &&
          typeof item.due === 'string' && typeof item.done === 'boolean')) return list;
      }
    } catch (_) { /* Keep the original examples available if storage is unavailable. */ }
    return defaults(index);
  }
  async function save(date, list) {
    try { diaryStore.setItem(prefix + date, JSON.stringify(list)); await DiaryVault.flush(); return true; }
    catch (_) { return false; }
  }
  function attr(value) { return escapeText(value).replaceAll('"', '&quot;'); }
  function formatDue(value) {
    if (!value) return '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    return 'Срок: ' + new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'long', year:'numeric', timeZone:'UTC'}).format(new Date(value + 'T00:00:00Z'));
  }
  function announce(text) { message = text; render(); }
  function initialize() {
    if (initialized) return;
    initialized = true;
    dialog = document.createElement('dialog');
    dialog.className = 'task-dialog';
    dialog.setAttribute('aria-labelledby', 'task-dialog-title');
    dialog.innerHTML = '<form class="task-form"><h2 id="task-dialog-title">Новое задание</h2>' +
      '<label>Задание<input name="title" maxlength="160" required autocomplete="off"></label>' +
      '<label>Предмет<input name="subject" maxlength="100" autocomplete="off"></label>' +
      '<label>Срок сдачи<input name="due" type="date"></label>' +
      '<p class="task-legacy" hidden></p><p class="task-error" role="alert" hidden></p>' +
      '<div class="task-form-actions"><button class="btn" type="submit">Сохранить</button><button class="btn quiet" type="button" data-task-cancel>Отмена</button></div></form>';
    document.body.append(dialog);
    form = dialog.querySelector('form');
    dialog.addEventListener('click', event => { if (event.target.closest('[data-task-cancel]')) dialog.close(); });
    dialog.addEventListener('close', () => { document.querySelector('[data-task-add]')?.focus(); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const title = form.elements.title.value.trim();
      if (!title) { form.elements.title.focus(); return; }
      const current = tasksForDay(editing.monday, editing.index);
      const old = editing.id === null ? null : current.find(item => item.id === editing.id);
      if (editing.id !== null && !old) { dialog.querySelector('.task-error').textContent = 'Задание уже удалено. Закройте окно и обновите список.'; dialog.querySelector('.task-error').hidden = false; return; }
      const task = {id: old ? old.id : 'task-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9),
        title, subject: form.elements.subject.value.trim(),
        due: form.elements.due.value || (old && !/^\d{4}-\d{2}-\d{2}$/.test(old.due) ? old.due : ''), done: old ? old.done : false};
      const next = old ? current.map(item => item.id === old.id ? task : item) : [...current, task];
      if (form.inert) return;
      form.inert = true;
      const activeEdit = editing;
      const saved = await save(editingDate, next);
      form.inert = false;
      if (activeEdit !== editing || !dialog.open) {
        if (saved && view && !editor) render();
        return;
      }
      if (!saved) { dialog.querySelector('.task-error').textContent = 'Не удалось сохранить задание. Проверьте настройки хранения браузера.'; dialog.querySelector('.task-error').hidden = false; return; }
      dialog.close();
      announce(old ? 'Задание изменено.' : 'Задание добавлено.');
    });
    document.addEventListener('click', async event => {
      const button = event.target.closest('[data-task-add], [data-task-edit], [data-task-delete]');
      if (!button || !button.closest('.tasks-panel')) return;
      const list = tasksForDay(selectedMonday, selectedDay);
      const id = button.dataset.taskEdit || button.dataset.taskDelete;
      const item = id ? list.find(task => task.id === id) : null;
      if (button.hasAttribute('data-task-delete')) {
        if (!item || !window.confirm('Удалить задание «' + item.title + '»?')) return;
        if (!await save(dateKey(selectedMonday, selectedDay), list.filter(task => task.id !== id))) { announce('Не удалось удалить задание. Проверьте настройки хранения браузера.'); return; }
        announce('Задание удалено.');
        document.querySelector('[data-task-add]')?.focus();
        return;
      }
      if (id && !item) return;
      editing = {monday:selectedMonday, index:selectedDay, id: item ? item.id : null};
      editingDate = dateKey(selectedMonday, selectedDay);
      form.reset();
      dialog.querySelector('#task-dialog-title').textContent = item ? 'Изменить задание' : 'Новое задание';
      form.elements.title.value = item?.title || '';
      form.elements.subject.value = item?.subject || '';
      const legacy = dialog.querySelector('.task-legacy');
      const isDate = item && /^\d{4}-\d{2}-\d{2}$/.test(item.due);
      form.elements.due.value = isDate ? item.due : '';
      legacy.hidden = !item?.due || isDate;
      legacy.textContent = legacy.hidden ? '' : 'Текущий срок: ' + item.due + '. Выберите дату, чтобы изменить его.';
      dialog.querySelector('.task-error').hidden = true;
      dialog.showModal();
      form.elements.title.focus();
    });
    document.addEventListener('change', async event => {
      if (!event.target.matches('[data-task-done]') || !event.target.closest('.tasks-panel')) return;
      const list = tasksForDay(selectedMonday, selectedDay);
      const item = list.find(task => task.id === event.target.dataset.taskDone);
      if (!item) return;
      item.done = event.target.checked;
      if (!await save(dateKey(selectedMonday, selectedDay), list)) { event.target.checked = !event.target.checked; announce('Не удалось сохранить отметку. Проверьте настройки хранения браузера.'); return; }
      announce(item.done ? 'Задание выполнено.' : 'Задание возвращено в работу.');
      document.querySelector('[data-task-done="' + CSS.escape(item.id) + '"]')?.focus();
    });
    window.addEventListener('storage', event => {
      if (!view || document.querySelector('#editor')) return;
      const currentDay = prefix + dateKey(selectedMonday, selectedDay);
      const currentWeek = view === 'today' && Array.from({length: 7}, (_, index) => prefix + dateKey(selectedMonday, index)).includes(event.key);
      if (event.key === null || event.key === currentDay || currentWeek) render();
    });
  }
  function taskPanel() {
    initialize();
    const list = tasksForDay(selectedMonday, selectedDay);
    const rows = list.map(item => '<li class="task task-item' + (item.done ? ' is-done' : '') + '">' +
      '<label class="task-check"><input type="checkbox" data-task-done="' + attr(item.id) + '"' + (item.done ? ' checked' : '') + ' aria-label="Выполнено: ' + attr(item.title) + '"><span class="task-copy"><span class="task-title">' + escapeText(item.title) + '</span>' +
      '<span class="task-meta">' + [item.subject, formatDue(item.due)].filter(Boolean).map(escapeText).join(' · ') + '</span></span></label>' +
      '<div class="task-item-actions"><button class="link" type="button" data-task-edit="' + attr(item.id) + '">Изменить</button><button class="link" type="button" data-task-delete="' + attr(item.id) + '">Удалить</button></div></li>').join('');
    return '<section class="panel tasks-panel"><div class="panel-head"><h2>Задания</h2><button class="link" type="button" data-task-add>Добавить задание</button></div>' +
      (rows ? '<ul class="rows">' + rows + '</ul>' : '<p class="empty">На этот день заданий нет.</p>') + '</section>';
  }
  window.taskPanel = taskPanel;
  window.tasksForDay = tasksForDay;
})();
