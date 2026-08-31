// API serverless Vercel — Agent conversationnel MTN AI Reward
// La clé OpenAI est lue depuis la variable d'environnement OPENAI_API_KEY
// (configurée dans Vercel : Project Settings > Environment Variables).
// Jamais de clé dans le code client.

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      error: "OPENAI_API_KEY absente de l'environnement Vercel. Ajoutez-la dans Project Settings > Environment Variables.",
    });
  }

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const message = String((body && body.message) || "").slice(0, 4000);
  const context = String((body && body.context) || "").slice(0, 60000);
  const settings = (body && body.settings) || {};

  // Historique de conversation : tours precedents, bornes et assainis.
  const rawHistory = Array.isArray(body && body.history) ? body.history : [];
  const history = rawHistory
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-20)
    .map((m) => ({ role: m.role, content: String(m.content).slice(0, 4000) }));

  if (!message) return res.status(400).json({ error: "Message vide." });

  const model = typeof settings.model === "string" && settings.model ? settings.model : "gpt-4o-mini";
  const temperature = Math.min(Math.max(Number(settings.temperature ?? 0.2), 0), 2);
  const maxTokens = Math.min(Math.max(Number(settings.maxTokens ?? 900), 100), 4000);

  const systemPrompt =
    "Tu es le Reward Copilot de MTN Group, expert en rémunération (compensation). " +
    "Tu réponds en français, de façon concise et chiffrée, à partir du dossier de données JSON fourni. " +
    "Ne cite que des chiffres présents dans le dossier. Si une donnée manque, dis-le clairement. " +
    "Rappelle les règles de gouvernance pertinentes (approbation Finance/Reward/Comité, seuils configurés). " +
    "Les données sont synthétiques (entraînement), signale-le si utile. " +
    "Structure ta réponse en puces courtes quand c'est utile. " +
    "Tu es dans une conversation : tiens compte des messages précédents. Si l'utilisateur enchaîne "  +
    "(« et au Ghana ? », « détaille le premier »), reprends le sujet en cours sans le lui redemander." +
    (settings.systemAppend ? " " + String(settings.systemAppend).slice(0, 1000) : "");

  try {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "system", content: `DOSSIER DE DONNÉES (JSON) :\n${context}` },
          ...history,
          { role: "user", content: message },
        ],
      }),
    });

    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({ error: data?.error?.message || "Erreur OpenAI" });

    return res.status(200).json({ answer: data.choices?.[0]?.message?.content || "", model: data.model, usage: data.usage });
  } catch (e) {
    return res.status(502).json({ error: "Échec d'appel OpenAI : " + e.message });
  }
};
