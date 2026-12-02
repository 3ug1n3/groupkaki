// Vercel serverless function: turns a brief or chat into tasks using the ILMU model.
// Set these in Vercel > Project > Settings > Environment Variables:
//   ILMU_API_URL  (chat-completions endpoint from your ILMUcode onboarding)
//   ILMU_API_KEY
//   ILMU_MODEL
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
    const r = await fetch(process.env.ILMU_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.ILMU_API_KEY}` },
      body: JSON.stringify({ model: process.env.ILMU_MODEL, messages: [{ role: "user", content: prompt }], temperature: 0.2 }),
    });
    const j = await r.json();
    const out = j.choices?.[0]?.message?.content || "";
    const json = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
    res.status(200).json({ tasks: json.tasks || [] });
  } catch (e) {
    res.status(500).json({ error: "AI could not read that. Try again or shorten the text." });
  }
}
