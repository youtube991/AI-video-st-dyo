import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
const API = "https://gen.pollinations.ai";
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

const projects = new Map();
const jobs = new Map();
const getKey = () => process.env.POLLINATIONS_API_KEY || "";
const headers = () => ({ Authorization: `Bearer ${getKey()}` });
// Safety lock: paid/credit-based provider calls are disabled by product policy.
const requireKey = (res) => {
  res.status(410).json({ error: "Ücretli veya kredi tüketen üretim servisleri bu uygulamada kapalı. Ücretsiz yerel üretim motoru hazırlanıyor." });
  return false;
};
async function pollinations(pathname, options = {}) {
  const response = await fetch(`${API}${pathname}`, { ...options, headers: { ...headers(), ...(options.headers || {}) } });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`AI sağlayıcı hatası (${response.status}): ${detail.slice(0, 400)}`);
  }
  return response;
}

app.get("/api/health", (_req, res) => res.json({ ok: true, app: "AI Video Studio", version: "0.2.0" }));

app.get("/api/config", (_req, res) => {
  res.json({
    textProviderConfigured: false,
    videoProviderConfigured: false,
    voiceProviderConfigured: false,
    assemblyConfigured: false,
    paidProvidersEnabled: false,
    freeLocalEngineReady: false,
    appName: "AI Video Studio",
    provider: null,
    mode: "free-only"
  });
});

app.get("/api/models", async (_req, res) => {
  if (!requireKey(res)) return;
  try {
    const [text, video, audio] = await Promise.all([
      pollinations("/text/models").then(r => r.json()),
      pollinations("/video/models").then(r => r.json()),
      pollinations("/audio/models").then(r => r.json())
    ]);
    res.json({ text, video, audio });
  } catch (error) { res.status(502).json({ error: error.message }); }
});

app.post("/api/projects", (req, res) => {
  const { prompt, duration = 30, aspectRatio = "9:16", language = "tr" } = req.body || {};
  if (!prompt || typeof prompt !== "string" || prompt.trim().length < 8) {
    return res.status(400).json({ error: "Lütfen en az 8 karakterlik bir video fikri yaz." });
  }
  const project = {
    id: crypto.randomUUID(), prompt: prompt.trim(),
    duration: Math.min(Math.max(Number(duration) || 30, 10), 600),
    aspectRatio: aspectRatio === "16:9" ? "16:9" : "9:16",
    language, status: "draft", scenes: [], createdAt: new Date().toISOString()
  };
  projects.set(project.id, project);
  res.status(201).json(project);
});

app.post("/api/projects/:id/plan", async (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  if (!requireKey(res)) return;
  if (req.body?.confirmPaidGeneration !== true) return res.status(400).json({ error: "Senaryo oluşturma isteği de sağlayıcı kredisi kullanabilir; önce onay gerekli." });
  try {
    const response = await pollinations("/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-5.4-nano",
        messages: [
          { role: "system", content: "You are a professional film director and screenplay writer. Return ONLY valid JSON with keys title, logline, narration, scenes. scenes is an array of 5-12 objects, each with scene_number, duration_seconds, visual_prompt, narration, sound_design. Write in the requested language. Keep characters visually consistent and prompts cinematic. Scene durations should sum close to requested duration." },
          { role: "user", content: JSON.stringify({ idea: project.prompt, duration_seconds: project.duration, aspect_ratio: project.aspectRatio, language: project.language }) }
        ],
        temperature: 0.7
      })
    });
    const data = await response.json();
    const raw = data.choices?.[0]?.message?.content || "";
    const cleaned = raw.replace(/^```json\s*/i, "").replace(/\s*```$/, "");
    const plan = JSON.parse(cleaned);
    if (!Array.isArray(plan.scenes) || !plan.scenes.length) throw new Error("AI geçerli sahne planı döndürmedi.");
    project.plan = plan;
    project.scenes = plan.scenes.map((scene, index) => ({ ...scene, status: "planned", scene_number: scene.scene_number || index + 1 }));
    project.status = "planned";
    res.json({ id: project.id, title: plan.title, logline: plan.logline, scenes: project.scenes });
  } catch (error) { res.status(502).json({ error: error.message }); }
});

