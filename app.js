// GroupKaki — main app logic (Firebase Firestore)
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getFirestore, collection, doc, addDoc, getDoc, getDocs, updateDoc, deleteDoc, writeBatch, orderBy, query, onSnapshot }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
const fdb = getFirestore(initializeApp(window.GK_CONFIG));
const col = (...p) => collection(fdb, "groups", ...p);
const now = () => new Date().toISOString();
const $ = (s) => document.querySelector(s);
const groupId = new URLSearchParams(location.search).get("g");
let members = [], tasks = [], aiTasks = [], groupName = "";

const today = () => new Date(new Date().toDateString());
const daysUntil = (d) => Math.round((new Date(d + "T00:00:00") - today()) / 86400000); // local dates
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- My boards (remembered on this device) ----------
const KEY = "gk_boards";
const getBoards = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
function rememberBoard(id, name, subject, due) {
  try {
    const list = getBoards().filter((b) => b.id !== id);
    list.unshift({ id, name, subject, due, seen: Date.now() });
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, 30)));
  } catch {}
}
function forgetBoard(id) {
  try { localStorage.setItem(KEY, JSON.stringify(getBoards().filter((b) => b.id !== id))); } catch {}
  showMyBoards();
}
function showMyBoards() {
  const list = getBoards();
  $("#myBoards").classList.toggle("hidden", !list.length);
  $("#boardList").innerHTML = list.map((b) => {
    const d = b.due ? daysUntil(b.due) : null;
    const when = d === null ? "" : d < 0 ? `${-d} days late` : d === 0 ? "due today" : `${d} days left`;
    return `<div class="boardItem">
      <a href="?g=${encodeURIComponent(b.id)}"><small>${esc(b.subject)}</small><b>${esc(b.name)}</b></a>
      <span class="muted">${when}</span>
      <button class="ghost forget" data-forget="${esc(b.id)}" title="Remove from this list">✕</button>
    </div>`;
  }).join("");
}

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
    rememberBoard(g.id, f.get("name"), f.get("subject"), f.get("due_date"));
    location.href = `?g=${g.id}`;
  } catch (err) { alert(err.message); }
}

// ---------- Board ----------
async function loadBoard() {
  const [gs, ms] = await Promise.all([
    getDoc(doc(fdb, "groups", groupId)),
    getDocs(query(col(groupId, "members"), orderBy("order"))),
  ]);
  if (!gs.exists()) { $("#boardView").innerHTML = "<p class='card'>Group not found.</p>"; return; }
  const g = gs.data();
  members = ms.docs.map((d) => ({ id: d.id, ...d.data() }));

  $("#gName").textContent = g.name;
  $("#gSubject").textContent = g.subject || "";
  const d = daysUntil(g.due_date);
  $("#gDays").textContent = d >= 0 ? d : `${-d} late`;
  $(".countdown").classList.toggle("late", d < 3);
  $("#ownerSelect").innerHTML = `<option value="">Unassigned</option>` +
    members.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("");
  groupName = g.name;
  rememberBoard(groupId, g.name, g.subject, g.due_date);
  // Live updates: everyone's board refreshes when anyone changes a task
  onSnapshot(query(col(groupId, "tasks"), orderBy("created_at")), (snap) => {
    tasks = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  });
}

function render() {
  const name = (id) => members.find((x) => x.id === id)?.name || "Unassigned";
  document.querySelectorAll(".col").forEach((col) => {
    const st = col.dataset.status;
    col.querySelector(".list").innerHTML = tasks.filter((t) => t.status === st).map((t) => {
      const overdue = t.deadline && t.status !== "done" && daysUntil(t.deadline) < 0;
      return `<div class="task ${overdue ? "overdue" : ""}">
        <p>${esc(t.title)}</p>
        <div class="meta">
          <select class="edit" data-field="owner_id" data-id="${t.id}">
            <option value="">👤 Unassigned</option>
            ${members.map((m) => `<option value="${m.id}" ${m.id === t.owner_id ? "selected" : ""}>👤 ${esc(m.name)}</option>`).join("")}
          </select>
          <input class="edit" type="date" data-field="deadline" data-id="${t.id}" value="${t.deadline || ""}" />
        </div>
        <div class="moves">
          ${st !== "todo" ? `<button data-id="${t.id}" data-to="${st === "done" ? "doing" : "todo"}">←</button>` : ""}
          ${st !== "done" ? `<button data-id="${t.id}" data-to="${st === "todo" ? "doing" : "done"}">${st === "doing" ? "✓ Done" : "Start →"}</button>` : ""}
          ${st !== "done" && t.owner_id ? `<button data-remind="${t.id}" title="Remind on WhatsApp">💬 Remind</button>` : ""}
          <button data-del="${t.id}">🗑</button>
        </div></div>`;
    }).join("") || `<p class="muted">Nothing here</p>`;
  });

  // Contribution tracker
  $("#contrib").innerHTML = members.map((m) => {
    const mine = tasks.filter((t) => t.owner_id === m.id);
    const done = mine.filter((t) => t.status === "done").length;
    const pct = mine.length ? Math.round((done / mine.length) * 100) : 0;
    return `<div class="bar"><span>${esc(m.name)}</span><div class="track"><div class="fill" style="width:${pct}%"></div></div><span>${done}/${mine.length} done</span></div>`;
  }).join("");
}

