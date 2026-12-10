// wasm-bridge.js — Loads and invokes the Go WebAssembly build of SorrowXXX/r6-rec-reverse
// directly inside the browser (100% offline, zero upload).

export class RecExportWasmBridge {
  constructor(wasmUrl = './wasm/recexport.wasm') {
    this.wasmUrl = wasmUrl;
    this.ready = false;
    this.loading = null;
    this.error = null;
    this.version = '';
  }

  isReady() {
    return this.ready && typeof window.recExportDecode === 'function';
  }

  async init() {
    if (this.ready) return true;
    if (this.loading) return this.loading;

    this.loading = (async () => {
      try {
        if (typeof window.Go !== 'function') {
          throw new Error('wasm_exec.js not loaded');
        }
        const go = new window.Go();
        const readyPromise = new Promise((resolve) => {
          window.__onRecExportWasmReady = () => resolve();
        });

        let result;
        const resp = await fetch(this.wasmUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${this.wasmUrl}`);
        if (WebAssembly.instantiateStreaming) {
          try {
            result = await WebAssembly.instantiateStreaming(resp.clone(), go.importObject);
          } catch {
            const bytes = await resp.arrayBuffer();
            result = await WebAssembly.instantiate(bytes, go.importObject);
          }
        } else {
          const bytes = await resp.arrayBuffer();
          result = await WebAssembly.instantiate(bytes, go.importObject);
        }

        // Start Go runtime without blocking (main uses select{})
        go.run(result.instance);
        await Promise.race([
          readyPromise,
          new Promise((_, reject) => setTimeout(() => reject(new Error('WASM init timeout')), 8000)),
        ]);

        this.ready = true;
        this.version = typeof window.recExportVersion === 'function' ? window.recExportVersion() : 'recexport-wasm';
        this.error = null;
        return true;
      } catch (err) {
        this.error = err.message || String(err);
        this.ready = false;
        return false;
      }
    })();

    return this.loading;
  }

  resetMatch(matchKey = '*') {
    if (!this.isReady()) return;
    window.recExportResetMatch(matchKey);
  }

  peek(uint8Array) {
    if (!this.isReady()) return { ok: false, error: 'WASM not ready' };
    try {
      return JSON.parse(window.recExportPeek(uint8Array));
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  decode(uint8Array, matchKey = '', hz = 10, withIdentity = false) {
    if (!this.isReady()) return { ok: false, error: 'WASM not ready' };
    try {
      return JSON.parse(window.recExportDecode(uint8Array, matchKey, hz, withIdentity));
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }
}
