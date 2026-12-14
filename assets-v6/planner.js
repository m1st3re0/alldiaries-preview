(() => {
  const opener = document.querySelector('#open-planner');
  if (!opener) return;

  const fullDate = new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'long', timeZone:'UTC'});
  const shortDate = new Intl.DateTimeFormat('ru-RU', {day:'2-digit', month:'2-digit', timeZone:'UTC'});
  const weekDate = new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'long', year:'numeric', timeZone:'UTC'});
  const dialog = document.createElement('dialog');
  dialog.id = 'weekly-planner';
  dialog.setAttribute('aria-labelledby', 'planner-title');
  dialog.setAttribute('aria-describedby', 'planner-range');
  dialog.innerHTML = `
    <div class="planner-shell">
      <header class="planner-header">
        <div>
          <h2 id="planner-title">Составить расписание</h2>
          <p id="planner-range"></p>
        </div>
        <button class="planner-close" type="button" data-planner-close aria-label="Закрыть без сохранения">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg>
        </button>
      </header>
      <div class="planner-tabs" role="tablist" aria-label="Дни недели"></div>
      <div class="planner-body" id="planner-day-panel" role="tabpanel">
        <div class="planner-day-head">
          <h3 id="planner-day-heading"></h3>
          <button class="planner-button" type="button" data-planner-add>Добавить занятие</button>
        </div>
        <form class="planner-form" aria-labelledby="planner-form-title" hidden>
          <h4 id="planner-form-title"></h4>
          <label class="planner-wide">Название занятия<input name="title" required maxlength="100"></label>
          <label>День недели<select name="weekday"></select></label>
          <label>Время начала<input name="time" type="time" required></label>
          <label class="planner-wide">Подробности<textarea name="detail" maxlength="240" rows="2"></textarea></label>
          <div class="planner-actions planner-wide">
            <button class="planner-button" type="submit">Готово</button>
            <button class="planner-button" type="button" data-planner-cancel-edit>Отменить правку</button>
          </div>
        </form>
        <ul class="planner-list" aria-label="Занятия на выбранный день"></ul>
        <p class="planner-empty">На этот день занятий нет.</p>
      </div>
      <footer class="planner-footer">
        <div class="planner-feedback" hidden>
          <p class="planner-error" role="alert"></p>
          <button class="planner-button" type="button" data-planner-other-changes hidden>Принять изменения из другой вкладки</button>
        </div>
        <p class="planner-status" role="status">Изменения сохраняются на выбранную неделю.</p>
        <div class="planner-actions">
          <button class="planner-button" type="button" data-planner-close>Отмена</button>
          <button class="planner-button planner-primary" type="button" data-planner-save>Сохранить неделю</button>
        </div>
      </footer>
    </div>`;
  document.body.append(dialog);

  const range = dialog.querySelector('#planner-range');
  const tabs = dialog.querySelector('.planner-tabs');
  const panel = dialog.querySelector('.planner-body');
  const heading = dialog.querySelector('#planner-day-heading');
  const list = dialog.querySelector('.planner-list');
  const empty = dialog.querySelector('.planner-empty');
  const form = dialog.querySelector('.planner-form');
  const titleField = form.elements.title;
  const dayField = form.elements.weekday;
  const timeField = form.elements.time;
  const detailField = form.elements.detail;
  const addButton = dialog.querySelector('[data-planner-add]');
  const saveButton = dialog.querySelector('[data-planner-save]');
  const feedback = dialog.querySelector('.planner-feedback');
  const error = dialog.querySelector('.planner-error');
  const otherChanges = dialog.querySelector('[data-planner-other-changes]');
  const statusLine = dialog.querySelector('.planner-status');
  const defaultStatus = statusLine.textContent;

  let monday;
  let activeDay;
  let key;
  let baseline;
  let draft;
  let edit = null;
  let saving = false;
  let session = 0;
  const removed = new Map();

  function entries(lists) {
    return new Map(lists.flatMap((lessons, day) => lessons.map(lesson => [lesson.id, {day, lesson}])));
  }

  function diff(before, after) {
    const ids = new Set([...before.keys(), ...after.keys()]);
    return [...ids].filter(id => !sameEntry(before.get(id), after.get(id)));
  }

  function sameEntry(first, second) {
    return first === second || JSON.stringify(first) === JSON.stringify(second);
  }

  function merge(latest) {
    const next = new Map(latest);
    const conflicts = [];
    for (const id of diff(baseline, draft)) {
      const desired = draft.get(id);
      const stored = latest.get(id);
      if (!sameEntry(stored, baseline.get(id)) && !sameEntry(stored, desired)) {
        conflicts.push(desired?.lesson.title ?? stored?.lesson.title ?? baseline.get(id).lesson.title);
        continue;
      }
      if (desired) next.set(id, desired);
      else next.delete(id);
    }
    return {next, conflicts};
  }

  function latestEntries() {
    return entries(readSchedule(key) ?? readSchedule(scheduleKey) ?? initialEvents);
  }

  function sortedEntries(source, day) {
    return [...source.values()].filter(item => item.day === day)
      .sort((a, b) => a.lesson.time.localeCompare(b.lesson.time));
  }

  function showError(text = '', conflict = false) {
    feedback.hidden = !text;
    otherChanges.hidden = !conflict;
    error.textContent = text;
  }

  function setStatus(text = defaultStatus) {
    statusLine.textContent = text;
  }

  function changeButton(label, action, lesson) {
    const button = document.createElement('button');
    button.className = 'planner-button planner-row-button';
    button.type = 'button';
    button.textContent = label;
    button.dataset.plannerAction = action;
    button.dataset.lesson = lesson.id;
    button.setAttribute('aria-label', label + ' занятие «' + lesson.title + '»');
    return button;
  }

  function lessonRow({lesson}, deleted = false) {
    const row = document.createElement('li');
    row.className = deleted ? 'planner-row planner-row-removed' : 'planner-row';
    const time = document.createElement('time');
    time.dateTime = lesson.time;
    time.textContent = lesson.time;
    const copy = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = lesson.title;
    copy.append(title);
    const detail = deleted ? 'Удалено из черновика' : lesson.detail;
    if (detail) {
      const caption = document.createElement('p');
      caption.textContent = detail;
      copy.append(caption);
    }
    const actions = document.createElement('div');
    actions.className = 'planner-actions planner-row-actions';
    if (deleted) actions.append(changeButton('Восстановить', 'restore', lesson));
    else actions.append(changeButton('Изменить', 'edit', lesson), changeButton('Удалить', 'delete', lesson));
    row.append(time, copy, actions);
    return row;
  }

  function renderDay() {
    for (const [index, tab] of [...tabs.children].entries()) {
      tab.tabIndex = index === activeDay ? 0 : -1;
      tab.setAttribute('aria-selected', String(index === activeDay));
    }
    panel.setAttribute('aria-labelledby', 'planner-tab-' + activeDay);
    heading.textContent = days[activeDay].weekday + ', ' + fullDate.format(monday + activeDay * dayMs);
    const lessons = sortedEntries(draft, activeDay);
    const deleted = sortedEntries(removed, activeDay);
    list.replaceChildren(...lessons.map(item => lessonRow(item)), ...deleted.map(item => lessonRow(item, true)));
    empty.hidden = Boolean(lessons.length || deleted.length);
  }

  function chooseDay(index) {
    if (index === activeDay || !canLeaveEdit()) return;
    activeDay = index;
    renderDay();
    panel.scrollTop = 0;
    tabs.children[index].focus();
  }

  function editFields() {
    return {day:Number(dayField.value), title:titleField.value.trim(), time:timeField.value, detail:detailField.value.trim()};
  }

  function canLeaveEdit() {
    if (!edit) return true;
    if (JSON.stringify(edit.initial) === JSON.stringify(editFields())) {
      closeEdit();
      return true;
    }
    showError('Нажмите «Готово» или отмените текущую правку.');
    titleField.focus();
    return false;
  }

  function closeEdit() {
    edit = null;
    form.hidden = true;
    showError();
  }

  function openEdit(id) {
    if (!canLeaveEdit()) return;
    const original = draft.get(id);
    form.reset();
    titleField.setCustomValidity('');
    titleField.value = original?.lesson.title ?? '';
    timeField.value = original?.lesson.time ?? '09:00';
    detailField.value = original?.lesson.detail ?? '';
    dayField.value = original?.day ?? activeDay;
    form.querySelector('h4').textContent = id ? 'Изменить занятие' : 'Новое занятие';
    edit = {id, initial:editFields()};
    showError();
    form.hidden = false;
    titleField.focus();
  }

  function newLessonId() {
    return 'lesson-' + (window.crypto?.randomUUID?.() ?? Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
  }

  function commitEdit(savingWeek = false) {
    if (!edit) return true;
    const fields = editFields();
    if (savingWeek && JSON.stringify(edit.initial) === JSON.stringify(fields)) {
      closeEdit();
      return true;
    }
    const {day, title, time, detail} = fields;
    titleField.setCustomValidity(title ? '' : 'Введите название занятия.');
    if (!form.reportValidity()) return false;

    const id = edit.id ?? newLessonId();
    const original = draft.get(id);
    draft.set(id, {day, lesson:{...original?.lesson, id, title, time, detail}});
    activeDay = day;
    closeEdit();
    renderDay();
    if (!savingWeek) {
      setStatus(original ? 'Правка добавлена в черновик.' : 'Занятие добавлено в черновик.');
      list.querySelector('[data-planner-action="edit"][data-lesson="' + id + '"]')?.focus();
    }
    return true;
  }

  function openPlanner() {
    session += 1;
    monday = selectedMonday;
    activeDay = selectedDay;
    key = weeklySchedulePrefix + isoDate(monday);
    loadSchedule();
    baseline = entries(days.map(day => day.events));
    draft = new Map(baseline);
    removed.clear();
    closeEdit();
    setStatus();
    range.textContent = weekDate.formatRange(monday, monday + 6 * dayMs);
    const options = [];
    const buttons = days.map((day, index) => {
      const date = monday + index * dayMs;
      const label = day.weekday + ', ' + fullDate.format(date);
      const button = document.createElement('button');
      button.id = 'planner-tab-' + index;
      button.dataset.plannerDay = index;
      button.type = 'button';
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', panel.id);
      button.setAttribute('aria-label', label);
      const weekday = document.createElement('span');
      weekday.textContent = day.short;
      const when = document.createElement('time');
      when.dateTime = isoDate(date);
      when.textContent = shortDate.format(date);
      button.append(weekday, when);
      options.push(new Option(label, index));
      return button;
    });
    tabs.replaceChildren(...buttons);
    dayField.replaceChildren(...options);
    renderDay();
    panel.scrollTop = 0;
    dialog.showModal();
    buttons[activeDay].focus();
  }

  async function storeWeek() {
    const latest = latestEntries();
    const {next, conflicts} = merge(latest);
    if (conflicts.length) {
      const first = 'В другой вкладке изменилось занятие «' + conflicts[0] + '».';
      const more = conflicts.length > 1 ? ' Другие конфликтующие занятия: ' + conflicts.slice(1).join(', ') + '.' : '';
      showError(first + more + ' Можно принять эти правки и сохранить остальные изменения черновика.', true);
      otherChanges.focus();
      return;
    }
    if (diff(latest, next).length) {
      const lists = days.map((_, day) => sortedEntries(next, day).map(item => item.lesson));
      try {
        diaryStore.setItem(key, JSON.stringify(lists));
        await DiaryVault.flush();
      } catch {
        showError('Браузер не смог сохранить расписание. Черновик остался в редакторе.');
        return;
      }
      if (selectedMonday === monday) loadSchedule();
      message = 'Расписание недели сохранено.';
      if (view && !editor) render();
      else if (view) renderNotice();
    }
    dialog.close();
  }

  async function saveWeek() {
    if (saving || !commitEdit(true)) return;
    showError();
    saving = true;
    saveButton.disabled = true;
    const savingSession = session;
    const stillOpen = () => dialog.open && session === savingSession;
    try {
      if (navigator.locks) {
        await navigator.locks.request(key, {ifAvailable:true}, lock => {
          if (!stillOpen()) return;
          if (lock) return storeWeek();
          else showError('Другая вкладка сохраняет расписание. Повторите сохранение через секунду.');
        });
      }
      else await storeWeek();
    } catch (failure) {
      if (stillOpen()) {
        if (failure.name === 'SecurityError' || failure.name === 'NotSupportedError') await storeWeek();
        else showError('Браузер не смог сохранить расписание. Черновик остался в редакторе.');
      }
    } finally {
      saving = false;
      saveButton.disabled = false;
    }
  }

  opener.addEventListener('click', openPlanner);
  saveButton.addEventListener('click', saveWeek);
  addButton.addEventListener('click', () => openEdit(null));
  titleField.addEventListener('input', () => titleField.setCustomValidity(''));
  form.addEventListener('submit', event => { event.preventDefault(); commitEdit(); });
  dialog.querySelector('[data-planner-cancel-edit]').addEventListener('click', () => {
    if (!edit) return;
    const id = edit.id;
    closeEdit();
    const previous = list.querySelector('[data-planner-action="edit"][data-lesson="' + id + '"]');
    (previous ?? addButton).focus();
  });
  for (const button of dialog.querySelectorAll('[data-planner-close]')) {
    button.addEventListener('click', () => dialog.close());
  }
  dialog.addEventListener('close', () => opener.focus());

  tabs.addEventListener('click', event => {
    const tab = event.target.closest('[data-planner-day]');
    if (tab) chooseDay(Number(tab.dataset.plannerDay));
  });
  tabs.addEventListener('keydown', event => {
    const last = days.length - 1;
    const targets = {Home:0, End:last, ArrowLeft:(activeDay || days.length) - 1, ArrowRight:(activeDay + 1) % days.length};
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    chooseDay(targets[event.key]);
  });

  list.addEventListener('click', event => {
    const button = event.target.closest('[data-planner-action]');
    if (!button) return;
    const {lesson:id, plannerAction:action} = button.dataset;
    if (action === 'edit') { openEdit(id); return; }
    if (!canLeaveEdit()) return;
    if (action === 'delete') {
      const target = draft.get(id);
      removed.set(id, target);
      draft.delete(id);
      renderDay();
      setStatus('Занятие удалено из черновика.');
      list.querySelector('[data-planner-action="restore"][data-lesson="' + id + '"]')?.focus();
    } else {
      const target = removed.get(id);
      draft.set(id, target);
      removed.delete(id);
      renderDay();
      setStatus('Занятие восстановлено в черновике.');
      list.querySelector('[data-planner-action="edit"][data-lesson="' + id + '"]')?.focus();
    }
  });

  otherChanges.addEventListener('click', () => {
    if (!canLeaveEdit()) return;
    const latest = latestEntries();
    draft = merge(latest).next;
    baseline = latest;
    for (const id of removed.keys()) if (draft.has(id) || !latest.has(id)) removed.delete(id);
    renderDay();
    showError();
    setStatus('Изменения из другой вкладки учтены.');
    saveButton.focus();
  });
  window.addEventListener('storage', event => {
    if (dialog.open && (event.key === key || event.key === scheduleKey || event.key === null)) {
      setStatus('Расписание изменилось в другой вкладке.');
    }
  });
})();
