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

app.get("/api/health", (_req, res) => res.json({ ok: true, app: "AI Video Studio", version: "0.1.0" }));

app.post("/api/projects", (req, res) => {
  const { prompt, duration = 30, aspectRatio = "9:16", language = "tr" } = req.body || {};
  if (!prompt || typeof prompt !== "string" || prompt.trim().length < 8) {
    return res.status(400).json({ error: "Lütfen en az 8 karakterlik bir video fikri yaz." });
  }
  const project = {
    id: crypto.randomUUID(),
    prompt: prompt.trim(),
    duration: Math.min(Math.max(Number(duration) || 30, 10), 600),
    aspectRatio: aspectRatio === "16:9" ? "16:9" : "9:16",
    language,
    status: "draft",
    createdAt: new Date().toISOString(),
    message: "Proje taslağı oluşturuldu. Video üretimi için sağlayıcı bağlantısı yapılandırılmalı."
  };
  projects.set(project.id, project);
  res.status(201).json(project);
});

app.get("/api/projects/:id", (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ error: "Proje bulunamadı." });
  res.json(project);
});

app.get("/api/config", (_req, res) => {
  res.json({
    videoProviderConfigured: Boolean(process.env.POLLO_API_KEY || process.env.POLLINATIONS_API_KEY),
    voiceProviderConfigured: Boolean(process.env.ELEVENLABS_API_KEY || process.env.POLLINATIONS_API_KEY),
    appName: "AI Video Studio"
  });
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`AI Video Studio listening on ${PORT}`));
