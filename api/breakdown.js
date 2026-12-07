// Vercel serverless function: turns a brief or chat into tasks using the ILMU model.
// Set ILMU_API_KEY in Vercel > Project > Settings > Environment Variables.
// Optional: ILMU_API_URL (default https://api.ilmu.ai/anthropic), ILMU_MODEL (default ilmu-glm-5.3)

// Shared ILMU call (Anthropic-compatible /v1/messages endpoint).
// messages: [{role: "system"|"user"|"assistant", content}]. Returns the joined text reply.
async function askILMU(messages, temperature = 0.2) {
  const base = (process.env.ILMU_API_URL || "https://api.ilmu.ai/anthropic").replace(/\/$/, "");
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const body = {
    model: process.env.ILMU_MODEL || "ilmu-glm-5.3",
    max_tokens: 4000,
    temperature,
    messages: messages.filter((m) => m.role !== "system"),
  };
  if (system) body.system = system;
  const r = await fetch(base + "/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": process.env.ILMU_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(JSON.stringify(j).slice(0, 200));
  return (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
}
// Extract the first {...} JSON object from a model reply.
const firstJSON = (out) => JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));

// mode:"reassign" — a member left; share their unfinished tasks between the remaining members,
// keeping everyone's total workload (including tasks they already have) as even as possible.
async function reassign(req, res, tasks, members) {
  const prompt = `You re-balance tasks when someone leaves a Malaysian university group assignment.
Remaining members and how many tasks they already have:
${members.map((m) => `- ${m.name}: ${m.count} task(s)`).join("\n")}
Unfinished tasks that belonged to the member who left (id, title, deadline):
${tasks.map((t) => `- ${t.id}: ${t.title}${t.deadline ? ` (due ${t.deadline})` : ""}`).join("\n")}
1. Assign every task to exactly one remaining member.
2. Balance the TOTAL workload fairly: count what they already have, plus effort implied by the title and deadline.
3. Keep titles exactly as given.
Return ONLY JSON: {"assign":[{"task_id":"<id from the list>","owner":"<exact member name>"}]}`;

  try {
    const out = await askILMU([{ role: "user", content: prompt }]);
    const assign = (firstJSON(out).assign || []).filter((a) => a.task_id && a.owner);
    if (assign.length !== tasks.length) throw new Error("incomplete assignment");
    res.status(200).json({ assign });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI could not re-split. Falling back." });
  }
}

// mode:"ask" — chat with Kaki, an assistant that can see the whole board.
// history: previous {role, content} turns (role "user"/"assistant"), kept short by the client.
async function askKaki(req, res, question, board, history, lang) {
  const sys = `You are Kaki, a friendly helper for a Malaysian university group-assignment board (GroupKaki).
You answer in casual, warm ${lang === "bm" ? "Bahasa Melayu (santai, guna 'korang'/'kita')" : "English with a light Malaysian flavour (you may use 'eh', 'lah' sparingly)"}.
Answer in at most 3 short sentences or 3 tiny bullet points. Be concrete: use the board data below, mention names and dates. If the answer is not in the data, say so briefly.
Board data (JSON):
${JSON.stringify(board)}`;

  try {
    const out = await askILMU([
      { role: "system", content: sys },
      ...history.slice(-6),
      { role: "user", content: question },
    ], 0.4);
    if (!out.trim()) throw new Error("empty");
    res.status(200).json({ answer: out.trim() });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: lang === "bm" ? "Kaki tak dapat jawab sekarang. Cuba lagi." : "Kaki couldn't answer just now. Try again." });
  }
}

