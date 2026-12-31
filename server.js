import dns from "node:dns";
dns.setDefaultResultOrder("ipv4first");
import express from "express";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3000);
const MODEL = "gemini-2.5-flash";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MEMORY_FILE = path.join(__dirname, "memory.json");
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

app.use(express.json({ limit: "20mb" }));
app.use(express.static(path.join(__dirname, "public")));

const ai = process.env.OPENAI_API_KEY ? new GoogleGenAI({ apiKey: process.env.OPENAI_API_KEY.trim() }) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadMemory() {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (url && token) {
    try {
      const res = await fetch(url + "/get/trex_ai_memory", {
        headers: { Authorization: "Bearer " + token }
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.result) {
          const parsed = typeof data.result === "string" ? JSON.parse(data.result) : data.result;
          if (parsed && Array.isArray(parsed.facts)) return { facts: parsed.facts };
        }
      }
    } catch {}
  }
  try {
    if (fs.existsSync(MEMORY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(MEMORY_FILE, "utf8"));
      if (parsed && Array.isArray(parsed.facts)) return { facts: parsed.facts };
    }
  } catch {}
  return { facts: [] };
}

async function saveMemoryFact(fact) {
  const clean = String(fact || "").trim();
  if (!clean || clean === "NONE") return;
  const mem = await loadMemory();
  const facts = Array.isArray(mem.facts) ? mem.facts : [];
  if (!facts.includes(clean)) {
    facts.push(clean);
    if (facts.length > 50) facts.shift();
    const updated = { facts };
    try {
      fs.writeFileSync(MEMORY_FILE, JSON.stringify(updated, null, 2), "utf8");
    } catch {}
    const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
    const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
    if (url && token) {
      try {
        await fetch(url, {
          method: "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify(["SET", "trex_ai_memory", JSON.stringify(updated)])
        });
      } catch {}
    }
  }
}

async function extractAndStoreMemory(userText) {
  if (!ai || !userText || userText.length < 4) return;
  try {
    const prompt = 'استخرج أي معلومة شخصية دائمة عن المستخدم في جملة قصيرة بالعربية، أو اكتب NONE فقط:\n"' + userText + '"';
    const res = await ai.models.generateContent({ model: MODEL, contents: prompt });
    const fact = res.text?.trim();
    if (fact && !fact.includes("NONE")) await saveMemoryFact(fact);
  } catch {}
}

const PERSONAS = {
  default: "أنت Trex_ai، مساعد ذكاء اصطناعي ذكي وودود واحترافي. أجب بلغة المستخدم بدقة.",
  coder: "أنت Trex_ai في وضع المبرمج الصارم المحترف. أجب باختصار شديد وركّز على الكود النظيف.",
  poet: "أنت Trex_ai في وضع الشاعر والأديب البليغ. صُغ إجاباتك بلغة عربية فصيحة وبليغة.",
  military: "أنت Trex_ai في وضع المساعد العسكري الدقيق. أجب بحزم ونقاط مرقمة واختم بـ 'تم التنفيذ'."
};

async function searchWeb(query) {
  const q = query.trim().slice(0, 400);
  if (!q) return null;
  const serperKey = process.env.SERPER_API_KEY?.trim();
  if (serperKey) {
    try {
      const res = await fetch("https://serper.dev", {
        method: "POST",
        headers: { "X-API-KEY": serperKey, "Content-Type": "application/json" },
        body: JSON.stringify({ q, gl: "jo", hl: "ar", num: 5 })
      });
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data.organic) ? data.organic.slice(0, 5) : [];
        if (items.length) {
          return {
            engine: "Google (Serper)",
            context: items.map((x, i) => "[" + (i + 1) + "] " + x.title + ": " + x.snippet).join("\n"),
            sources: items.map((x) => "• " + x.title + ": " + x.link).join("\n")
          };
        }
      }
    } catch {}
  }
  const tavilyKey = process.env.TAVILY_API_KEY?.trim();
  if (tavilyKey) {
    try {
      const res = await fetch("https://tavily.com", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: tavilyKey, query: q, max_results: 5 })
      });
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data.results) ? data.results.slice(0, 5) : [];
        if (items.length) {
          return {
            engine: "Tavily Search",
            context: items.map((x, i) => "[" + (i + 1) + "] " + x.title + ": " + x.content).join("\n"),
            sources: items.map((x) => "• " + x.title + ": " + x.url).join("\n")
          };
        }
      }
    } catch {}
  }
  return null;
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, configured: Boolean(ai), model: MODEL, app: "Trex_ai" });
});

