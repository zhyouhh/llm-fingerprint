// A durable USD ledger for short, fixed official-API probes. Before a logical probe
// starts, reserve the maximum for ALL its transport attempts. An earlier retry has no
// returned usage, so its full reservation remains charged conservatively. A process
// crash leaves reservations in the journal; restarting never turns them into free money.
import { appendFileSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export class CollectionBudget {
  constructor(file, config) {
    this.file = file;
    this.config = config;
    this.entries = new Map();
    this.completed = new Map();
    mkdirSync(path.dirname(file), { recursive: true });
    if (!existsSync(file)) writeFileSync(file, `${JSON.stringify({ type: 'config', config })}\n`, { flush: true });
    const raw = readFileSync(file, 'utf8');
    // Only an incomplete LAST append can be a crash residue. Its preceding reservation
    // is still on disk and stays charged. Interior corruption is never repaired by guess.
    const end = raw.lastIndexOf('\n') + 1;
    const lines = raw.slice(0, end).trim().split('\n').map((line) => JSON.parse(line));
    if (JSON.stringify(lines[0]) !== JSON.stringify({ type: 'config', config })) {
      throw new Error('Collection config differs from its saved journal; refusing to resume.');
    }
    for (const entry of lines.slice(1)) this.apply(entry);
    if (end !== raw.length) writeFileSync(file, raw.slice(0, end), { flush: true });
  }

  apply(event) {
    if (event.type === 'reserve') {
      if (this.entries.has(event.id)) throw new Error('Duplicate reservation');
      this.entries.set(event.id, event);
    } else if (event.type === 'complete') {
      const previous = this.entries.get(event.id);
      if (!previous || previous.type !== 'reserve' || this.completed.has(previous.job)) {
        throw new Error('Completion without a unique pending reservation');
      }
      this.entries.set(event.id, { ...previous, ...event });
      this.completed.set(previous.job, event.sample);
    } else throw new Error(`Unknown budget event ${event.type}`);
  }

  append(event) {
    appendFileSync(this.file, `${JSON.stringify(event)}\n`, { flush: true });
    this.apply(event);
  }

  get accountedMicro() {
    return [...this.entries.values()].reduce((sum, e) => sum +
      (e.type === 'complete' ? e.accounted_micro : e.reserved_micro), 0);
  }

  maximumAttempt(model) {
    const price = this.config.prices[model];
    if (!price) throw new Error(`No verified price for ${model}`);
    // Cache writes cost 1.25x input. Reasoning is INCLUDED in the output-token cap.
    return Math.ceil(this.config.input_token_bound * price.input * 1.25 +
      this.config.max_output_tokens * price.output);
  }

  canReserve(model) {
    return this.accountedMicro + this.maximumAttempt(model) * this.config.attempts <= this.config.limit_micro;
  }

  reserve(job, model) {
    if (this.completed.has(job)) throw new Error(`Already completed: ${job}`);
    if (!this.canReserve(model)) return null;
    const event = { type: 'reserve', id: `${job}@${this.entries.size}`, job, model,
      reserved_micro: this.maximumAttempt(model) * this.config.attempts };
    this.append(event);
    return event.id;
  }

  complete(id, sample) {
    const entry = this.entries.get(id);
    const price = this.config.prices[entry.model];
    const attempts = sample.attempts;
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > this.config.attempts) {
      throw new Error('Invalid transport attempt count; reservation remains charged.');
    }
    const u = sample.usage;
    let measured = null;
    if (Number.isInteger(u?.input_tokens) && u.input_tokens >= 0 &&
        Number.isInteger(u?.output_tokens) && u.output_tokens >= 0) {
      const cached = u.input_tokens_details?.cached_tokens ?? 0;
      const written = u.input_tokens_details?.cache_write_tokens ?? 0;
      if (![cached, written].every((n) => Number.isInteger(n) && n >= 0) || cached + written > u.input_tokens) {
        throw new Error('Invalid usage details; reservation remains charged.');
      }
      measured = Math.ceil((u.input_tokens - cached - written) * price.input +
        cached * price.cached_input + written * price.input * 1.25 + u.output_tokens * price.output);
      if (u.input_tokens > this.config.input_token_bound || u.output_tokens > this.config.max_output_tokens) {
        throw new Error('Usage exceeded the reserved token envelope; stop and inspect billing.');
      }
    }
    const accounted = (attempts - 1) * this.maximumAttempt(entry.model) +
      (measured ?? this.maximumAttempt(entry.model));
    this.append({ type: 'complete', id, sample, measured_micro: measured, accounted_micro: accounted });
  }

  summary() {
    const entries = [...this.entries.values()];
    return {
      limit_usd: this.config.limit_micro / 1e6,
      accounted_usd: this.accountedMicro / 1e6,
      measured_usd: entries.reduce((s, e) => s + (e.measured_micro ?? 0), 0) / 1e6,
      unresolved_reservations: entries.filter((e) => e.type === 'reserve').length,
      completed_requests: this.completed.size,
    };
  }
}

/** Concurrency is drained before a budget stop. A sibling settling can free its unused
 * retry reservation, so a temporary lack of headroom must not abandon remaining jobs. */
export async function collectBudgeted(jobs, { ledger, collect, concurrency = 6, cancelled = () => false, onProgress = () => {} }) {
  const pending = new Set();
  let stopped = null;
  let fatal = null;
  let index = 0;
  while (index < jobs.length && !cancelled() && !fatal) {
    const job = jobs[index];
    if (ledger.completed.has(job.id)) { index += 1; continue; }
    if (pending.size >= concurrency || !ledger.canReserve(job.model)) {
      if (!pending.size) { stopped = 'budget'; break; }
      await Promise.race(pending);
      continue;
    }
    const id = ledger.reserve(job.id, job.model);
    index += 1;
    const promise = Promise.resolve().then(() => collect(job)).then((sample) => {
      ledger.complete(id, sample);
      onProgress(ledger.summary(), job, sample);
    }).catch((error) => { fatal ??= error; }).finally(() => pending.delete(promise));
    pending.add(promise);
  }
  await Promise.all(pending);
  if (fatal) throw fatal;
  return { stopped: stopped ?? (cancelled() ? 'cancelled' : null), ...ledger.summary() };
}
