// GroupKaki — main app logic
const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.GK_CONFIG;
const db = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (s) => document.querySelector(s);
const groupId = new URLSearchParams(location.search).get("g");
let members = [], tasks = [], aiTasks = [];

const today = () => new Date(new Date().toDateString());
const daysUntil = (d) => Math.ceil((new Date(d) - today()) / 86400000);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- Create group ----------
async function createGroup(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const { data: g, error } = await db.from("groups")
    .insert({ name: f.get("name"), subject: f.get("subject"), due_date: f.get("due_date") })
    .select().single();
  if (error) return alert(error.message);
  const names = f.get("members").split("\n").map((n) => n.trim()).filter(Boolean);
  await db.from("members").insert(names.map((name) => ({ group_id: g.id, name })));
  location.href = `?g=${g.id}`;
}

// ---------- Board ----------
async function loadBoard() {
  const [{ data: g }, m, t] = await Promise.all([
    db.from("groups").select("*").eq("id", groupId).single(),
    db.from("members").select("*").eq("group_id", groupId).order("created_at"),
    db.from("tasks").select("*").eq("group_id", groupId).order("created_at"),
  ]);
  if (!g) { $("#boardView").innerHTML = "<p class='card'>Group not found.</p>"; return; }
  members = m.data || []; tasks = t.data || [];

  $("#gName").textContent = g.name;
  $("#gSubject").textContent = g.subject || "";
  const d = daysUntil(g.due_date);
  $("#gDays").textContent = d >= 0 ? d : `${-d} late`;
  $(".countdown").classList.toggle("late", d < 3);
  $("#ownerSelect").innerHTML = `<option value="">Unassigned</option>` +
    members.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("");
  render();
}

function render() {
  const name = (id) => members.find((x) => x.id === id)?.name || "Unassigned";
  document.querySelectorAll(".col").forEach((col) => {
    const st = col.dataset.status;
    col.querySelector(".list").innerHTML = tasks.filter((t) => t.status === st).map((t) => {
      const overdue = t.deadline && t.status !== "done" && daysUntil(t.deadline) < 0;
      return `<div class="task ${overdue ? "overdue" : ""}">
        <p>${esc(t.title)}</p>
        <div class="meta"><span>👤 ${esc(name(t.owner_id))}</span><span>${t.deadline ? "📅 " + t.deadline : ""}</span></div>
        <div class="moves">
          ${st !== "todo" ? `<button data-id="${t.id}" data-to="${st === "done" ? "doing" : "todo"}">←</button>` : ""}
          ${st !== "done" ? `<button data-id="${t.id}" data-to="${st === "todo" ? "doing" : "done"}">${st === "doing" ? "✓ Done" : "Start →"}</button>` : ""}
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
  const { data, error } = await db.from("tasks").insert({
    group_id: groupId, title: f.get("title"),
    owner_id: f.get("owner_id") || null, deadline: f.get("deadline") || null,
  }).select().single();
  if (error) return alert(error.message);
  tasks.push(data); e.target.reset(); render();
}

async function onBoardClick(e) {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.to) {
    await db.from("tasks").update({ status: b.dataset.to }).eq("id", b.dataset.id);
    tasks.find((t) => t.id === b.dataset.id).status = b.dataset.to;
  } else if (b.dataset.del) {
    if (!confirm("Delete this task?")) return;
    await db.from("tasks").delete().eq("id", b.dataset.del);
    tasks = tasks.filter((t) => t.id !== b.dataset.del);
  }
  render();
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
  const rows = aiTasks.map((t) => ({ group_id: groupId, title: t.title, owner_id: byName(t.owner), deadline: t.deadline || null }));
  const { data, error } = await db.from("tasks").insert(rows).select();
  if (error) return alert(error.message);
  tasks.push(...data); render(); $("#aiDialog").close();
  $("#aiText").value = ""; $("#aiPreview").innerHTML = ""; $("#aiStatus").textContent = "";
}

// ---------- Start ----------
if (groupId) {
  $("#boardView").classList.remove("hidden");
  $("#taskForm").addEventListener("submit", addTask);
  $(".board").addEventListener("click", onBoardClick);
  $("#shareBtn").onclick = async () => { await navigator.clipboard.writeText(location.href); $("#shareBtn").textContent = "✅ Link copied!"; };
  $("#aiBtn").onclick = () => $("#aiDialog").showModal();
  $("#aiGo").onclick = aiGenerate;
  $("#aiAdd").onclick = aiAdd;
  loadBoard();
} else {
  $("#createView").classList.remove("hidden");
  $("#createForm").addEventListener("submit", createGroup);
}
