// REST API over node:http (standard library only).
//
//   POST /sync            body: JSON array of employee records, or
//                         { "employees": [...] } -> run summary + diff + rejects
//   GET  /employees       -> all employees in the store
//   GET  /employees/:id   -> one employee, or 404
//   GET  /sync/runs       -> sync history with per-run counts
//   GET  /health          -> { status: "ok" }

import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FileStore } from "./store.js";
import { SyncService } from "./sync.js";

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function createServer(service) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      const pathname = url.pathname;

      if (req.method === "GET" && pathname === "/health") {
        return sendJson(res, 200, { status: "ok" });
      }

      if (req.method === "POST" && pathname === "/sync") {
        const raw = await readBody(req);
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return sendJson(res, 400, { error: "request body is not valid JSON" });
        }
        const records = Array.isArray(parsed) ? parsed : parsed.employees;
        if (!Array.isArray(records)) {
          return sendJson(res, 400, {
            error: "expected a JSON array of employee records or { employees: [...] }",
          });
        }
        const { run, diff } = service.sync(records);
        return sendJson(res, 200, { run, diff });
      }

      if (req.method === "GET" && pathname === "/employees") {
        return sendJson(res, 200, { employees: service.listEmployees() });
      }

      const employeeMatch = pathname.match(/^\/employees\/([^/]+)$/);
      if (req.method === "GET" && employeeMatch) {
        const employee = service.getEmployee(decodeURIComponent(employeeMatch[1]));
        if (!employee) return sendJson(res, 404, { error: "employee not found" });
        return sendJson(res, 200, { employee });
      }

      if (req.method === "GET" && pathname === "/sync/runs") {
        return sendJson(res, 200, { runs: service.listRuns() });
      }

      return sendJson(res, 404, { error: "not found" });
    } catch (err) {
      return sendJson(res, 500, { error: String(err?.message ?? err) });
    }
  });
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  const dataFile =
    process.env.PEOPLESYNC_DATA ??
    path.join(process.cwd(), "data", "peoplesync.json");
  const service = new SyncService(new FileStore(dataFile));
  createServer(service).listen(port, () => {
    console.log(`PeopleSync listening on http://localhost:${port} (data: ${dataFile})`);
  });
}
