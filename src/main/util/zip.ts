import { configure } from '@zip.js/zip.js';

// The Electron main process is a plain Node.js environment without DOM Web Workers, so keep zip.js
// compression in-process to avoid it trying to spawn workers. Import zip.js through this module,
// so it is configured before its first use.
configure({ useWebWorkers: false });

export * from '@zip.js/zip.js';
