import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * JSON-файл кеша. Чтение всегда идёт с диска, а запись заменяет файл целиком
 * через временный файл в том же каталоге и rename.
 */
export class CacheStore {
  #filePath;
  #fs;
  #refreshPromise = null;

  constructor({ filePath, fs: fsImpl = fs }) {
    if (typeof filePath !== 'string' || filePath.trim() === '') {
      throw new TypeError('CacheStore: не задан путь к файлу');
    }
    this.#filePath = path.resolve(filePath);
    this.#fs = fsImpl;
  }

  get filePath() {
    return this.#filePath;
  }

  async read() {
    let raw;
    try {
      raw = await this.#fs.readFile(this.#filePath, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }

    const data = JSON.parse(raw);
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new TypeError('CacheStore: файл кеша должен содержать JSON-объект');
    }
    return data;
  }

  /**
   * Один общий цикл обновления: параллельные вызовы получают тот же promise,
   * а ошибка загрузчика не трогает последний успешный файл.
   */
  refresh(loader) {
    if (typeof loader !== 'function') {
      return Promise.reject(new TypeError('CacheStore: loader должен быть функцией'));
    }
    if (this.#refreshPromise) return this.#refreshPromise;

    const currentRefresh = (async () => {
      const data = await loader();
      await this.#writeAtomic(data);
      return data;
    })();

    this.#refreshPromise = currentRefresh;
    const releaseLock = () => {
      if (this.#refreshPromise === currentRefresh) this.#refreshPromise = null;
    };
    currentRefresh.then(releaseLock, releaseLock);

    return currentRefresh;
  }

  async #writeAtomic(data) {
    const serialized = JSON.stringify(data, null, 2);
    if (typeof serialized !== 'string') {
      throw new TypeError('CacheStore: данные кеша должны сериализоваться в JSON');
    }

    const directory = path.dirname(this.#filePath);
    await this.#fs.mkdir(directory, { recursive: true });

    const tempPath = path.join(
      directory,
      `.${path.basename(this.#filePath)}.${process.pid}.${randomUUID()}.tmp`,
    );
    let handle = null;

    try {
      handle = await this.#fs.open(tempPath, 'wx');
      await handle.writeFile(`${serialized}\n`, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      await this.#fs.rename(tempPath, this.#filePath);
    } catch (error) {
      if (handle) {
        try {
          await handle.close();
        } catch {
          // Исходная ошибка записи важнее ошибки закрытия временного файла.
        }
      }
      try {
        await this.#fs.unlink(tempPath);
      } catch {
        // Временного файла может уже не быть.
      }
      throw error;
    }
  }
}