async function addTask(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const t = { title: f.get("title"), owner_id: f.get("owner_id") || null, deadline: f.get("deadline") || null, status: "todo", created_at: now() };
  try { await addDoc(col(groupId, "tasks"), t); e.target.reset(); }
  catch (err) { alert(err.message); }
}

async function onBoardClick(e) {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.to) {
    await updateDoc(doc(col(groupId, "tasks"), b.dataset.id), { status: b.dataset.to });
  } else if (b.dataset.del) {
    if (!confirm("Delete this task?")) return;
    await deleteDoc(doc(col(groupId, "tasks"), b.dataset.del));
  } else if (b.dataset.remind) {
    remind(tasks.find((t) => t.id === b.dataset.remind));
  }
}

// Inline edits (owner / deadline)
async function onBoardChange(e) {
  const el = e.target.closest(".edit"); if (!el) return;
  await updateDoc(doc(col(groupId, "tasks"), el.dataset.id), { [el.dataset.field]: el.value || null });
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

// ---------- AI: brief/chat -> tasks (Day 3) ----------
async function aiGenerate() {
  const text = $("#aiText").value.trim(); if (!text) return;
  $("#aiStatus").textContent = "Thinking…"; $("#aiAdd").classList.add("hidden");
  try {
    const r = await fetch("/api/breakdown", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, members: members.map((m) => m.name), dueDate: null, today: new Date().toISOString().slice(0, 10) }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "AI failed");
    aiTasks = j.tasks || [];
    $("#aiPreview").innerHTML = aiTasks.map((t) =>
      `<div class="task"><p>${esc(t.title)}</p><div class="meta"><span>👤 ${esc(t.owner || "Unassigned")}</span><span>${t.deadline ? "📅 " + t.deadline : ""}</span></div></div>`).join("");
    $("#aiStatus").textContent = `${aiTasks.length} tasks found. Check them, then add.`;
    $("#aiAdd").classList.toggle("hidden", !aiTasks.length);
  } catch (err) { $("#aiStatus").textContent = "⚠️ " + err.message; }
}

async function aiAdd() {
  const byName = (n) => members.find((m) => m.name.toLowerCase() === String(n || "").toLowerCase())?.id || null;
  const b = writeBatch(fdb);
  aiTasks.forEach((t, i) => {
    const ref = doc(col(groupId, "tasks"));
    const row = { title: t.title, owner_id: byName(t.owner), deadline: t.deadline || null, status: "todo", created_at: new Date(Date.now() + i).toISOString() };
    b.set(ref, row);
  });
  try { await b.commit(); } catch (err) { return alert(err.message); }
  $("#aiDialog").close();
  $("#aiText").value = ""; $("#aiPreview").innerHTML = ""; $("#aiStatus").textContent = "";
}

// ---------- Start ----------
if (groupId) {
  $("#boardView").classList.remove("hidden");
  $("#taskForm").addEventListener("submit", addTask);
  $(".board").addEventListener("click", onBoardClick);
  $(".board").addEventListener("change", onBoardChange);
  $("#shareBtn").onclick = async () => { await navigator.clipboard.writeText(location.href); $("#shareBtn").textContent = "✅ Link copied!"; };
  $("#aiBtn").onclick = () => $("#aiDialog").showModal();
  $("#aiGo").onclick = aiGenerate;
  $("#aiAdd").onclick = aiAdd;
  loadBoard();
} else {
  $("#createView").classList.remove("hidden");
  showMyBoards();
  $("#boardList").addEventListener("click", (e) => { const b = e.target.closest("[data-forget]"); if (b) forgetBoard(b.dataset.forget); });
  $("#createForm").addEventListener("submit", createGroup);
}
