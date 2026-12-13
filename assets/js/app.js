/* OEMS frontend. Records and account actions are loaded from the Flask API. */
// Phase 2 loads records from Flask/MySQL and persists differences through protected JSON routes.
let data = {
  departments: [],
  employees: [],
  attendance: [],
  leaves: [],
  salaries: [],
  users: [],
};
let baseline = structuredClone(data),
  csrfToken = "",
  saveQueue = Promise.resolve();
async function api(path, options = {}) {
  let headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (options.method && options.method !== "GET" && csrfToken)
    headers["X-CSRF-Token"] = csrfToken;
  let response;
  try {
    response = await fetch(path, {
      credentials: "same-origin",
      ...options,
      headers,
    });
  } catch {
    throw new Error(
      "Cannot reach Flask. Start the server with python run.py and keep its terminal open.",
    );
  }
  let result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      result.error || "The server could not complete that request.",
    );
  if (result.csrf_token) csrfToken = result.csrf_token;
  return result;
}
const persist = async (snapshot) => {
  const defs = {
    departments: ["/api/departments", "id"],
    employees: ["/api/employees", "id"],
    attendance: ["/api/attendance", "id"],
    leaves: ["/api/leaves", "id"],
    salaries: ["/api/salaries", "id"],
    users: ["/api/users", "id"],
  };
  const order = [
    "departments",
    "employees",
    "attendance",
    "leaves",
    "salaries",
    "users",
  ];
  for (const key of [
    "attendance",
    "leaves",
    "salaries",
    "users",
    "employees",
    "departments",
  ]) {
    let [path, idKey] = defs[key],
      before = baseline[key] || [],
      after = snapshot[key] || [],
      next = new Map(
        after.filter((x) => x[idKey] != null).map((x) => [Number(x[idKey]), x]),
      );
    for (const old of before) {
      if (!next.has(Number(old[idKey])) && old[idKey] != null)
        await api(`${path}/${old[idKey]}`, { method: "DELETE" });
    }
  }
  for (const key of order) {
    let [path, idKey] = defs[key],
      before = new Map(
        (baseline[key] || [])
          .filter((x) => x[idKey] != null)
          .map((x) => [Number(x[idKey]), x]),
      );
    for (let item of snapshot[key] || []) {
      let id = item[idKey],
        old = id == null ? null : before.get(Number(id));
      if (!old) {
        let result = await api(path, {
          method: "POST",
          body: JSON.stringify(toApiRecord(key, item, true)),
        });
        if (result.id) {
          let temporaryId = item[idKey];
          item[idKey] = result.id;
          let current = data[key].find((x) =>
            key === "attendance"
              ? x.employeeId === item.employeeId && x.date === item.date
              : Number(x[idKey]) === Number(temporaryId),
          );
          if (current) current[idKey] = result.id;
        }
        if (key === "users") {
          delete item.password;
          let current = data.users.find((x) => x.username === item.username);
          if (current) delete current.password;
        }
      } else if (JSON.stringify(old) !== JSON.stringify(item)) {
        let suffix =
          key === "leaves" ? "/review" : key === "salaries" ? "/payment" : "";
        await api(`${path}/${id}${suffix}`, {
          method: "PUT",
          body: JSON.stringify(toApiRecord(key, item)),
        });
      }
    }
  }
  baseline = structuredClone(snapshot);
};
const save = () => {
  let snapshot = structuredClone(data);
  saveQueue = saveQueue
    .then(() => persist(snapshot))
    .catch((error) => {
      toast(error.message);
      return bootData();
    });
  return saveQueue;
};
function toApiRecord(key, item, creating = false) {
  if (key === "leaves") return { status: item.status, remarks: item.remarks };
  if (key === "salaries")
    return creating
      ? {
          employeeId: item.employeeId,
          month: item.month,
          allowances: item.allowances,
          overtime: item.overtime,
          bonus: item.bonus,
          deductions: item.deductions,
        }
      : { status: item.status, method: item.method };
  if (key === "users")
    return {
      username: item.username,
      status: item.status,
      role: item.role,
      employeeId: item.employeeId,
      password: item.password || "",
    };
  if (key === "attendance")
    return {
      employeeId: item.employeeId,
      date: item.date,
      status: item.status,
      in: item.in === "?" ? "" : item.in,
      out: item.out === "?" ? "" : item.out,
      remarks: item.remarks === "?" ? "" : item.remarks,
    };
  return item;
}
async function bootData() {
  try {
    let sessionInfo = await api("/api/session");
    csrfToken = sessionInfo.csrf_token;
    let records = await api("/api/bootstrap");
    data = records;
    baseline = structuredClone(data);
    render();
  } catch (error) {
    if (page !== "login") {
      location.href = "index.html";
      return;
    }
    try {
      let seed = await api("/api/csrf");
      csrfToken = seed.csrf_token;
    } catch {}
    loginPage();
  }
}
const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const money = (n) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n || 0);
const emp = (id) => data.employees.find((e) => e.id === Number(id)),
  dept = (id) =>
    data.departments.find((d) => d.id === Number(id))?.name || "Unassigned",
  full = (e) => [e?.first, e?.middle, e?.last].filter(Boolean).join(" "),
  initials = (s) =>
    String(s || "O")
      .split(/[\s.’]+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
const badge = (s) =>
  `<span class="badge ${/active|present|paid|approved/i.test(s) ? "success" : /pending|half day|on leave/i.test(s) ? "warning" : /absent|rejected|inactive/i.test(s) ? "danger" : "neutral"}">${esc(s)}</span>`;
const person = (e, sub = "") =>
  `<span class="person"><span class="avatar">${esc(initials(full(e)))}</span><span><strong>${esc(full(e) || "Unknown employee")}</strong><small>${esc(sub || e?.code || "")}</small></span></span>`;
const nav = [
  ["dashboard", "Dashboard", "▦", "dashboard.html"],
  ["employees", "Employees", "♙", "employees.html"],
  ["departments", "Departments", "▤", "departments.html"],
  ["attendance", "Attendance", "◷", "attendance.html"],
  ["leaves", "Leave requests", "▱", "leaves.html"],
  ["salary", "Salary", "₹", "salary.html"],
  ["users", "Users", "♧", "users.html"],
  ["reports", "Reports", "▥", "reports.html"],
];
const page = document.body.dataset.page || "dashboard",
  titles = {
    dashboard: "Dashboard",
    employees: "Employees",
    "employee-details": "Employee details",
    "employee-form": "Employee form",
    departments: "Departments",
    attendance: "Attendance",
    leaves: "Leave requests",
    salary: "Salary management",
    users: "User management",
    reports: "Reports",
  };
function shell(content) {
  $("#app").innerHTML =
    `<div class="shell"><aside class="sidebar" id="sidebar"><div class="brand"><img src="../assets/images/LogoMaher.jpg" alt="Maher organization logo"><span><strong>OEMS</strong><small>PEOPLE & CARE</small></span></div><div class="nav-label">Workspace</div>${nav.map(([id, label, icon, url]) => `<a class="nav-link ${page === id ? "active" : ""}" href="${url}"><span class="nav-icon" aria-hidden="true">${icon}</span>${label}</a>`).join("")}<div class="side-bottom"><a class="nav-link" href="index.html" data-logout><span class="nav-icon">↪</span>Log out</a></div></aside><section class="workspace"><header class="topbar"><button class="mobile-menu" aria-label="Open navigation" data-menu>☰</button><h1>${esc(titles[page] || "OEMS")}</h1><div class="global-search"><span class="search-icon">⌕</span><input class="field" aria-label="Search this page" placeholder="Search anything…" data-global-search></div><div class="top-actions"><button class="icon-btn" aria-label="Notifications" data-notify>♧<i class="notify-dot"></i></button><div class="profile"><span class="avatar">AS</span><div><strong>Admin</strong><small>Administrator</small></div></div></div></header><main class="content">${content}</main></section></div><div id="modal-root"></div>`;
  bindGlobal();
}
function heading(kicker, title, desc, cta = "") {
  return `<div class="heading"><div><div class="eyebrow">${kicker}</div><h2>${title}</h2><p>${desc}</p></div>${cta}</div>`;
}
function tableCard(title, subtitle, headers, rows, link) {
  return `<section class="card"><div class="card-title"><div><h3>${title}</h3><p>${subtitle}</p></div>${link || ""}</div><div class="table-wrap"><table><thead><tr>${headers.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${rows || `<tr><td colspan="${headers.length}" class="empty">No records to display.</td></tr>`}</tbody></table></div></section>`;
}
function stat(label, value, icon, foot = "") {
  return `<div class="stat"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div>`;
}
function todayIso() {
  let d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function weeklyAttendance() {
  let today = new Date(),
    days = [];
  for (let offset = 6; offset >= 0; offset--) {
    let d = new Date(today);
    d.setDate(today.getDate() - offset);
    let iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
      records = data.attendance.filter(
        (a) => String(a.date).slice(0, 10) === iso,
      ),
      present = records.filter((a) => a.status === "PRESENT").length;
    days.push({
      label: d.toLocaleDateString("en", { weekday: "short" }).charAt(0),
      rate: records.length ? Math.round((present / records.length) * 100) : 0,
    });
  }
  return days;
}
function dash() {
  let present = data.attendance.filter(
      (a) =>
        String(a.date).slice(0, 10) === todayIso() && a.status === "PRESENT",
    ).length,
    pending = data.leaves.filter((l) => l.status === "Pending").length,
    pay = data.salaries.reduce((s, r) => s + net(r), 0);
  let er = data.employees
    .slice(0, 4)
    .map(
      (e) =>
        `<tr><td>${person(e, e.designation)}</td><td>${esc(dept(e.departmentId))}</td><td>${esc(e.joining)}</td><td>${badge(e.status)}</td><td><a class="text-link" href="employee-details.html?id=${e.id}">View</a></td></tr>`,
    )
    .join("");
  let ar = data.attendance
    .slice(0, 4)
    .map(
      (a) =>
        `<tr><td>${person(emp(a.employeeId))}</td><td>${esc(a.in)}</td><td>${esc(a.out)}</td><td>${badge(a.status)}</td></tr>`,
    )
    .join("");
  let lr = data.leaves
    .slice(0, 3)
    .map(
      (l) =>
        `<tr><td>${person(emp(l.employeeId))}</td><td>${esc(l.type)}</td><td>${esc(l.start)}</td><td>${badge(l.status)}</td></tr>`,
    )
    .join("");
  return `${heading("Sunday, September 27, 2026", 'Good morning, Admin <span aria-hidden="true">☀</span>', "Here’s what’s happening across your team today.", '<a class="btn" href="employee-form.html">＋ Add employee</a>')}<div class="stats">${stat("Total employees", data.employees.length, "♙", "Across all departments")}${stat("Active employees", data.employees.filter((e) => e.status === "Active").length, "✓", '<span class="positive">●</span> Current workforce')}${stat("Departments", data.departments.length, "▤", "Care teams and operations")}${stat("Today's attendance", `${present}/${data.employees.length}`, "◷", "Marked present today")}${stat("Pending leaves", pending, "▱", "Awaiting review")}${stat("Salary overview", money(pay), "₹", "Latest available payroll")}</div><div class="grid-2">${tableCard("Recent employees", "The latest additions to your team", ["Employee", "Department", "Joined", "Status", ""], er, '<a class="text-link" href="employees.html">View all →</a>')}<section class="card"><div class="card-title"><div><h3>Team attendance</h3><p>Today · September 27</p></div><a class="text-link" href="attendance.html">Details →</a></div><div class="bars">${weeklyAttendance()
    .map(
      (day, i) =>
        `<div class="bar-group"><span class="bar" style="height:${day.rate}%"></span><span class="bar-label">${day.label}</span></div>`,
    )
    .join(
      "",
    )}</div><div class="legend" style="margin-top:15px"><span><i></i>Attendance rate this week</span><b>${Math.round(weeklyAttendance().reduce((sum, day) => sum + day.rate, 0) / 7)}%</b></div></section></div><div class="grid-2">${tableCard("Recent attendance", "A quick look at today’s check-ins", ["Employee", "Check in", "Check out", "Status"], ar, '<a class="text-link" href="attendance.html">View all →</a>')}${tableCard("Leave requests", "Recent submissions for your review", ["Employee", "Type", "Start", "Status"], lr, '<a class="text-link" href="leaves.html">Review →</a>')}</div>`;
}
function employeesPage() {
  let q = new URLSearchParams(location.search).get("q") || "";
  let rows = data.employees
    .filter((e) =>
      `${full(e)} ${e.code} ${dept(e.departmentId)}`
        .toLowerCase()
        .includes(q.toLowerCase()),
    )
    .map(
      (e) =>
        `<tr><td>${esc(e.code)}</td><td>${person(e, e.email)}</td><td>${esc(dept(e.departmentId))}</td><td>${esc(e.designation)}</td><td>${esc(e.phone)}</td><td>${esc(e.joining)}</td><td>${badge(e.status)}</td><td class="actions"><a class="btn ghost small" href="employee-details.html?id=${e.id}">View</a><a class="btn ghost small" href="employee-form.html?id=${e.id}">Edit</a><button class="btn ghost small" data-delete-employee="${e.id}" aria-label="Delete ${esc(full(e))}">Delete</button></td></tr>`,
    )
    .join("");
  return `${heading("People operations", "Employees", "Manage employee records and employment details.", '<a class="btn" href="employee-form.html">＋ Add employee</a>')}<section class="card"><div class="toolbar"><input class="field" placeholder="Search name or code" aria-label="Search employees" data-filter="employees" value="${esc(q)}"><select class="field" data-filter-department><option value="">All departments</option>${data.departments.map((d) => `<option>${esc(d.name)}</option>`).join("")}</select><select class="field" data-filter-status><option value="">All statuses</option><option>Active</option><option>On leave</option><option>Inactive</option></select></div><div class="table-wrap"><table><thead><tr>${["Code", "Employee", "Department", "Designation", "Phone", "Joined", "Status", "Actions"].map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody data-employee-rows>${rows || '<tr><td colspan="8" class="empty">No matching employees found.</td></tr>'}</tbody></table></div></section>`;
}
function employeeForm() {
  let id = Number(new URLSearchParams(location.search).get("id")),
    e = emp(id) || {};
  let field = (
    name,
    label,
    type = "text",
    value = "",
    required = false,
    extra = "",
  ) =>
    `<div><label for="${name}">${label}${required ? " *" : ""}</label><input class="field" id="${name}" name="${name}" type="${type}" value="${esc(value)}" ${required ? "required" : ""} ${extra}></div>`;
  return `${heading(e.id ? "Employee record" : "People operations", e.id ? "Edit employee" : "Add an employee", "Complete the employee profile. Required fields are marked with *.", '<a class="btn secondary" href="employees.html">← Back to employees</a>')}<form class="card" data-employee-form data-id="${e.id || ""}"><div class="form-grid"><div class="form-section">Personal information</div>${field("code", "Employee code", "text", e.code || `OEMS-${String(data.employees.length + 1).padStart(3, "0")}`, true)}<div><label for="gender">Gender *</label><select class="field" id="gender" name="gender" required><option value="">Select</option>${["Female", "Male", "Non-binary", "Prefer not to say"].map((v) => `<option ${e.gender === v ? "selected" : ""}>${v}</option>`).join("")}</select></div>${field("first", "First name", "text", e.first, true)}${field("middle", "Middle name", "text", e.middle)}${field("last", "Last name", "text", e.last, true)}${field("dob", "Date of birth", "date", e.dob)}${field("phone", "Phone", "tel", e.phone, true, 'pattern="[+0-9 ()-]{7,18}"')}${field("email", "Email", "email", e.email, true)}<div class="full"><label for="address">Address</label><textarea class="field" id="address" name="address">${esc(e.address || "")}</textarea></div>${field("city", "City", "text", e.city)}${field("state", "State", "text", e.state)}${field("postal", "Postal code", "text", e.postal)}<div class="form-section">Emergency contact</div>${field("emergencyName", "Contact name", "text", e.emergencyName)}${field("emergencyPhone", "Contact phone", "tel", e.emergencyPhone)}<div class="form-section">Employment information</div>${field("designation", "Designation", "text", e.designation, true)}<div><label for="departmentId">Department *</label><select class="field" name="departmentId" id="departmentId" required><option value="">Select a department</option>${data.departments.map((d) => `<option value="${d.id}" ${e.departmentId === d.id ? "selected" : ""}>${esc(d.name)}</option>`).join("")}</select></div>${field("joining", "Joining date", "date", e.joining, true)}<div><label for="status">Employment status</label><select class="field" name="status" id="status"><option ${e.status === "Active" ? "selected" : ""}>Active</option><option ${e.status === "On leave" ? "selected" : ""}>On leave</option><option ${e.status === "Inactive" ? "selected" : ""}>Inactive</option></select></div>${field("salary", "Basic salary (₹)", "number", e.salary || "", true, 'min="0" step="500"')}<div class="full notice">Profile photos are not attached to this record in the Phase 1 mockup. No image has been provided for employee profiles.</div><div class="full actions"><button class="btn" type="submit">${e.id ? "Save changes" : "Create employee"}</button><a class="btn secondary" href="employees.html">Cancel</a></div></div><p class="inline-error" data-error></p></form>`;
}
function detailsPage() {
  let id = Number(new URLSearchParams(location.search).get("id")) || 1,
    e = emp(id);
  if (!e)
    return `${heading("People operations", "Employee not found", "This demo record could not be found.", '<a class="btn secondary" href="employees.html">← Employees</a>')}`;
  let rows = data.attendance
    .filter((a) => a.employeeId === id)
    .map(
      (a) =>
        `<tr><td>${esc(a.date)}</td><td>${badge(a.status)}</td><td>${esc(a.in)}</td><td>${esc(a.out)}</td></tr>`,
    )
    .join("");
  return `${heading(e.code, esc(full(e)), `${esc(e.designation)} · ${esc(dept(e.departmentId))}`, `<a class="btn secondary" href="employees.html">← Employees</a> <a class="btn" href="employee-form.html?id=${id}">Edit profile</a>`)}<section class="card"><div class="detail-grid">${[
    ["Employee code", e.code],
    ["Status", badge(e.status)],
    ["Department", dept(e.departmentId)],
    ["Designation", e.designation],
    ["Joined", e.joining],
    ["Basic salary", money(e.salary)],
  ]
    .map(
      ([a, b]) =>
        `<div class="detail-item"><small>${a}</small><strong>${b.includes?.("<span") ? b : esc(b)}</strong></div>`,
    )
    .join(
      "",
    )}</div></section><div class="grid-2"><section class="card"><div class="card-title"><h3>Personal information</h3></div><div class="detail-grid">${[
    ["Full name", full(e)],
    ["Gender", e.gender],
    ["Date of birth", e.dob],
  ]
    .map(
      ([a, b]) =>
        `<div class="detail-item"><small>${a}</small><strong>${esc(b || "—")}</strong></div>`,
    )
    .join(
      "",
    )}</div><hr style="border:0;border-top:1px solid var(--border);margin:20px 0"><div class="card-title"><h3>Contact information</h3></div><div class="detail-grid">${[
    ["Phone", e.phone],
    ["Email", e.email],
    [
      "Address",
      [e.address, e.city, e.state, e.postal].filter(Boolean).join(", "),
    ],
    ["Emergency contact", e.emergencyName],
    ["Emergency phone", e.emergencyPhone],
  ]
    .map(
      ([a, b]) =>
        `<div class="detail-item"><small>${a}</small><strong>${esc(b || "—")}</strong></div>`,
    )
    .join(
      "",
    )}</div></section><section class="card"><div class="card-title"><h3>Related records</h3></div><div class="pill-row"><a class="pill" href="attendance.html">Attendance records · ${data.attendance.filter((a) => a.employeeId === id).length}</a><a class="pill" href="leaves.html">Leave requests · ${data.leaves.filter((l) => l.employeeId === id).length}</a><a class="pill" href="salary.html">Salary records · ${data.salaries.filter((s) => s.employeeId === id).length}</a></div></section></div>${tableCard("Attendance history", "Recent attendance records", ["Date", "Status", "Check in", "Check out"], rows)}`;
}
function departmentsPage() {
  let rows = data.departments
    .map(
      (d) =>
        `<tr><td><strong>${esc(d.name)}</strong></td><td>${esc(d.description)}</td><td>${badge(d.status)}</td><td>${data.employees.filter((e) => e.departmentId === d.id).length} employees</td><td class="actions"><button class="btn ghost small" data-dept-edit="${d.id}">Edit</button><button class="btn ghost small" data-dept-toggle="${d.id}">${d.status === "Active" ? "Deactivate" : "Activate"}</button><button class="btn ghost small" data-dept-delete="${d.id}">Delete</button></td></tr>`,
    )
    .join("");
  return `${heading("Organization", "Departments", "Department assignment keeps employee ownership and team reporting clear.", '<button class="btn" data-add-department>＋ Add department</button>')}${tableCard("All departments", "Manage teams and department status", ["Department name", "Description", "Status", "Employee count", "Actions"], rows)}`;
}
function attendancePage() {
  let rows = data.attendance
    .map(
      (a) =>
        `<tr><td>${person(emp(a.employeeId))}</td><td>${esc(a.date)}</td><td>${badge(a.status)}</td><td>${esc(a.in)}</td><td>${esc(a.out)}</td><td>${esc(a.markedByName || full(emp(a.markedBy)) || "Administrator")}</td><td>${esc(a.remarks)}</td></tr>`,
    )
    .join("");
  return `${heading("Time and presence", "Attendance", "Review daily attendance records and recorded hours.", '<button class="btn" data-mark-attendance>＋ Mark attendance</button>')}<section class="card"><div class="toolbar"><select class="field" data-att-employee><option value="">All employees</option>${data.employees.map((e) => `<option value="${e.id}">${esc(full(e))}</option>`).join("")}</select><input class="field" type="date" aria-label="Attendance date" data-att-date value="${todayIso()}"><select class="field" data-att-status><option value="">All statuses</option>${["PRESENT", "ABSENT", "HALF DAY", "LEAVE"].map((s) => `<option>${s}</option>`).join("")}</select></div><div class="table-wrap"><table><thead><tr>${["Employee", "Date", "Status", "Check in", "Check out", "Marked by", "Remarks"].map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody data-att-rows>${rows}</tbody></table></div></section>`;
}
function leavesPage() {
  let rows = data.leaves
    .map(
      (l) =>
        `<tr><td>${person(emp(l.employeeId))}</td><td>${esc(l.type)}</td><td>${esc(l.start)}</td><td>${esc(l.end)}</td><td>${l.days}</td><td>${esc(l.reason)}</td><td>${badge(l.status)}</td><td>${esc(l.applied)}</td><td>${esc(l.reviewer)}</td><td class="actions"><button class="btn ghost small" data-leave-view="${l.id}">View</button>${l.status === "Pending" ? `<button class="btn small" data-leave-review="${l.id}">Review</button>` : ""}</td></tr>`,
    )
    .join("");
  return `${heading("People operations", "Leave requests", "Review time off requests and record a decision.")}${tableCard("Requests", "Review status and employee details", ["Employee", "Leave type", "Start", "End", "Days", "Reason", "Status", "Applied", "Reviewer", "Actions"], rows)}`;
}
const net = (s) =>
  s.net != null
    ? Number(s.net)
    : (emp(s.employeeId)?.salary || 0) +
      Number(s.allowances) +
      Number(s.overtime) +
      Number(s.bonus) -
      Number(s.deductions);
function salaryPage() {
  let rows = data.salaries
    .map(
      (s) =>
        `<tr><td>${person(emp(s.employeeId))}</td><td>${esc(s.month)}</td><td>${money(s.basic ?? emp(s.employeeId)?.salary)}</td><td>${money(s.allowances)}</td><td>${money(s.overtime)}</td><td>${money(s.bonus)}</td><td>${money(s.deductions)}</td><td><strong>${money(net(s))}</strong></td><td>${badge(s.status)}</td><td>${esc(s.date)}</td><td>${esc(s.method)}</td><td><button class="btn ghost small" data-salary-view="${s.id}">Breakdown</button></td></tr>`,
    )
    .join("");
  return `${heading("Compensation", "Salary management", "Review payroll components and payment status.", '<button class="btn" data-add-salary>＋ Add salary record</button>')}<div class="notice" style="margin-bottom:16px">Net salary is read from MySQL generated column net_salary.</div>${tableCard("Salary records", "Payroll records from MySQL", ["Employee", "Month", "Basic", "Allowances", "Overtime", "Bonus", "Deductions", "Net salary", "Payment status", "Payment date", "Method", ""], rows)}`;
}
function usersPage() {
  let rows = data.users
    .map(
      (u) =>
        `<tr><td><strong>${esc(u.username)}</strong></td><td>${person(emp(u.employeeId))}</td><td>${badge(u.role)}</td><td>${badge(u.status)}</td><td>${esc(u.lastLogin)}</td><td><button class="btn ghost small" data-user-toggle="${u.id}">${u.status === "Active" ? "Deactivate" : "Activate"}</button></td></tr>`,
    )
    .join("");
  return `${heading("Access control", "User management", "Manage demonstration account roles and access status.", '<button class="btn" data-add-user>＋ Add user</button>')}<div class="notice" style="margin-bottom:16px">Accounts and roles are stored in MySQL; passwords are hashed by Flask.</div>${tableCard("System users", "Account linked to employee profile", ["Username", "Employee", "Role", "Status", "Last login", "Actions"], rows)}`;
}
function reportsPage() {
  let deptRows = data.departments
    .map((d) => {
      let n = data.employees.filter((e) => e.departmentId === d.id).length;
      return `<tr><td>${esc(d.name)}</td><td>${n}</td><td><div class="progress"><span style="width:${Math.round((n / Math.max(1, data.employees.length)) * 100)}%"></span></div></td></tr>`;
    })
    .join("");
  return `${heading("Insights", "Reports", "A snapshot of staffing, attendance and leave using database records.", '<button class="btn secondary" data-print>⇩ Export / print</button>')}<div class="stats">${stat("Employees", data.employees.length, "♙", "Active: " + data.employees.filter((e) => e.status === "Active").length)}${stat("Departments", data.departments.length, "▤", "Organization structure")}${stat("Attendance today", `${data.attendance.filter((a) => a.status === "PRESENT").length}/${data.employees.length}`, "◷", "Based on September 27")}${stat("Leaves pending", data.leaves.filter((l) => l.status === "Pending").length, "▱", "Require administrator review")}</div><div class="grid-2">${tableCard("Employees by department", "Staff assignment overview", ["Department", "Employees", "Share"], deptRows)}<section class="card"><div class="card-title"><div><h3>Attendance summary</h3><p>September 27, 2026</p></div></div><div class="bars">${[
    [
      "Present",
      data.attendance.filter((a) => a.status === "PRESENT").length,
      "#2d7759",
    ],
    [
      "Absent",
      data.attendance.filter((a) => a.status === "ABSENT").length,
      "#bd4d4d",
    ],
    [
      "Half day",
      data.attendance.filter((a) => a.status === "HALF DAY").length,
      "#d09a3b",
    ],
    [
      "Leave",
      data.attendance.filter((a) => a.status === "LEAVE").length,
      "#7791a0",
    ],
  ]
    .map(
      ([name, n, color]) =>
        `<div class="bar-group"><span class="bar" title="${n}" style="height:${Math.max(10, (n / Math.max(data.employees.length, 1)) * 100)}%;background:${color}"></span><span class="bar-label">${name}</span></div>`,
    )
    .join(
      "",
    )}</div><div class="pill-row" style="margin-top:17px">${["PRESENT", "ABSENT", "HALF DAY", "LEAVE"].map((s) => `<span class="pill">${s}: ${data.attendance.filter((a) => a.status === s).length}</span>`).join("")}</div></section></div><div class="grid-2">${tableCard("Leave summary", "Requests by review status", ["Status", "Count"], ["Pending", "Approved", "Rejected"].map((s) => `<tr><td>${badge(s)}</td><td>${data.leaves.filter((l) => l.status === s).length}</td></tr>`).join(""))}${tableCard("Salary summary", "Latest mock payroll snapshot", ["Measure", "Value"], `<tr><td>Payroll records</td><td>${data.salaries.length}</td></tr><tr><td>Paid records</td><td>${data.salaries.filter((s) => s.status === "Paid").length}</td></tr><tr><td>Displayed net payroll</td><td><strong>${money(data.salaries.reduce((sum, s) => sum + net(s), 0))}</strong></td></tr>`)}</div>`;
}
function loginPage() {
  document.body.classList.add("login-body");
  $("#app").innerHTML =
    `<main class="login"><section class="login-visual" aria-label="Community photograph"><div><div class="eyebrow" style="color:#d0ebd9">CARE · DIGNITY · OPPORTUNITY</div><h1>Every person deserves a place to grow.</h1><p>One calm workspace to support the people who make a difference every day.</p></div></section><section class="login-pane"><form class="login-card" data-login><img src="../assets/images/LogoMaher.jpg" alt="Maher — Rising to New Life logo"><div class="eyebrow">Orphanage Employee Management System</div><h2>Welcome back</h2><p class="sub">Sign in to continue to your workspace.</p><label for="username">Username</label><input class="field" id="username" name="username" autocomplete="username" placeholder="Enter your username" required><label for="password" style="margin-top:16px">Password</label><div class="password-control"><input class="field" id="password" name="password" type="password" autocomplete="current-password" placeholder="Enter your password" required><button type="button" class="btn ghost small password-toggle" data-password-toggle>Show</button></div><div style="display:flex;justify-content:space-between;align-items:center;margin:15px 0"><label style="display:flex;align-items:center;gap:8px;margin:0;font-weight:500"><input type="checkbox" name="remember"> Remember me</label><a href="#help" class="text-link" data-help>Need help?</a></div><p class="inline-error" data-login-error></p><button class="btn" type="submit">Sign in <span aria-hidden="true">→</span></button><div class="demo-note">Sign in with an active OEMS account. Contact the administrator if you need access.</div></form></section></main>`;
  bindGlobal();
}
function render() {
  if (page === "login") {
    loginPage();
    return;
  }
  let views = {
    dashboard: dash,
    employees: employeesPage,
    "employee-details": detailsPage,
    "employee-form": employeeForm,
    departments: departmentsPage,
    attendance: attendancePage,
    leaves: leavesPage,
    salary: salaryPage,
    users: usersPage,
    reports: reportsPage,
  };
  shell((views[page] || dash)());
  bindPage();
}
function toast(message) {
  let n = document.createElement("div");
  n.className = "toast";
  n.setAttribute("role", "status");
  n.textContent = message;
  document.body.append(n);
  setTimeout(() => n.remove(), 2800);
}
function modal(title, body, buttons) {
  $("#modal-root").innerHTML =
    `<div class="modal-backdrop" data-backdrop><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><h3 id="modal-title">${title}</h3>${body}<div class="modal-actions">${buttons}</div></section></div>`;
  $("#modal-root [data-backdrop]").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) $("#modal-root").innerHTML = "";
  });
  $("#modal-root [data-cancel]")?.addEventListener(
    "click",
    () => ($("#modal-root").innerHTML = ""),
  );
  $("#modal-root .modal")?.focus();
}
function bindGlobal() {
  document
    .querySelector("[data-menu]")
    ?.addEventListener("click", () => $("#sidebar").classList.toggle("open"));
  document.querySelector("[data-logout]")?.addEventListener("click", () => {});
  document
    .querySelector("[data-notify]")
    ?.addEventListener("click", () =>
      toast(
        `${data.leaves.filter((l) => l.status === "Pending").length} leave requests await review`,
      ),
    );
  document
    .querySelector("[data-global-search]")
    ?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.value.trim())
        location.href = `employees.html?q=${encodeURIComponent(e.target.value.trim())}`;
    });
  document
    .querySelector("[data-login]")
    ?.addEventListener("submit", async (e) => {
      e.preventDefault();
      let form = e.currentTarget,
        fields = new FormData(form),
        username = String(fields.get("username") || "").trim(),
        password = String(fields.get("password") || ""),
        error = $("[data-login-error]"),
        button = form.querySelector("button[type=submit]");
      if (!username || !password) {
        error.textContent = "Enter both your username and password.";
        return;
      }
      button.disabled = true;
      try {
        if (!csrfToken) csrfToken = (await api("/api/csrf")).csrf_token;
        await api("/api/login", {
          method: "POST",
          body: JSON.stringify({
            username,
            password,
            remember: fields.get("remember") === "on",
          }),
        });
        location.href = "dashboard.html";
      } catch (ex) {
        error.textContent = ex.message;
      } finally {
        button.disabled = false;
      }
    });
  document
    .querySelector("[data-password-toggle]")
    ?.addEventListener("click", (e) => {
      let p = $("#password"),
        show = p.type === "password";
      p.type = show ? "text" : "password";
      e.currentTarget.textContent = show ? "Hide" : "Show";
    });
  document.querySelector("[data-help]")?.addEventListener("click", (e) => {
    e.preventDefault();
    toast("Ask your system administrator for account assistance.");
  });
}
function bindPage() {
  document
    .querySelector("[data-employee-form]")
    ?.addEventListener("submit", (e) => {
      e.preventDefault();
      let form = e.currentTarget;
      if (!form.reportValidity()) return;
      let x = Object.fromEntries(new FormData(form));
      x.departmentId = Number(x.departmentId);
      x.salary = Number(x.salary);
      let id = Number(form.dataset.id);
      if (
        data.employees.some(
          (a) => a.code.toLowerCase() === x.code.toLowerCase() && a.id !== id,
        )
      ) {
        $("[data-error]").textContent = "That employee code is already in use.";
        return;
      }
      if (id) {
        Object.assign(emp(id), x);
      } else {
        data.employees.push({
          id: Math.max(0, ...data.employees.map((a) => a.id)) + 1,
          ...x,
        });
      }
      save();
      toast(id ? "Employee record updated" : "Employee added to demo records");
      setTimeout(() => (location.href = "employees.html"), 500);
    });
  document
    .querySelector('[data-filter="employees"]')
    ?.addEventListener("input", (e) => {
      let q = e.target.value.toLowerCase(),
        d = $("[data-filter-department]")?.value,
        s = $("[data-filter-status]")?.value;
      let rows = data.employees
        .filter(
          (x) =>
            `${full(x)} ${x.code}`.toLowerCase().includes(q) &&
            (!d || dept(x.departmentId) === d) &&
            (!s || x.status === s),
        )
        .map(
          (x) =>
            `<tr><td>${esc(x.code)}</td><td>${person(x, x.email)}</td><td>${esc(dept(x.departmentId))}</td><td>${esc(x.designation)}</td><td>${esc(x.phone)}</td><td>${esc(x.joining)}</td><td>${badge(x.status)}</td><td class="actions"><a class="btn ghost small" href="employee-details.html?id=${x.id}">View</a><a class="btn ghost small" href="employee-form.html?id=${x.id}">Edit</a><button class="btn ghost small" data-delete-employee="${x.id}">Delete</button></td></tr>`,
        )
        .join("");
      $("[data-employee-rows]").innerHTML =
        rows ||
        '<tr><td colspan="8" class="empty">No matching employees found.</td></tr>';
      bindDeleteEmployee();
    });
  document
    .querySelector("[data-filter-department]")
    ?.addEventListener("change", () =>
      document
        .querySelector('[data-filter="employees"]')
        .dispatchEvent(new Event("input")),
    );
  document
    .querySelector("[data-filter-status]")
    ?.addEventListener("change", () =>
      document
        .querySelector('[data-filter="employees"]')
        .dispatchEvent(new Event("input")),
    );
  bindDeleteEmployee();
  document.querySelectorAll("[data-dept-toggle]").forEach((b) =>
    b.addEventListener("click", () => {
      let d = data.departments.find(
        (x) => x.id === Number(b.dataset.deptToggle),
      );
      d.status = d.status === "Active" ? "Inactive" : "Active";
      save();
      render();
    }),
  );
  document.querySelectorAll("[data-dept-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      let d = data.departments.find((x) => x.id === Number(b.dataset.deptEdit));
      modal(
        "Edit department",
        `<label for="edit-dept-name">Department name</label><input class="field" id="edit-dept-name" maxlength="50" value="${esc(d.name)}"><label for="edit-dept-desc" style="margin-top:12px">Description</label><input class="field" id="edit-dept-desc" maxlength="120" value="${esc(d.description)}">`,
        `<button class="btn secondary" data-cancel>Cancel</button><button class="btn" data-save-dept>Save changes</button>`,
      );
      $("#modal-root [data-save-dept]").onclick = () => {
        let name = $("#edit-dept-name").value.trim();
        if (!name) {
          $("#edit-dept-name").focus();
          return;
        }
        if (
          data.departments.some(
            (x) => x.id !== d.id && x.name.toLowerCase() === name.toLowerCase(),
          )
        ) {
          toast("A department with that name already exists.");
          return;
        }
        d.name = name;
        d.description = $("#edit-dept-desc").value.trim();
        save();
        render();
        toast("Department updated");
      };
    }),
  );
  document.querySelectorAll("[data-dept-delete]").forEach((b) =>
    b.addEventListener("click", () => {
      let id = Number(b.dataset.deptDelete),
        d = data.departments.find((x) => x.id === id);
      if (data.employees.some((x) => x.departmentId === id)) {
        toast("Reassign employees before deleting this department.");
        return;
      }
      modal(
        "Delete department",
        `<p>Delete <strong>${esc(d.name)}</strong>? This cannot be undone in the demo.</p>`,
        `<button class="btn secondary" data-cancel>Cancel</button><button class="btn danger" data-confirm-delete>Delete</button>`,
      );
      $("#modal-root [data-confirm-delete]").onclick = () => {
        data.departments = data.departments.filter((x) => x.id !== id);
        save();
        render();
        toast("Department deleted");
      };
    }),
  );
  document
    .querySelector("[data-add-department]")
    ?.addEventListener("click", () => {
      modal(
        "Add department",
        '<label for="new-dept">Department name</label><input class="field" id="new-dept" required maxlength="50"><label for="new-dept-desc" style="margin-top:12px">Description</label><input class="field" id="new-dept-desc" maxlength="120">',
        '<button class="btn secondary" data-cancel>Cancel</button><button class="btn" data-confirm-dept>Add department</button>',
      );
      $("#modal-root [data-confirm-dept]").onclick = () => {
        let name = $("#new-dept").value.trim();
        if (!name) {
          $("#new-dept").focus();
          return;
        }
        if (
          data.departments.some(
            (d) => d.name.toLowerCase() === name.toLowerCase(),
          )
        ) {
          toast("A department with that name already exists.");
          return;
        }
        data.departments.push({
          id: Math.max(0, ...data.departments.map((d) => d.id)) + 1,
          name,
          description: $("#new-dept-desc").value.trim(),
          status: "Active",
        });
        save();
        render();
        toast("Department added");
      };
    });
  document
    .querySelectorAll("[data-leave-review]")
    .forEach((b) =>
      b.addEventListener("click", () =>
        reviewLeave(Number(b.dataset.leaveReview)),
      ),
    );
  document.querySelectorAll("[data-leave-view]").forEach((b) =>
    b.addEventListener("click", () => {
      let l = data.leaves.find((x) => x.id === Number(b.dataset.leaveView));
      modal(
        `${esc(l.type)} · ${esc(full(emp(l.employeeId)))}`,
        `<p><strong>Dates:</strong> ${esc(l.start)} to ${esc(l.end)} (${l.days} days)</p><p><strong>Reason:</strong> ${esc(l.reason)}</p><p><strong>Status:</strong> ${badge(l.status)}</p>${l.remarks ? `<p><strong>Review note:</strong> ${esc(l.remarks)}</p>` : ""}`,
        `<button class="btn secondary" data-cancel>Close</button>${l.status === "Pending" ? `<button class="btn" data-do-review>Review request</button>` : ""}`,
      );
      $("#modal-root [data-do-review]")?.addEventListener("click", () =>
        reviewLeave(l.id),
      );
    }),
  );
  document.querySelector("[data-add-salary]")?.addEventListener("click", () => {
    modal(
      "Add salary record",
      `<div class="form-grid"><div><label>Employee</label><select class="field" id="salary-emp">${data.employees.map((e) => `<option value="${e.id}">${esc(full(e))}</option>`).join("")}</select></div><div><label>Salary month</label><input class="field" id="salary-month" type="month" value="2026-09"></div>${[
        ["allowances", "Allowances"],
        ["overtime", "Overtime"],
        ["bonus", "Bonus"],
        ["deductions", "Deductions"],
      ]
        .map(
          ([n, l]) =>
            `<div><label>${l} (₹)</label><input class="field" id="salary-${n}" type="number" min="0" value="0"></div>`,
        )
        .join("")}</div>`,
      `<button class="btn secondary" data-cancel>Cancel</button><button class="btn" data-save-salary>Save record</button>`,
    );
    $("#modal-root [data-save-salary]").onclick = () => {
      let employeeId = Number($("#salary-emp").value),
        month = $("#salary-month").value;
      if (!month) {
        toast("Choose a salary month.");
        return;
      }
      if (
        data.salaries.some(
          (s) => s.employeeId === employeeId && s.month === month,
        )
      ) {
        toast("A salary record already exists for that employee and month.");
        return;
      }
      data.salaries.push({
        id: Math.max(0, ...data.salaries.map((s) => s.id)) + 1,
        employeeId,
        month,
        allowances: Number($("#salary-allowances").value),
        overtime: Number($("#salary-overtime").value),
        bonus: Number($("#salary-bonus").value),
        deductions: Number($("#salary-deductions").value),
        status: "Pending",
        date: "—",
        method: "—",
        processedBy: 1,
      });
      save();
      render();
      toast("Salary record added");
    };
  });
  document.querySelectorAll("[data-salary-view]").forEach((b) =>
    b.addEventListener("click", () => {
      let s = data.salaries.find((x) => x.id === Number(b.dataset.salaryView));
      modal(
        `Salary breakdown · ${esc(s.month)}`,
        `<div class="detail-grid">${[
          ["Employee", full(emp(s.employeeId))],
          ["Basic salary", money(s.basic ?? emp(s.employeeId)?.salary)],
          ["Allowances", money(s.allowances)],
          ["Overtime", money(s.overtime)],
          ["Bonus", money(s.bonus)],
          ["Deductions", money(s.deductions)],
          ["Displayed net salary", money(net(s))],
        ]
          .map(
            ([l, v]) =>
              `<div class="detail-item"><small>${esc(l)}</small><strong>${esc(v)}</strong></div>`,
          )
          .join(
            "",
          )}</div><p class="help">Net salary comes from MySQL generated column net_salary.</p>`,
        `<button class="btn secondary" data-cancel>Close</button>`,
      );
    }),
  );
  document.querySelector("[data-add-user]")?.addEventListener("click", () => {
    modal(
      "Add user",
      `<div><label>Username</label><input class="field" id="new-username" autocomplete="off" required></div><div style="margin-top:12px"><label>Employee</label><select class="field" id="new-user-emp">${data.employees.map((e) => `<option value="${e.id}">${esc(full(e))}</option>`).join("")}</select></div><div style="margin-top:12px"><label>Role</label><select class="field" id="new-user-role"><option>EMPLOYEE</option><option>ADMIN</option></select></div><p class="help">The password is hashed by Flask and is never saved in plain text.</p>`,
      `<button class="btn secondary" data-cancel>Cancel</button><button class="btn" data-save-user>Add user</button>`,
    );
    $("#modal-root [data-save-user]").onclick = () => {
      let username = $("#new-username").value.trim();
      if (!username) {
        $("#new-username").focus();
        return;
      }
      if (
        data.users.some(
          (u) => u.username.toLowerCase() === username.toLowerCase(),
        )
      ) {
        toast("Username is already in use.");
        return;
      }
      data.users.push({
        id: Math.max(0, ...data.users.map((u) => u.id)) + 1,
        username,
        employeeId: Number($("#new-user-emp").value),
        role: $("#new-user-role").value,
        status: "Active",
        lastLogin: "Never",
      });
      save();
      render();
      toast("Demo user added");
    };
  });
  document.querySelectorAll("[data-user-toggle]").forEach((b) =>
    b.addEventListener("click", () => {
      let u = data.users.find((x) => x.id === Number(b.dataset.userToggle));
      u.status = u.status === "Active" ? "Inactive" : "Active";
      save();
      render();
    }),
  );
  document
    .querySelector("[data-print]")
    ?.addEventListener("click", () => window.print());
  document
    .querySelector("[data-mark-attendance]")
    ?.addEventListener("click", () =>
      toast("Attendance form is ready for Phase 2 integration."),
    );
}
function bindDeleteEmployee() {
  document.querySelectorAll("[data-delete-employee]").forEach(
    (b) =>
      (b.onclick = () => {
        let id = Number(b.dataset.deleteEmployee),
          e = emp(id);
        modal(
          "Delete employee",
          `<p>Delete the demo profile for <strong>${esc(full(e))}</strong>? Related related records will follow their database delete rules.</p>`,
          `<button class="btn secondary" data-cancel>Cancel</button><button class="btn danger" data-confirm-delete>Delete employee</button>`,
        );
        $("#modal-root [data-confirm-delete]").onclick = () => {
          data.employees = data.employees.filter((x) => x.id !== id);
          data.attendance = data.attendance.filter((x) => x.employeeId !== id);
          data.leaves = data.leaves.filter((x) => x.employeeId !== id);
          data.salaries = data.salaries.filter((x) => x.employeeId !== id);
          data.users = data.users.filter((x) => x.employeeId !== id);
          save();
          render();
          toast("Employee and related demo records deleted");
        };
      }),
  );
}
function reviewLeave(id) {
  let l = data.leaves.find((x) => x.id === id);
  modal(
    `Review leave · ${esc(full(emp(l.employeeId)))}`,
    `<p>${esc(l.type)} · ${esc(l.start)} to ${esc(l.end)} (${l.days} days)</p><label for="review-remarks">Review remarks</label><textarea class="field" id="review-remarks" placeholder="Add a brief note for the employee"></textarea>`,
    `<button class="btn secondary" data-cancel>Cancel</button><button class="btn danger" data-reject>Reject</button><button class="btn" data-approve>Approve</button>`,
  );
  const decide = (status) => {
    l.status = status;
    l.reviewer = "Admin";
    l.remarks =
      $("#review-remarks").value.trim() || `${status} by administrator.`;
    save();
    render();
    toast(`Leave request ${status.toLowerCase()}`);
  };
  $("#modal-root [data-approve]").onclick = () => decide("Approved");
  $("#modal-root [data-reject]").onclick = () => decide("Rejected");
}
// Attendance is stored in MySQL, where a unique employee/date key prevents duplicates.
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-add-user]")) {
    setTimeout(() => {
      let role = $("#new-user-role");
      if (!role || $("#new-user-password")) return;
      role.insertAdjacentHTML(
        "beforebegin",
        '<div style="margin-top:12px"><label for="new-user-password">Password</label><input class="field" id="new-user-password" type="password" autocomplete="new-password" minlength="8" required></div>',
      );
      role.insertAdjacentHTML(
        "afterend",
        '<div style="margin-top:12px"><label for="new-user-status">Account status</label><select class="field" id="new-user-status"><option>Active</option><option>Inactive</option></select></div>',
      );
      let note = $("#modal-root .help");
      if (note)
        note.textContent =
          "Password is hashed on the server and never saved in plain text.";
    }, 0);
  }
  if (!e.target.closest("[data-mark-attendance]")) return;
  modal(
    "Mark attendance",
    `<div><label for="mark-employee">Employee</label><select class="field" id="mark-employee">${data.employees.map((e) => `<option value="${e.id}">${esc(full(e))}</option>`).join("")}</select></div><div style="margin-top:12px"><label for="mark-date">Date</label><input class="field" id="mark-date" type="date" value="${todayIso()}"></div><div style="margin-top:12px"><label for="mark-status">Status</label><select class="field" id="mark-status">${["PRESENT", "ABSENT", "HALF DAY", "LEAVE"].map((s) => `<option>${s}</option>`).join("")}</select></div><div class="form-grid" style="margin-top:12px"><div><label for="mark-in">Check in</label><input class="field" id="mark-in" type="time"></div><div><label for="mark-out">Check out</label><input class="field" id="mark-out" type="time"></div></div><div style="margin-top:12px"><label for="mark-remarks">Remarks</label><input class="field" id="mark-remarks" maxlength="100"></div>`,
    `<button class="btn secondary" data-cancel>Cancel</button><button class="btn" data-save-attendance>Save attendance</button>`,
  );
  $("#modal-root [data-save-attendance]").onclick = () => {
    let employeeId = Number($("#mark-employee").value),
      date = $("#mark-date").value;
    if (!date) {
      toast("Choose an attendance date.");
      return;
    }
    if (
      data.attendance.some(
        (a) => a.employeeId === employeeId && a.date === date,
      )
    ) {
      toast("Attendance already exists for this employee and date.");
      return;
    }
    data.attendance.push({
      employeeId,
      date,
      status: $("#mark-status").value,
      in: $("#mark-in").value || "—",
      out: $("#mark-out").value || "—",
      markedBy: 1,
      remarks: $("#mark-remarks").value.trim() || "—",
    });
    save();
    render();
    toast("Attendance record added");
  };
});
const attFilter = () => {
  if (!$("[data-att-rows]")) return;
  let employee = Number($("[data-att-employee]").value) || 0,
    date = $("[data-att-date]").value,
    status = $("[data-att-status]").value;
  let list = data.attendance.filter(
    (a) =>
      (!employee || a.employeeId === employee) &&
      (!date || a.date === date) &&
      (!status || a.status === status),
  );
  $("[data-att-rows]").innerHTML =
    list
      .map(
        (a) =>
          `<tr><td>${person(emp(a.employeeId))}</td><td>${esc(a.date)}</td><td>${badge(a.status)}</td><td>${esc(a.in)}</td><td>${esc(a.out)}</td><td>${esc(a.markedByName || full(emp(a.markedBy)) || "Administrator")}</td><td>${esc(a.remarks)}</td></tr>`,
      )
      .join("") ||
    '<tr><td colspan="7" class="empty">No attendance records match these filters.</td></tr>';
};
document.addEventListener("change", (e) => {
  if (e.target.matches("[data-att-employee],[data-att-date],[data-att-status]"))
    attFilter();
});
document.addEventListener(
  "click",
  async (e) => {
    let logout = e.target.closest("[data-logout]");
    if (logout) {
      e.preventDefault();
      e.stopImmediatePropagation();
      try {
        await api("/api/logout", { method: "POST", body: "{}" });
      } catch {}
      location.href = "index.html";
      return;
    }
    let addUser = e.target.closest("[data-add-user]");
    if (addUser) {
      setTimeout(() => {
        let role = $("#new-user-role");
        if (role && !$("#new-user-password"))
          role.insertAdjacentHTML(
            "beforebegin",
            '<div style="margin-top:12px"><label for="new-user-password">Password</label><input class="field" id="new-user-password" type="password" autocomplete="new-password" minlength="8" required></div>',
          );
        role.insertAdjacentHTML(
          "afterend",
          '<div style="margin-top:12px"><label for="new-user-status">Account status</label><select class="field" id="new-user-status"><option>Active</option><option>Inactive</option></select></div>',
        );
        let note = $("#modal-root .help");
        if (note)
          note.textContent =
            "Password is hashed on the server and never stored as plain text.";
      }, 0);
      return;
    }
    let saveUser = e.target.closest("[data-save-user]");
    if (saveUser) {
      e.preventDefault();
      e.stopImmediatePropagation();
      let username = $("#new-username").value.trim(),
        password = $("#new-user-password")?.value || "";
      if (!username || password.length < 8) {
        toast("Enter a username and a password with at least 8 characters.");
        return;
      }
      if (
        data.users.some(
          (u) => u.username.toLowerCase() === username.toLowerCase(),
        )
      ) {
        toast("Username is already in use.");
        return;
      }
      data.users.push({
        id: Math.max(0, ...data.users.map((u) => u.id)) + 1,
        username,
        password,
        employeeId: Number($("#new-user-emp").value) || null,
        role: $("#new-user-role").value,
        status: document.querySelector("#new-user-status")?.value || "Active",
        lastLogin: null,
      });
      $("#modal-root").innerHTML = "";
      save();
      render();
      toast("User created");
      return;
    }
    let pay = e.target.closest("[data-salary-pay]");
    if (pay) {
      let s = data.salaries.find(
        (x) => Number(x.id) === Number(pay.dataset.salaryPay),
      );
      if (s) {
        s.status = "Paid";
        s.date = new Date().toISOString().slice(0, 10);
        s.method = "Bank transfer";
        save();
        render();
        toast("Payment status updated");
      }
      return;
    }
  },
  true,
);
const phaseTwoRender = render;
render = function () {
  phaseTwoRender();
  if (page === "salary") {
    document.querySelectorAll("[data-salary-view]").forEach((button) => {
      let record = data.salaries.find(
        (item) => Number(item.id) === Number(button.dataset.salaryView),
      );
      if (
        record?.status === "Pending" &&
        !button.parentElement.querySelector("[data-salary-pay]")
      )
        button.insertAdjacentHTML(
          "afterend",
          ` <button class="btn ghost small" data-salary-pay="${record.id}">Mark paid</button>`,
        );
    });
  }
};
bootData();
