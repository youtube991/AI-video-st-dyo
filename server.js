import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import ffmpegPath from "ffmpeg-static";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { createFreeVideoJob, getFreeVideoJob, getFreeVideoEngineStatus } from "./free-video-engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: "1mb" }));
app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "public", "chat.html")));
app.use(express.static(path.join(__dirname, "public")));

const projects = new Map();
const exports = new Map();

app.get("/api/health", (_req, res) => res.json({ ok: true, app: "AI Video Studio", version: "0.6.0" }));
app.get("/api/config", (_req, res) => res.json({
  mode: "free-only",
  paidProvidersEnabled: false,
  freeStoryboardReady: true,
  browserVideoExportReady: false,
  serverVideoExportReady: Boolean(ffmpegPath),
  exportFormat: "mp4",
  appName: "AI Video Studio",
  generationPipeline: process.env.AGNES_API_KEY ? "agnes-real-video" : "provider-key-required",
  supportedStyles: ["auto", "realistic", "3d-animation", "anime", "2d-cartoon", "stick-figure", "storybook"],
  actualAiMediaGeneration: Boolean(process.env.AGNES_API_KEY),
  videoProvider: "Agnes AI Video 2.5 Flash",
  videoProviderConfigured: Boolean(process.env.AGNES_API_KEY),
  planningMode: "deterministic-segmentation",
  projectStorage: "in-memory",
  audioGenerationReady: true,
  speechGenerationReady: true,
  speechProvider: "Microsoft Edge Read Aloud (Edge TTS)",
  musicGenerationReady: true,
  musicProvider: "Original procedural soundtrack generated locally with FFmpeg; no API or credits",
  soundEffectsGenerationReady: true,
  soundEffectsProvider: "Automatic scene-aware synthesized effects generated locally with FFmpeg; no API or credits",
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
  const sceneCount = Math.min(75, Math.max(1, Math.ceil(project.duration / 5)));
  // Rule-based segmentation only; it is not an AI-written screenplay.
  let chunks = normalizedPrompt
    .split(/(?<=[.!?;])\s+|,\s+(?=(?:ve|sonra|ardından|derken|fakat|ancak)\b)/i)
    .map(part => part.trim())
    .filter(Boolean);
  if (chunks.length < sceneCount) {
    const words = normalizedPrompt.split(" ");
    chunks = Array.from({ length: sceneCount }, (_, i) => {
      const from = Math.floor(i * words.length / sceneCount);
      const to = Math.floor((i + 1) * words.length / sceneCount);
      return words.slice(from, to).join(" ") || normalizedPrompt;
    });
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
  const actualSceneCount = sceneCount;
  const base = Math.floor(project.duration / actualSceneCount);
  let remainder = project.duration - base * actualSceneCount;
  project.scenes = chunks.map((text, i) => ({
    scene_number: i + 1,
    duration_seconds: base + (remainder-- > 0 ? 1 : 0),
    title: ["Giriş", "Hikâyenin başlangıcı", "İlk gelişme", "Yeni bir an", "Dönüm noktası", "Sonuç", "Kapanış", "Final"][i] || `Sahne ${i + 1}`,
    visual_style: project.visualStyle,
    visual_style_description: styleLabel,
    visual_prompt: text + " Görsel stil: " + styleLabel + ". Bu, toplam " + actualSceneCount + " kliplik videonun " + (i + 1) + ". klibidir. Aynı karakter tasarımını, yüzü ve kıyafetleri tüm kliplerde koru. Bu klipte farklı bir kamera planı ve doğal hareket kullan.",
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
    const temporaryBusy = error.status === 503 && /queue_full|busy/i.test(JSON.stringify(error.data || {}) + error.message);
    state.updatedAt = new Date().toISOString();
    if (temporaryBusy && state.currentVideoId) {
      // The task was already accepted; a busy status poll must never trigger a duplicate submission.
      state.status = "generating";
      state.pollWarning = "Agnes durum sorgusu geçici olarak yoğun. Mevcut video görevi korunuyor; tekrar sorgulanacak.";
      res.json({ generation: state, totalScenes: project.scenes.length });
      return;
    }
    state.status = "failed";
    state.error = error.message;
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


function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error("FFmpeg motoru sunucuda bulunamadı."));
    const child = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-12000); });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error("FFmpeg işlemi başarısız: " + stderr.slice(-2500))));
  });
}
function srtStamp(seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor(ms % 3600000 / 60000);
  const sec = Math.floor(ms % 60000 / 1000), milli = ms % 1000;
  return [h,m,sec].map(v => String(v).padStart(2,"0")).join(":") + "," + String(milli).padStart(3,"0");
}
async function downloadProviderClip(url, destination) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new Error("Güvenli olmayan video adresi reddedildi.");
  const response = await fetch(parsed, { signal: AbortSignal.timeout(120000) });
  if (!response.ok || !response.body) throw new Error("Agnes video klibi indirilemedi (HTTP " + response.status + ").");
  const length = Number(response.headers.get("content-length") || 0);
  if (length > 350 * 1024 * 1024) throw new Error("Bir sahne dosyası güvenli indirme sınırını aşıyor.");
  await pipeline(Readable.fromWeb(response.body), (await import("node:fs")).createWriteStream(destination));
}

