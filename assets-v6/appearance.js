(() => {
  const key = 'pir-diary-appearance-v1';
  const options = {
    background: ['frost', 'mountains', 'dunes', 'solid', 'photo'],
    palette: ['amethyst', 'blue', 'amber', 'custom']
  };
  const root = document.documentElement;
  const validHex = value => /^#[0-9a-f]{6}$/i.test(value);
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
  const choices = {
    ...Object.fromEntries(Object.entries(options).map(([name, values]) =>
      [name, values.includes(saved?.[name]) ? saved[name] : values[0]]
    )),
    hex: validHex(saved?.hex) ? saved.hex : '#80b9ed'
  };
  let photoUrl;

  function apply() {
    root.dataset.palette = choices.palette;
    root.dataset.background = choices.background === 'photo' && !photoUrl ? 'solid' : choices.background;
    root.style.setProperty('--custom-color', choices.hex);
    const theme = { amethyst: '#24103d', blue: '#10293d', amber: '#38220f' };
    document.querySelector('meta[name=theme-color]').content = theme[choices.palette] || '#101321';
    window.dispatchEvent(new Event('diaryappearancechange'));
  }
  apply();

  let database;
  function openDatabase() {
    return database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('pir-diary-appearance', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('photos');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  }

  async function photoStorage(method, file) {
    const db = await openDatabase();
    const tx = db.transaction('photos', method === 'get' ? 'readonly' : 'readwrite');
    const store = tx.objectStore('photos');
    const request = method === 'put' ? store.put(file, 'wallpaper') : store[method]('wallpaper');
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(tx.error || request.error);
    });
  }

  async function preparePhoto(file) {
    if (!/^image\/(jpeg|png|webp|avif)$/i.test(file.type) || file.size > 25 * 1024 ** 2) {
      throw new Error('Выбери JPEG, PNG, WebP или AVIF размером до 25 МБ.');
    }
    const source = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = source;
      try { await image.decode(); }
      catch { throw new Error('Не удалось открыть фото. Попробуй файл JPEG или PNG.'); }
      const {naturalWidth: width, naturalHeight: height} = image;
      const scale = Math.min(1, 3200 / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d', {alpha: false});
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return await new Promise((resolve, reject) => canvas.toBlob(
        blob => blob ? resolve(blob) : reject(new Error('Не удалось подготовить фото.')),
        'image/webp', 0.92
      ));
    } finally { URL.revokeObjectURL(source); }
  }

  function displayPhoto(blob) {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = blob ? URL.createObjectURL(blob) : '';
    if (photoUrl) root.style.setProperty('--photo-wallpaper', `url("${photoUrl}")`);
    else root.style.removeProperty('--photo-wallpaper');
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const panel = document.querySelector('#appearance');
    const upload = panel.querySelector('#appearance-photo');
    const remove = panel.querySelector('#appearance-remove');
    const photoRadio = panel.querySelector('[value=photo]');
    const picker = panel.querySelector('#appearance-rgb');
    const hex = panel.querySelector('#appearance-hex');
    const status = panel.querySelector('[role=status]');

    function refresh() {
      for (const input of panel.querySelectorAll('input[type=radio]')) {
        input.checked = choices[input.name] === input.value;
      }
      picker.value = hex.value = choices.hex;
      photoRadio.disabled = !photoUrl;
      remove.hidden = !photoUrl;
      apply();
    }

    function persist() {
      status.textContent = '';
      try { localStorage.setItem(key, JSON.stringify(choices)); }
      catch { status.textContent = 'Настройка действует до перезагрузки.'; }
    }

    panel.addEventListener('change', ({target}) => {
      if (!options[target.name]?.includes(target.value)) return;
      choices[target.name] = target.value;
      refresh();
      persist();
    });

    function selectColor(value, commit) {
      if (!validHex(value)) return;
      choices.palette = 'custom';
      choices.hex = value.toLowerCase();
      refresh();
      if (commit) persist();
    }
    picker.oninput = () => selectColor(picker.value, false);
    picker.onchange = () => selectColor(picker.value, true);
    hex.onchange = () => {
      const value = hex.value.trim().replace(/^#?/, '#');
      if (validHex(value)) selectColor(value, true);
      else {
        hex.value = choices.hex;
        status.textContent = 'Введи шесть шестнадцатеричных цифр, например #80B9ED.';
      }
    };
    hex.onkeydown = event => {
      if (event.key === 'Enter') { event.preventDefault(); hex.blur(); }
    };

    upload.disabled = true;
    try {
      const blob = await photoStorage('get');
      if (blob instanceof Blob) displayPhoto(blob);
      else if (choices.background === 'photo') choices.background = 'frost';
      upload.disabled = false;
    } catch { status.textContent = 'Хранилище фотографий недоступно в этом браузере.'; }
    refresh();

    upload.onchange = async () => {
      const file = upload.files[0];
      if (!file) return;
      upload.disabled = remove.disabled = true;
      status.textContent = 'Готовим фото…';
      try {
        const blob = await preparePhoto(file);
        await photoStorage('put', blob);
        displayPhoto(blob);
        choices.background = 'photo';
        refresh();
        persist();
      } catch (error) {
        status.textContent = error instanceof DOMException ? 'Не удалось сохранить фото. Проверь свободное место в браузере.' : error.message;
      } finally {
        upload.value = '';
        upload.disabled = remove.disabled = false;
      }
    };

    remove.onclick = async () => {
      upload.disabled = remove.disabled = true;
      try {
        await photoStorage('delete');
        displayPhoto(null);
        if (choices.background === 'photo') choices.background = 'frost';
        refresh();
        persist();
      } catch { status.textContent = 'Не удалось удалить фото. Попробуй ещё раз.'; }
      finally { upload.disabled = remove.disabled = false; }
    };
  });
})();
