// Jobs page: upload a CSV, then poll /api/jobs every 2 seconds and redraw.
const jobsBody = document.getElementById("jobs");
const empty = document.getElementById("empty");
const form = document.getElementById("upload-form");
const message = document.getElementById("form-message");
const badges = document.getElementById("badges");
const expanded = new Set();

const LABEL = {
  QUEUED: "Queued",
  PROCESSING: "Processing",
  RETRYING: "Retrying",
  COMPLETED: "Completed",
  FAILED: "Failed",
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

const pill = (status) => el("span", { class: `pill ${status.toLowerCase()}` }, LABEL[status] ?? status);
const time = (iso) => new Date(iso).toLocaleTimeString();

function timeline(job) {
  const steps = job.history.map((step, index) =>
    el(
      "li",
      { class: `step ${step.status.toLowerCase()}`, title: step.note ?? "" },
      el("strong", {}, LABEL[step.status] ?? step.status, step.attempt && step.status !== "QUEUED" ? ` #${step.attempt}` : ""),
      el("span", {}, time(step.at)),
      step.worker ? el("span", { class: "muted" }, step.worker) : null,
      index < job.history.length - 1 ? el("span", { class: "arrow", "aria-hidden": "true" }, "→") : null,
    ),
  );
  return el("ol", { class: "timeline" }, ...steps);
}

function hourlyChart(summary) {
  const max = Math.max(...summary.hourly.map((entry) => entry.kwh));
  const bars = summary.hourly.map((entry) =>
    el(
      "div",
      { class: `bar ${entry.hour === summary.peakHour ? "peak" : ""}`, title: `${entry.hour}: ${entry.kwh} kWh` },
      el("span", { class: "fill", style: `height:${Math.max(2, (entry.kwh / max) * 100)}%` }),
      el("span", { class: "label" }, entry.hour.slice(11, 13)),
    ),
  );
  return el("div", { class: "chart", role: "img", "aria-label": "Hourly kWh totals" }, ...bars);
}

function details(job) {
  const parts = [el("h3", {}, "Timeline"), timeline(job)];
  if (job.error) parts.push(el("p", { class: `note ${job.status === "FAILED" ? "bad" : ""}` }, job.error));
  if (job.summary) {
    const s = job.summary;
    parts.push(
      el("h3", {}, "Hourly totals (kWh)"),
      hourlyChart(s),
      el(
        "p",
        { class: "stats" },
        `${s.rowCount} readings · ${s.hourCount} hours · total ${s.totalKwh} kWh · peak ${s.peakHour} with ${s.peakKwh} kWh`,
        s.skippedRows ? ` · ${s.skippedRows} invalid rows skipped` : "",
      ),
    );
  }
  parts.push(el("p", { class: "muted small" }, `Job id ${job.id}`));
  return el("tr", { class: "details" }, el("td", { colspan: "7" }, ...parts));
}

function row(job) {
  const open = expanded.has(job.id);
  const toggle = () => {
    open ? expanded.delete(job.id) : expanded.add(job.id);
    render(lastJobs);
  };
  const result =
    job.status === "COMPLETED"
      ? el(
          "span",
          { class: "links" },
          el("a", { href: `/api/jobs/${job.id}/result`, target: "_blank", rel: "noopener" }, "JSON"),
          el("a", { href: `/api/jobs/${job.id}/result?format=csv`, target: "_blank", rel: "noopener" }, "CSV"),
        )
      : el("span", { class: "muted" }, "—");

  return el(
    "tr",
    { class: `job ${open ? "open" : ""}` },
    el("td", {}, el("button", { class: "link", onclick: toggle, "aria-expanded": String(open) }, open ? "▾ " : "▸ ", job.id.slice(0, 8))),
    el("td", {}, job.fileName, job.simulateFailure ? el("span", { class: "tag" }, "failure demo") : null),
    el("td", {}, pill(job.status)),
    el("td", { class: "num" }, String(job.attempts)),
    el("td", { class: "muted" }, job.workerName ?? "—"),
    el("td", {}, job.summary ? `${job.summary.peakHour} (${job.summary.peakKwh} kWh)` : "—"),
    el("td", {}, result),
  );
}

let lastJobs = [];
function render(jobs) {
  lastJobs = jobs;
  const rows = [];
  for (const job of jobs) {
    rows.push(row(job));
    if (expanded.has(job.id)) rows.push(details(job));
  }
  jobsBody.replaceChildren(...rows);
  empty.hidden = jobs.length > 0;
}

async function refresh() {
  try {
    const response = await fetch("/api/jobs");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    render(await response.json());
    document.getElementById("refresh-note").textContent = `updated ${new Date().toLocaleTimeString()}`;
  } catch {
    document.getElementById("refresh-note").textContent = "cannot reach the server, retrying…";
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  message.className = "message";
  message.textContent = "Uploading…";
  try {
    const response = await fetch("/api/jobs", { method: "POST", body: new FormData(form) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
    expanded.add(body.id);
    message.className = "message ok";
    message.textContent = `Job ${body.id.slice(0, 8)} queued.`;
    form.reset();
    await refresh();
  } catch (error) {
    message.className = "message bad";
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

async function showInfo() {
  try {
    const info = await (await fetch("/api/info")).json();
    badges.replaceChildren(
      el("span", { class: "badge" }, `version ${info.version.slice(0, 7)}`),
      el("span", { class: "badge" }, `queue: ${info.queue === "sqs" ? "Amazon SQS" : "local"}`),
      el("span", { class: "badge" }, `files: ${info.storage === "s3" ? "Amazon S3" : "local disk"}`),
      el("span", { class: "badge" }, `db: ${info.store}`),
    );
  } catch {
    // The header badges are optional.
  }
}

showInfo();
refresh();
setInterval(refresh, 2000);
