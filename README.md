# Course Reader

A Manifest V3 Chrome extension with a side panel and a local Node.js/Express server (`localhost:3000`) powered exclusively by Google Gemini (`@google/genai`). It reads course pages, PDFs, and EPUBs aloud, obeys continuous voice commands, rewrites paragraphs for natural listening, and explains concepts on request.

## Setup & Installation

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Add `GEMINI_API_KEY` to `.env`**

   Copy `.env.example` to `.env` and set your single API key (kept strictly on the local server and never bundled into the Chrome extension):

   ```bash
   cp .env.example .env
   ```

   - `GEMINI_API_KEY`: The only required environment variable. Powers Gemini text cleanup, Expound Mode, Quiz Mode, and Gemini TTS (with automatic fallback to browser `speechSynthesis` if unavailable).

3. **Swap models without editing code**

   Edit `models.config.json` at the project root:
   - `CLEANUP_MODEL`: Gemini Flash-Lite model used to clean paragraphs before speaking.
   - `EXPOUND_MODEL`: Gemini Flash model used for Expound Mode, Q&A, and Quiz Mode.

4. **Build and start the local server**

   ```bash
   npm run build
   npm start
   ```

   For development with Vite middleware, run `npm run dev`. The server listens on `http://localhost:3000`.

5. **Load the Chrome Extension unpacked**

   1. Open `chrome://extensions` in Google Chrome.
   2. Enable **Developer mode** (top-right toggle).
   3. Click **Load unpacked** and select the generated `extension/` folder inside this repository.
   4. Navigate to a logged-in BlueDot course page (or any web article), then click the **Course Reader** extension icon to open the side panel.

## Headphones Recommended

Continuous voice recognition requests microphone access with `echoCancellation`, `noiseSuppression`, and `autoGainControl` enabled. **Wearing headphones is strongly recommended** so spoken audio from TTS does not bleed into your microphone while listening for voice commands.

## Voice Commands

- `"stop"` / `"pause"` — Pause immediately (within 300 ms).
- `"continue"` / `"resume"` — Resume from the paused sentence.
- `"repeat"` / `"go back"` — Replay the current or previous sentence.
- `"next paragraph"` / `"previous paragraph"` / `"go to paragraph [number]"` — Navigate paragraphs.
- `"pause at paragraph [number]"` — Finish reading through that paragraph, then pause.
- `"start from [section about X]"` — Jump to the matching heading or paragraph.
- `"expound"` / `"explain that"` / `"expound on paragraph [number]"` — Hear a plain-language explanation under 45 seconds.
- `"quiz me"` — Answer 3 spoken comprehension questions on the recent section.
- `"note this"` — Save the current paragraph to your Notes list with a jump-back link.
- Any other speech while paused is treated as a question about the material.
