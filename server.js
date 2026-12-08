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

app.get("/api/health", (_req, res) => res.json({ ok: true, app: "AI Video Studio", version: "0.4.0" }));
app.get("/api/config", (_req, res) => res.json({
  mode: "free-only",
  paidProvidersEnabled: false,
  freeStoryboardReady: true,
  browserVideoExportReady: true,
  exportFormat: "webm",
  appName: "AI Video Studio",
  generationPipeline: "preparation-only",
  supportedStyles: ["auto", "realistic", "3d-animation", "anime", "2d-cartoon", "stick-figure", "storybook"],
  actualAiMediaGeneration: false,
  planningMode: "deterministic-segmentation",
  projectStorage: "in-memory",
  audioGenerationReady: false,
  imageGenerationReady: false,
  videoGenerationReady: false
}));

app.post("/api/projects", (req, res) => {
  const { prompt, duration = 30, aspectRatio = "9:16", language = "tr", visualStyle = "auto" } = req.body || {};
  if (typeof prompt !== "string" || prompt.trim().length < 8) {
    return res.status(400).json({ error: "Lütfen en az 8 karakterlik bir video fikri yaz." });
  }
  if (prompt.trim().length > 10000) {
    return res.status(400).json({ error: "Video fikri en fazla 10.000 karakter olabilir." });
  }
  const project = {
    id: crypto.randomUUID(),
    prompt: prompt.trim(),
    duration: Math.min(Math.max(Number(duration) || 30, 10), 600),
    aspectRatio: aspectRatio === "16:9" ? "16:9" : "9:16",
    language: ["tr", "en"].includes(language) ? language : "tr",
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

  const normalizedPrompt = project.prompt.replace(/\s+/g, " ").trim();
  const sceneCount = Math.min(8, Math.max(4, Math.ceil(project.duration / 12)));
  // Rule-based segmentation only; it is not an AI-written screenplay.
  let chunks = normalizedPrompt
    .split(/(?<=[.!?;])\s+|,\s+(?=(?:ve|sonra|ardından|derken|fakat|ancak)\b)/i)
    .map(part => part.trim())
    .filter(Boolean);
  if (chunks.length < sceneCount) {
    const words = normalizedPrompt.split(" ");
    const perScene = Math.ceil(words.length / sceneCount);
    chunks = Array.from({ length: sceneCount }, (_, i) =>
      words.slice(i * perScene, Math.min(words.length, (i + 1) * perScene)).join(" ")
    ).filter(Boolean);
  } else if (chunks.length > sceneCount) {
    chunks = Array.from({ length: sceneCount }, (_, i) => {
      const from = Math.floor(i * chunks.length / sceneCount);
      const to = Math.floor((i + 1) * chunks.length / sceneCount);
      return chunks.slice(from, Math.max(from + 1, to)).join(" ");
    });
  }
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
  const actualSceneCount = chunks.length;
  const base = Math.floor(project.duration / actualSceneCount);
  let remainder = project.duration - base * actualSceneCount;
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
    planning_mode: "deterministic-segmentation",
    status: "planned"
  }));
  project.status = "planned";
  res.json({ id: project.id, title: "Ücretsiz sahne taslağı", scenes: project.scenes, exportFormat: "webm", actualAiMediaGeneration: false });
});

app.get("/api/projects/:id", (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  res.json(project);
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`AI Video Studio listening on ${PORT}`));
