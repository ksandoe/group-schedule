const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const STORAGE_KEY = "study_group_scheduler_v1";
const GROUP_CODE_KEY = "study_group_scheduler_group_code_v1";

const DEFAULTS = {
  startDayIndex: 0,
  endDayIndex: 4,
  startTime: "09:00",
  endTime: "17:00",
  stepMinutes: 30,
};

function pad2(n) {
  return String(n).padStart(2, "0");
}

function timeToMinutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function minutesToTime(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { students: [], ui: { ...DEFAULTS } };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return { students: [], ui: { ...DEFAULTS } };
    }
    return {
      students: Array.isArray(parsed.students) ? parsed.students : [],
      ui: { ...DEFAULTS, ...(parsed.ui || {}) },
    };
  } catch {
    return { students: [], ui: { ...DEFAULTS } };
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function loadGroupCode() {
  try {
    return String(localStorage.getItem(GROUP_CODE_KEY) || "").trim().toUpperCase();
  } catch {
    return "";
  }
}

function saveGroupCode(code) {
  try {
    if (!code) localStorage.removeItem(GROUP_CODE_KEY);
    else localStorage.setItem(GROUP_CODE_KEY, code);
  } catch {
    // ignore
  }
}

function uid() {
  return `${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function normalizeUi() {
  state.ui.startDayIndex = clamp(state.ui.startDayIndex, 0, 6);
  state.ui.endDayIndex = clamp(state.ui.endDayIndex, 0, 6);
  if (state.ui.endDayIndex < state.ui.startDayIndex) {
    state.ui.endDayIndex = state.ui.startDayIndex;
  }

  const startM = timeToMinutes(state.ui.startTime);
  const endM = timeToMinutes(state.ui.endTime);

  if (!Number.isFinite(startM) || !Number.isFinite(endM)) {
    state.ui.startTime = DEFAULTS.startTime;
    state.ui.endTime = DEFAULTS.endTime;
  } else if (endM <= startM) {
    state.ui.endTime = minutesToTime(startM + DEFAULTS.stepMinutes);
  }
}

function buildTimeSlots() {
  const startM = timeToMinutes(state.ui.startTime);
  const endM = timeToMinutes(state.ui.endTime);
  const step = state.ui.stepMinutes;

  const slots = [];
  for (let t = startM; t < endM; t += step) {
    slots.push(t);
  }
  return slots;
}

function buildDays() {
  const days = [];
  for (let i = state.ui.startDayIndex; i <= state.ui.endDayIndex; i++) {
    days.push({ idx: i, label: DAYS[i] });
  }
  return days;
}

function emptyAvailability() {
  const days = buildDays();
  const slots = buildTimeSlots();
  const map = {};
  for (const d of days) {
    map[d.idx] = {};
    for (const s of slots) {
      map[d.idx][s] = false;
    }
  }
  return map;
}

function serializeAvailability(map) {
  const out = {};
  for (const dayKey of Object.keys(map)) {
    const day = map[dayKey];
    out[dayKey] = {};
    for (const tKey of Object.keys(day)) {
      out[dayKey][tKey] = !!day[tKey];
    }
  }
  return out;
}

function ensureAvailabilityShape(av) {
  const base = emptyAvailability();
  const days = buildDays();
  const slots = buildTimeSlots();

  for (const d of days) {
    for (const s of slots) {
      const v = av?.[d.idx]?.[s];
      base[d.idx][s] = !!v;
    }
  }
  return base;
}

function availabilityToRanges(av) {
  const days = buildDays();
  const slots = buildTimeSlots();
  const step = state.ui.stepMinutes;

  const ranges = [];
  for (const d of days) {
    let runStart = null;
    for (let i = 0; i < slots.length; i++) {
      const t = slots[i];
      const isFree = !!av[d.idx][t];

      if (isFree && runStart === null) {
        runStart = t;
      }
      const isLast = i === slots.length - 1;
      const nextIsFree = !isLast ? !!av[d.idx][slots[i + 1]] : false;

      if (runStart !== null && (!isFree || !nextIsFree || isLast)) {
        const runEnd = (isFree && (isLast || !nextIsFree)) ? t + step : t;
        if (runEnd > runStart) {
          ranges.push({ dayIdx: d.idx, start: runStart, end: runEnd });
        }
        runStart = null;
      }
    }
  }
  return ranges;
}

function intersectAvailabilities(avList) {
  const out = emptyAvailability();
  const days = buildDays();
  const slots = buildTimeSlots();

  for (const d of days) {
    for (const s of slots) {
      let allFree = true;
      for (const av of avList) {
        if (!av?.[d.idx]?.[s]) {
          allFree = false;
          break;
        }
      }
      out[d.idx][s] = allFree;
    }
  }
  return out;
}

function el(id) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element: ${id}`);
  return node;
}