function chooseAudioMood(project) {
  const text = (project.prompt + " " + project.scenes.map(x => x.narration || "").join(" ")).toLowerCase();
  if (/korku|gerilim|gizem|tehlike|kovala|karanlık|suspense|horror|mystery/.test(text)) return "suspense";
  if (/aksiyon|savaş|kahraman|epik|macera|patlama|yarış|action|adventure|epic/.test(text)) return "epic";
  if (/komedi|eğlenc|neşe|mutlu|parti|dans|komik|comedy|happy|fun/.test(text)) return "happy";
  if (/romantik|aşk|sevgi|duygusal|hüzün|özlem|romance|love|emotional/.test(text)) return "emotional";
  return "cinematic";
}
async function generateBackgroundMusic(project, durationSeconds, destination) {
  const mood = chooseAudioMood(project);
  const chords = {
    cinematic: [[261.63,329.63,392.00,130.81],[220.00,261.63,329.63,110.00],[174.61,220.00,261.63,87.31],[196.00,246.94,293.66,98.00]],
    emotional: [[261.63,311.13,392.00,130.81],[220.00,261.63,329.63,110.00],[174.61,207.65,261.63,87.31],[196.00,233.08,293.66,98.00]],
    epic: [[130.81,196.00,261.63,65.41],[146.83,220.00,293.66,73.42],[110.00,164.81,220.00,55.00],[123.47,185.00,246.94,61.74]],
    happy: [[261.63,329.63,392.00,130.81],[293.66,369.99,440.00,146.83],[220.00,277.18,329.63,110.00],[246.94,311.13,369.99,123.47]],
    suspense: [[130.81,155.56,196.00,65.41],[138.59,164.81,207.65,69.30],[123.47,146.83,185.00,61.74],[116.54,138.59,174.61,58.27]]
  }[mood];
  const note = (slot, octave = 0) => {
    const vals = chords.map(c => c[slot] * (octave ? 2 : 1));
    return "if(eq(mod(floor(t/6),4),0)," + vals[0] + ",if(eq(mod(floor(t/6),4),1)," + vals[1] + ",if(eq(mod(floor(t/6),4),2)," + vals[2] + "," + vals[3] + ")))";
  };
  const expression = [
    "0.20*sin(2*PI*" + note(0) + "*t)",
    "0.13*sin(2*PI*" + note(1) + "*t)",
    "0.10*sin(2*PI*" + note(2) + "*t)",
    "0.10*sin(2*PI*" + note(0,1) + "*t)",
    "0.16*sin(2*PI*" + note(3) + "*t)",
    "0.025*sin(2*PI*2*t)*sin(2*PI*0.12*t)"
  ].join("+");
  await runFfmpeg(["-y","-f","lavfi","-i","aevalsrc=exprs='" + expression + "':s=44100:d=" + durationSeconds,"-af","lowpass=f=4200,afade=t=in:st=0:d=2,afade=t=out:st=" + Math.max(0,durationSeconds-3) + ":d=3,alimiter=limit=0.75","-ac","2","-c:a","pcm_s16le",destination]);
  return { file: destination, mood, durationSeconds };
}
function detectSceneEffects(scene) {
  const t = ((scene.title || "") + " " + (scene.visual_prompt || "") + " " + (scene.narration || "")).toLowerCase();
  const found = [];
  const add = (type, gain = 0.2) => { if (!found.some(x => x.type === type)) found.push({ type, gain }); };
  if (/yağmur|sağanak|ıslak|rain|storm/.test(t)) add("rain",0.22);
  if (/rüzgâr|rüzgar|fırtına|wind/.test(t)) add("wind",0.20);
  if (/yürü|koş|adım|ayak|kapıdan çık|footstep|run|walk/.test(t)) add("footsteps",0.24);
  if (/kapı|door|kilit|açıl|kapan/.test(t)) add("door",0.22);
  if (/araba|otomobil|motor|araç|trafik|car|engine/.test(t)) add("vehicle",0.20);
  if (/deniz|dalga|nehir|su|yağmur damla|ocean|river|water/.test(t)) add("water",0.18);
  if (/kuş|orman|ağaç|doğa|birds|forest|nature/.test(t)) add("birds",0.16);
  if (/patla|çarpış|vur|düş|impact|crash|explosion/.test(t)) add("impact",0.25);
  if (/kalabalık|alkış|seyirci|crowd|applause/.test(t)) add("crowd",0.16);
  if (!found.length && /gece|şehir|sokak|iç mekân|oda|night|city|street/.test(t)) add("ambience",0.10);
  return found.slice(0,2);
}
async function generateSceneEffect(type, duration, destination) {
  const common = ["-y","-f","lavfi"];
  let source, filters;
  if (type === "rain") {
    source = "anoisesrc=color=pink:amplitude=0.35:sample_rate=44100:duration=" + duration;
    filters = "highpass=f=450,lowpass=f=6500,volume=0.28,afade=t=in:d=0.25,afade=t=out:st=" + Math.max(0,duration-0.6) + ":d=0.6";
  } else if (type === "wind") {
    source = "anoisesrc=color=pink:amplitude=0.5:sample_rate=44100:duration=" + duration;
    filters = "lowpass=f=500,tremolo=f=0.18:d=0.75,volume=0.32,afade=t=in:d=0.5,afade=t=out:st=" + Math.max(0,duration-0.8) + ":d=0.8";
  } else if (type === "footsteps") {
    source = "anoisesrc=color=brown:amplitude=0.8:sample_rate=44100:duration=" + duration;
    filters = "lowpass=f=850,volume='0.28*pow(max(0,sin(2*PI*1.8*t)),18)',afade=t=in:d=0.1,afade=t=out:st=" + Math.max(0,duration-0.3) + ":d=0.3";
  } else if (type === "door") {
    source = "sine=frequency=95:sample_rate=44100:duration=" + duration;
    filters = "afade=t=out:st=0.15:d=" + Math.max(0.1,duration-0.15) + ",volume=0.28";
  } else if (type === "vehicle") {
    source = "anoisesrc=color=brown:amplitude=0.4:sample_rate=44100:duration=" + duration;
    filters = "lowpass=f=180,tremolo=f=7:d=0.4,volume=0.2,afade=t=in:d=0.5,afade=t=out:st=" + Math.max(0,duration-0.7) + ":d=0.7";
  } else if (type === "water" || type === "rain") {
    source = "anoisesrc=color=pink:amplitude=0.35:sample_rate=44100:duration=" + duration;
    filters = "lowpass=f=1400,highpass=f=180,tremolo=f=0.35:d=0.3,volume=0.22";
  } else if (type === "birds") {
    source = "sine=frequency=1500:sample_rate=44100:duration=" + duration;
    filters = "vibrato=f=7:d=0.8,volume=0.08,afade=t=in:d=0.1,afade=t=out:st=" + Math.max(0,duration-0.5) + ":d=0.5";
  } else if (type === "impact") {
    source = "anoisesrc=color=white:amplitude=0.9:sample_rate=44100:duration=" + duration;
    filters = "lowpass=f=900,afade=t=out:st=0.08:d=" + Math.max(0.1,duration-0.08) + ",volume=0.4";
  } else if (type === "crowd") {
    source = "anoisesrc=color=pink:amplitude=0.25:sample_rate=44100:duration=" + duration;
    filters = "bandpass=f=900:width_type=o:width=2,volume=0.15,tremolo=f=3:d=0.25";
  } else {
    source = "anoisesrc=color=pink:amplitude=0.25:sample_rate=44100:duration=" + duration;
    filters = "lowpass=f=700,volume=0.10,tremolo=f=0.12:d=0.5";
  }
  await runFfmpeg([...common,"-i",source,"-af",filters,"-ac","2","-c:a","pcm_s16le",destination]);
}

