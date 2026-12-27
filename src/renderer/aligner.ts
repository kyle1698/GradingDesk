// Lines student pages up with the key, using a few workers. Results are saved next to the PDFs and
// reused until either PDF changes. The student being opened goes ahead of background work.
import type { PDFDocumentProxy } from 'pdfjs-dist';
import AlignWorker from './align.worker?worker';
import { ALIGN_VERSION, type Gray, type PageFit } from '../core/align';
import { grayPage, loadPdf } from './pdf';

export type Fits = (PageFit | null)[]; // one per page; empty when the page counts differ
type Task = { keyId: string; key: Gray; page: Gray; urgent: boolean; resolve: (f: PageFit | null) => void; reject: (e: Error) => void };
type Slot = { worker: Worker; keys: Set<string>; task: Task | null };
type Job = { path: string[]; urgent: boolean; promise: Promise<Fits>; start: () => void; started: boolean };
class Cancelled extends Error {}
const BACKGROUND = 2; // students prepared at once; each holds an open PDF

export class Aligner {
  private slots: Slot[] = []; private tasks: Task[] = []; private jobs = new Map<string, Job>(); private prepared = new Set<string>();
  private keyDoc: Promise<{ id: string; doc: PDFDocumentProxy; pages: Map<number, Promise<Gray>> }> | null = null;
  private generation = 0; private total = 0; private done = 0;
  constructor(private invoke: (channel: string, ...args: unknown[]) => Promise<any>, private onProgress: (text: string) => void) {}

  // Stops everything and forgets the key. Call when the assignment, the key or the submissions change.
  clear() {
    this.generation++; const stop = new Cancelled('Cancelled');
    for (const s of this.slots) { s.worker.terminate(); s.task?.reject(stop); }
    for (const t of this.tasks) t.reject(stop);
    for (const j of this.jobs.values()) if (!j.started) j.start(); // sees the new generation and gives up
    this.keyDoc?.then(k => k.doc.destroy(), () => {}); // a key that failed to load has nothing to free
    this.slots = []; this.tasks = []; this.jobs.clear(); this.prepared.clear(); this.keyDoc = null; this.total = this.done = 0; this.onProgress('');
  }

  student(path: string[], urgent = true): Promise<Fits> {
    const id = path.join('/'); let job = this.jobs.get(id);
    if (!job) {
      const generation = this.generation; let start = () => {};
      const ready = new Promise<void>(r => { start = r; });
      const promise = ready.then(() => this.run(path, generation, () => job!.urgent)).finally(() => { if (this.jobs.get(id) === job) { this.jobs.delete(id); this.next(); } });
      job = { path, urgent, promise, start, started: false }; this.jobs.set(id, job);
    }
    if (urgent) { job.urgent = true; if (!job.started) { job.started = true; job.start(); } } else this.next();
    return job.promise;
  }
  // Gets students ready in the background, so opening them is instant.
  prepare(paths: string[][]) {
    for (const p of paths) {
      const id = p.join('/'); if (this.prepared.has(id)) continue; this.prepared.add(id);
      const generation = this.generation; this.total++;
      this.student(p, false).catch(e => { if (!(e instanceof Cancelled)) console.warn(`Could not line up ${id}; it will be retried when opened.`, e); })
        .finally(() => { if (generation !== this.generation) return; this.done++; const busy = this.done < this.total; this.onProgress(busy ? `Lining up pages: ${this.done} of ${this.total} students` : ''); if (!busy) this.done = this.total = 0; });
    }
  }

  private next() {
    const jobs = [...this.jobs.values()]; let room = BACKGROUND - jobs.filter(j => j.started).length;
    for (const j of jobs) if (!j.started && room-- > 0) { j.started = true; j.start(); }
  }
  private check(generation: number) { if (generation !== this.generation) throw new Cancelled('Cancelled'); }
  private async run(path: string[], generation: number, urgent: () => boolean): Promise<Fits> {
    this.check(generation);
    const saved: { stamp: string; fits: Fits | null } = await this.invoke('align:read', ...path, ALIGN_VERSION);
    this.check(generation); if (saved.fits) return saved.fits;
    const key = await this.key(path); const doc = await loadPdf(await this.invoke('pdf:read', ...path));
    try {
      this.check(generation); if (doc.numPages !== key.doc.numPages) return [];
      const fits = await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => {
        if (!key.pages.has(i)) key.pages.set(i, grayPage(key.doc, i + 1));
        const [keyPage, page] = [await key.pages.get(i)!, await grayPage(doc, i + 1)]; this.check(generation);
        return new Promise<PageFit | null>((resolve, reject) => { this.tasks.push({ keyId: `${key.id}#${i}`, key: keyPage, page, urgent: urgent(), resolve, reject }); this.dispatch(); });
      }));
      this.check(generation); await this.invoke('align:save', ...path, saved.stamp, fits); return fits;
    } finally { void doc.destroy(); }
  }
  private key(path: string[]) {
    return this.keyDoc ??= (async () => { const file = [path[0], path[1], '', 'key.pdf']; return { id: file.join('/'), doc: await loadPdf(await this.invoke('pdf:read', ...file)), pages: new Map<number, Promise<Gray>>() }; })();
  }
  private dispatch() {
    while (this.tasks.length) {
      let slot = this.slots.find(s => !s.task);
      if (!slot) { if (this.slots.length >= Math.min(4, Math.max(1, navigator.hardwareConcurrency - 2))) return; slot = { worker: new AlignWorker(), keys: new Set(), task: null }; this.slots.push(slot); }
      const urgent = this.tasks.findIndex(t => t.urgent); const task = this.tasks.splice(Math.max(0, urgent), 1)[0]; const s = slot; s.task = task;
      const finish = (act: () => void) => { s.task = null; act(); this.dispatch(); };
      s.worker.onmessage = e => finish(() => e.data.error ? task.reject(new Error(e.data.error)) : task.resolve(e.data.fit));
      s.worker.onerror = e => { this.slots = this.slots.filter(x => x !== s); s.worker.terminate(); finish(() => task.reject(new Error(e.message || 'Page matching stopped unexpectedly.'))); };
      s.worker.postMessage({ keyId: task.keyId, key: s.keys.has(task.keyId) ? undefined : task.key, page: task.page }); s.keys.add(task.keyId);
    }
  }
}
