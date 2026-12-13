(() => {
  'use strict';

  const vaultKey = 'pir-diary-vault-v1';
  const lockName = 'pir-diary-vault-write';
  const diaryKey = /^pir-diary-(?:notes-v1|schedule-v1|(?:schedule-v2|tasks-v1):\d{4}-\d{2}-\d{2})$/;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const maxEncodedLength = 16 * 1024 * 1024;
  const invalidVault = 'Формат зашифрованного хранилища не поддерживается.';
  const wrongCode = 'Не удалось открыть хранилище с этим кодом.';
  const conflict = 'Данные дневника изменились в другой вкладке. Обновите страницу и повторите.';
  const locked = 'Сначала разблокируйте дневник.';
  let session = null;
  let staged = null;
  let writing = null;
  let managing = false;
  let reloading = false;

  function readEnvelope() {
    return localStorage.getItem(vaultKey);
  }

  function enabled() {
    try { return readEnvelope() !== null; }
    catch { return false; }
  }

  function supported() {
    return Boolean(window.crypto?.subtle);
  }

  function exclusive(task) {
    return navigator.locks?.request
      ? navigator.locks.request(lockName, task)
      : task();
  }

  function random(bytes) {
    return crypto.getRandomValues(new Uint8Array(bytes));
  }

  function encode(bytes) {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }

  function decode(value) {
    return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
  }

  function encoded(value, length) {
    return typeof value === 'string' &&
      (length === undefined ? value.length >= 24 && value.length <= maxEncodedLength : value.length === length) &&
      value.length % 4 !== 1 && /^[A-Za-z0-9_-]+$/.test(value);
  }

  function fields(value, expected) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === expected.length &&
      expected.every(key => Object.hasOwn(value, key));
  }

  function validBox(box, length) {
    return fields(box, ['iv', 'ciphertext']) && encoded(box.iv, 16) && encoded(box.ciphertext, length);
  }

  function validateBackup(envelope) {
    if (!fields(envelope, ['version', 'id', 'salt', 'pin', 'recovery', 'data']) ||
        envelope.version !== 1 || !encoded(envelope.id, 22) || !encoded(envelope.salt, 22) ||
        !validBox(envelope.pin, 64) || !validBox(envelope.recovery, 64) ||
        !validBox(envelope.data)) {
      throw new Error(invalidVault);
    }
  }

  function parseEnvelope(raw) {
    let envelope;
    try { envelope = JSON.parse(raw); }
    catch { throw new Error(invalidVault); }
    validateBackup(envelope);
    return envelope;
  }

  function pinCode(pin) {
    if (typeof pin !== 'string' || !/^\d{6,12}$/.test(pin)) {
      throw new Error('В PIN-коде должно быть от 6 до 12 цифр.');
    }
    return pin;
  }

  function recoveryCode(value) {
    const code = typeof value === 'string' ? value.trim() : '';
    if (!encoded(code, 43)) throw new Error('Проверьте ключ восстановления.');
    const bytes = decode(code);
    if (encode(bytes) !== code) throw new Error('Проверьте ключ восстановления.');
    return bytes;
  }

  function aesKey(bytes) {
    return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }

  async function pinKey(pin, salt) {
    const raw = await crypto.subtle.importKey('raw', encoder.encode(pinCode(pin)), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: decode(salt), iterations: 600_000 },
      raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    );
  }

  function params(id, purpose, iv) {
    return { name: 'AES-GCM', iv, additionalData: encoder.encode('pir-diary-vault-v1/' + id + '/' + purpose) };
  }

  async function seal(id, purpose, key, value) {
    const iv = random(12);
    const ciphertext = await crypto.subtle.encrypt(params(id, purpose, iv), key, value);
    return { iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
  }

  async function open(id, purpose, key, box) {
    const plaintext = await crypto.subtle.decrypt(params(id, purpose, decode(box.iv)), key, decode(box.ciphertext));
    return new Uint8Array(plaintext);
  }

  function mapFromEntries(entries) {
    const map = new Map();
    if (!Array.isArray(entries)) throw new Error(invalidVault);
    for (const pair of entries) {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' ||
          !diaryKey.test(pair[0]) || typeof pair[1] !== 'string' || map.has(pair[0])) {
        throw new Error(invalidVault);
      }
      map.set(pair[0], pair[1]);
    }
    return map;
  }

  function sameMap(first, second) {
    return first.size === second.size &&
      Array.from(first).every(([key, value]) => second.get(key) === value);
  }

  function plainSnapshot() {
    const map = new Map();
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null && diaryKey.test(key)) {
        const value = localStorage.getItem(key);
        if (value !== null) map.set(key, value);
      }
    }
    return map;
  }

  function assertRaw(raw) {
    if (readEnvelope() !== raw) throw new Error(conflict);
  }

  function currentSession() {
    if (!session) throw new Error(locked);
    assertRaw(session.raw);
    return session;
  }

  function erasePlain(map) {
    for (const key of map.keys()) localStorage.removeItem(key);
  }

  function hasProtection() {
    return session !== null || readEnvelope() !== null;
  }

  function accessibleMap() {
    if (!hasProtection()) return null;
    const current = currentSession();
    return staged || current.data;
  }

  function setValue(key, value) {
    if (!diaryKey.test(key)) throw new Error(invalidVault);
    if (writing || managing) throw new Error('Дождитесь сохранения предыдущего изменения.');
    if (!hasProtection()) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      return;
    }
    const current = currentSession();
    staged ??= new Map(current.data);
    if (value === null) staged.delete(key);
    else staged.set(key, value);
  }

  function warnPending(event) {
    if (reloading) return;
    event.preventDefault();
    event.returnValue = '';
  }

  async function writeData(current, data) {
    const payload = encoder.encode(JSON.stringify(Array.from(data)));
    const box = await seal(current.envelope.id, 'data', current.key, payload);
    if (box.ciphertext.length > maxEncodedLength) throw new Error('Дневник слишком большой для сохранения.');
    const envelope = { ...current.envelope, data: box };
    await exclusive(() => commit(current, envelope, data));
  }

  function commit(current, envelope, data) {
    assertRaw(current.raw);
    const raw = JSON.stringify(envelope);
    try { localStorage.setItem(vaultKey, raw); }
    catch { throw new Error('Не удалось сохранить зашифрованный дневник. Проверьте свободное место в браузере.'); }
    session = { raw, envelope, key: current.key, data };
  }

  function flush() {
    if (writing) return writing;
    if (!staged) return Promise.resolve();

    const data = staged;
    staged = null;
    const pending = session;
    addEventListener('beforeunload', warnPending);
    writing = Promise.resolve().then(() => writeData(pending, data)).finally(() => {
      writing = null;
      removeEventListener('beforeunload', warnPending);
    });
    return writing;
  }

  async function manage(task) {
    if (!supported()) throw new Error('Шифрование доступно в защищённой версии дневника.');
    if (managing) throw new Error('Дождитесь завершения предыдущей операции.');
    managing = true;
    try {
      await flush();
      return await task();
    } finally {
      managing = false;
    }
  }

  async function openVault(envelope, credential, mode) {
    if (!supported()) throw new Error('Шифрование доступно в защищённой версии дневника.');
    validateBackup(envelope);
    if (mode !== 'pin' && mode !== 'recovery') throw new Error(invalidVault);
    const wrappingKey = mode === 'pin'
      ? await pinKey(credential, envelope.salt)
      : await aesKey(recoveryCode(credential));
    let bytes;
    try { bytes = await open(envelope.id, mode, wrappingKey, envelope[mode]); }
    catch { throw new Error(wrongCode); }

    let key;
    let data;
    try {
      key = await aesKey(bytes);
      const plaintext = await open(envelope.id, 'data', key, envelope.data);
      try {
        data = mapFromEntries(JSON.parse(decoder.decode(plaintext)));
      } finally {
        plaintext.fill(0);
      }
    } catch {
      bytes.fill(0);
      throw new Error('Зашифрованные данные повреждены.');
    }
    return { bytes, key, data };
  }

  async function wrapPin(envelope, pin, bytes) {
    const salt = encode(random(16));
    const key = await pinKey(pin, salt);
    const wrapper = await seal(envelope.id, 'pin', key, bytes);
    return { ...envelope, salt, pin: wrapper };
  }

  async function activate(envelope, key, data, previous) {
    await exclusive(() => {
      assertRaw(null);
      if (!sameMap(previous, plainSnapshot())) throw new Error(conflict);
      commit({ raw: null, key }, envelope, data);
      erasePlain(previous);
    });
  }

  function enable(pin, recovery) {
    return manage(async () => {
      assertRaw(null);
      pinCode(pin);
      const recoveryBytes = recoveryCode(recovery);
      const plain = plainSnapshot();
      const bytes = random(32);
      const id = encode(random(16));
      try {
        const key = await aesKey(bytes);
        const [recoveryBox, data] = await Promise.all([
          aesKey(recoveryBytes).then(wrapper => seal(id, 'recovery', wrapper, bytes)),
          seal(id, 'data', key, encoder.encode(JSON.stringify(Array.from(plain))))
        ]);
        const envelope = await wrapPin({ version: 1, id, recovery: recoveryBox, data }, pin, bytes);
        validateBackup(envelope);
        await activate(envelope, key, plain, plain);
      } finally {
        bytes.fill(0);
        recoveryBytes.fill(0);
      }
    });
  }

  function unlock(pin) {
    return manage(async () => {
      const raw = readEnvelope();
      if (raw === null) throw new Error('Защита дневника выключена.');
      const envelope = parseEnvelope(raw);
      const opened = await openVault(envelope, pin, 'pin');
      opened.bytes.fill(0);
      await exclusive(() => {
        assertRaw(raw);
        erasePlain(plainSnapshot());
        session = { raw, envelope, key: opened.key, data: opened.data };
      });
    });
  }

  function rotate(credential, pin, mode) {
    return manage(async () => {
      const raw = readEnvelope();
      if (raw === null) throw new Error('Защита дневника выключена.');
      pinCode(pin);
      const envelope = parseEnvelope(raw);
      const opened = await openVault(envelope, credential, mode);
      try {
        const updated = await wrapPin(envelope, pin, opened.bytes);
        await exclusive(() => {
          commit({ raw, key: opened.key }, updated, opened.data);
          erasePlain(plainSnapshot());
        });
      } finally {
        opened.bytes.fill(0);
      }
    });
  }

  function disable(pin) {
    return manage(async () => {
      const current = currentSession();
      const opened = await openVault(current.envelope, pin, 'pin');
      opened.bytes.fill(0);
      await exclusive(() => {
        assertRaw(current.raw);
        erasePlain(plainSnapshot());
        const written = new Map();
        try {
          for (const [key, value] of opened.data) {
            localStorage.setItem(key, value);
            written.set(key, value);
          }
          localStorage.removeItem(vaultKey);
          session = null;
        } catch {
          erasePlain(written);
          throw new Error('Не удалось отключить шифрование. Зашифрованный дневник сохранён.');
        }
      });
    });
  }

  async function snapshotEnvelope() {
    await flush();
    return parseEnvelope(currentSession().raw);
  }

  async function decryptBackup(envelope, credential, mode = 'pin') {
    const opened = await openVault(envelope, credential, mode);
    opened.bytes.fill(0);
    return opened.data;
  }

  function adopt(envelope, credential, mode = 'pin', previous, newPin) {
    return manage(async () => {
      assertRaw(null);
      if (!(previous instanceof Map)) throw new Error(invalidVault);
      const opened = await openVault(envelope, credential, mode);
      try {
        const updated = newPin === undefined ? envelope : await wrapPin(envelope, newPin, opened.bytes);
        await activate(updated, opened.key, opened.data, previous);
      } finally {
        opened.bytes.fill(0);
      }
    });
  }

  function replace(previous, incoming) {
    return manage(async () => {
      const current = currentSession();
      if (!sameMap(previous, current.data)) throw new Error(conflict);
      await writeData(current, mapFromEntries(Array.from(incoming)));
    });
  }

  function hideProtectedPage() {
    session = null;
    staged = null;
    document.documentElement.style.visibility = 'hidden';
  }

  function reload() {
    reloading = true;
    hideProtectedPage();
    location.reload();
  }

  window.diaryStore = {
    getItem(key) {
      if (!diaryKey.test(key)) return null;
      const map = accessibleMap();
      return map ? map.get(key) ?? null : localStorage.getItem(key);
    },
    setItem(key, value) { setValue(key, String(value)); },
    removeItem(key) { setValue(key, null); },
    key(index) { return Array.from((accessibleMap() || plainSnapshot()).keys())[index] ?? null; },
    get length() { return (accessibleMap() || plainSnapshot()).size; },
    replace
  };

  window.DiaryVault = {
    supported, enabled, unlocked: () => session !== null,
    createRecovery: () => encode(random(32)),
    enable, unlock, recover: (recovery, pin) => rotate(recovery, pin, 'recovery'),
    changePin: (previous, pin) => rotate(previous, pin, 'pin'), disable, flush,
    async lock() {
      if (writing || staged) await flush();
      reload();
    },
    export: snapshotEnvelope, validateBackup, decryptBackup, adopt
  };

  addEventListener('storage', event => {
    if (event.storageArea !== localStorage || reloading) return;
    if (event.key === vaultKey && (!session || session.raw !== readEnvelope())) reload();
    if (event.key === null && session) reload();
  });

  addEventListener('pagehide', () => {
    if (enabled()) hideProtectedPage();
  });

  addEventListener('pageshow', event => {
    if (event.persisted && (enabled() || document.documentElement.style.visibility === 'hidden')) reload();
  });
})();
