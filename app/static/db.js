// What the phone keeps between starts, in IndexedDB: Safari keeps it for an app on the home screen.

let opened;

function db() {
  opened ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('ration', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => {
      // Signing out deletes the database, which waits until every page has let go of it.
      r.result.onversionchange = () => r.result.close();
      resolve(r.result);
    };
    r.onerror = () => reject(r.error);
  });
  return opened;
}

function request(mode, run) {
  return db().then((d) => new Promise((resolve, reject) => {
    const r = run(d.transaction('kv', mode).objectStore('kv'));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}

export const load = (key) => request('readonly', (s) => s.get(key));
export const save = (key, value) => request('readwrite', (s) => s.put(value, key));
