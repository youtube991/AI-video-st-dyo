import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

const projects = new Map();

app.get("/api/health", (_req, res) => res.json({ ok: true, app: "AI Video Studio", version: "0.5.0" }));
app.get("/api/config", (_req, res) => res.json({
  mode: "free-only",
  paidProvidersEnabled: false,
  freeStoryboardReady: true,
  browserVideoExportReady: true,
  exportFormat: "webm",
  appName: "AI Video Studio",
  generationPipeline: process.env.AGNES_API_KEY ? "agnes-real-video" : "provider-key-required",
  supportedStyles: ["auto", "realistic", "3d-animation", "anime", "2d-cartoon", "stick-figure", "storybook"],
  actualAiMediaGeneration: Boolean(process.env.AGNES_API_KEY),
  videoProvider: "Agnes AI Video 2.5 Flash",
  videoProviderConfigured: Boolean(process.env.AGNES_API_KEY),
  planningMode: "deterministic-segmentation",
  projectStorage: "in-memory",
  audioGenerationReady: false,
  speechGenerationReady: true,
  speechProvider: "Microsoft Edge Read Aloud (Edge TTS)",
  musicGenerationReady: false,
  soundEffectsGenerationReady: false,
  imageGenerationReady: false,
  videoGenerationReady: Boolean(process.env.AGNES_API_KEY)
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


async function agnesCall(path, options = {}) {
  const key = process.env.AGNES_API_KEY;
  if (!key) {
    const error = new Error("Gerçek AI video üretimi için Render ortamına AGNES_API_KEY eklenmeli.");
    error.status = 503;
    throw error;
  }
  const response = await fetch("https://apihub.agnes-ai.com" + path, {
    ...options,
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(25000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || data.message || ("Agnes API HTTP " + response.status));
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

async function submitAgnesScene(project, sceneIndex) {
  const scene = project.scenes[sceneIndex];
  project.aiGeneration = { ...(project.aiGeneration || {}), currentScene: sceneIndex, status: "starting" };
  const seconds = String(Math.min(12, Math.max(4, Math.round(Number(scene.duration_seconds) || 5))));
  const aspect = project.aspectRatio === "9:16" ? "9:16" : "16:9";
  const prompt = [
    scene.visual_prompt,
    "Visual style: " + (scene.visual_style_description || "cinematic"),
    "Maintain the same character identity, face, clothing, colors and proportions as described throughout this clip.",
    "Create a real moving video shot, not a still image, title card, slideshow or text overlay."
  ].join(" ");
  const result = await agnesCall("/v1/videos", {
    method: "POST",
    body: JSON.stringify({
      model: "agnes-video-2.5-flash",
      prompt,
      mode: "text",
      seconds,
      size: "720P",
      aspect_ratio: aspect
    })
  });
  const videoId = result.video_id || result.task_id || result.id;
  if (!videoId) throw new Error("Video sağlayıcısı görev kimliği döndürmedi.");
  project.aiGeneration = {
    ...(project.aiGeneration || {}),
    status: "generating",
    currentScene: sceneIndex,
    currentVideoId: videoId,
    model: "agnes-video-2.5-flash",
    clips: project.aiGeneration?.clips || [],
    updatedAt: new Date().toISOString(),
    error: null
  };
}

app.post("/api/projects/:id/generate-ai", async (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  if (!process.env.AGNES_API_KEY) {
    return res.status(503).json({
      error: "Gerçek AI video motoru bağlanmaya hazır; ancak AGNES_API_KEY henüz Render ortamına eklenmedi.",
      setupRequired: true
    });
  }
  if (!project.scenes.length) return res.status(400).json({ error: "Önce sahne taslağını oluştur." });
  const state = project.aiGeneration;
  if (state && !["failed", "queue_full"].includes(state.status)) {
    return res.status(409).json({ error: "Bu proje için AI video üretimi zaten başlatılmış.", generation: state });
  }
  try {
    const nextIndex = state ? (Number(state.currentScene) || 0) : 0;
    project.aiGeneration = { status: "starting", currentScene: nextIndex, clips: state?.clips || [], startedAt: state?.startedAt || new Date().toISOString() };
    await submitAgnesScene(project, nextIndex);
    res.status(202).json({ generation: project.aiGeneration });
  } catch (error) {
    const queueFull = error.status === 503 && /queue_full|busy/i.test(JSON.stringify(error.data || {}) + error.message);
    project.aiGeneration = {
      status: queueFull ? "queue_full" : "failed",
      currentScene: state?.currentScene || 0,
      clips: state?.clips || [],
      error: queueFull ? "Ücretsiz video kuyruğu şu anda yoğun. Biraz sonra yeniden deneyebilirsin." : error.message,
      updatedAt: new Date().toISOString()
    };
    res.status(error.status || 502).json({ error: project.aiGeneration.error, generation: project.aiGeneration });
  }
});

app.get("/api/projects/:id/generation", async (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  const state = project.aiGeneration;
  if (!state) return res.status(404).json({ error: "Bu proje için AI üretimi başlatılmadı." });
  if (state.status !== "generating") return res.json({ generation: state, totalScenes: project.scenes.length });

  try {
    const query = new URLSearchParams({ video_id: state.currentVideoId, model_name: state.model || "agnes-video-2.5-flash" });
    const status = await agnesCall("/agnesapi?" + query.toString(), { method: "GET" });
    const upstreamStatus = String(status.status || "").toLowerCase();
    if (upstreamStatus === "completed" || upstreamStatus === "success" || upstreamStatus === "succeeded") {
      const videoUrl = status.video_url || status.url || status.output?.url;
      if (!videoUrl) throw new Error("Video tamamlandı ancak indirme adresi alınamadı.");
      state.clips = [...(state.clips || []), {
        sceneNumber: state.currentScene + 1,
        videoUrl,
        durationSeconds: project.scenes[state.currentScene].duration_seconds,
        completedAt: new Date().toISOString()
      }];
      const nextIndex = state.currentScene + 1;
      if (nextIndex >= project.scenes.length) {
        state.status = "completed";
        state.currentVideoId = null;
        state.completedAt = new Date().toISOString();
      } else {
        await submitAgnesScene(project, nextIndex);
      }
    } else if (upstreamStatus === "failed" || upstreamStatus === "error") {
      state.status = "failed";
      state.error = status.error || status.message || "AI video üretimi başarısız oldu.";
    } else {
      state.progress = status.progress ?? state.progress ?? null;
      state.upstreamStatus = upstreamStatus || "processing";
    }
    state.updatedAt = new Date().toISOString();
    res.json({ generation: state, totalScenes: project.scenes.length });
  } catch (error) {
    state.status = error.status === 503 ? "queue_full" : "failed";
    state.error = error.message;
    state.updatedAt = new Date().toISOString();
    res.status(error.status || 502).json({ generation: state, error: state.error, totalScenes: project.scenes.length });
  }
});


app.get("/api/projects/:id/clips/:index", async (req, res) => {
  const project = projects.get(req.params.id);
  const index = Number(req.params.index);
  const clip = project?.aiGeneration?.clips?.[index];
  if (!clip?.videoUrl) return res.status(404).json({ error: "Video klibi bulunamadı." });
  try {
    const url = new URL(clip.videoUrl);
    if (url.protocol !== "https:") return res.status(400).json({ error: "Geçersiz video adresi." });
    const upstream = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!upstream.ok) return res.status(502).json({ error: "Video dosyası sağlayıcıdan alınamadı." });
    const contentType = upstream.headers.get("content-type") || "video/mp4";
    const bytes = Buffer.from(await upstream.arrayBuffer());
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", bytes.length);
    res.setHeader("Cache-Control", "private, max-age=300");
    res.send(bytes);
  } catch (error) {
    res.status(502).json({ error: "Video klibi alınamadı: " + error.message });
  }
});


const ttsVoices = {
  "tr-TR-AhmetNeural": "Türkçe erkek",
  "tr-TR-EmelNeural": "Türkçe kadın",
  "en-US-GuyNeural": "İngilizce erkek",
  "en-US-JennyNeural": "İngilizce kadın"
};
async function synthesizeSpeech(text, voice) {
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 15000, synthesisTimeoutMs: 90000 });
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(text);
  const chunks = [];
  for await (const chunk of audioStream) chunks.push(Buffer.from(chunk));
  const audio = Buffer.concat(chunks);
  if (!audio.length) throw new Error("Ses sağlayıcısı boş ses dosyası döndürdü.");
  return audio;
}
app.post("/api/projects/:id/tts/:index", async (req, res) => {
  const project = projects.get(req.params.id);
  const index = Number(req.params.index);
  const scene = project?.scenes?.[index];
  if (!scene) return res.status(404).json({ error: "Sahne bulunamadı." });
  const text = String(req.body?.text || scene.narration || "").trim();
  const voice = String(req.body?.voice || "tr-TR-AhmetNeural");
  if (!text || text.length > 5000) return res.status(400).json({ error: "Ses metni 1–5000 karakter arasında olmalı." });
  if (!Object.hasOwn(ttsVoices, voice)) return res.status(400).json({ error: "Desteklenmeyen ses seçimi." });
  try {
    const audio = await synthesizeSpeech(text, voice);
    project.audioTracks ||= [];
    project.audioTracks[index] = { audio, voice, text, contentType: "audio/mpeg", createdAt: new Date().toISOString() };
    res.json({ ok: true, sceneNumber: index + 1, voice: ttsVoices[voice], audioUrl: "/api/projects/" + project.id + "/tts/" + index, bytes: audio.length });
  } catch (error) {
    console.error("Edge TTS error:", error.message);
    res.status(502).json({ error: "Ücretsiz seslendirme servisi şu anda yanıt vermedi. Biraz sonra tekrar dene." });
  }
});
app.get("/api/projects/:id/tts/:index", (req, res) => {
  const project = projects.get(req.params.id);
  const index = Number(req.params.index);
  const track = project?.audioTracks?.[index];
  if (!track?.audio) return res.status(404).json({ error: "Bu sahne için seslendirme henüz oluşturulmadı." });
  res.setHeader("Content-Type", track.contentType);
  res.setHeader("Content-Length", track.audio.length);
  res.setHeader("Content-Disposition", 'inline; filename="scene-' + (index + 1) + '-narration.mp3"');
  res.setHeader("Cache-Control", "private, max-age=300");
  res.send(track.audio);
});

app.get("/api/projects/:id", (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  res.json(project);
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`AI Video Studio listening on ${PORT}`));
