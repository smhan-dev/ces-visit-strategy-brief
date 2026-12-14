import { Worker } from 'node:worker_threads';
import { Problem } from './database.mjs';

const unavailable = () =>
  new Problem(503, 'planner_busy', '방문안 계산이 지연되고 있습니다. 잠시 후 다시 저장하십시오.');

// One task per worker. Keep a bounded queue including time spent waiting for a slot.
export function createPlanPool({ size = 2, maxPending = 12, timeout = 12000 } = {}) {
  const slots = new Set();
  const waiting = [];
  let closed = false;

  function finish(slot, reply) {
    const task = slot.task;
    slot.task = null;
    if (!task) return;
    clearTimeout(task.timer);
    if (reply?.snapshot) task.resolve(reply.snapshot);
    else if (reply?.invalid)
      task.reject(new Problem(422, 'invalid_input', '현재 행사 자료와 방문 조건을 확인하십시오.', 'request'));
    else if (reply?.stale) task.reject(new Problem(409, 'stale_plan', '선택한 방문안을 다시 계산하십시오.'));
    else task.reject(unavailable());
    pump();
  }
  function retire(slot) {
    if (!slots.delete(slot)) return;
    void slot.worker.terminate();
    finish(slot);
  }
  function start() {
    const worker = new Worker(new URL('./plan-worker.mjs', import.meta.url), {
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    const slot = { worker, task: null };
    worker.on('message', (reply) => finish(slot, reply));
    worker.once('error', () => retire(slot));
    worker.once('exit', () => retire(slot));
    slots.add(slot);
    return slot;
  }
  function pump() {
    while (!closed && waiting.length) {
      let slot = [...slots].find((s) => !s.task);
      if (!slot) {
        if (slots.size >= size) return;
        try {
          slot = start();
        } catch {
          const task = waiting.shift();
          clearTimeout(task.timer);
          task.reject(unavailable());
          continue;
        }
      }
      const task = waiting.shift();
      slot.task = task;
      task.slot = slot;
      try {
        slot.worker.postMessage(task.input);
      } catch {
        retire(slot);
      }
    }
  }
  return {
    calculate(input) {
      if (closed || waiting.length >= maxPending) return Promise.reject(unavailable());
      return new Promise((resolve, reject) => {
        const task = { input, resolve, reject, slot: null };
        task.timer = setTimeout(() => {
          if (task.slot) retire(task.slot);
          else {
            waiting.splice(waiting.indexOf(task), 1);
            reject(unavailable());
          }
        }, timeout);
        waiting.push(task);
        pump();
      });
    },
    close() {
      closed = true;
      for (const task of waiting.splice(0)) {
        clearTimeout(task.timer);
        task.reject(unavailable());
      }
      for (const slot of slots) retire(slot);
    },
  };
}