// Paid media generation is deliberately gated by explicit user confirmation.
app.post("/api/projects/:id/generate-scenes", async (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  if (!requireKey(res)) return;
  if (req.body?.confirmPaidGeneration !== true) return res.status(400).json({ error: "Üretimden önce olası sağlayıcı ücretlerini onaylamalısın." });
  if (!process.env.POLLINATIONS_VIDEO_MODEL) return res.status(503).json({ error: "Henüz video modeli seçilmedi. Önce /api/models listesinden uygun modeli belirleyip Render ortam değişkeni POLLINATIONS_VIDEO_MODEL olarak ayarlamalıyız." });
  if (!project.scenes?.length) return res.status(409).json({ error: "Önce senaryo ve sahne planı oluştur." });
  if (project.generationStarted) return res.status(409).json({ error: "Bu proje için üretim zaten başlatıldı." });

  project.generationStarted = true;
  project.status = "generating";
  project.scenes.forEach(scene => { scene.status = "queued"; });
  res.status(202).json({ message: "Sahne video işleri kuyruğa alındı.", projectId: project.id, sceneCount: project.scenes.length, warning: "Her sahne ayrı sağlayıcı isteğidir ve ücret doğurabilir." });

  // Run one scene at a time to avoid a burst of unexpected charges.
  (async () => {
    for (const scene of project.scenes) {
      scene.status = "submitting";
      try {
        const prompt = `${scene.visual_prompt}. Consistent characters and visual style. Aspect ratio ${project.aspectRatio}.`;
        const url = new URL(`/video/${encodeURIComponent(prompt)}`, API);
        url.searchParams.set("model", process.env.POLLINATIONS_VIDEO_MODEL);
        url.searchParams.set("duration", String(Math.min(8, Math.max(4, Number(scene.duration_seconds) || 5))));
        const response = await fetch(url, { headers: { ...headers(), Prefer: "respond-async" } });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || `Video API ${response.status}`);
        if (response.status === 202 && payload.id) {
          scene.jobId = payload.id;
          scene.status = "processing";
          jobs.set(payload.id, { projectId: project.id, sceneNumber: scene.scene_number, status: "processing" });
          let state = "processing";
          for (let attempt = 0; attempt < 120; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 5000));
            const statusResponse = await fetch(`${API}/v1/jobs/${payload.id}`, { headers: headers() });
            const statusData = await statusResponse.json().catch(() => ({}));
            state = statusData.status;
            if (state === "succeeded") {
              scene.videoUrl = statusData.result_url || `${API}/v1/jobs/${payload.id}/result`;
              scene.status = "succeeded"; jobs.set(payload.id, { ...jobs.get(payload.id), status: "succeeded", resultUrl: scene.videoUrl }); break;
            }
            if (state === "failed") throw new Error(statusData.error || "Sahne üretimi başarısız.");
          }
          if (scene.status !== "succeeded") throw new Error("Video üretimi zaman aşımına uğradı.");
        } else if (response.ok && payload.url) {
          scene.videoUrl = payload.url; scene.status = "succeeded";
        } else {
          throw new Error("Sağlayıcı video sonucu döndürmedi.");
        }
      } catch (error) { scene.status = "failed"; scene.error = error.message; }
    }
    project.status = project.scenes.every(s => s.status === "succeeded") ? "scenes_ready" : "partial_or_failed";
  })();
});

app.post("/api/projects/:id/voice", async (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  if (!requireKey(res)) return;
  if (req.body?.confirmPaidGeneration !== true) return res.status(400).json({ error: "Ses üretimi sağlayıcı ücreti doğurabilir; önce onay gerekli." });
  const input = String(req.body?.text || project.plan?.narration || "").trim();
  if (!input) return res.status(400).json({ error: "Seslendirilecek metin bulunamadı." });
  try {
    const response = await pollinations("/v1/audio/speech", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: process.env.POLLINATIONS_TTS_MODEL || "openai/tts-1", input, voice: req.body?.voice || "alloy", response_format: "mp3" })
    });
    const audio = Buffer.from(await response.arrayBuffer());
    res.setHeader("Content-Type", response.headers.get("content-type") || "audio/mpeg");
    res.setHeader("Content-Disposition", `attachment; filename="ai-video-studio-${project.id}.mp3"`);
    res.send(audio);
  } catch (error) { res.status(502).json({ error: error.message }); }
});

app.get("/api/projects/:id", (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  res.json(project);
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`AI Video Studio listening on ${PORT}`));
