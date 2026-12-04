// GroupKaki — main app logic (Firebase Firestore)
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getFirestore, collection, doc, addDoc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, orderBy, query, onSnapshot }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut, onAuthStateChanged }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
const app = initializeApp(window.GK_CONFIG);
const fdb = getFirestore(app);
const auth = getAuth(app);
let user = null;
const col = (...p) => collection(fdb, "groups", ...p);
const now = () => new Date().toISOString();
const $ = (s) => document.querySelector(s);
const groupId = new URLSearchParams(location.search).get("g");
let members = [], tasks = [], aiTasks = [], groupName = "", groupMeta = {}, myOwner = null;

const today = () => new Date(new Date().toDateString());
const daysUntil = (d) => Math.round((new Date(d + "T00:00:00") - today()) / 86400000); // local dates
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- Small UI helpers ----------
const initials = (n) => String(n || "?").trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const colorOf = (id) => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return "c" + (h % 6); };
const avatar = (m) => m ? `<em class="av ${colorOf(m.id)}" title="${esc(m.name)}">${esc(initials(m.name))}</em>` : `<em class="av none" title="Unassigned">?</em>`;
const fmtDate = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-MY", { day: "numeric", month: "short" });
let toastTimer;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2200); }

// ---------- My boards (saved to your Google account, or this device if signed out) ----------
const KEY = "gk_boards";
const localBoards = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const saveLocal = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 30))); } catch {} };
const userBoards = () => collection(fdb, "users", user.uid, "boards");

async function rememberBoard(id, name, subject, due) {
  const entry = { id, name, subject: subject || "", due: due || "", seen: Date.now() };
  saveLocal([entry, ...localBoards().filter((b) => b.id !== id)]);
  if (user) { try { await setDoc(doc(userBoards(), id), entry); } catch (e) { console.warn(e); } }
}
async function forgetBoard(id) {
  saveLocal(localBoards().filter((b) => b.id !== id));
  if (user) { try { await deleteDoc(doc(userBoards(), id)); } catch (e) { console.warn(e); } }
  showMyBoards();
}
async function getMyBoards() {
  if (!user) return localBoards();
  try {
    const snap = await getDocs(userBoards());
    return snap.docs.map((d) => d.data()).sort((a, b) => b.seen - a.seen);
  } catch (e) { console.warn(e); return localBoards(); }
}
async function showMyBoards() {
  if (!$("#boardList")) return;
  const list = await getMyBoards();
  $("#signInHint").classList.toggle("hidden", !!user);
  $("#boardList").innerHTML = list.length ? list.map((b) => {
    const d = b.due ? daysUntil(b.due) : null;
    const when = d === null ? "" : d < 0 ? `${-d} days late` : d === 0 ? "due today" : `${d} days left`;
    return `<div class="boardItem">
      <a href="?g=${encodeURIComponent(b.id)}"><span class="bIcon ${colorOf(b.id)}">${esc((b.subject || b.name || "?").slice(0, 2).toUpperCase())}</span><span class="bText"><b>${esc(b.name)}</b><small>${esc(b.subject)}</small></span></a>
      <span class="when ${d !== null && d < 3 ? "urgent" : ""}">${when}</span>
      <button class="ghost forget" data-forget="${esc(b.id)}" title="Remove from my list" aria-label="Remove from my list">✕</button>
    </div>`;
  }).join("") : `<div class="empty">No boards yet. Create one, or open an invite link from your group chat.</div>`;
}

// ---------- Google sign-in ----------
async function doSignIn() {
  const provider = new GoogleAuthProvider();
  try { await signInWithPopup(auth, provider); }
  catch (e) {
    if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment"].includes(e.code)) signInWithRedirect(auth, provider);
    else if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") alert(e.message);
  }
}
onAuthStateChanged(auth, async (u) => {
  user = u;
  $("#signInBtn").classList.toggle("hidden", !!u);
  $("#userBox").classList.toggle("hidden", !u);
  if (u) {
    $("#userName").textContent = (u.displayName || u.email || "").split(" ")[0];
    $("#userPic").src = u.photoURL || "";
    // Move boards remembered on this device into the account
    for (const b of localBoards()) { try { await setDoc(doc(userBoards(), b.id), b, { merge: true }); } catch {} }
    if (groupId && groupName) rememberBoard(groupId, groupName, groupMeta.subject, groupMeta.due);
  }
  showMyBoards();
});