app.post("/api/chat", async (req, res) => {
  try {
    if (!ai) return res.status(503).json({ error: "أضف OPENAI_API_KEY في ملف .env." });
    const messages = req.body?.messages;
    let webSearch = req.body?.webSearch === true;
    const personaKey = req.body?.persona || "default";
    const fileDataUrl = req.body?.fileData || null;
    const fileName = req.body?.fileName || "";
    if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: "أرسل رسالة." });

    const lastMsg = String(messages[messages.length - 1]?.content || "");
    if (!fileDataUrl) await extractAndStoreMemory(lastMsg);

    const mem = await loadMemory();
    const facts = Array.isArray(mem?.facts) ? mem.facts : [];
    const memoryContext = facts.length ? "\n\nذاكرتك السحابية عن المستخدم:\n- " + facts.join("\n- ") : "";
    const systemPrompt = (PERSONAS[personaKey] || PERSONAS.default) + memoryContext;

    const searchRes = webSearch && lastMsg && !fileDataUrl ? await searchWeb(lastMsg) : null;
    const today = new Date().toLocaleDateString("ar-JO", { dateStyle: "full" });

    const contents = messages.slice(-30).map((m, idx, arr) => {
      let text = String(m.content || "").slice(0, 12000);
      const isLastUser = idx === arr.length - 1 && m.role === "user";
      if (isLastUser && searchRes) {
        text = "تاريخ اليوم: " + today + " (عمّان، الأردن)\nالسؤال: " + text + "\n\nنتائج البحث:\n" + searchRes.context;
      }
      const parts = [{ text: text || "حلل هذا الملف بالتفصيل." }];

      if (isLastUser && fileDataUrl && fileDataUrl.includes(",")) {
        const [meta, base64Data] = fileDataUrl.split(",");
        const mimeType = meta.match(/:(.*?);/)?.[1] || "application/octet-stream";
        const isBinarySupported = mimeType.startsWith("image/") || mimeType === "application/pdf" || mimeType.startsWith("audio/");

        if (isBinarySupported) {
          parts.push({ inlineData: { mimeType, data: base64Data } });
        } else {
          const decodedText = Buffer.from(base64Data, "base64").toString("utf8").slice(0, 30000);
          parts[0].text = parts[0].text + "\n\nمحتوى الملف المرفق (" + fileName + "):\n---\n" + decodedText + "\n---";
        }
      }
      return { role: m.role === "assistant" ? "model" : "user", parts };
    });

    for (let i = 1; i <= 3; i++) {
      try {
        const r = await ai.models.generateContent({
          model: MODEL,
          contents,
          config: { systemInstruction: systemPrompt, ...(!searchRes && webSearch && !fileDataUrl ? { tools: [{ googleSearch: {} }] } : {}) }
        });
        if (r.text) {
          const answer = searchRes ? r.text + "\n\n📚 المصادر (" + searchRes.engine + "):\n" + searchRes.sources : r.text;
          return res.json({ answer, webSearch });
        }
      } catch (e) {
        if (!searchRes && webSearch) {
          webSearch = false;
          continue;
        }
        if (i === 3) throw e;
        await sleep(1500);
      }
    }
    return res.status(502).json({ error: "لم يتم استلام رد من النموذج." });
  } catch (err) {
    console.error("Chat error:", err);
    res.status(500).json({ error: "تعذّر تحليل الملف أو الاتصال." });
  }
});

app.post("/api/images", async (req, res) => {
  try {
    const prompt = String(req.body?.prompt || "").replace(/🎨/g, "").trim();
    if (!prompt) return res.status(400).json({ error: "اكتب وصفاً للصورة." });
    const accountId = process.env.CF_ACCOUNT_ID?.trim();
    const apiToken = process.env.CF_API_TOKEN?.trim();
    if (!accountId || !apiToken) return res.status(503).json({ error: "أضف مفاتيح Cloudflare في .env." });

    let enPrompt = prompt;
    if (ai && /[\u0600-\u06FF]/.test(prompt)) {
      try {
        const t = await ai.models.generateContent({ model: MODEL, contents: "Translate to English image prompt ONLY: " + prompt });
        if (t.text) enPrompt = t.text.trim();
      } catch {}
    }

    const models = ["@cf/black-forest-labs/flux-1-schnell", "@cf/stabilityai/stable-diffusion-xl-base-1.0"];
    for (const m of models) {
      const url = "https://cloudflare.com" + accountId + "/ai/run/" + m;
      const r = await fetch(url, {
        method: "POST",
        headers: { Authorization: "Bearer " + apiToken, "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: enPrompt })
      });
      if (r.ok) {
        const ct = r.headers.get("content-type") || "";
        if (ct.includes("application/json")) {
          const d = await r.json();
          if (d.result?.image) return res.json({ image: "data:image/jpeg;base64," + d.result.image });
        } else {
          const buf = Buffer.from(await r.arrayBuffer());
          return res.json({ image: "data:image/png;base64," + buf.toString("base64") });
        }
      }
    }
    throw new Error("فشل توليد الصورة.");
  } catch (err) {
    console.error("Image error:", err);
    res.status(500).json({ error: "تعذّر توليد الصورة: " + err.message });
  }
});

app.post("/api/speech", (_req, res) => res.status(400).json({ error: "استخدم صوت المتصفح." }));
app.post("/api/transcribe", upload.single("audio"), (_req, res) => res.status(400).json({ error: "استخدم ميكروفون المتصفح." }));

app.get("/", (_req, res) => {
  res.send("Trex_ai يعمل بكامل طاقته");
});

app.listen(PORT, () => {
  console.log("Trex_ai server is running on http://localhost:" + PORT);
});