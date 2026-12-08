import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

const projects = new Map();

app.get("/api/health", (_req, res) => res.json({ ok: true, app: "AI Video Studio", version: "0.3.0" }));
app.get("/api/config", (_req, res) => res.json({
  mode: "free-only",
  paidProvidersEnabled: false,
  freeStoryboardReady: true,
  browserVideoExportReady: true,
  exportFormat: "webm",
  appName: "AI Video Studio",
  generationPipeline: "preparation-only",
  supportedStyles: ["auto", "realistic", "3d-animation", "anime", "2d-cartoon", "stick-figure", "storybook"],
  actualAiMediaGeneration: false
}));

app.post("/api/projects", (req, res) => {
  const { prompt, duration = 30, aspectRatio = "9:16", language = "tr", visualStyle = "auto" } = req.body || {};
  if (typeof prompt !== "string" || prompt.trim().length < 8) {
    return res.status(400).json({ error: "Lütfen en az 8 karakterlik bir video fikri yaz." });
  }
  const project = {
    id: crypto.randomUUID(),
    prompt: prompt.trim(),
    duration: Math.min(Math.max(Number(duration) || 30, 10), 600),
    aspectRatio: aspectRatio === "16:9" ? "16:9" : "9:16",
    language,
    visualStyle: ["auto", "realistic", "3d-animation", "anime", "2d-cartoon", "stick-figure", "storybook"].includes(visualStyle) ? visualStyle : "auto",
    status: "draft",
    scenes: [],
    createdAt: new Date().toISOString()
  };
  projects.set(project.id, project);
  res.status(201).json(project);
});

// Deterministic, local storyboard: no external AI provider, API key, or credits.
app.post("/api/projects/:id/plan-free", (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });

  const sentences = project.prompt
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(Boolean);
  const sceneCount = Math.min(8, Math.max(4, Math.min(sentences.length || 1, Math.ceil(project.duration / 12))));
  const chunks = Array.from({ length: sceneCount }, (_, i) => {
    const start = Math.floor(i * sentences.length / sceneCount);
    const end = Math.max(start + 1, Math.floor((i + 1) * sentences.length / sceneCount));
    return sentences.slice(start, end).join(" ") || project.prompt;
  });
  const styleLabels = {
    auto: "Kullanıcı komutuna göre seçilecek görsel stil",
    realistic: "Fotogerçekçi sinematik görüntü",
    "3d-animation": "3D animasyon",
    anime: "Anime",
    "2d-cartoon": "2D çizgi film",
    "stick-figure": "Çöp adam çizimi",
    storybook: "Hikâye kitabı / suluboya illüstrasyonu"
  };
  const styleLabel = styleLabels[project.visualStyle] || styleLabels.auto;
  const base = Math.floor(project.duration / sceneCount);
  let remainder = project.duration - base * sceneCount;
  project.scenes = chunks.map((text, i) => ({
    scene_number: i + 1,
    duration_seconds: base + (remainder-- > 0 ? 1 : 0),
    title: ["Giriş", "Hikâyenin başlangıcı", "İlk gelişme", "Yeni bir an", "Dönüm noktası", "Sonuç", "Kapanış", "Final"][i] || `Sahne ${i + 1}`,
    visual_style: project.visualStyle,
    visual_style_description: styleLabel,
    visual_prompt: text + " Görsel stil: " + styleLabel + ". Aynı karakter tasarımını ve kıyafetleri tüm sahnelerde koru.",
    narration: text,
    character_continuity: "Karakterlerin yüzü, yaşı, kıyafeti, renkleri ve ayırt edici özellikleri sahneler boyunca değişmemeli.",
    camera_direction: "Hikâyeye uygun plan, kamera açısı ve hareketi belirlenmeli.",
    status: "planned"
  }));
  project.status = "planned";
  res.json({ id: project.id, title: "Ücretsiz video taslağı", scenes: project.scenes, exportFormat: "webm" });
});

app.get("/api/projects/:id", (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  res.json(project);
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`AI Video Studio listening on ${PORT}`));
