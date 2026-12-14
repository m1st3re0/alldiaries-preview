(() => {
  const key = 'pir-diary-appearance-v1';
  const options = { background: ['frost', 'mountains', 'dunes', 'solid'], palette: ['amethyst', 'blue', 'amber'] };
  const root = document.documentElement;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
  const choices = Object.fromEntries(Object.entries(options).map(([name, values]) =>
    [name, values.includes(saved?.[name]) ? saved[name] : values[0]]
  ));

  function apply() {
    Object.assign(root.dataset, choices);
    const theme = { amethyst: '#24103d', blue: '#10293d', amber: '#38220f' };
    document.querySelector('meta[name=theme-color]').content = theme[choices.palette];
    window.dispatchEvent(new Event('diaryappearancechange'));
  }
  apply();

  document.addEventListener('DOMContentLoaded', () => {
    const panel = document.querySelector('#appearance');
    for (const input of panel.querySelectorAll('input')) {
      input.checked = choices[input.name] === input.value;
    }
    panel.addEventListener('change', ({target}) => {
      if (!options[target.name]?.includes(target.value)) return;
      choices[target.name] = target.value;
      apply();
      try { localStorage.setItem(key, JSON.stringify(choices)); }
      catch { panel.querySelector('[role=status]').textContent = 'Настройка действует до перезагрузки.'; }
    });
  });
})();
