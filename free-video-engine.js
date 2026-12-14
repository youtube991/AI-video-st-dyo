import crypto from "node:crypto";
import { Client } from "@gradio/client";

const SPACE_ID = process.env.HF_VIDEO_SPACE || "ks2047/minimax-h3";
const jobs = new Map();
let clientPromise;

async function getClient() {
  if (!clientPromise) {
    clientPromise = Client.connect(SPACE_ID, { events: ["data", "status"] });
    clientPromise.catch(() => { clientPromise = undefined; });
  }
  return clientPromise;
}

function resolveVideoUrl(file) {
  if (typeof file === "string") {
    if (/^https:\/\//i.test(file)) return file;
    return null;
  }
  if (!file || typeof file !== "object") return null;
  if (typeof file.url === "string" && /^https:\/\//i.test(file.url)) return file.url;
  if (typeof file.path === "string" && /^https:\/\//i.test(file.path)) return file.path;
  if (typeof file.path === "string") {
    const host = `https://${SPACE_ID.replace("/", "-")}.hf.space`;
    return host + "/gradio_api/file=" + encodeURIComponent(file.path);
  }
  return null;
}

function publicJob(job) {
  return {
    id: job.id,
    status: job.status,
    progress: job.progress,
    queuePosition: job.queuePosition,
    etaSeconds: job.etaSeconds,
    aspectRatio: job.aspectRatio,
    durationSeconds: 15,
    provider: "MiniMax H3",
    videoUrl: job.videoUrl || null,
    report: job.report || null,
    error: job.error || null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt
  };
}

async function runJob(job, prompt) {
  try {
    job.status = "connecting";
    job.updatedAt = new Date().toISOString();
    const client = await getClient();
    const canvas = job.aspectRatio === "9:16"
      ? "544x960 · 9:16 fast"
      : "960x544 · 16:9 fast";
    const seed = Math.floor(Math.random() * 2_000_000_000);
    job.status = "queued";
    job.updatedAt = new Date().toISOString();

    const submission = client.submit("/generate", [
      prompt,
      null,
      null,
      canvas,
      15,
      28,
      seed
    ]);

    for await (const message of submission) {
      if (message.type === "status") {
        const stage = message.stage || "";
        job.queuePosition = Number.isFinite(message.position) ? message.position : null;
        job.etaSeconds = Number.isFinite(message.eta) ? message.eta : null;
        if (stage === "pending") job.status = "queued";
        else if (stage === "generating") job.status = "generating";
        else if (stage === "error") {
          throw new Error(message.message || "Ücretsiz GPU hizmeti isteği reddetti.");
        }
        job.updatedAt = new Date().toISOString();
      }

      if (message.type === "data") {
        const output = Array.isArray(message.data) ? message.data[0] : null;
        const videoUrl = resolveVideoUrl(output);
        if (!videoUrl) {
          throw new Error("Video motoru tamamlandı ancak MP4 bağlantısı alınamadı.");
        }
        job.videoUrl = videoUrl;
        job.report = Array.isArray(message.data) ? String(message.data[1] || "") : "";
        job.status = "completed";
        job.progress = 100;
        job.queuePosition = null;
        job.etaSeconds = 0;
        job.updatedAt = new Date().toISOString();
      }
    }

    if (job.status !== "completed") {
      throw new Error("Video motoru sonuç döndürmeden bağlantıyı kapattı. Lütfen yeniden dene.");
    }
  } catch (error) {
    job.status = "failed";
    job.error = String(error?.message || error || "Bilinmeyen üretim hatası").slice(0, 700);
    job.updatedAt = new Date().toISOString();
  }
}

export function createFreeVideoJob({ prompt, aspectRatio }) {
  const cleanPrompt = String(prompt || "").trim();
  if (cleanPrompt.length < 8) {
    const error = new Error("Lütfen en az 8 karakterlik bir video komutu yaz.");
    error.status = 400;
    throw error;
  }
  if (cleanPrompt.length > 2500) {
    const error = new Error("Video komutu en fazla 2.500 karakter olabilir.");
    error.status = 400;
    throw error;
  }

  const ratio = aspectRatio === "9:16" ? "9:16" : "16:9";
  const now = new Date().toISOString();
  const job = {
    id: crypto.randomUUID(),
    status: "queued",
    progress: 0,
    queuePosition: null,
    etaSeconds: null,
    aspectRatio: ratio,
    videoUrl: null,
    report: null,
    error: null,
    createdAt: now,
    updatedAt: now
  };

  for (const [id, oldJob] of jobs) {
    const age = Date.now() - new Date(oldJob.createdAt).getTime();
    if (age > 24 * 60 * 60 * 1000) jobs.delete(id);
  }

  jobs.set(job.id, job);
  void runJob(job, cleanPrompt);
  return publicJob(job);
}

export function getFreeVideoJob(id) {
  const job = jobs.get(id);
  return job ? publicJob(job) : null;
}

export function getFreeVideoEngineStatus() {
  return {
    ready: true,
    provider: "MiniMax H3 via Hugging Face ZeroGPU",
    paidApiRequired: false,
    durationSeconds: 15,
    aspectRatios: ["9:16", "16:9"],
    note: "Ücretsiz ortak GPU kuyruğu ve günlük kullanım kotası uygulanabilir."
  };
}
