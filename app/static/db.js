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

// update writes what fn makes of the value kept, in one transaction, so that nothing written in between is lost.
export const update = (key, fn) => db().then((d) => new Promise((resolve, reject) => {
  const store = d.transaction('kv', 'readwrite').objectStore('kv');
  const r = store.get(key);
  r.onsuccess = () => {
    const w = store.put(fn(r.result), key);
    w.onsuccess = () => resolve();
    w.onerror = () => reject(w.error);
  };
  r.onerror = () => reject(r.error);
}));
