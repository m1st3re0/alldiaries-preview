(function () {
  'use strict';

  const notesKey = 'pir-diary-notes-v1';
  const legacyScheduleKey = 'pir-diary-schedule-v1';
  const weekPrefix = 'pir-diary-schedule-v2:';
  const taskPrefix = 'pir-diary-tasks-v1:';
  const format = 'pir-diary-backup';
  const maxBytes = 16 * 1024 * 1024;
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const idPattern = /^[a-zA-Z0-9-]+$/;
  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const storageError = 'Не удалось прочитать данные дневника. Проверьте настройки хранения браузера.';

  class StorageConflict extends Error {
    constructor() {
      super('Данные дневника изменились. Выберите файл заново, чтобы проверить актуальное состояние.');
    }
  }

  function isDate(value, monday = false) {
    if (typeof value !== 'string' || !datePattern.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value &&
      (!monday || date.getUTCDay() === 1);
  }

  function kindOf(key) {
    if (key === notesKey) return 'notes';
    if (key === legacyScheduleKey) return 'legacy';
    if (key.startsWith(weekPrefix) && isDate(key.slice(weekPrefix.length), true)) return 'week';
    if (key.startsWith(taskPrefix) && isDate(key.slice(taskPrefix.length))) return 'tasks';
    return null;
  }

  function record(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function fields(value, expected) {
    return record(value) && Object.keys(value).every(key => expected.includes(key));
  }

  function string(value, limit, required = false) {
    return typeof value === 'string' && value.length <= limit && (!required || Boolean(value.trim()));
  }

  function id(value) {
    return string(value, 128) && idPattern.test(value);
  }

  function validNote(note) {
    return fields(note, ['week', 'day', 'event', 'eventId', 'title', 'body']) &&
      Number.isInteger(note.day) && note.day >= 0 && note.day < 7 &&
      (note.week === undefined || note.week === '' || isDate(note.week, true)) &&
      (note.event === undefined || string(note.event, 100)) &&
      (note.eventId === undefined || note.eventId === '' || id(note.eventId)) &&
      string(note.title, 100, true) && string(note.body, 3500, true);
  }

  function validLesson(lesson) {
    return fields(lesson, ['id', 'time', 'title', 'detail', 'featured']) &&
      id(lesson.id) && typeof lesson.time === 'string' && timePattern.test(lesson.time) &&
      string(lesson.title, 100, true) && string(lesson.detail, 240) &&
      (lesson.featured === undefined || typeof lesson.featured === 'boolean');
  }

  function validTask(task) {
    return fields(task, ['id', 'title', 'subject', 'due', 'done']) &&
      id(task.id) && string(task.title, 160, true) && string(task.subject, 100) &&
      string(task.due, 100) && (!datePattern.test(task.due) || isDate(task.due)) &&
      typeof task.done === 'boolean';
  }

  function uniqueItems(items, validate, ids = new Set()) {
    return Array.isArray(items) && items.every(item => {
      if (!validate(item) || ids.has(item.id)) return false;
      ids.add(item.id);
      return true;
    });
  }

  function validateData(data) {
    const counts = {notes: 0, lessons: 0, tasks: 0, weeks: 0};
    if (!record(data)) throw new Error('В резервной копии отсутствуют данные дневника.');

    for (const [key, items] of Object.entries(data)) {
      const kind = kindOf(key);
      if (kind === 'notes' && Array.isArray(items) && items.every(validNote)) {
        counts.notes = items.length;
      } else if (kind === 'tasks' && uniqueItems(items, validTask)) {
        counts.tasks += items.length;
      } else if (kind === 'legacy' || kind === 'week') {
        const ids = new Set();
        if (!Array.isArray(items) || items.length !== 7 ||
            !items.every(day => uniqueItems(day, validLesson, ids))) {
          throw new Error('В резервной копии повреждено расписание.');
        }
        counts.lessons += ids.size;
        if (kind === 'week') counts.weeks += 1;
      } else {
        throw new Error('В резервной копии есть неизвестные или повреждённые данные.');
      }
    }
    return counts;
  }

  function snapshot() {
    try {
      const values = new Map();
      for (let index = 0; index < diaryStore.length; index += 1) {
        const key = diaryStore.key(index);
        if (key === null || !kindOf(key)) continue;
        const value = diaryStore.getItem(key);
        if (value !== null) values.set(key, value);
      }
      return values;
    } catch {
      throw new Error(storageError);
    }
  }

  function sameSnapshot(first, second) {
    return first.size === second.size &&
      Array.from(first).every(([key, value]) => second.get(key) === value);
  }

  function rollback(previous, changed) {
    const removed = [];
    let restored = true;
    for (const [key, value] of changed) {
      try {
        if (diaryStore.getItem(key) !== value) {
          restored = false;
          continue;
        }
        if (value !== null) diaryStore.removeItem(key);
        removed.push(key);
      } catch {
        restored = false;
      }
    }
    for (const key of removed) {
      if (!previous.has(key)) continue;
      try {
        if (diaryStore.getItem(key) === null) diaryStore.setItem(key, previous.get(key));
        else restored = false;
      } catch {
        restored = false;
      }
    }
    return restored;
  }

  function replacePlain(previous, incoming) {
    if (!sameSnapshot(previous, snapshot())) throw new StorageConflict();
    const keys = new Set([...previous.keys(), ...incoming.keys()]);
    const changed = new Map();

    try {
      // Free the space occupied by the old values before inserting the new ones.
      for (const key of keys) {
        if (previous.get(key) === incoming.get(key)) continue;
        if (diaryStore.getItem(key) !== (previous.get(key) ?? null)) throw new StorageConflict();
        if (previous.has(key)) diaryStore.removeItem(key);
        changed.set(key, null);
      }
      for (const key of changed.keys()) {
        if (!incoming.has(key)) continue;
        if (diaryStore.getItem(key) !== null) throw new StorageConflict();
        diaryStore.setItem(key, incoming.get(key));
        changed.set(key, incoming.get(key));
      }
      if (!sameSnapshot(incoming, snapshot())) throw new StorageConflict();
    } catch (error) {
      if (!rollback(previous, changed)) {
        throw new Error('Восстановление прервалось. Часть исходных данных могла измениться. Проверьте дневник и сохраните файл копии.');
      }
      if (error instanceof StorageConflict) throw error;
      throw new Error('Не удалось записать резервную копию. Прежние данные восстановлены. Проверьте свободное место и настройки браузера.');
    }
  }

  function parseValues(saved) {
    const data = Object.create(null);
    for (const [key, value] of saved) data[key] = JSON.parse(value);
    return data;
  }

  async function download() {
    await DiaryVault.flush();
    const encrypted = DiaryVault.enabled();
    let backup;
    if (encrypted) {
      backup = {format, version: 2, vault: await DiaryVault.export()};
    } else {
      try {
        const data = parseValues(snapshot());
        validateData(data);
        backup = {format, version: 1, data};
      } catch {
        throw new Error('В дневнике есть повреждённые данные. Не удалось создать резервную копию.');
      }
    }

    const blob = new Blob([JSON.stringify(backup)], {type: 'application/json'});
    if (blob.size > maxBytes) throw new Error('Данные дневника превышают допустимый размер резервной копии.');
    const name = 'pir-diary-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    const link = document.createElement('a');
    try {
      link.href = URL.createObjectURL(blob);
      link.download = name;
      link.hidden = true;
      document.body.append(link);
      link.click();
    } catch {
      throw new Error('Браузер не смог скачать резервную копию.');
    } finally {
      link.remove();
      if (link.href) setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
    return encrypted;
  }

  async function readyToRestore() {
    await DiaryVault.flush();
    if (DiaryVault.enabled() && !DiaryVault.unlocked()) {
      throw new Error('Разблокируйте дневник перед импортом.');
    }
  }

  async function makePreview(data, envelope, credential, mode, newPin) {
    const counts = validateData(data);
    const incoming = new Map(Object.entries(data).map(([key, value]) => [key, JSON.stringify(value)]));
    await readyToRestore();
    const protectedDiary = DiaryVault.enabled();
    const previous = snapshot();

    return {
      ...counts,
      hasCurrent: previous.size > 0,
      willEnableProtection: Boolean(envelope && !protectedDiary),
      async restore() {
        await readyToRestore();
        if (DiaryVault.enabled() !== protectedDiary) throw new StorageConflict();
        if (protectedDiary) {
          await diaryStore.replace(previous, incoming);
        } else if (envelope) {
          await DiaryVault.adopt(envelope, credential, mode, previous, newPin);
        } else {
          replacePlain(previous, incoming);
        }
      }
    };
  }

  async function preview(file) {
    if (!file || !file.size || file.size > maxBytes) {
      throw new Error('Выберите непустой файл резервной копии размером до 16 МБ.');
    }
    let text;
    try {
      text = await (typeof file.text === 'function' ? file.text() : new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reader.onabort = reject;
        reader.readAsText(file);
      }));
    } catch {
      throw new Error('Не удалось прочитать выбранный файл.');
    }

    let backup;
    try {
      backup = JSON.parse(text);
    } catch {
      throw new Error('Выбранный файл не содержит корректный JSON.');
    }
    if (!record(backup) || backup.format !== format) {
      throw new Error('Формат резервной копии не поддерживается.');
    }
    if (backup.version === 1 && fields(backup, ['format', 'version', 'data'])) {
      return makePreview(backup.data);
    }
    if (backup.version !== 2 || !fields(backup, ['format', 'version', 'vault'])) {
      throw new Error('Формат резервной копии не поддерживается.');
    }
    if (!DiaryVault.supported()) throw new Error('Для открытия зашифрованной копии нужен браузер с поддержкой шифрования.');
    DiaryVault.validateBackup(backup.vault);
    return {
      encrypted: true,
      protectedDiary: DiaryVault.enabled(),
      async decrypt(credential, mode, newPin) {
        const decoded = await DiaryVault.decryptBackup(backup.vault, credential, mode);
        let data;
        try {
          data = parseValues(decoded);
        } catch {
          throw new Error('Данные зашифрованной копии повреждены.');
        }
        return makePreview(data, backup.vault, credential, mode, newPin);
      }
    };
  }

  window.DiaryBackup = {download, preview};
})();
