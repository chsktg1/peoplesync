import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { validateSnapshot } from "../src/validate.js";
import { computeDiff, diffCounts } from "../src/diff.js";
import { FileStore } from "../src/store.js";
import { SyncService } from "../src/sync.js";
import { createServer } from "../src/server.js";

// Synthetic data only -- no real personal data.
function emp(overrides = {}) {
  return {
    employeeId: "E1",
    name: "Alex Example",
    email: "alex.example@example.com",
    department: "Engineering",
    jobTitle: "Software Engineer",
    managerId: null,
    status: "active",
    salaryBand: "B3",
    ...overrides,
  };
}

function baseSnapshot() {
  return [
    emp({ employeeId: "E1", name: "Mina Manager", email: "mina@example.com" }),
    emp({ employeeId: "E2", email: "e2@example.com", managerId: "E1" }),
    emp({ employeeId: "E3", email: "e3@example.com", managerId: "E1" }),
    emp({ employeeId: "E4", email: "e4@example.com", managerId: "E2" }),
    emp({ employeeId: "E5", email: "e5@example.com", managerId: "E1" }),
  ];
}

function makeService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peoplesync-"));
  const file = path.join(dir, "store.json");
  return { service: new SyncService(new FileStore(file)), file, dir };
}

// ---- Validation -----------------------------------------------------------

test("validation rejects bad email with a reason", () => {
  const { valid, rejects } = validateSnapshot([
    emp({ employeeId: "E1" }),
    emp({ employeeId: "E2", email: "not-an-email", managerId: "E1" }),
  ]);
  assert.equal(valid.length, 1);
  assert.equal(rejects.length, 1);
  assert.equal(rejects[0].record.employeeId, "E2");
  assert.ok(
    rejects[0].reasons.some((r) => r.includes("invalid email format")),
    `expected email reason, got: ${rejects[0].reasons}`,
  );
});

test("validation rejects a manager that does not exist, with a reason", () => {
  const { valid, rejects } = validateSnapshot([
    emp({ employeeId: "E1" }),
    emp({ employeeId: "E2", email: "e2@example.com", managerId: "E999" }),
  ]);
  assert.equal(valid.length, 1);
  assert.equal(rejects.length, 1);
  assert.ok(
    rejects[0].reasons.some((r) => r.includes("manager does not exist: E999")),
    `expected manager reason, got: ${rejects[0].reasons}`,
  );
});

test("validation rejects missing required fields and duplicate ids", () => {
  const missing = emp({ employeeId: "E2", managerId: "E1" });
  delete missing.email;
  const { valid, rejects } = validateSnapshot([
    emp({ employeeId: "E1" }),
    missing,
    emp({ employeeId: "E1", email: "dup@example.com" }),
  ]);
  assert.equal(valid.length, 1);
  assert.equal(rejects.length, 2);
  assert.ok(rejects[0].reasons.some((r) => r.includes("email")));
  assert.ok(rejects[1].reasons.some((r) => r.includes("duplicate employeeId: E1")));
});

test("validation accepts a clean snapshot, including a null manager at the top", () => {
  const { valid, rejects } = validateSnapshot(baseSnapshot());
  assert.equal(rejects.length, 0);
  assert.equal(valid.length, 5);
});

// ---- Diff -----------------------------------------------------------------

test("diff detects each change type exactly", () => {
  const prev = baseSnapshot();
  const next = [
    emp({ employeeId: "E1", name: "Mina Manager", email: "mina@example.com" }), // unchanged
    emp({ employeeId: "E2", email: "e2@example.com", managerId: "E1", department: "Platform" }), // transfer
    emp({ employeeId: "E3", email: "e3@example.com", managerId: "E1", jobTitle: "Senior Software Engineer" }), // title
    emp({ employeeId: "E4", email: "e4@example.com", managerId: "E1" }), // manager E2 -> E1
    emp({ employeeId: "E5", email: "e5@example.com", managerId: "E1", status: "terminated" }), // termination
    emp({ employeeId: "E6", email: "e6@example.com", managerId: "E1" }), // hire
  ];
  const diff = computeDiff(prev, next);
  const counts = diffCounts(diff);
  assert.deepEqual(counts, {
    hires: 1,
    terminations: 1,
    transfers: 1,
    titleChanges: 1,
    managerChanges: 1,
    otherChanges: 0,
    totalChanges: 5,
  });
  assert.equal(diff.hires[0].employeeId, "E6");
  assert.equal(diff.terminations[0].employeeId, "E5");
  assert.equal(diff.transfers[0].employeeId, "E2");
  assert.equal(diff.transfers[0].from.department, "Engineering");
  assert.equal(diff.transfers[0].to.department, "Platform");
  assert.equal(diff.titleChanges[0].employeeId, "E3");
  assert.equal(diff.managerChanges[0].employeeId, "E4");
  assert.equal(diff.managerChanges[0].from.managerId, "E2");
  assert.equal(diff.managerChanges[0].to.managerId, "E1");
});

test("transfer is detected as a department change, not a hire + termination", () => {
  const prev = baseSnapshot();
  const next = baseSnapshot();
  next[1] = { ...next[1], department: "Data" };
  const diff = computeDiff(prev, next);
  assert.equal(diff.transfers.length, 1);
  assert.equal(diff.transfers[0].employeeId, "E2");
  assert.equal(diff.hires.length, 0);
  assert.equal(diff.terminations.length, 0);
});

test("diff of identical snapshots is empty", () => {
  const diff = computeDiff(baseSnapshot(), baseSnapshot());
  assert.equal(diffCounts(diff).totalChanges, 0);
});

