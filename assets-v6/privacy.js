(() => {
  const vault = window.DiaryVault;
  if (!vault) {
    const warning = document.createElement('p');
    warning.textContent = 'Не удалось загрузить защиту дневника. Обновите страницу при подключении к сети.';
    warning.style.padding = '32px';
    document.body.replaceChildren(warning);
    return;
  }
  const dialog = document.querySelector('#privacy');
  const form = dialog.querySelector('form');
  const fields = form.elements;
  const error = form.querySelector('#privacy-error');
  const submit = form.querySelector('#privacy-submit');
  const alt = form.querySelector('#privacy-alt');
  const back = form.querySelector('#privacy-back');
  const code = form.querySelector('#recovery-code');
  const copy = form.querySelector('#copy-key');
  const manage = document.querySelector('#manage-pin');
  const lock = document.querySelector('#lock-now');
  const summary = document.querySelector('#privacy-summary');
  const transfer = document.querySelector('#transfer-dialog');
  const states = {
    unlock: ['Дневник закрыт', 'Введите PIN-код, чтобы открыть записи, расписание и задания.', 'Открыть', 'Забыли PIN-код?'],
    recover: ['Восстановление', 'Введите сохранённый ключ и придумайте новый PIN-код из 6–12 цифр.', 'Сменить PIN-код', 'Вернуться ко входу'],
    enable: ['Защита дневника', 'Закройте другие вкладки дневника. Для входа задайте PIN-код из 6–12 цифр. Лучше выбрать 10–12 случайных цифр.', 'Продолжить'],
    key: ['Сохраните ключ', 'Он нужен для сброса PIN-кода. Сохраните его в менеджере паролей. Если потеряете и код, и ключ, восстановить доступ будет невозможно.', 'Включить защиту'],
    change: ['Смена PIN-кода', 'Введите текущий код и новый код из 6–12 цифр. Ключ восстановления останется прежним.', 'Сменить PIN-код', 'Отключить защиту'],
    disable: ['Отключить защиту?', 'Записи, расписание и задания будут храниться в этом браузере без шифрования. Ранее скачанные копии сохранят свою защиту.', 'Отключить защиту', 'Вернуться назад']
  };
  let mode;
  let busy = false;
  let pendingPin = '';

  function updatePanel() {
    const active = vault.enabled();
    manage.hidden = !vault.supported();
    lock.hidden = !active;
    manage.textContent = active ? 'Сменить PIN-код' : 'Установить PIN-код';
    summary.textContent = active
      ? 'Данные и новые копии зашифрованы. Закрывайте дневник перед передачей устройства.'
      : 'По желанию можно зашифровать записи, расписание и задания в этом браузере и защитить новые копии.';
    if (!vault.supported()) summary.textContent = 'Для шифрования откройте дневник в современном браузере через HTTPS.';
  }

  function clear() {
    form.reset();
    for (const field of form.querySelectorAll('input')) field.value = '';
    code.textContent = pendingPin = error.textContent = '';
  }

  function show(next) {
    const pin = fields.pin.value;
    clear();
    mode = next;
    const [heading, description, action, alternative] = states[mode];
    form.querySelector('h2').textContent = heading;
    form.querySelector('#privacy-info').textContent = description;
    submit.textContent = action;
    alt.hidden = !alternative;
    alt.textContent = alternative || '';
    back.hidden = mode === 'unlock' || mode === 'recover';
    const newPin = ['enable', 'recover', 'change'].includes(mode);
    form.querySelector('#current-label').hidden = !['unlock','change','disable'].includes(mode);
    form.querySelector('#new-label').hidden = !newPin;
    form.querySelector('#repeat-label').hidden = !newPin;
    form.querySelector('#recovery-label').hidden = mode !== 'recover';
    form.querySelector('#save-key').hidden = mode !== 'key';
    if (mode === 'key') {
      pendingPin = pin;
      code.textContent = vault.createRecovery();
      copy.textContent = 'Скопировать ключ';
    }
    if (!dialog.open) dialog.showModal();
    form.querySelector('label:not([hidden]) > input:not([type=checkbox])')?.focus();
    if (mode === 'key') copy.focus();
  }

  function close() {
    clear();
    dialog.close();
    updatePanel();
  }

  manage.onclick = () => show(vault.enabled() ? 'change' : 'enable');
  lock.onclick = async () => {
    if (editor && !window.confirm('Несохранённые изменения записи будут потеряны. Закрыть дневник?')) return;
    try { await vault.lock(); }
    catch (failure) { summary.textContent = failure.message; }
  };
  dialog.oncancel = event => {
    event.preventDefault();
    if (!busy && !back.hidden) close();
  };
  back.onclick = close;
  alt.onclick = () => show({unlock:'recover', recover:'unlock', change:'disable', disable:'change'}[mode]);
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      copy.textContent = 'Ключ скопирован';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      error.textContent = 'Скопируйте выделенный ключ вручную.';
    }
  };

  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const pin = fields.pin.value;
    const current = fields.current.value;
    if (['enable','change','recover'].includes(mode)) {
      if (!/^[0-9]{6,12}$/.test(pin)) {
        error.textContent = 'Введите от 6 до 12 цифр.';
        return;
      }
      if (pin !== fields.repeat.value) {
        error.textContent = 'PIN-коды не совпадают.';
        return;
      }
      if (mode === 'enable') return show('key');
    }
    if (mode === 'key' && !fields.saved.checked) {
      error.textContent = 'Подтвердите, что сохранили ключ.';
      return;
    }
    busy = true;
    form.inert = true;
    error.textContent = '';
    try {
      if (mode === 'key') await vault.enable(pendingPin, code.textContent);
      if (mode === 'disable') await vault.disable(current);
      if (mode === 'change') await vault.changePin(current, pin);
      if (mode === 'unlock') await vault.unlock(current);
      if (mode === 'recover') await vault.recover(fields.recovery.value.trim(), pin);
      if (mode === 'unlock' || mode === 'recover') {
        notes = loadNotes();
        loadSchedule();
        route();
      }
      close();
      if (transfer.open) summary.textContent = ({
        key:'Защита включена. Данные и новые копии зашифрованы.',
        change:'PIN-код изменён. Для старых копий используйте прежний код или ключ.',
        disable:'Защита отключена. Теперь дневник открывается без PIN-кода.'
      })[mode];
    } catch (failure) {
      error.textContent = failure.message;
      fields.current.value = '';
    } finally {
      busy = false;
      form.inert = false;
    }
  };

  updatePanel();
  if (vault.enabled() && !vault.unlocked()) show('unlock');
})();
