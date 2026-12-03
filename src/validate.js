// Record validation for employee snapshots.
//
// A record is valid only if:
//   - every required field is present and a non-empty string
//     (managerId is the exception: the key must be present, but its value
//      may be null for a top-level employee with no manager)
//   - email matches a basic email format
//   - status is one of the allowed values
//   - its employeeId is not a duplicate of an earlier record in the snapshot
//   - its managerId (when non-null) refers to an employeeId that exists
//     somewhere in the same snapshot
//
// Invalid records are returned in a rejects list, each with all reasons
// that applied, instead of throwing.

export const REQUIRED_FIELDS = [
  "employeeId",
  "name",
  "email",
  "department",
  "jobTitle",
  "status",
  "salaryBand",
];

export const ALLOWED_STATUSES = ["active", "terminated", "on_leave"];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateSnapshot(records) {
  if (!Array.isArray(records)) {
    throw new TypeError("snapshot must be a JSON array of employee records");
  }

  // Ids present anywhere in the snapshot (first occurrence wins for
  // duplicate detection). Manager existence is checked against this set.
  const allIds = new Set();
  for (const r of records) {
    if (r && typeof r.employeeId === "string" && r.employeeId.length > 0) {
      allIds.add(r.employeeId);
    }
  }

  const valid = [];
  const rejects = [];
  const seen = new Set();

  records.forEach((record, index) => {
    const reasons = [];

    if (!record || typeof record !== "object" || Array.isArray(record)) {
      rejects.push({ index, record, reasons: ["record is not an object"] });
      return;
    }

    for (const field of REQUIRED_FIELDS) {
      if (typeof record[field] !== "string" || record[field].trim() === "") {
        reasons.push(`missing or empty required field: ${field}`);
      }
    }

    if (!("managerId" in record)) {
      reasons.push("missing required field: managerId");
    }

    if (
      typeof record.email === "string" &&
      record.email.trim() !== "" &&
      !EMAIL_RE.test(record.email)
    ) {
      reasons.push(`invalid email format: ${record.email}`);
    }

    if (
      typeof record.status === "string" &&
      record.status.trim() !== "" &&
      !ALLOWED_STATUSES.includes(record.status)
    ) {
      reasons.push(`invalid status: ${record.status}`);
    }

    if (typeof record.employeeId === "string" && record.employeeId !== "") {
      if (seen.has(record.employeeId)) {
        reasons.push(`duplicate employeeId: ${record.employeeId}`);
      } else {
        seen.add(record.employeeId);
      }
    }

    if (
      "managerId" in record &&
      record.managerId !== null &&
      record.managerId !== ""
    ) {
      if (typeof record.managerId !== "string") {
        reasons.push("managerId must be a string or null");
      } else if (record.managerId === record.employeeId) {
        reasons.push("employee cannot be their own manager");
      } else if (!allIds.has(record.managerId)) {
        reasons.push(`manager does not exist: ${record.managerId}`);
      }
    }

    if (reasons.length > 0) {
      rejects.push({ index, record, reasons });
    } else {
      valid.push(record);
    }
  });

  return { valid, rejects };
}
