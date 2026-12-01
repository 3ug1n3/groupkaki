// Vercel serverless function: turns a brief or chat into tasks using the ILMU model.
// Set these in Vercel > Project > Settings > Environment Variables:
//   ILMU_API_URL  (chat-completions endpoint from your ILMUcode onboarding)
//   ILMU_API_KEY
//   ILMU_MODEL
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const { text, members = [], today } = req.body || {};
  if (!text) return res.status(400).json({ error: "No text" });

  const prompt = `You split Malaysian university group assignments into tasks.
Input may be an assignment brief or a WhatsApp chat in English, Malay or Manglish.
Group members: ${members.join(", ") || "unknown"}. Today: ${today}.
Return ONLY JSON: {"tasks":[{"title":"short action","owner":"member name or null","deadline":"YYYY-MM-DD or null"}]}
Use an owner only if the text says who does it. Keep 3-12 tasks.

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