// ---------- Create group ----------
async function createGroup(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const g = await addDoc(collection(fdb, "groups"), { name: f.get("name"), subject: f.get("subject"), due_date: f.get("due_date"), created_at: now() });
    const names = f.get("members").split("\n").map((n) => n.trim()).filter(Boolean);
    const b = writeBatch(fdb);
    names.forEach((name, i) => b.set(doc(col(g.id, "members")), { name, order: i }));
    await b.commit();
    await rememberBoard(g.id, f.get("name"), f.get("subject"), f.get("due_date"));
    lsSet("gk_setup_" + g.id, "show");
    location.href = `?g=${g.id}`;
  } catch (err) { alert(err.message); }
}

// ---------- Board ----------
async function loadBoard() {
  let gs, ms;
  try {
    [gs, ms] = await Promise.all([
      getDoc(doc(fdb, "groups", groupId)),
      getDocs(query(col(groupId, "members"), orderBy("order"))),
    ]);
  } catch (e) {
    $("#boardView").innerHTML = "<p class='card'>Could not load the board. Check your connection and refresh.</p>";
    return;
  }
  if (!gs.exists()) { $("#boardView").innerHTML = "<p class='card'>Group not found.</p>"; return; }
  const g = gs.data();
  members = ms.docs.map((d) => ({ id: d.id, ...d.data() }));

  $("#gName").textContent = g.name;
  $("#gSubject").textContent = g.subject || "";
  const d = daysUntil(g.due_date);
  $("#gDays").textContent = d >= 0 ? d : -d;
  $("#gDaysLabel").textContent = d < 0 ? "days late" : d === 1 ? "day to submit" : "days to submit";
  $(".countdown").classList.toggle("late", d < 3);
  $("#avatars").innerHTML = members.map(avatar).join("");
  $("#ownerSelect").innerHTML = `<option value="">Unassigned</option>` +
    members.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("");
  groupName = g.name; groupMeta = { subject: g.subject, due: g.due_date };
  const savedMe = lsGet(meKey());
  myOwner = savedMe && members.some((x) => x.id === savedMe) ? savedMe : null;
  updateMyTasksBtn();
  rememberBoard(groupId, g.name, g.subject, g.due_date);
  // Live updates: everyone's board refreshes when anyone changes a task
  onSnapshot(query(col(groupId, "tasks"), orderBy("created_at")), (snap) => {
    tasks = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render(); updateSetup();
  });
}

