// Change data capture (CDC) diff between two employee snapshots.
//
// Categories are mutually exclusive per employee, checked in this order:
//   1. terminations  - status changed to "terminated", or the employee
//                      disappeared from the new snapshot while not already
//                      terminated in the previous one
//   2. hires         - employeeId not present in the previous snapshot
//                      (or previously terminated and active again: a rehire)
//   3. transfers     - department changed
//   4. titleChanges  - jobTitle changed
//   5. managerChanges- managerId changed
//   6. otherChanges  - any remaining field change (e.g. salaryBand, name,
//                      email, on_leave status flips)
//
// Because terminations are checked before department/title/manager, a
// transfer is reported as a transfer -- never as a hire + termination pair.

export function emptyDiff() {
  return {
    hires: [],
    terminations: [],
    transfers: [],
    titleChanges: [],
    managerChanges: [],
    otherChanges: [],
  };
}

export function diffCounts(diff) {
  return {
    hires: diff.hires.length,
    terminations: diff.terminations.length,
    transfers: diff.transfers.length,
    titleChanges: diff.titleChanges.length,
    managerChanges: diff.managerChanges.length,
    otherChanges: diff.otherChanges.length,
    totalChanges:
      diff.hires.length +
      diff.terminations.length +
      diff.transfers.length +
      diff.titleChanges.length +
      diff.managerChanges.length +
      diff.otherChanges.length,
  };
}

export function isEmptyDiff(diff) {
  return diffCounts(diff).totalChanges === 0;
}

export function computeDiff(previous, next) {
  const diff = emptyDiff();
  const prevById = new Map(previous.map((e) => [e.employeeId, e]));
  const nextById = new Map(next.map((e) => [e.employeeId, e]));

  // Disappeared from the new snapshot.
  for (const prev of previous) {
    if (!nextById.has(prev.employeeId) && prev.status !== "terminated") {
      diff.terminations.push({
        employeeId: prev.employeeId,
        from: { status: prev.status },
        to: { status: "terminated" },
        reason: "absent from snapshot",
      });
    }
  }

  for (const curr of next) {
    const prev = prevById.get(curr.employeeId);

    if (!prev) {
      diff.hires.push({ employeeId: curr.employeeId, record: curr });
      continue;
    }

    if (prev.status !== "terminated" && curr.status === "terminated") {
      diff.terminations.push({
        employeeId: curr.employeeId,
        from: { status: prev.status },
        to: { status: curr.status },
      });
      continue;
    }

    if (prev.status === "terminated" && curr.status !== "terminated") {
      diff.hires.push({ employeeId: curr.employeeId, record: curr, rehire: true });
      continue;
    }

    if (prev.department !== curr.department) {
      diff.transfers.push({
        employeeId: curr.employeeId,
        from: { department: prev.department },
        to: { department: curr.department },
      });
      continue;
    }

    if (prev.jobTitle !== curr.jobTitle) {
      diff.titleChanges.push({
        employeeId: curr.employeeId,
        from: { jobTitle: prev.jobTitle },
        to: { jobTitle: curr.jobTitle },
      });
      continue;
    }

    if ((prev.managerId ?? null) !== (curr.managerId ?? null)) {
      diff.managerChanges.push({
        employeeId: curr.employeeId,
        from: { managerId: prev.managerId ?? null },
        to: { managerId: curr.managerId ?? null },
      });
      continue;
    }

    // Any other field difference.
    const changedFields = {};
    for (const field of ["name", "email", "status", "salaryBand"]) {
      if (prev[field] !== curr[field]) {
        changedFields[field] = { from: prev[field], to: curr[field] };
      }
    }
    if (Object.keys(changedFields).length > 0) {
      diff.otherChanges.push({ employeeId: curr.employeeId, changedFields });
    }
  }

  return diff;
}