const state = loadState();
normalizeUi();
saveState();

const dom = {
  groupCode: el("groupCode"),
  createGroupBtn: el("createGroupBtn"),
  joinGroupBtn: el("joinGroupBtn"),
  groupStatus: el("groupStatus"),
  studentName: el("studentName"),
  dayStart: el("dayStart"),
  dayEnd: el("dayEnd"),
  timeStart: el("timeStart"),
  timeEnd: el("timeEnd"),
  grid: el("availabilityGrid"),
  saveStudentBtn: el("saveStudentBtn"),
  clearGridBtn: el("clearGridBtn"),
  resetAllBtn: el("resetAllBtn"),
  studentsList: el("studentsList"),
  studentPicker: el("studentPicker"),
  computeBtn: el("computeBtn"),
  results: el("results"),
};

let editingStudentId = null;
let draftAvailability = ensureAvailabilityShape(null);
let currentGroupCode = loadGroupCode();

async function apiFetch(path, options) {
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options?.headers || {}),
    },
  });

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  if (res.status === 204) return null;
  return res.json();
}

function setGroupStatus(text) {
  dom.groupStatus.textContent = text;
}

function normalizeGroupCodeInput(code) {
  return String(code || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function groupReady() {
  return !!currentGroupCode;
}

function setControlsEnabled(enabled) {
  dom.saveStudentBtn.disabled = !enabled;
  dom.clearGridBtn.disabled = !enabled;
  dom.computeBtn.disabled = !enabled;
  dom.studentName.disabled = !enabled;
}

async function refreshStudentsFromServer() {
  if (!groupReady()) {
    state.students = [];
    saveState();
    renderStudents();
    renderStudentPicker();
    setResultsEmpty("Join a group code to see students and compute overlap.");
    setControlsEnabled(false);
    return;
  }

  const data = await apiFetch(`/api/groups/${encodeURIComponent(currentGroupCode)}/students`, {
    method: "GET",
  });
  state.students = Array.isArray(data?.students) ? data.students : [];
  saveState();
  renderStudents();
  renderStudentPicker();
  setControlsEnabled(true);
}

function setResultsEmpty(text) {
  dom.results.innerHTML = "";
  const div = document.createElement("div");
  div.className = "hint";
  div.textContent = text;
  dom.results.appendChild(div);
}

function buildDaySelectOptions() {
  dom.dayStart.innerHTML = "";
  dom.dayEnd.innerHTML = "";

  for (let i = 0; i < DAYS.length; i++) {
    const o1 = document.createElement("option");
    o1.value = String(i);
    o1.textContent = DAYS[i];
    dom.dayStart.appendChild(o1);

    const o2 = document.createElement("option");
    o2.value = String(i);
    o2.textContent = DAYS[i];
    dom.dayEnd.appendChild(o2);
  }

  dom.dayStart.value = String(state.ui.startDayIndex);
  dom.dayEnd.value = String(state.ui.endDayIndex);
}

function syncUiInputs() {
  dom.timeStart.value = state.ui.startTime;
  dom.timeEnd.value = state.ui.endTime;
}

function rebuildDraftToUiWindow() {
  draftAvailability = ensureAvailabilityShape(draftAvailability);
}

function renderGrid() {
  const days = buildDays();
  const slots = buildTimeSlots();

  dom.grid.innerHTML = "";

  dom.grid.style.gridTemplateColumns = `140px repeat(${days.length}, 1fr)`;
  dom.grid.style.gridTemplateRows = `32px repeat(${slots.length}, 26px)`;

  const corner = document.createElement("div");
  corner.className = "gridHeaderCell";
  corner.textContent = "";
  dom.grid.appendChild(corner);

  for (const d of days) {
    const h = document.createElement("div");
    h.className = "gridHeaderCell";
    h.textContent = d.label;
    dom.grid.appendChild(h);
  }

  for (let r = 0; r < slots.length; r++) {
    const timeLabel = document.createElement("div");
    timeLabel.className = "gridTimeCell";
    timeLabel.textContent = minutesToTime(slots[r]);
    dom.grid.appendChild(timeLabel);

    for (const d of days) {
      const cell = document.createElement("div");
      cell.className = "gridCell";
      cell.dataset.day = String(d.idx);
      cell.dataset.time = String(slots[r]);

      if (draftAvailability?.[d.idx]?.[slots[r]]) {
        cell.classList.add("free");
      }

      dom.grid.appendChild(cell);
    }
  }
}

let isDragging = false;
let dragSetTo = null;

function setCell(dayIdx, timeMins, value) {
  if (!draftAvailability[dayIdx] || typeof draftAvailability[dayIdx][timeMins] === "undefined") return;
  draftAvailability[dayIdx][timeMins] = value;

  const selector = `.gridCell[data-day="${dayIdx}"][data-time="${timeMins}"]`;
  const cell = dom.grid.querySelector(selector);
  if (cell) {
    cell.classList.toggle("free", value);
  }
}

function handleGridPointerDown(e) {
  const target = e.target;
  if (!(target instanceof HTMLElement)) return;
  if (!target.classList.contains("gridCell")) return;

  const dayIdx = Number(target.dataset.day);
  const timeMins = Number(target.dataset.time);

  const current = !!draftAvailability?.[dayIdx]?.[timeMins];
  dragSetTo = !current;

  isDragging = true;
  setCell(dayIdx, timeMins, dragSetTo);
}

function handleGridPointerOver(e) {
  if (!isDragging) return;
  const target = e.target;
  if (!(target instanceof HTMLElement)) return;
  if (!target.classList.contains("gridCell")) return;

  const dayIdx = Number(target.dataset.day);
  const timeMins = Number(target.dataset.time);
  if (dragSetTo === null) return;
  setCell(dayIdx, timeMins, dragSetTo);
}

function stopDragging() {
  isDragging = false;
  dragSetTo = null;
}

function clearGrid() {
  draftAvailability = emptyAvailability();
  renderGrid();
}

function formatWindowMeta() {
  const dayRange = `${DAYS[state.ui.startDayIndex]}-${DAYS[state.ui.endDayIndex]}`;
  const timeRange = `${state.ui.startTime}-${state.ui.endTime}`;
  return `${dayRange}, ${timeRange}, ${state.ui.stepMinutes}m blocks`;
}

function renderStudents() {
  dom.studentsList.innerHTML = "";

  if (state.students.length === 0) {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.textContent = "No students saved yet.";
    dom.studentsList.appendChild(empty);
    return;
  }

  for (const s of state.students) {
    const card = document.createElement("div");
    card.className = "studentCard";

    const left = document.createElement("div");
    const name = document.createElement("div");
    name.className = "studentName";
    name.textContent = s.name;

    const meta = document.createElement("div");
    meta.className = "studentMeta";
    meta.textContent = s.windowMeta || "";

    left.appendChild(name);
    left.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "studentActions";

    const editBtn = document.createElement("button");
    editBtn.className = "btn btnSecondary";
    editBtn.type = "button";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => loadStudentIntoEditor(s.id));

    const delBtn = document.createElement("button");
    delBtn.className = "btn btnDanger";
    delBtn.type = "button";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => deleteStudent(s.id));

    actions.appendChild(editBtn);
    actions.appendChild(delBtn);

    card.appendChild(left);
    card.appendChild(actions);

    dom.studentsList.appendChild(card);
  }
}

