// Vercel serverless function: turns a brief or chat into tasks using the ILMU model.
// Set ILMU_API_KEY in Vercel > Project > Settings > Environment Variables.
// Optional: ILMU_API_URL (default https://api.ilmu.ai/anthropic), ILMU_MODEL (default ilmu-glm-5.3)
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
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
    const base = process.env.ILMU_API_URL || "https://api.ilmu.ai/anthropic";
    const r = await fetch(base.replace(/\/$/, "") + "/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": process.env.ILMU_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: process.env.ILMU_MODEL || "ilmu-glm-5.3", max_tokens: 4000, messages: [{ role: "user", content: prompt }] }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(JSON.stringify(j).slice(0, 200));
    const out = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
    const json = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
    res.status(200).json({ tasks: json.tasks || [] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: process.env.ILMU_API_KEY ? "AI could not read that. Try again or shorten the text." : "AI key not set up yet (ILMU_API_KEY)." });
  }
}