function render() {
  const mem = (id) => members.find((x) => x.id === id);
  const mine = myOwner ? tasks.filter((t) => t.owner_id === myOwner) : tasks;
  document.querySelectorAll(".col").forEach((col) => {
    const st = col.dataset.status;
    const list = mine.filter((t) => t.status === st);
    col.querySelector(".count").textContent = list.length;
    col.querySelector(".list").innerHTML = list.map((t) => {
      const d = t.deadline ? daysUntil(t.deadline) : null;
      const late = d !== null && d < 0 && st !== "done";
      const soon = d !== null && d >= 0 && d <= 1 && st !== "done";
      const due = t.deadline ? `<span class="due ${late ? "late" : soon ? "soon" : ""}">${late ? "Overdue · " : ""}${fmtDate(t.deadline)}</span>` : "";
      const main = st === "todo" ? `<button class="go" data-id="${t.id}" data-to="doing">Start</button>`
        : st === "doing" ? `<button class="go ok" data-id="${t.id}" data-to="done">Mark done</button>`
        : `<button class="go ghost" data-id="${t.id}" data-to="doing">Reopen</button>`;
      const m = mem(t.owner_id);
      return `<article class="task ${late ? "overdue" : ""}" data-id="${t.id}">
        <p>${esc(t.title)}</p>
        <div class="tRow">
          <label class="owner">${avatar(m)}<span>${esc(m ? m.name : "Unassigned")}</span>
            <select class="edit" data-field="owner_id" data-id="${t.id}" aria-label="Change owner">
              <option value="">Unassigned</option>
              ${members.map((x) => `<option value="${x.id}" ${x.id === t.owner_id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}
            </select></label>
          ${due}
        </div>
        <div class="tActions">
          ${main}
          <details class="more"><summary aria-label="More options">•••</summary>
            <div class="menu">
              <label>Due date<input class="edit" type="date" data-field="deadline" data-id="${t.id}" value="${esc(t.deadline || "")}" /></label>
              ${st !== "done" && t.owner_id ? `<button class="ghost" data-remind="${t.id}">Remind on WhatsApp</button>` : ""}
              ${st === "doing" ? `<button class="ghost" data-id="${t.id}" data-to="todo">Move back to To do</button>` : ""}
              <button class="ghost danger" data-del="${t.id}">Delete task</button>
            </div>
          </details>
        </div>
      </article>`;
    }).join("") || `<div class="empty">${st === "todo" ? "Nothing waiting. Add a task above." : st === "doing" ? "Tap Start on a task when you begin it." : "Finished tasks land here."}</div>`;
  });

  const doneN = mine.filter((t) => t.status === "done").length;
  const pct = mine.length ? Math.round((doneN / mine.length) * 100) : 0;
  $("#progFill").style.width = pct + "%";
  $("#progText").textContent = mine.length ? `${doneN} of ${mine.length} tasks done` : "No tasks yet";

  // Deadline alert bar: overdue / due soon, not-done tasks only
  const notDone = mine.filter((t) => t.status !== "done" && t.deadline);
  const overdue = notDone.filter((t) => daysUntil(t.deadline) < 0);
  const dueToday = notDone.filter((t) => daysUntil(t.deadline) === 0);
  const dueSoon = notDone.filter((t) => daysUntil(t.deadline) === 1);
  const bar = $("#alertBar");
  const parts = [];
  if (overdue.length) parts.push(`${overdue.length} task${overdue.length > 1 ? "s" : ""} overdue`);
  if (dueToday.length) parts.push(`${dueToday.length} due today`);
  if (dueSoon.length) parts.push(`${dueSoon.length} due tomorrow`);
  if (parts.length) {
    bar.textContent = parts.join(" · ");
    bar.className = "alertBar " + (overdue.length ? "red" : "yellow");
    bar.dataset.first = (overdue[0] || dueToday[0] || dueSoon[0]).id;
  } else { bar.className = "alertBar hidden"; delete bar.dataset.first; }

  $("#contrib").innerHTML = members.map((m) => {
    const mine = tasks.filter((t) => t.owner_id === m.id);
    const done = mine.filter((t) => t.status === "done").length;
    const p = mine.length ? Math.round((done / mine.length) * 100) : 0;
    return `<div class="bar">${avatar(m)}<span class="bn">${esc(m.name)}</span><div class="track"><div class="fill" style="width:${p}%"></div></div><span class="bc">${done}/${mine.length}</span></div>`;
  }).join("");
}

async function addTask(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const t = { title: f.get("title"), owner_id: f.get("owner_id") || null, deadline: f.get("deadline") || null, status: "todo", created_at: now() };
  try { await addDoc(col(groupId, "tasks"), t); e.target.reset(); toast("Task added"); }
  catch (err) { alert(err.message); }
}

async function onBoardClick(e) {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.to) {
    try {
      await updateDoc(doc(col(groupId, "tasks"), b.dataset.id), { status: b.dataset.to });
      toast(b.dataset.to === "done" ? "Nice, marked as done" : b.dataset.to === "doing" ? "Moved to Doing" : "Moved to To do");
    } catch (err) { toast("Could not move that task. Try again."); }
  } else if (b.dataset.del) {
    if (!confirm("Delete this task?")) return;
    try { await deleteDoc(doc(col(groupId, "tasks"), b.dataset.del)); toast("Task deleted"); }
    catch (err) { toast("Could not delete that task. Try again."); }
  } else if (b.dataset.remind) {
    remind(tasks.find((t) => t.id === b.dataset.remind));
  }
}

// Inline edits (owner / deadline)
async function onBoardChange(e) {
  const el = e.target.closest(".edit"); if (!el) return;
  try {
    await updateDoc(doc(col(groupId, "tasks"), el.dataset.id), { [el.dataset.field]: el.value || null });
    toast(el.dataset.field === "deadline" ? "Due date updated" : "Owner updated");
  } catch (err) { toast("Could not save that change. Try again."); }
}

// ---------- WhatsApp reminder ----------
function remind(t) {
  const who = members.find((m) => m.id === t.owner_id)?.name || "guys";
  const d = t.deadline ? daysUntil(t.deadline) : null;
  const when = d === null ? "" : d < 0 ? ` (dah lewat ${-d} hari 😬)` : d === 0 ? " (due today!)" : d === 1 ? " (due tomorrow ah)" : ` (due in ${d} days)`;
  const lines = [
    `Eh ${who}, quick check for ${groupName} 🙏`,
    `"${t.title}"${when}`,
    `Can update on the board once done? ${location.href}`,
  ];
  window.open("https://wa.me/?text=" + encodeURIComponent(lines.join("\n")), "_blank");
}

// ---------- AI: assignment file / brief -> tasks shared between members ----------
let aiFileText = "";
async function readFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".txt")) return await file.text();
  if (name.endsWith(".docx")) {
    const mammoth = (await import("https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js/+esm")).default;
    const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return r.value;
  }
  if (name.endsWith(".pdf")) {
    const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.min.mjs";
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    let out = "";
    for (let i = 1; i <= Math.min(pdf.numPages, 30); i++) {
      const page = await pdf.getPage(i);
      out += (await page.getTextContent()).items.map((x) => x.str).join(" ") + "\n";
    }
    return out;
  }
  throw new Error("Please upload a PDF, Word (.docx) or .txt file.");
}
async function onFilePicked(file) {
  if (!file) return;
  const drop = $("#drop");
  $("#dropTitle").textContent = "Reading " + file.name + "…";
  try {
    aiFileText = (await readFile(file)).replace(/\s+\n/g, "\n").trim();
    if (aiFileText.length < 40) throw new Error("Couldn't find text in this file. If it's a scanned PDF, paste the text instead.");
    drop.classList.add("has");
    $("#dropTitle").textContent = file.name;
    $("#dropSub").textContent = `${aiFileText.split(/\s+/).length} words read · tap Read and split`;
  } catch (err) {
    aiFileText = ""; drop.classList.remove("has");
    $("#dropTitle").textContent = "Choose the assignment file";
    $("#dropSub").textContent = err.message;
  }
}

async function aiGenerate() {
  const text = (aiFileText || $("#aiText").value).trim();
  if (!text) { $("#aiStatus").textContent = "Upload the assignment file or paste the text first."; return; }
  $("#aiStatus").textContent = "Reading the assignment and splitting the work…"; $("#aiAdd").classList.add("hidden"); $("#aiGo").disabled = true;
  try {
    const r = await fetch("/api/breakdown", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: text.slice(0, 24000), members: members.map((m) => m.name), dueDate: groupMeta.due || null, today: new Date().toISOString().slice(0, 10) }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "The AI couldn't read that. Try again in a moment.");
    aiTasks = (j.tasks || []).map((t) => ({ ...t, owner_id: byName(t.owner) }));
    renderAiPreview();
    $("#aiStatus").textContent = aiTasks.length ? `${aiTasks.length} tasks, shared between ${members.length} members. Change anything, then add.` : "No tasks found. Try pasting the text instead.";
    $("#aiAdd").classList.toggle("hidden", !aiTasks.length);
  } catch (err) { $("#aiStatus").textContent = err.message; }
  finally { $("#aiGo").disabled = false; }
}
const byName = (n) => members.find((m) => m.name.toLowerCase() === String(n || "").trim().toLowerCase())?.id || null;
function renderAiPreview() {
  $("#aiPreview").innerHTML = aiTasks.map((t, i) => `<div class="aiTask">
      <input type="text" data-ai="${i}" data-k="title" value="${esc(t.title)}" aria-label="Task" />
      <select data-ai="${i}" data-k="owner_id" aria-label="Owner"><option value="">Unassigned</option>${members.map((m) => `<option value="${m.id}" ${m.id === t.owner_id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select>
      <input type="date" data-ai="${i}" data-k="deadline" value="${esc(t.deadline || "")}" aria-label="Due date" />
    </div>`).join("");
}
const validDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? d : null;
async function aiAdd() {
  const b = writeBatch(fdb);
  aiTasks.forEach((t, i) => {
    const row = { title: t.title, owner_id: t.owner_id || null, deadline: validDate(t.deadline), status: "todo", created_at: new Date(Date.now() + i).toISOString() };
    b.set(doc(col(groupId, "tasks")), row);
  });
  try { await b.commit(); } catch (err) { return alert(err.message); }
  $("#aiDialog").close(); toast(`${aiTasks.length} tasks added and shared out`);
  aiTasks = []; aiFileText = ""; $("#aiText").value = ""; $("#aiPreview").innerHTML = ""; $("#aiStatus").textContent = "";
  $("#drop").classList.remove("has"); $("#dropTitle").textContent = "Choose the assignment file"; $("#dropSub").textContent = "PDF, Word (.docx) or text · or drag it here";
}

// ---------- Guide & setup checklist ----------
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
let gIdx = 0;
function showSlide(i) {
  const slides = document.querySelectorAll(".gSlide");
  gIdx = Math.max(0, Math.min(i, slides.length - 1));
  slides.forEach((s, n) => s.classList.toggle("on", n === gIdx));
  document.querySelectorAll(".gPips i").forEach((p, n) => p.classList.toggle("on", n === gIdx));
  $("#gNext").textContent = gIdx === slides.length - 1 ? "Got it" : "Next";
}
function openGuide() { showSlide(0); $("#guide").showModal(); }
function closeGuide() { $("#guide").close(); lsSet("gk_guide_seen", "1"); }
$("#guideBtn").onclick = openGuide;
$("#gSkip").onclick = closeGuide;
$("#gNext").onclick = () => (gIdx === document.querySelectorAll(".gSlide").length - 1 ? closeGuide() : showSlide(gIdx + 1));
$("#guide").addEventListener("close", () => lsSet("gk_guide_seen", "1"));

const setupKey = () => "gk_setup_" + groupId;
function updateSetup() {
  if (!groupId || lsGet(setupKey()) !== "show") return $("#setupList").classList.add("hidden");
  const s = { tasks: tasks.length > 0, share: lsGet(setupKey() + "_shared") === "1", start: tasks.some((t) => t.status !== "todo") };
  document.querySelectorAll("#setupList li").forEach((li) => li.classList.toggle("done", !!s[li.dataset.step]));
  if (s.tasks && s.share && s.start) { lsSet(setupKey(), "done"); toast("Board is all set up 🎉"); }
  $("#setupList").classList.toggle("hidden", lsGet(setupKey()) !== "show");
}
async function copyInvite() {
  try { await navigator.clipboard.writeText(location.href); } catch { prompt("Copy this link:", location.href); }
  lsSet(setupKey() + "_shared", "1");
  toast("Invite link copied. Paste it in your group chat.");
  updateSetup();
}

// ---------- My tasks (filter the board to one member) ----------
const meKey = () => "gk_me_" + groupId;
function updateMyTasksBtn() {
  const m = members.find((x) => x.id === myOwner);
  $("#myTasksBtn").textContent = m ? `Showing: ${m.name}` : "My tasks";
  $("#myTasksBtn").classList.toggle("on", !!m);
}
function applyMyOwner(id) {
  myOwner = id;
  lsSet(meKey(), id || "");
  updateMyTasksBtn();
  render();
}
let pickDialog = null;
function pickMe() {
  if (!pickDialog) {
    pickDialog = document.createElement("dialog");
    pickDialog.innerHTML = `<form method="dialog">
      <h2>Which one is you?</h2>
      <p class="hint">Pick your name to see only your tasks.</p>
      <div class="pickList">${members.map((m) => `<button value="${m.id}" class="small ghost" ${m.id === myOwner ? "autofocus" : ""}>${esc(m.name)}</button>`).join("")}</div>
      <menu><button value="cancel" class="ghost small">Cancel</button></menu>
    </form>`;
    pickDialog.addEventListener("close", () => {
      const id = pickDialog.returnValue;
      if (id && id !== "cancel") applyMyOwner(id);
    });
    document.body.appendChild(pickDialog);
  }
  pickDialog.showModal();
}
function toggleMyTasks() { myOwner ? applyMyOwner(null) : pickMe(); }

// ---------- WhatsApp daily digest ----------
function buildDigest() {
  const notDone = tasks.filter((t) => t.status !== "done");
  const overdue = notDone.filter((t) => t.deadline && daysUntil(t.deadline) < 0);
  const dueToday = notDone.filter((t) => t.deadline && daysUntil(t.deadline) === 0);
  const dueSoon = notDone.filter((t) => t.deadline && daysUntil(t.deadline) === 1);
  const doing = notDone.filter((t) => t.status === "doing");
  const doneN = tasks.length - notDone.length;
  const pct = tasks.length ? Math.round((doneN / tasks.length) * 100) : 0;
  const lines = [`Eh guys, update for ${groupName} 👋`];
  if (overdue.length) lines.push(`⚠️ Overdue: ${overdue.map(taskWho).join(", ")}`);
  if (dueToday.length) lines.push(`🔥 Due today: ${dueToday.map(taskWho).join(", ")}`);
  if (dueSoon.length) lines.push(`⏰ Due tomorrow: ${dueSoon.map(taskWho).join(", ")}`);
  if (doing.length) lines.push(`Working on it now:`, ...doing.map((t) => `• ${remindee(t)} — ${t.title}`));
  lines.push(`Progress: ${doneN}/${tasks.length} done (${pct}%) — keep it up 💪`);
  return lines.join("\n");
}
const taskWho = (t) => `"${t.title}" (${remindee(t)})`;
const remindee = (t) => members.find((m) => m.id === t.owner_id)?.name || "anyone";
function openDigest() {
  $("#digestBody").textContent = buildDigest();
  $("#digestDialog").showModal();
}
async function copyDigest() {
  const text = buildDigest();
  try { await navigator.clipboard.writeText(text); toast("Digest copied to clipboard"); }
  catch { prompt("Copy this digest:", text); }
}
function waDigest() { window.open("https://wa.me/?text=" + encodeURIComponent(buildDigest()), "_blank"); }

// ---------- Contribution summary (peer evaluation) ----------
function contribRows() {
  return members.map((m) => {
    const mine = tasks.filter((t) => t.owner_id === m.id);
    const done = mine.filter((t) => t.status === "done");
    return { m, mine, done, pct: mine.length ? Math.round((done.length / mine.length) * 100) : 0 };
  });
}
function contribText(rows) {
  const lines = [`Contribution summary — ${groupName}`, ""];
  for (const { m, mine, done, pct } of rows) {
    lines.push(`${m.name}: ${done.length}/${mine.length} tasks done (${pct}%)`);
    done.forEach((t) => lines.push(`  - ${t.title}`));
    lines.push("");
  }
  return lines.join("\n").trim();
}
function openContrib() {
  const rows = contribRows();
  $("#contribSummary").innerHTML = rows.map(({ m, mine, done, pct }) => `<div class="csRow">
      <div class="csHead">${avatar(m)}<b>${esc(m.name)}</b><span class="bc">${done.length}/${mine.length} · ${pct}%</span></div>
      ${done.length ? `<ul>${done.map((t) => `<li>${esc(t.title)}</li>`).join("")}</ul>` : `<p class="csNone">No finished tasks yet.</p>`}
    </div>`).join("") || `<div class="empty">No members.</div>`;
  $("#contribDialog").showModal();
}
async function copyContrib() {
  const text = contribText(contribRows());
  try { await navigator.clipboard.writeText(text); toast("Summary copied to clipboard"); }
  catch { prompt("Copy this summary:", text); }
  $("#contribDialog").close();
}

// ---------- Edit board (details + members) ----------
function openEditBoard() {
  const f = $("#editBoardForm");
  f.name.value = groupName;
  f.subject.value = groupMeta.subject || "";
  f.due_date.value = groupMeta.due || "";
  f.members.value = members.map((m) => m.name).join("\n");
  $("#editBoardStatus").textContent = "";
  $("#editBoardDialog").showModal();
}

async function saveBoardEdits() {
  const f = $("#editBoardForm");
  const name = f.name.value.trim();
  const names = f.members.value.split("\n").map((n) => n.trim()).filter(Boolean);
  if (!name || !names.length) { $("#editBoardStatus").textContent = "Give the board a name and at least one member."; return; }
  const kept = {};
  for (const m of members) {
    const match = names.find((n) => n.toLowerCase() === m.name.toLowerCase());
    if (match !== undefined) kept[m.id] = match;
  }
  const removed = members.filter((m) => !(m.id in kept));
  const orphans = tasks.filter((t) => t.owner_id && t.status !== "done" && removed.some((m) => m.id === t.owner_id));
  let useAI = false;
  if (removed.length) {
    const who = removed.length === 1 ? removed[0].name : removed.length + " members";
    if (orphans.length) useAI = confirm(`${who} will be removed from the board.\n\n${orphans.length} unfinished task(s) still belong to them.\n\nOK = share their tasks with the others using AI\nCancel = remove and leave tasks unassigned`);
    else if (!confirm(`${who} will be removed from the board. Continue?`)) return;
  }
  $("#editBoardSave").disabled = true;
  $("#editBoardStatus").textContent = "Saving…";
  try {
    const keptNames = new Set(Object.values(kept).map((n) => n.toLowerCase()));
    const added = names.filter((n) => !keptNames.has(n.toLowerCase()) && !removed.some((m) => m.name.toLowerCase() === n.toLowerCase()));
    const b = writeBatch(fdb);
    b.update(doc(fdb, "groups", groupId), { name, subject: f.subject.value.trim(), due_date: f.due_date.value || null });
    for (const [id, newName] of Object.entries(kept)) b.update(doc(col(groupId, "members"), id), { name: newName });
    removed.forEach((m) => b.delete(doc(col(groupId, "members"), m.id)));
    let order = members.reduce((mx, m) => Math.max(mx, m.order ?? 0), 0);
    added.forEach((n) => b.set(doc(col(groupId, "members")), { name: n, order: ++order }));
    orphans.forEach((t) => b.update(doc(col(groupId, "tasks"), t.id), { owner_id: null }));
    await b.commit();
    $("#editBoardDialog").close();
    toast("Board updated");
    if (useAI && orphans.length) await openReSplit(orphans, Object.values(kept), added);
    else location.reload(); // refresh members, avatars and owner lists from Firestore
  } catch (err) { $("#editBoardStatus").textContent = "Could not save: " + err.message; $("#editBoardDialog").showModal(); }
  finally { $("#editBoardSave").disabled = false; }
}

// ---------- AI re-split when a member leaves ----------
let reSplitTasks = [], reSplitMembers = [];
async function openReSplit(orphans, keptMembers, addedNames) {
  reSplitTasks = orphans.map((t) => ({ ...t, newOwner: null }));
  $("#reSplitStatus").textContent = "Asking the AI to share the tasks fairly…";
  $("#reSplitSave").classList.add("hidden");
  $("#reSplitPreview").innerHTML = "";
  $("#reSplitDialog").showModal();
  // The board edits are already committed, so pull the fresh member list (renames + adds included)
  const fresh = await getDocs(query(col(groupId, "members"), orderBy("order"))).catch(() => null);
  reSplitMembers = fresh ? fresh.docs.map((d) => ({ id: d.id, ...d.data() })) : [...keptMembers, ...addedNames.map((n) => ({ id: null, name: n, order: 0 }))];
  const leftIds = orphans.map((t) => t.owner_id);
  const roster = reSplitMembers.map((m) => ({ name: m.name, count: tasks.filter((t) => t.owner_id === m.id && t.status !== "done" && !leftIds.includes(t.owner_id)).length }));
  let ok = false;
  if (roster.length) {
    try {
      const r = await fetch("/api/breakdown", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "reassign", tasks: orphans.map((t) => ({ id: t.id, title: t.title, deadline: t.deadline || null })), members: roster }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "AI failed");
      for (const a of j.assign) {
        const t = reSplitTasks.find((x) => x.id === a.task_id);
        const m = reSplitMembers.find((x) => x.name.toLowerCase() === String(a.owner || "").trim().toLowerCase());
        if (t && m) t.newOwner = m.name;
      }
      if (reSplitTasks.every((t) => t.newOwner)) ok = true;
    } catch { ok = false; }
  }
  if (!ok) {
    // Round-robin fallback: least loaded first, then alternate
    const order = roster.slice().sort((a, b) => a.count - b.count);
    if (order.length) {
      let idx = 0;
      for (const t of reSplitTasks) { if (!t.newOwner) t.newOwner = order[idx++ % order.length].name; }
    }
    $("#reSplitStatus").textContent = "AI could not re-split — shared out evenly instead. Change any task below if you like.";
  } else $("#reSplitStatus").textContent = "AI shared out the tasks. Change any owner below, then save.";
  renderReSplit();
  $("#reSplitSave").classList.remove("hidden");
}
function renderReSplit() {
  const names = reSplitMembers.map((m) => m.name);
  $("#reSplitPreview").innerHTML = reSplitTasks.map((t, i) => `<div class="aiTask">
      <span class="rsTitle">${esc(t.title)}</span>
      <select data-resplit="${i}" aria-label="New owner">
        <option value="">Unassigned</option>
        ${names.map((n) => `<option value="${esc(n)}" ${n === t.newOwner ? "selected" : ""}>${esc(n)}</option>`).join("")}
      </select>
    </div>`).join("");
}
$("#reSplitPreview").addEventListener("change", (e) => {
  const el = e.target.closest("[data-resplit]"); if (!el) return;
  reSplitTasks[+el.dataset.resplit].newOwner = el.value || null;
});
async function saveReSplit() {
  const b = writeBatch(fdb);
  reSplitTasks.forEach((t) => {
    if (!t.newOwner) return;
    const m = reSplitMembers.find((x) => x.name === t.newOwner);
    if (m && m.id) b.update(doc(col(groupId, "tasks"), t.id), { owner_id: m.id });
  });
  try { await b.commit(); } catch (err) { return $("#reSplitStatus").textContent = "Could not save: " + err.message; }
  $("#reSplitDialog").close();
  toast("Tasks reassigned");
  location.reload();
}

// ---------- Start ----------
$("#signInBtn").onclick = doSignIn;
$("#signInBtn2").onclick = doSignIn;
$("#signOutBtn").onclick = () => signOut(auth);
if (groupId) {
  $("#boardView").classList.remove("hidden");
  $("#taskForm").addEventListener("submit", addTask);
  $(".board").addEventListener("click", onBoardClick);
  $(".board").addEventListener("change", onBoardChange);
  $("#shareBtn").onclick = copyInvite;
  $("#myTasksBtn").onclick = toggleMyTasks;
  const gotoFirstAlert = () => {
    const bar = $("#alertBar");
    const card = bar.dataset.first && document.querySelector(`article.task[data-id="${bar.dataset.first}"]`);
    if (card) { card.scrollIntoView({ behavior: "smooth", block: "center" }); card.classList.add("flash"); setTimeout(() => card.classList.remove("flash"), 1600); }
  };
  $("#alertBar").onclick = gotoFirstAlert;
  $("#alertBar").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); gotoFirstAlert(); } };
  $("#digestBtn").onclick = openDigest;
  $("#digestCopy").onclick = copyDigest;
  $("#digestWA").onclick = waDigest;
  $("#contribBtn").onclick = openContrib;
  $("#contribCopy").onclick = copyContrib;
  $("#reSplitSave").onclick = saveReSplit;
  $("#editBoardBtn").onclick = openEditBoard;
  $("#editBoardSave").onclick = saveBoardEdits;
  $("#editBoardForm").addEventListener("submit", (e) => { e.preventDefault(); saveBoardEdits(); });
  $("#setupShare").onclick = copyInvite;
  $("#setupHide").onclick = () => { lsSet(setupKey(), "hidden"); updateSetup(); };
  if (!lsGet("gk_guide_seen")) setTimeout(openGuide, 600);
  // close any open ••• menu when tapping elsewhere
  document.addEventListener("click", (e) => document.querySelectorAll("details.more[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; }));
  $("#aiBtn").onclick = () => $("#aiDialog").showModal();
  $("#aiGo").onclick = aiGenerate;
  $("#aiAdd").onclick = aiAdd;
  $("#aiFile").addEventListener("change", (e) => onFilePicked(e.target.files[0]));
  ["dragover", "dragleave", "drop"].forEach((ev) => $("#drop").addEventListener(ev, (e) => {
    e.preventDefault(); $("#drop").classList.toggle("over", ev === "dragover");
    if (ev === "drop") onFilePicked(e.dataTransfer.files[0]);
  }));
  $("#aiPreview").addEventListener("input", (e) => { const el = e.target.closest("[data-ai]"); if (el) aiTasks[el.dataset.ai][el.dataset.k] = el.value; });
  loadBoard();
} else {
  $("#createView").classList.remove("hidden");
  $("#boardList").addEventListener("click", (e) => { const b = e.target.closest("[data-forget]"); if (b) forgetBoard(b.dataset.forget); });
  $("#createForm").addEventListener("submit", createGroup);
}
