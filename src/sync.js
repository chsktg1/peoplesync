// Sync engine: validate a snapshot, diff it against the current store
// state, apply the diff, and record a run in the sync history.
//
// Idempotency: applying a snapshot that matches the current store state
// produces an empty diff, changes no employee records, and appends only a
// single no-op run record (counts all zero) to the history.

import crypto from "node:crypto";
import { validateSnapshot } from "./validate.js";
import { computeDiff, diffCounts, isEmptyDiff } from "./diff.js";

export class SyncService {
  constructor(store) {
    this.store = store;
  }

  sync(records) {
    const { valid, rejects } = validateSnapshot(records);

    const previous = this.store.listEmployees();
    const diff = computeDiff(previous, valid);
    const counts = diffCounts(diff);

    this.applyDiff(diff, valid);
    this.store.save();

    const run = {
      runId: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      inputCount: Array.isArray(records) ? records.length : 0,
      validCount: valid.length,
      rejectCount: rejects.length,
      rejects,
      counts,
      noop: isEmptyDiff(diff),
    };
    this.store.appendRun(run);
    this.store.save();

    return { run, diff, rejects };
  }

  applyDiff(diff, validRecords) {
    const validById = new Map(validRecords.map((e) => [e.employeeId, e]));

    for (const hire of diff.hires) {
      this.store.upsertEmployee(hire.record);
    }

    for (const term of diff.terminations) {
      const incoming = validById.get(term.employeeId);
      if (incoming) {
        // Termination arrived as an explicit record in the snapshot.
        this.store.upsertEmployee(incoming);
      } else {
        // Termination inferred from absence: keep the stored record,
        // flip only its status.
        const existing = this.store.getEmployee(term.employeeId);
        if (existing) {
          this.store.upsertEmployee({ ...existing, status: "terminated" });
        }
      }
    }

    const changedIds = [
      ...diff.transfers,
      ...diff.titleChanges,
      ...diff.managerChanges,
      ...diff.otherChanges,
    ];
    for (const change of changedIds) {
      const incoming = validById.get(change.employeeId);
      if (incoming) this.store.upsertEmployee(incoming);
    }
  }

  listEmployees() {
    return this.store.listEmployees();
  }

  getEmployee(id) {
    return this.store.getEmployee(id);
  }

  listRuns() {
    return this.store.listRuns();
  }
}