// ---- Sync / store / history ----------------------------------------------

test("first sync loads all employees as hires and records history counts", () => {
  const { service } = makeService();
  const { run, diff } = service.sync(baseSnapshot());
  assert.equal(diff.hires.length, 5);
  assert.equal(service.listEmployees().length, 5);
  assert.equal(run.counts.hires, 5);
  assert.equal(run.counts.totalChanges, 5);
  assert.equal(run.validCount, 5);
  assert.equal(run.rejectCount, 0);
  assert.equal(run.noop, false);
});

test("idempotent re-sync yields an empty diff and only a no-op run record", () => {
  const { service } = makeService();
  service.sync(baseSnapshot());
  const employeesBefore = service.listEmployees();

  const { run, diff } = service.sync(baseSnapshot());
  assert.equal(diffCounts(diff).totalChanges, 0);
  assert.equal(run.noop, true);
  assert.deepEqual(run.counts, {
    hires: 0,
    terminations: 0,
    transfers: 0,
    titleChanges: 0,
    managerChanges: 0,
    otherChanges: 0,
    totalChanges: 0,
  });
  // No employee state changed; history gained exactly one no-op run.
  assert.deepEqual(service.listEmployees(), employeesBefore);
  const runs = service.listRuns();
  assert.equal(runs.length, 2);
  assert.equal(runs[1].noop, true);
});

test("terminated employee status is applied to the store", () => {
  const { service } = makeService();
  service.sync(baseSnapshot());
  const next = baseSnapshot();
  next[4] = { ...next[4], status: "terminated" };
  const { diff } = service.sync(next);
  assert.equal(diff.terminations.length, 1);
  assert.equal(service.getEmployee("E5").status, "terminated");
  // Terminated employees stay in the store (not deleted).
  assert.equal(service.listEmployees().length, 5);
});

test("sync history counts match the diffs of each run", () => {
  const { service } = makeService();
  service.sync(baseSnapshot());

  const next = baseSnapshot();
  next[1] = { ...next[1], department: "Platform" }; // transfer
  next.push(emp({ employeeId: "E6", email: "e6@example.com", managerId: "E1" })); // hire
  next[4] = { ...next[4], status: "terminated" }; // termination
  const second = service.sync(next);

  const runs = service.listRuns();
  assert.equal(runs.length, 2);
  assert.deepEqual(runs[0].counts, {
    hires: 5, terminations: 0, transfers: 0, titleChanges: 0,
    managerChanges: 0, otherChanges: 0, totalChanges: 5,
  });
  assert.deepEqual(runs[1].counts, second.run.counts);
  assert.deepEqual(runs[1].counts, {
    hires: 1, terminations: 1, transfers: 1, titleChanges: 0,
    managerChanges: 0, otherChanges: 0, totalChanges: 3,
  });
  assert.equal(runs[1].validCount, 6);
});

test("rejects are recorded on the run and invalid records are not stored", () => {
  const { service } = makeService();
  const snapshot = baseSnapshot();
  snapshot.push(emp({ employeeId: "E9", email: "bad-email", managerId: "E1" }));
  snapshot.push(emp({ employeeId: "E10", email: "e10@example.com", managerId: "NOPE" }));
  const { run } = service.sync(snapshot);
  assert.equal(run.inputCount, 7);
  assert.equal(run.validCount, 5);
  assert.equal(run.rejectCount, 2);
  assert.equal(run.rejects.length, 2);
  assert.equal(service.getEmployee("E9"), null);
  assert.equal(service.getEmployee("E10"), null);
});

test("store persists employees and runs to its JSON file", () => {
  const { file } = makeService();
  const service = new SyncService(new FileStore(file));
  service.sync(baseSnapshot());
  const reloaded = new FileStore(file);
  assert.equal(Object.keys(reloaded.data.employees).length, 5);
  assert.equal(reloaded.data.runs.length, 1);
  assert.equal(reloaded.data.runs[0].counts.hires, 5);
});

// ---- REST API -------------------------------------------------------------

test("REST API: health, sync, employees, employee by id, runs, 404", async (t) => {
  const { service } = makeService();
  const server = createServer(service);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });

  const syncRes = await fetch(`${base}/sync`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(baseSnapshot()),
  });
  assert.equal(syncRes.status, 200);
  const syncBody = await syncRes.json();
  assert.equal(syncBody.run.counts.hires, 5);
  assert.equal(syncBody.diff.hires.length, 5);

  const listRes = await fetch(`${base}/employees`);
  assert.equal(listRes.status, 200);
  assert.equal((await listRes.json()).employees.length, 5);

  const oneRes = await fetch(`${base}/employees/E3`);
  assert.equal(oneRes.status, 200);
  assert.equal((await oneRes.json()).employee.employeeId, "E3");

  const missingRes = await fetch(`${base}/employees/NOPE`);
  assert.equal(missingRes.status, 404);

  const runsRes = await fetch(`${base}/sync/runs`);
  assert.equal(runsRes.status, 200);
  const runsBody = await runsRes.json();
  assert.equal(runsBody.runs.length, 1);
  assert.equal(runsBody.runs[0].counts.hires, 5);

  // Idempotent re-sync over HTTP.
  const againRes = await fetch(`${base}/sync`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ employees: baseSnapshot() }),
  });
  const againBody = await againRes.json();
  assert.equal(againBody.run.noop, true);
  assert.equal(againBody.run.counts.totalChanges, 0);
});