// mode:"check" — mark one task's submission against the assignment requirements.
// work: extracted text of the student's submission; brief: assignment brief text (may be empty).
async function checkWork(req, res, task, work, brief, lang) {
  const prompt = `You are a fair marker for Malaysian university group assignments.
Check ONE student's submission against the assignment requirements.
Language for your output: ${lang === "bm" ? "Bahasa Melayu" : "English"}.
Assignment brief/requirements:
${(brief || "(not provided — judge only against the task title below)").slice(0, 12000)}
The task this submission is for: "${task.title}"${task.deadline ? ` (due ${task.deadline})` : ""}
Student submission:
${work.slice(0, 16000)}
1. Judge ONLY how well this submission covers THAT task, not the whole assignment.
2. Score 0-100 for requirement coverage. Be fair but honest; no marks for content not present.
3. "covered": short points from the task that ARE done. "missing": short points still missing or thin.
4. "tips": up to 3 short, actionable improvements.
Return ONLY JSON: {"score":<0-100>,"covered":["..."],"missing":["..."],"tips":["..."]}`;

  try {
    const out = await askILMU([{ role: "user", content: prompt }]);
    const json = firstJSON(out);
    const score = Math.max(0, Math.min(100, Math.round(Number(json.score) || 0)));
    res.status(200).json({
      score,
      covered: Array.isArray(json.covered) ? json.covered.slice(0, 12) : [],
      missing: Array.isArray(json.missing) ? json.missing.slice(0, 12) : [],
      tips: Array.isArray(json.tips) ? json.tips.slice(0, 6) : [],
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI could not check that. Try again or shorten the text." });
  }
}

// mode:"nudge" — write a WhatsApp nudge for a member who is quiet or overdue.
async function writeNudge(req, res, member, board, stats, firmer, lang) {
  const prompt = `You write short WhatsApp messages for a Malaysian university group assignment board (GroupKaki).
The message is for ${member.name}, who has been quiet or has overdue work.
Board: "${board.name}"${board.due_date ? `, due ${board.due_date}` : ""}. Today: ${board.today}.
${member.name}'s stats: ${stats.done}/${stats.assigned} tasks done, ${stats.overdue} overdue, last activity ${stats.lastActive}.
Tone: ${firmer ? "firmer but still respectful — mention the deadline pressure and that the group is counting on them" : "warm and friendly, like a classmate, no blame"}.
Language: ${lang === "bm" ? "Bahasa Melayu santai" : "casual Malaysian English (a little 'lah' is fine)"}.
Rules: 2-3 sentences max, no emojis except at most one, no bullet points, no greeting header.
Return ONLY JSON: {"message":"..."}`;

  try {
    const out = await askILMU([{ role: "user", content: prompt }], 0.6);
    const msg = String(firstJSON(out).message || "").trim();
    if (!msg) throw new Error("empty");
    res.status(200).json({ message: msg });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI could not write that. Try again." });
  }
}

// mode:"merge" — write a short intro and 1-2 sentence transitions between the members' parts.
// NEVER rewrites or returns the student text itself, only connecting prose.
async function mergeParts(req, res, board, parts, lang) {
  const titles = parts.map((p, i) => `${i + 1}. "${p.title}" (${p.owner || "unassigned"})`);
  const prompt = `You write connective prose for a Malaysian university group report that is already written by the members.
Language: ${lang === "bm" ? "Bahasa Melayu formal-atas-santai" : "formal but warm English"}.
Report: "${board.name}"${board.subject ? `, subject ${board.subject}` : ""}${board.due_date ? `, submission date ${board.due_date}` : ""}.
The parts, in order:
${titles.join("\n")}
1. Write a 2-3 sentence introduction for the whole report (what it covers, in what order).
2. For the seam between each pair of consecutive parts, write ONE linking sentence of 1-2 sentences that flows from the previous part into the next (e.g. "Having established X, this section now turns to Y.").
3. NEVER rewrite, summarise or reproduce the members' own text. Only new connective sentences.
4. A short closing sentence is optional but do not add conclusions that need content knowledge.
Return ONLY JSON: {"intro":"...","transitions":[{"after":<index of the part starting at 0>,"text":"..."}],"outro":"..."}`;

  try {
    const out = await askILMU([{ role: "user", content: prompt }], 0.4);
    const json = firstJSON(out);
    const transitions = Array.isArray(json.transitions)
      ? json.transitions.map((x) => ({ after: Math.max(0, Math.round(Number(x.after) || 0)), text: String(x.text || "").trim() })).filter((x) => x.text)
      : [];
    res.status(200).json({
      intro: String(json.intro || "").trim(),
      transitions,
      outro: String(json.outro || "").trim(),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI could not write transitions. The report will still build without them." });
  }
}

// mode:"subtasks" — break ONE task into 3-6 concrete sub-steps, informed by the assignment brief.
async function subtasks(req, res, task, brief, lang) {
  const prompt = `You break down a single task from a Malaysian university group assignment into concrete sub-steps.
Language for every sub-step: ${lang === "bm" ? "Bahasa Melayu" : "English"}.
Assignment brief (may be partial):
${(brief || "(not provided)").slice(0, 8000)}
The task: "${task.title}"${task.deadline ? ` (deadline ${task.deadline})` : ""}
1. Give 3-6 sub-steps that are concrete actions (each doable in one sitting), ordered sensibly.
2. Keep each sub-step under 10 words. No numbering inside the text.
3. Sub-steps must serve ONLY this task, not the whole assignment.
Return ONLY JSON: {"steps":["...","..."]}`;

  try {
    const out = await askILMU([{ role: "user", content: prompt }], 0.3);
    const steps = (firstJSON(out).steps || [])
      .map((s) => String(s || "").trim().replace(/^\d+[.)]\s*/, ""))
      .filter(Boolean)
      .slice(0, 6);
    if (steps.length < 3) throw new Error("too few steps");
    res.status(200).json({ steps });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI could not break that down. Try again." });
  }
}

// mode:"rubric" — estimate marks per rubric criterion for the COMBINED report,
// with short evidence quotes and what to add for full marks.
async function rubricCheck(req, res, board, rubricText, reportText, lang) {
  const prompt = `You are a strict but fair university marker using an official rubric.
Language for your output: ${lang === "bm" ? "Bahasa Melayu" : "English"}.
Assignment: "${board.name}"${board.subject ? `, subject ${board.subject}` : ""}.
Marking rubric (criteria, weightings, grade descriptors):
${rubricText.slice(0, 8000)}
The combined student report text:
${reportText.slice(0, 20000)}
For EACH criterion in the rubric:
1. Estimate the mark (as "5/10" style: earned/total — use the rubric's own weighting; if the rubric gives no numbers, use "low"/"medium"/"high").
2. "evidence": ONE short quote (max 25 words) from the report that supports the mark, or "" if none found.
3. "advice": ONE concrete sentence on what to add or fix to reach full marks.
Be honest — no marks for content not present in the report. Add a total line if the rubric has one.
Return ONLY JSON: {"criteria":[{"name":"criterion","mark":"5/10","evidence":"...","advice":"..."}],"total":"42/60"}`;

  try {
    const out = await askILMU([{ role: "user", content: prompt }], 0.2);
    const json = firstJSON(out);
    const criteria = (json.criteria || [])
      .map((c) => ({
        name: String(c?.name || "").slice(0, 120),
        mark: String(c?.mark || "").slice(0, 20),
        evidence: String(c?.evidence || "").slice(0, 200),
        advice: String(c?.advice || "").slice(0, 300),
      }))
      .filter((c) => c.name);
    if (!criteria.length) throw new Error("no criteria");
    res.status(200).json({ criteria, total: String(json.total || "").slice(0, 20) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI could not mark against that rubric. Try again or shorten the text." });
  }
}

// mode:"minutes" — read meeting minutes / a WhatsApp discussion and propose board updates.
async function minutes(req, res, board, text, tasks, members, lang) {
  const prompt = `You read a Malaysian student group's meeting notes or WhatsApp discussion and turn the decisions into board updates.
Language of output: ${lang === "bm" ? "Bahasa Melayu" : "English"} (task titles keep their original language).
Board: "${board.name}". Members: ${members.join(", ") || "unknown"}.
Current tasks (id | title | owner | status | deadline):
${tasks.map((tk) => `- ${tk.id} | ${tk.title} | ${tk.owner || "unassigned"} | ${tk.status} | ${tk.deadline || "none"}`).join("\n")}
Discussion / minutes:
${text.slice(0, 16000)}
Extract ONLY decisions actually made in the discussion:
1. "create": new tasks agreed (title, owner name if mentioned, deadline YYYY-MM-DD if mentioned).
2. "move": status changes for EXISTING tasks (use the exact task id, new status todo|doing|done).
3. "reassign": owner changes for EXISTING tasks (exact task id, exact member name).
If nothing actionable was decided, return empty arrays. Never invent ids or names.
Return ONLY JSON: {"create":[{"title":"...","owner":"...","deadline":"YYYY-MM-DD"}],"move":[{"task_id":"...","status":"done"}],"reassign":[{"task_id":"...","owner":"..."}]}`;

  try {
    const out = await askILMU([{ role: "user", content: prompt }], 0.2);
    const json = firstJSON(out);
    const valid = (a) => Array.isArray(a) ? a : [];
    const statuses = ["todo", "doing", "done"];
    res.status(200).json({
      create: valid(json.create).filter((x) => x?.title).map((x) => ({ title: String(x.title).slice(0, 200), owner: String(x.owner || "").slice(0, 80), deadline: /^\d{4}-\d{2}-\d{2}$/.test(String(x.deadline)) ? x.deadline : null })).slice(0, 15),
      move: valid(json.move).filter((x) => x.task_id && statuses.includes(x.status)).map((x) => ({ task_id: String(x.task_id), status: x.status })).slice(0, 20),
      reassign: valid(json.reassign).filter((x) => x.task_id && x.owner).map((x) => ({ task_id: String(x.task_id), owner: String(x.owner).slice(0, 80) })).slice(0, 20),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI could not read those minutes. Try again or shorten the text." });
  }
}

// mode:"weekly" — "What happened this week?" summary of activity, progress, risks, next steps.
async function weekly(req, res, board, activity, tasks, members, lang) {
  const prompt = `You summarise a week in a Malaysian university group assignment board (GroupKaki).
Output language: ${lang === "bm" ? "Bahasa Melayu santai" : "casual but clear English"}.
Board: "${board.name}"${board.due_date ? `, submission due ${board.due_date}` : ""}. Today: ${board.today}.
Members: ${members.join(", ") || "unknown"}.
Current tasks (title | owner | status | deadline${" | priority"}):
${tasks.map((tk) => `- ${tk.title} | ${tk.owner || "unassigned"} | ${tk.status} | ${tk.deadline || "none"}${tk.priority ? ` | ${tk.priority}` : ""}`).join("\n")}
Activity from the last 7 days (who, what, task, when):
${activity.slice(0, 80).map((a) => `- ${a.who}: ${a.what} "${a.task}" (${a.at})`).join("\n") || "(no recorded activity)"}
Write a short weekly update with EXACTLY these four sections, each 1-2 sentences:
1. "done": what moved this week (name names).
2. "progress": overall state vs the deadline.
3. "risks": overdue/blocked/quiet members who need attention.
4. "next": the 2-3 most important next steps.
Return ONLY JSON: {"done":"...","progress":"...","risks":"...","next":"..."}`;

  try {
    const out = await askILMU([{ role: "user", content: prompt }], 0.3);
    const json = firstJSON(out);
    const clean = (s) => String(s || "").slice(0, 400).trim();
    res.status(200).json({ done: clean(json.done), progress: clean(json.progress), risks: clean(json.risks), next: clean(json.next) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI could not summarise this week. Try again." });
  }
}

// mode:"notes" — transform a selected piece of shared notes text.
async function notesHelper(req, res, action, text, lang) {
  const actions = {
    improve: "Improve the writing: fix grammar and flow, keep the same meaning, language and length (±20%).",
    shorten: "Shorten to roughly half the length while keeping every key point.",
    toEN: "Translate to natural English.",
    toBM: "Translate to natural Bahasa Melayu.",
  };
  const prompt = `You edit a fragment of Malaysian students' shared notes.
Task: ${actions[action] || actions.improve}
Keep it as plain note text (no markdown added, no commentary).
Return ONLY JSON: {"text":"..."}

NOTES FRAGMENT:
${text.slice(0, 4000)}`;

  try {
    const out = await askILMU([{ role: "user", content: prompt }], 0.3);
    const clean = String(firstJSON(out).text || "").trim();
    if (!clean) throw new Error("empty");
    res.status(200).json({ text: clean.slice(0, 6000) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI could not edit that selection. Try again." });
  }
}

// mode:"meta" — extract board details (assignment name, subject code, due date) from an uploaded brief.
async function extractMeta(req, res, text, lang) {
  const prompt = `You read the first page of a Malaysian university assignment brief and extract three details.
Language for your reply does not matter — copy the assignment's own wording.
1. "name": the assignment title as a short label (max 8 words). Use the clearest title on the page, not the university name.
2. "subject": the subject/course code (e.g. UCCG1003). "" if not found.
3. "due": the submission date as YYYY-MM-DD. "" if no date is found. If the year is missing, assume the current year.
Return ONLY JSON: {"name":"...","subject":"...","due":""}

BRIEF:
${text.slice(0, 6000)}`;

  try {
    const out = await askILMU([{ role: "user", content: prompt }], 0.1);
    const json = firstJSON(out);
    const due = /^\d{4}-\d{2}-\d{2}$/.test(String(json.due)) ? json.due : "";
    res.status(200).json({ name: String(json.name || "").slice(0, 80).trim(), subject: String(json.subject || "").slice(0, 16).trim(), due });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI could not read the assignment details. You can still fill them in yourself." });
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const { mode } = req.body || {};

  if (mode === "reassign") {
    const { tasks = [], members = [] } = req.body || {};
    if (!tasks.length || !members.length) return res.status(400).json({ error: "No tasks or members" });
    return reassign(req, res, tasks, members);
  }

  if (mode === "ask") {
    const { question, board, history = [], lang = "en" } = req.body || {};
    if (!question) return res.status(400).json({ error: "No question" });
    return askKaki(req, res, question, board, history, lang);
  }

  if (mode === "check") {
    const { task, work, brief, lang = "en" } = req.body || {};
    if (!task?.title || !work) return res.status(400).json({ error: "No task or work" });
    return checkWork(req, res, task, work, brief, lang);
  }

  if (mode === "nudge") {
    const { member, board, stats, firmer = false, lang = "en" } = req.body || {};
    if (!member?.name) return res.status(400).json({ error: "No member" });
    return writeNudge(req, res, member, board, stats, firmer, lang);
  }

  if (mode === "merge") {
    const { board, parts = [], lang = "en" } = req.body || {};
    if (!parts.length) return res.status(400).json({ error: "No parts" });
    return mergeParts(req, res, board, parts, lang);
  }

  if (mode === "subtasks") {
    const { task, brief, lang = "en" } = req.body || {};
    if (!task?.title) return res.status(400).json({ error: "No task" });
    return subtasks(req, res, task, brief, lang);
  }

  if (mode === "rubric") {
    const { board, rubric, report, lang = "en" } = req.body || {};
    if (!rubric || !report) return res.status(400).json({ error: "No rubric or report" });
    return rubricCheck(req, res, board || {}, rubric, report, lang);
  }

  if (mode === "minutes") {
    const { board, text, tasks = [], members = [], lang = "en" } = req.body || {};
    if (!text) return res.status(400).json({ error: "No text" });
    return minutes(req, res, board || {}, text, tasks, members, lang);
  }

  if (mode === "weekly") {
    const { board, activity = [], tasks = [], members = [], lang = "en" } = req.body || {};
    return weekly(req, res, board || {}, activity, tasks, members, lang);
  }

  if (mode === "notes") {
    const { action, text, lang = "en" } = req.body || {};
    if (!text) return res.status(400).json({ error: "No text" });
    return notesHelper(req, res, action, text, lang);
  }

  if (mode === "meta") {
    const { text, lang = "en" } = req.body || {};
    if (!text) return res.status(400).json({ error: "No text" });
    return extractMeta(req, res, text, lang);
  }

  const { text, members = [], today } = req.body || {};
  if (!text) return res.status(400).json({ error: "No text" });

  const { dueDate } = req.body || {};
  const prompt = `You plan Malaysian university group assignments.
The input is an assignment question/brief (or a WhatsApp discussion) in English, Malay or Manglish.
Group members: ${members.join(", ") || "unknown"}. Today: ${today}. Final submission date: ${dueDate || "unknown"}.
1. Break the assignment into 6-15 concrete tasks that follow its parts, questions and marks (mention marks in the title when given, e.g. "Part B Section C: Methodology (20m)").
2. Include finishing tasks such as cover sheet, formatting, proofreading and submission if the brief mentions them.
3. Share the work FAIRLY between the members by effort and marks, not just by count. If the text already says who does what, follow it.
4. Give each task a deadline between today and the final submission date, ordered sensibly, leaving the last 1-2 days for compiling and checking.
Return ONLY JSON: {"tasks":[{"title":"short action","owner":"exact member name","deadline":"YYYY-MM-DD"}]}

INPUT:
${text}`;

  try {
    const out = await askILMU([{ role: "user", content: prompt }]);
    const json = firstJSON(out);
    res.status(200).json({ tasks: json.tasks || [] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI could not read that. Try again or shorten the text." });
  }
}
