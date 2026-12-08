// How far a map download is, in words: "4.1 MB of 10.2 MB · 42% · 1.8 MB/s · about 6 s left".
// The total comes from the server (exact size of the area) when it can tell, else an estimate.
import { formatBytes } from './storage';

export function downloadProgress(job, now = Date.now()) {
  const size = job.size || 0;
  const total = job.estBytes || 0;
  const done = job.tileCount > 0 && job.doneCount >= job.tileCount;
  // by MB when the server told the exact size (matches "x MB of y MB"), else by tiles
  const pct = done
    ? 100
    : job.estExact && total
      ? Math.min(99, Math.round((size / total) * 100))
      : job.tileCount
        ? Math.min(99, Math.round((job.doneCount / job.tileCount) * 100))
        : 0;
  const secs = job.startedAt ? (now - job.startedAt) / 1000 : 0;
  const speed = secs >= 1 ? Math.max(0, size - (job.sizeAtStart || 0)) / secs : 0; // bytes per second
  const left = speed > 0 && total > size ? (total - size) / speed : null;
  const parts = [total ? `${formatBytes(size)} of ${job.estExact ? '' : '~'}${formatBytes(Math.max(total, size))}` : formatBytes(size), `${pct}%`];
  if (speed > 0) parts.push(`${formatBytes(speed)}/s`);
  if (left != null && pct < 100) parts.push(left < 60 ? `about ${Math.max(1, Math.round(left))} s left` : `about ${Math.round(left / 60)} min left`);
  return { pct, text: parts.join(' · '), short: total ? `${formatBytes(size)} / ${formatBytes(Math.max(total, size))}` : `${pct}%` };
}
