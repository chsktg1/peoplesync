// File-backed JSON store.
//
// This deliberately mimics the shape of a small relational store (an
// "employees" table keyed by employeeId plus a "sync_runs" history table)
// using only a single JSON file on disk and an in-memory cache. It is NOT
// Oracle SQL or SQLite -- see README honest limits.
//
// Writes are atomic-ish: serialize to a temp file in the same directory,
// then rename over the target.

import fs from "node:fs";
import path from "node:path";

export class FileStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = { employees: {}, runs: [] };
    this.load();
  }

  load() {
    if (this.filePath && fs.existsSync(this.filePath)) {
      const raw = fs.readFileSync(this.filePath, "utf8").trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        this.data = {
          employees: parsed.employees ?? {},
          runs: parsed.runs ?? [],
        };
      }
    }
    return this.data;
  }

  save() {
    if (!this.filePath) return; // pure in-memory mode (used by tests)
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.filePath);
  }

  listEmployees() {
    return Object.values(this.data.employees).sort((a, b) =>
      a.employeeId.localeCompare(b.employeeId),
    );
  }

  getEmployee(employeeId) {
    return this.data.employees[employeeId] ?? null;
  }

  upsertEmployee(record) {
    this.data.employees[record.employeeId] = { ...record };
  }

  listRuns() {
    return [...this.data.runs];
  }

  appendRun(run) {
    this.data.runs.push(run);
  }
}
