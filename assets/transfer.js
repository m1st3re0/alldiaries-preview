(() => {
  const dialog = document.querySelector('#transfer-dialog');
  const fileInput = dialog.querySelector('#backup-file');
  const status = dialog.querySelector('#transfer-status');
  const preview = dialog.querySelector('#restore-preview');
  const summary = dialog.querySelector('#backup-summary');
  const warning = dialog.querySelector('#backup-warning');
  const confirm = dialog.querySelector('#confirm-restore');
  const download = dialog.querySelector('#download-backup');
  const choose = dialog.querySelector('#choose-backup');
  const cancel = dialog.querySelector('#cancel-restore');
  const close = dialog.querySelector('#close-transfer');
  const credentials = document.createElement('form');
  credentials.id = 'backup-credentials';
  credentials.hidden = true;
  credentials.innerHTML = `
    <h3>Зашифрованная копия</h3>
    <p>Введите PIN-код, который действовал при экспорте, или ключ восстановления этой копии.</p>
    <div class="backup-fields">
      <label>Способ доступа<select name="mode">
        <option value="pin">PIN-код</option>
        <option value="recovery">Ключ восстановления</option>
      </select></label>
      <label><span id="backup-secret-label">PIN-код копии</span>
        <input name="secret" type="password" maxlength="12" inputmode="numeric" autocomplete="off" spellcheck="false" required>
      </label>
      <label id="backup-new-pin" hidden>Новый PIN-код дневника
        <input name="pin" type="password" inputmode="numeric" pattern="[0-9]{6,12}" maxlength="12" autocomplete="new-password" placeholder="6–12 цифр" disabled>
      </label>
      <label id="backup-repeat-pin" hidden>Повторите PIN-код
        <input name="repeat" type="password" inputmode="numeric" pattern="[0-9]{6,12}" maxlength="12" autocomplete="new-password" disabled>
      </label>
    </div>
    <div class="transfer-actions">
      <button id="backup-cancel-unlock" type="button">Отмена</button>
      <button type="submit">Проверить копию</button>
    </div>
  `;
  preview.before(credentials);
  const { mode, secret, pin, repeat } = credentials.elements;
  const verify = credentials.querySelector('[type=submit]');
  let encryptedFile;
  let pending;
  let revision = 0;
  let restoring = false;

  function updateFields() {
    secret.value = '';
    pin.value = '';
    repeat.value = '';
    const recovery = mode.value === 'recovery';
    credentials.querySelector('#backup-secret-label').textContent = recovery ? 'Ключ копии' : 'PIN-код копии';
    secret.maxLength = recovery ? 100 : 12;
    secret.inputMode = recovery ? 'text' : 'numeric';
    const needsPin = Boolean(encryptedFile && recovery && !encryptedFile.protectedDiary);
    for (const input of [pin, repeat]) {
      input.closest('label').hidden = !needsPin;
      input.disabled = !needsPin;
      input.required = needsPin;
    }
  }

  function reset() {
    revision++;
    encryptedFile = null;
    pending = null;
    preview.hidden = true;
    credentials.hidden = true;
    credentials.reset();
    updateFields();
    verify.disabled = false;
    summary.textContent = '';
    warning.textContent = '';
    status.textContent = '';
    fileInput.value = '';
  }

  function readPreview(copy) {
    pending = copy;
    status.textContent = '';
    summary.textContent = `Записей — ${copy.notes}, занятий — ${copy.lessons}, заданий — ${copy.tasks}.`;
    const replaceWarning = copy.hasCurrent
      ? 'Импорт заменит текущие записи, расписание и задания. Сначала сохраните их через «Экспорт».'
      : '';
    const protectionInfo = copy.willEnableProtection
      ? 'После импорта шифрование будет включено, а дневник заблокируется. Откройте его PIN-кодом копии или новым PIN-кодом, если вы задали его через ключ восстановления.'
      : 'После импорта дневник откроется заново.';
    warning.textContent = [replaceWarning, protectionInfo].filter(Boolean).join(' ');
    confirm.textContent = copy.hasCurrent ? 'Заменить данные' : 'Восстановить';
    preview.hidden = false;
    cancel.focus();
  }

  function cancelImport() {
    reset();
    choose.focus();
  }

  document.querySelector('#open-transfer').onclick = () => {
    reset();
    dialog.showModal();
  };
  close.onclick = () => dialog.close();
  dialog.onclose = reset;
  dialog.addEventListener('cancel', event => {
    if (restoring) event.preventDefault();
  });
  download.onclick = async () => {
    const request = revision;
    download.disabled = true;
    try {
      const encrypted = await DiaryBackup.download();
      if (request !== revision) return;
      status.textContent = encrypted
        ? 'Копия зашифрована. Для её открытия понадобятся PIN-код или ключ восстановления, действующие сейчас.'
        : 'Копия содержит личные записи без шифрования. Храните файл в безопасном месте.';
    } catch (error) {
      if (request === revision) status.textContent = error.message;
    } finally {
      download.disabled = false;
    }
  };
  choose.onclick = () => {
    reset();
    if (editor) {
      status.textContent = 'Завершите редактирование записи перед импортом.';
      return;
    }
    fileInput.click();
  };
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    if (!file) return;
    reset();
    const request = revision;
    status.textContent = 'Проверяем файл…';
    try {
      const copy = await DiaryBackup.preview(file);
      if (request !== revision) return;
      if (copy.encrypted) {
        encryptedFile = copy;
        credentials.hidden = false;
        status.textContent = '';
        updateFields();
        secret.focus();
      } else {
        readPreview(copy);
      }
    } catch (error) {
      if (request === revision) status.textContent = error.message;
    }
  };
  mode.onchange = () => {
    revision++;
    verify.disabled = false;
    status.textContent = '';
    updateFields();
  };
  credentials.querySelector('#backup-cancel-unlock').onclick = cancelImport;
  credentials.onsubmit = async event => {
    event.preventDefault();
    if (!encryptedFile || verify.disabled) return;
    if (!pin.disabled && pin.value !== repeat.value) {
      status.textContent = 'PIN-коды должны совпадать.';
      repeat.focus();
      return;
    }
    const request = revision;
    verify.disabled = true;
    status.textContent = 'Открываем копию…';
    try {
      const copy = await encryptedFile.decrypt(secret.value.trim(), mode.value, pin.disabled ? undefined : pin.value);
      if (request !== revision) return;
      encryptedFile = null;
      credentials.reset();
      updateFields();
      credentials.hidden = true;
      readPreview(copy);
    } catch (error) {
      if (request === revision) {
        status.textContent = error.message;
        secret.select();
      }
    } finally {
      if (request === revision) verify.disabled = false;
    }
  };
  cancel.onclick = cancelImport;
  confirm.onclick = async () => {
    if (!pending || restoring) return;
    restoring = true;
    const buttons = [...dialog.querySelectorAll('button:not(:disabled)')];
    for (const button of buttons) button.disabled = true;
    try {
      await pending.restore();
      reset();
      location.reload();
    } catch (error) {
      reset();
      status.textContent = error.message;
    } finally {
      restoring = false;
      for (const button of buttons) button.disabled = false;
      if (status.textContent) choose.focus();
    }
  };
})();