function renderStudentPicker() {
  dom.studentPicker.innerHTML = "";

  if (state.students.length === 0) {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.textContent = "Add students to enable overlap results.";
    dom.studentPicker.appendChild(empty);
    return;
  }

  for (const s of state.students) {
    const chip = document.createElement("label");
    chip.className = "chip";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = s.id;

    const span = document.createElement("span");
    span.textContent = s.name;

    chip.appendChild(cb);
    chip.appendChild(span);
    dom.studentPicker.appendChild(chip);
  }
}

function getSelectedStudentIds() {
  const ids = [];
  dom.studentPicker.querySelectorAll("input[type=checkbox]").forEach((node) => {
    if (node instanceof HTMLInputElement && node.checked) {
      ids.push(node.value);
    }
  });
  return ids;
}

function loadStudentIntoEditor(studentId) {
  const s = state.students.find((x) => x.id === studentId);
  if (!s) return;

  editingStudentId = s.id;
  dom.studentName.value = s.name;

  draftAvailability = ensureAvailabilityShape(s.availability);
  renderGrid();
}

function deleteStudent(studentId) {
  if (!groupReady()) return;
  (async () => {
    try {
      await apiFetch(`/api/groups/${encodeURIComponent(currentGroupCode)}/students/${encodeURIComponent(String(studentId))}`, {
        method: "DELETE",
      });

      if (editingStudentId === studentId) {
        editingStudentId = null;
        dom.studentName.value = "";
        clearGrid();
      }

      await refreshStudentsFromServer();
      setResultsEmpty("Select students and click Find Common Times.");
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  })();
}

function saveStudent() {
  if (!groupReady()) {
    alert("Join or create a group code first.");
    return;
  }

  const name = dom.studentName.value.trim();
  if (!name) {
    alert("Please enter a student name.");
    return;
  }

  const windowMeta = formatWindowMeta();
  const availability = serializeAvailability(draftAvailability);

  (async () => {
    try {
      await apiFetch(
        `/api/groups/${encodeURIComponent(currentGroupCode)}/students/${encodeURIComponent(name)}`,
        {
          method: "PUT",
          body: JSON.stringify({ windowMeta, availability }),
        }
      );

      editingStudentId = null;
      dom.studentName.value = "";

      await refreshStudentsFromServer();
      setResultsEmpty("Select students and click Find Common Times.");
      clearGrid();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  })();
}

function applyUiWindowFromInputs() {
  state.ui.startDayIndex = Number(dom.dayStart.value);
  state.ui.endDayIndex = Number(dom.dayEnd.value);
  state.ui.startTime = dom.timeStart.value;
  state.ui.endTime = dom.timeEnd.value;
  normalizeUi();

  dom.dayStart.value = String(state.ui.startDayIndex);
  dom.dayEnd.value = String(state.ui.endDayIndex);
  syncUiInputs();

  rebuildDraftToUiWindow();
  saveState();

  // If window changes, any existing students were created under an older window.
  // Keep their stored data, but editing them uses the current window.
  renderGrid();
  renderStudents();
  setResultsEmpty("Select students and click Find Common Times.");
}

function computeCommonTimes() {
  const ids = getSelectedStudentIds();
  if (ids.length < 2) {
    alert("Select at least 2 students.");
    return;
  }

  const selected = state.students.filter((s) => ids.includes(s.id));
  const avList = selected.map((s) => ensureAvailabilityShape(s.availability));

  const common = intersectAvailabilities(avList);
  const ranges = availabilityToRanges(common);

  dom.results.innerHTML = "";

  if (ranges.length === 0) {
    setResultsEmpty("No common free times in the selected window.");
    return;
  }

  for (const r of ranges) {
    const item = document.createElement("div");
    item.className = "resultItem";
    item.textContent = `${DAYS[r.dayIdx]} ${minutesToTime(r.start)}–${minutesToTime(r.end)}`;
    dom.results.appendChild(item);
  }
}

function resetAll() {
  const ok = confirm("Reset all students and settings? This clears local data in this browser. (It does not delete server data.)");
  if (!ok) return;
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(GROUP_CODE_KEY);
  location.reload();
}

async function createGroup() {
  try {
    const data = await apiFetch("/api/groups", { method: "POST", body: JSON.stringify({}) });
    const code = normalizeGroupCodeInput(data?.code);
    if (!code) throw new Error("Failed to create group");
    currentGroupCode = code;
    dom.groupCode.value = code;
    saveGroupCode(code);
    setGroupStatus(`Group created: ${code}`);
    await refreshStudentsFromServer();
    setResultsEmpty("Select students and click Find Common Times.");
  } catch (e) {
    alert(e instanceof Error ? e.message : String(e));
  }
}

async function joinGroup() {
  const code = normalizeGroupCodeInput(dom.groupCode.value);
  if (!code) {
    alert("Enter a group code.");
    return;
  }

  try {
    await apiFetch(`/api/groups/${encodeURIComponent(code)}`, { method: "GET" });
    currentGroupCode = code;
    dom.groupCode.value = code;
    saveGroupCode(code);
    setGroupStatus(`Joined group: ${code}`);
    await refreshStudentsFromServer();
    setResultsEmpty("Select students and click Find Common Times.");
  } catch (e) {
    alert(e instanceof Error ? e.message : String(e));
  }
}

function init() {
  buildDaySelectOptions();
  syncUiInputs();

  draftAvailability = emptyAvailability();
  renderGrid();

  renderStudents();
  renderStudentPicker();
  setResultsEmpty("Join a group code to see students and compute overlap.");

  dom.grid.addEventListener("pointerdown", handleGridPointerDown);
  dom.grid.addEventListener("pointerover", handleGridPointerOver);
  window.addEventListener("pointerup", stopDragging);

  dom.clearGridBtn.addEventListener("click", clearGrid);
  dom.saveStudentBtn.addEventListener("click", saveStudent);
  dom.computeBtn.addEventListener("click", computeCommonTimes);
  dom.resetAllBtn.addEventListener("click", resetAll);

  dom.groupCode.value = currentGroupCode || "";
  setGroupStatus(currentGroupCode ? `Using group: ${currentGroupCode}` : "No group selected.");
  dom.createGroupBtn.addEventListener("click", () => void createGroup());
  dom.joinGroupBtn.addEventListener("click", () => void joinGroup());

  dom.dayStart.addEventListener("change", applyUiWindowFromInputs);
  dom.dayEnd.addEventListener("change", applyUiWindowFromInputs);
  dom.timeStart.addEventListener("change", applyUiWindowFromInputs);
  dom.timeEnd.addEventListener("change", applyUiWindowFromInputs);

  void refreshStudentsFromServer();
}

init();
