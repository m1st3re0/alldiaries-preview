function overviewMarkup(day) {
  const activeWeek = isoDate(selectedMonday);
  const weekNotes = notes.filter(note => note.week === activeWeek);
  const tasks = days.flatMap((_, index) => tasksForDay(selectedMonday, index));
  const finished = tasks.filter(task => task.done).length;
  const percent = tasks.length ? Math.round(finished * 100 / tasks.length) : 0;
  const lessons = days.reduce((count, item) => count + item.events.length, 0);
  const peak = Math.max(1, ...days.map(item => item.events.length));
  const bars = days.map((item, index) => {
    const count = item.events.length;
    return `<button type="button" class="load-bar" data-open-day="${index}" aria-label="${item.weekday}, занятий: ${count}" aria-pressed="${selectedDay === index}">
      <span class="load-count">${count}</span>
      <span class="load-track"><i style="height:${100 * count / peak}%"></i></span>
      <span>${item.short}</span>
    </button>`;
  }).join('');
  const pins = days.map((item, index) => {
    if (!item.events.length) return '';
    const first = item.events[0];
    const label = item.short + ' · ' + first.time;
    return `<button type="button" class="lesson-pin" data-open-day="${index}" data-show-classes
      title="${escapeText(first.title).replaceAll('"','&quot;')}"
      aria-label="${item.weekday}. Открыть расписание, начало в ${first.time}">
      <span>${label}</span><i></i>
    </button>`;
  }).join('');
  const summary = [
    ['Занятия', lessons], ['Задания', tasks.length],
    ['Выполнено', finished], ['Записи', weekNotes.length]
  ].map(([label, total]) => `<div class="summary-cell"><dt>${label}</dt><dd>${total}</dd></div>`).join('');
  return `<div class="overview">
    <div class="overview-main">
      <section class="week-map" aria-label="Начало занятий по дням недели">${pins}</section>
      <div class="charts">
        <section class="panel progress-panel">
          <h2>Выполнение заданий</h2>
          <div class="completion">
            <div class="progress-ring" style="--completion:${percent}%"><b>${percent}%</b></div>
            <div><p>Готово <strong>${finished}</strong></p><p>Осталось <strong>${tasks.length - finished}</strong></p></div>
          </div>
        </section>
        <section class="panel"><h2>Занятия за неделю</h2><div class="bars">${bars}</div></section>
      </div>
      ${eventsPanel(day)}
    </div>
    <aside class="overview-side">
      <section class="panel summary-panel"><div class="panel-head"><h2>Статистика за неделю</h2></div><dl>${summary}</dl></section>
      ${taskPanel()}
      ${journalPanel()}
    </aside>
  </div>`;
}