async function assembleProjectMp4(project, job) {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "ai-video-studio-"));
  job.status = "processing";
  job.progress = 2;
  job.updatedAt = new Date().toISOString();
  try {
    const clips = project.aiGeneration?.clips || [];
    if (!clips.length || clips.length !== project.scenes.length) throw new Error("Tüm Agnes sahneleri tamamlanmadan montaj başlatılamaz.");
    const videoFiles = [];
    for (let i = 0; i < clips.length; i++) {
      const file = path.join(workDir, "scene-" + String(i + 1).padStart(3, "0") + ".mp4");
      await downloadProviderClip(clips[i].videoUrl, file);
      videoFiles.push(file);
      job.progress = 5 + Math.round((i + 1) / clips.length * 25);
      job.message = "Agnes sahneleri otomatik alınıyor: " + (i + 1) + "/" + clips.length;
      job.updatedAt = new Date().toISOString();
    }
    const concatFile = path.join(workDir, "concat.txt");
    await fs.writeFile(concatFile, videoFiles.map(file => "file '" + file.replace(/'/g, "'\\''") + "'").join("\n"), "utf8");
    const joinedVideo = path.join(workDir, "joined.mp4");
    await runFfmpeg(["-y","-f","concat","-safe","0","-i",concatFile,"-map","0:v:0","-c:v","libx264","-preset","ultrafast","-crf","22","-pix_fmt","yuv420p","-an","-movflags","+faststart",joinedVideo]);
    job.progress = 42;
    job.message = "Sahneler birleştirildi; konuşma sesleri hazırlanıyor.";
    const audioFiles = [];
    const voice = ttsVoices[job.voice] ? job.voice : (project.language === "en" ? "en-US-JennyNeural" : "tr-TR-AhmetNeural");
    let offsetMs = 0;
    const subtitleLines = [];
    for (let i = 0; i < project.scenes.length; i++) {
      const scene = project.scenes[i];
      const text = String(scene.narration || "").trim();
      const duration = Math.min(12, Math.max(4, Number(clips[i].durationSeconds) || Number(scene.duration_seconds) || 6));
      if (text) {
        let track = project.audioTracks?.[i];
        if (!track?.audio) {
          const audio = await synthesizeSpeech(text, voice);
          project.audioTracks ||= [];
          track = project.audioTracks[i] = { audio, voice, text, contentType: "audio/mpeg", createdAt: new Date().toISOString() };
        }
        const audioFile = path.join(workDir, "voice-" + i + ".mp3");
        await fs.writeFile(audioFile, track.audio);
        audioFiles.push({ file: audioFile, delay: offsetMs });
        subtitleLines.push((subtitleLines.length + 1) + "\n" + srtStamp(offsetMs / 1000) + " --> " + srtStamp((offsetMs / 1000) + duration) + "\n" + text);
      }
      offsetMs += duration * 1000;
      job.progress = 45 + Math.round((i + 1) / project.scenes.length * 25);
      job.message = "Konuşma ve altyazılar hazırlanıyor: " + (i + 1) + "/" + project.scenes.length;
      job.updatedAt = new Date().toISOString();
    }
    const srtFile = path.join(workDir, "subtitles.srt");
    await fs.writeFile(srtFile, subtitleLines.join("\n\n"), "utf8");
    const totalDuration = Math.max(4, offsetMs / 1000);
    job.progress = 74;
    job.message = "Hikâyeye uygun özgün arka plan müziği oluşturuluyor.";
    const musicFile = path.join(workDir, "background-music.wav");
    const music = await generateBackgroundMusic(project, totalDuration, musicFile);
    const effectFiles = [];
    for (let i = 0; i < project.scenes.length; i++) {
      const sceneDuration = Math.min(12, Math.max(4, Number(clips[i].durationSeconds) || Number(project.scenes[i].duration_seconds) || 6));
      const effects = detectSceneEffects(project.scenes[i]);
      for (const effect of effects) {
        const file = path.join(workDir, "sfx-" + i + "-" + effect.type + ".wav");
        await generateSceneEffect(effect.type, sceneDuration, file);
        effectFiles.push({ file, delay: Math.round(project.scenes.slice(0,i).reduce((sum, item, idx) => sum + Math.min(12, Math.max(4, Number(clips[idx].durationSeconds) || Number(item.duration_seconds) || 6)), 0) * 1000), gain: effect.gain, type: effect.type });
      }
    }
    job.audioPlan = { musicMood: music.mood, generatedEffects: effectFiles.map(x => x.type), musicDuration: totalDuration };
    job.progress = 84;
    job.message = "Müzik, sahne efektleri ve konuşmalar senkronize ediliyor.";
    const outputFile = path.join(workDir, "final-video.mp4");
    const args = ["-y","-i",joinedVideo,"-i",music.file];
    for (const item of audioFiles) args.push("-i", item.file);
    for (const item of effectFiles) args.push("-i", item.file);
    const inputCount = 1 + audioFiles.length + effectFiles.length;
    const filters = ["[1:a]volume=0.13,aresample=48000[music]"];
    const mixLabels = ["[music]"];
    audioFiles.forEach((item,i) => {
      const inputIndex = i + 2;
      filters.push("[" + inputIndex + ":a]adelay=" + item.delay + "|" + item.delay + ",volume=1.0,aresample=48000[voice" + i + "]");
      mixLabels.push("[voice" + i + "]");
    });
    effectFiles.forEach((item,i) => {
      const inputIndex = audioFiles.length + i + 2;
      filters.push("[" + inputIndex + ":a]adelay=" + item.delay + "|" + item.delay + ",volume=" + item.gain + ",aresample=48000[sfx" + i + "]");
      mixLabels.push("[sfx" + i + "]");
    });
    filters.push(mixLabels.join("") + "amix=inputs=" + mixLabels.length + ":duration=first:dropout_transition=2,loudnorm[aout]");
    args.push("-filter_complex",filters.join(";"),"-map","0:v:0","-map","[aout]");
    if (job.captions !== false && subtitleLines.length) args.push("-vf","subtitles=" + srtFile.replace(/\\/g,"\\\\").replace(/:/g,"\\:"));
    args.push("-c:v","libx264","-preset","ultrafast","-crf","22","-pix_fmt","yuv420p","-c:a","aac","-b:a","160k","-movflags","+faststart",outputFile);
    try {
      await runFfmpeg(args);
    } catch (renderError) {
      if (job.captions === false || !subtitleLines.length || !/No such filter.*subtitles|subtitles.*not found|libass/i.test(renderError.message)) throw renderError;
      const vfIndex = args.indexOf("-vf");
      if (vfIndex < 0) throw renderError;
      args.splice(vfIndex, 2);
      args.splice(vfIndex, 0, "-i", srtFile, "-map", String(audioFiles.length + effectFiles.length + 2) + ":s:0", "-c:s", "mov_text");
      job.message = "Altyazı MP4 içine ayrı altyazı izi olarak ekleniyor.";
      await runFfmpeg(args);
    }
    const stat = await fs.stat(outputFile);
    job.filePath = outputFile;
    job.workDir = workDir;
    job.fileSize = stat.size;
    job.status = "completed";
    job.progress = 100;
    job.message = "MP4 hazır. Görüntü, seslendirme, özgün müzik, sahne efektleri ve altyazılar birleştirildi.";
    job.completedAt = new Date().toISOString();
    job.updatedAt = new Date().toISOString();
  } catch (error) {
    job.status = "failed";
    job.error = error.message;
    job.message = "Video montajı tamamlanamadı.";
    job.updatedAt = new Date().toISOString();
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
app.post("/api/projects/:id/assemble", (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  if (!ffmpegPath) return res.status(503).json({ error: "Sunucuda FFmpeg bulunamadı." });
  if (project.aiGeneration?.status !== "completed") return res.status(409).json({ error: "Önce tüm gerçek AI sahnelerinin üretimi tamamlanmalı." });
  const existing = exports.get(project.id);
  if (existing && ["queued","processing","completed"].includes(existing.status)) return res.status(202).json({ export: existing });
  const requestedVoice = String(req.body?.voice || "tr-TR-AhmetNeural");
  const job = { id: crypto.randomUUID(), status: "queued", progress: 0, voice: Object.hasOwn(ttsVoices, requestedVoice) ? requestedVoice : "tr-TR-AhmetNeural", captions: req.body?.captions !== false, message: "Otomatik video montajı sıraya alındı.", createdAt: new Date().toISOString() };
  exports.set(project.id, job);
  setImmediate(() => assembleProjectMp4(project, job));
  res.status(202).json({ export: job });
});
app.get("/api/projects/:id/assemble", (req, res) => {
  const project = projects.get(req.params.id);
  const job = exports.get(req.params.id);
  if (!project || !job) return res.status(404).json({ error: "Montaj görevi bulunamadı." });
  const { filePath, workDir, ...publicJob } = job;
  res.json({ export: publicJob, downloadUrl: job.status === "completed" ? "/api/projects/" + project.id + "/download" : null });
});
app.get("/api/projects/:id/download", async (req, res) => {
  const job = exports.get(req.params.id);
  if (!job?.filePath || job.status !== "completed") return res.status(404).json({ error: "MP4 henüz hazır değil." });
  res.setHeader("Content-Type", "video/mp4");
  res.setHeader("Content-Length", job.fileSize);
  res.setHeader("Content-Disposition", 'attachment; filename="ai-video-studio.mp4"');
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(job.filePath);
});

app.get("/api/projects/:id", (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  res.json(project);
});


app.get("/api/free-video/status", (_req, res) => res.json(getFreeVideoEngineStatus()));

app.post("/api/free-video/jobs", (req, res) => {
  try {
    const job = createFreeVideoJob(req.body || {});
    res.status(202).json(job);
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message || "Video işi başlatılamadı." });
  }
});

app.get("/api/free-video/jobs/:id", (req, res) => {
  const job = getFreeVideoJob(req.params.id);
  if (!job) return res.status(404).json({ error: "Video görevi bulunamadı. Sunucu yeniden başladıysa görev belleği sıfırlanmış olabilir." });
  res.json(job);
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`AI Video Studio listening on ${PORT}`));
