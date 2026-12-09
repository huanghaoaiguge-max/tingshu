// 离线中文语音合成 worker：基于 k2-fsa/sherpa-onnx（Apache-2.0）的 WebAssembly 版本。
// 每个声音包放在 ../voices/<id>/：pack.json（文件清单）+ p0.txt…（Base64 切块）。首次下载后存进 IndexedDB。
const PACKS = {
  baker:          { modelType: 2 },
  'matcha-zh-en': { modelType: 1 },
  kokoro:         { modelType: 8 },
  fanchen:        { modelType: 0, hook: (c) => {
    c.vits.model = './model.onnx'; c.vits.lexicon = './lexicon.txt'; c.vits.tokens = './tokens.txt';
    return './phone.fst,./date.fst,./number.fst,./new_heteronym.fst';
  } },
};
const DB = 'tingshu-voices-v1';
let tts = null;

let QUIET = false;
function status(text, extra) { if (QUIET) return; self.postMessage(Object.assign({ type: 'status', text }, extra || {})); }
function openDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('parts');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function dbGet(db, k) {
  return new Promise((res) => {
    try { const q = db.transaction('parts').objectStore('parts').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }
    catch (e) { res(null); }
  });
}
function dbPut(db, k, v) {
  return new Promise((res) => {
    try { const t = db.transaction('parts', 'readwrite'); t.objectStore('parts').put(v, k); t.oncomplete = () => res(true); t.onerror = () => res(false); }
    catch (e) { res(false); }
  });
}
function dbDeletePrefix(db, prefix) {
  return new Promise((res) => {
    try {
      const t = db.transaction('parts', 'readwrite'), s = t.objectStore('parts');
      s.openCursor().onsuccess = (e) => { const c = e.target.result; if (!c) return; if (String(c.key).startsWith(prefix)) c.delete(); c.continue(); };
      t.oncomplete = () => res(true); t.onerror = () => res(false);
    } catch (e) { res(false); }
  });
}
function b64ToBuffer(s) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(s).buffer;
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

async function loadPack(id) {
  const base = `../voices/${id}/`;
  let db = null;
  try { db = await openDb(); } catch (e) { db = null; }
  let meta = db ? await dbGet(db, `${id}/pack.json`) : null;
  if (!meta) {
    const r = await fetch(base + 'pack.json');
    if (!r.ok) throw new Error('声音包清单下载失败：' + r.status);
    meta = await r.json();
  }
  const total = meta.remote_package_size, all = new Uint8Array(total);
  let off = 0;
  for (let i = 0; i < meta.parts; i++) {
    const key = `${id}/p${i}`;
    let b = db ? await dbGet(db, key) : null;
    if (!b) {
      status(`第一次用这个声音，正在下载 ${i + 1}/${meta.parts}（共约 ${Math.round(total / 1048576)}MB，下完存在手机里）`, { progress: i / meta.parts });
      const ext = meta.ext || 'txt';
      const r = await fetch(base + `p${i}.${ext}`);
      if (!r.ok) throw new Error('声音包下载失败：' + r.status);
      b = ext === 'bin' ? await r.arrayBuffer() : b64ToBuffer((await r.text()).trim());
      if (db) await dbPut(db, key, b);
    } else {
      status(`正在从手机里读取声音 ${i + 1}/${meta.parts}`, { progress: i / meta.parts });
    }
    all.set(new Uint8Array(b), off); off += b.byteLength;
  }
  if (db) await dbPut(db, `${id}/pack.json`, meta);
  return { meta, data: all.buffer };
}

async function init(id, quiet) {
  QUIET = !!quiet;
  const pack = PACKS[id];
  if (!pack) throw new Error('未知的声音包：' + id);
  let { meta, data } = await loadPack(id);
  status('正在启动语音引擎……', { progress: 1 });
  self.__PKG = { files: meta.files, remote_package_size: meta.remote_package_size };
  self.__MODEL_TYPE = pack.modelType;
  self.__CFG_HOOK = pack.hook || null;
  await new Promise((resolve, reject) => {
    self.Module = {
      locateFile: (p, dir = '') => dir + p,
      getPreloadedPackage: () => { const d = data; data = null; return d; },
      setStatus: () => {},
      onRuntimeInitialized: () => {
        try {
          setUsePhonemize(false); tts = createOfflineTts(self.Module);
          // 模型已读进引擎，删掉文件系统里的副本，省下一份内存（一百多 MB）
          for (const f of meta.files) { try { self.Module.FS_unlink(f.filename); } catch (x) {} }
          self.Module.getPreloadedPackage = null;
          resolve();
        }
        catch (e) { reject(e); }
      },
    };
    importScripts('sherpa-onnx-wasm-main-tts.js');
    importScripts('sherpa-onnx-tts.js');
  });
  self.postMessage({ type: 'ready', pack: id, sampleRate: tts.sampleRate, numSpeakers: tts.numSpeakers });
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'init') {
    try { await init(m.pack, m.quiet); } catch (err) { self.postMessage({ type: 'error', message: String(err && err.message || err) }); }
  } else if (m.type === 'delete') {
    let db = null; try { db = await openDb(); } catch (x) {}
    if (db) await dbDeletePrefix(db, m.pack + '/');
    self.postMessage({ type: 'deleted', pack: m.pack });
  } else if (m.type === 'generate') {
    if (!tts) return;
    try {
      const t0 = Date.now();
      const audio = tts.generate({ text: m.text, sid: m.sid || 0, speed: m.speed || 1.0 });
      const samples = audio.samples;
      self.postMessage({ type: 'audio', id: m.id, samples, sampleRate: tts.sampleRate, ms: Date.now() - t0 }, [samples.buffer]);
    } catch (err) {
      self.postMessage({ type: 'audio-error', id: m.id, message: String(err && err.message || err) });
    }
  }
};
