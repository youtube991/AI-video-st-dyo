# AI Video Studio

Independent mobile-first AI video creation application. This repository is separate from the existing YouTube AI Studio project.

## Current foundation
- Responsive Turkish-first web interface for iPhone, Android and desktop.
- Installable PWA manifest and service worker.
- Node.js/Express server and health endpoint.
- Project draft API with duration, aspect ratio and language settings.
- Provider configuration check without exposing API keys to the browser.

## Run locally
```bash
npm install
npm start
```
Open http://localhost:3000.

## Environment
- `PORT` (optional; defaults to 3000)
- Video and voice provider credentials will be added server-side in the next integration stage. Never put provider secrets in frontend code or commit them to Git.

## Roadmap
1. Connect script generation and scene breakdown.
2. Add real text-to-video and image-to-video provider jobs with status polling.
3. Add voice, music and sound effects.
4. Assemble scenes, subtitles and transitions into MP4.
5. Add project persistence, authentication, export and YouTube metadata.
6. Add end-to-end tests and deploy as an independent service.
