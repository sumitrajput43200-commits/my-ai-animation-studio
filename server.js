
import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs/promises";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { Agent, setGlobalDispatcher } from "undici";
import {
  GoogleGenAI,
  createPartFromUri,
  createUserContent
} from "@google/genai";

setGlobalDispatcher(new Agent({
  headersTimeout: 900000,
  bodyTimeout: 900000
}));

const app = express();
const PORT = process.env.PORT || 3000;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const uploadDir = path.join(__dirname, "uploads");
const publicDir = path.join(__dirname, "public");

await fs.mkdir(uploadDir, { recursive: true });
await fs.mkdir(publicDir, { recursive: true });

app.use(express.json());
app.use(express.static(publicDir));

const allowed = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".webm": "audio/webm"
};

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (req, file, cb) => {
    cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase());
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed[ext]) return cb(null, true);
    cb(new Error("Unsupported audio format."));
  }
});

app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "My AI Animation Studio" });
});

app.post("/api/upload", upload.single("voice"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({
      success: false,
      message: "Please select a supported audio file."
    });
  }

  res.json({
    success: true,
    message: "Voice uploaded successfully!",
    fileName: req.file.filename,
    originalName: req.file.originalname
  });
});

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function isTemporaryError(error) {
  const message = String(error?.message || error);
  return /503|UNAVAILABLE|high demand|429|RESOURCE_EXHAUSTED|500|INTERNAL|TIMEOUT|timed out|UND_ERR_HEADERS_TIMEOUT/i.test(message);
}

async function generateWithRetry(ai, contents) {
  const models = [
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash"
  ];

  let lastError;

  for (const model of models) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        console.log(`Trying ${model}, attempt ${attempt}`);

        return await ai.models.generateContent({
          model,
          contents
        });

      } catch (error) {
        lastError = error;
        console.error(`${model} attempt ${attempt} failed:`, error.message);

        if (!isTemporaryError(error)) {
          throw error;
        }

        if (attempt < 2) {
          await sleep(3000 * attempt);
        }
      }
    }
  }

  throw lastError;
}

app.post("/api/analyze", async (req, res) => {
  let geminiFile;

  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        success: false,
        message: "Gemini API key is not configured."
      });
    }

    const { fileName, format } = req.body;

    if (
      typeof fileName !== "string" ||
      path.basename(fileName) !== fileName
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid audio file."
      });
    }

    const filePath = path.join(uploadDir, fileName);
    await fs.access(filePath);

    const ext = path.extname(fileName).toLowerCase();
    const mimeType = allowed[ext];

    if (!mimeType) {
      return res.status(400).json({
        success: false,
        message: "Unsupported audio format."
      });
    }

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY
    });

    console.log("Uploading audio to Gemini...");

    geminiFile = await ai.files.upload({
      file: filePath,
      config: { mimeType }
    });

    const prompt = `
Listen to this uploaded voice recording carefully.

Create a professional 2D explainer animation scene plan.
The video must follow the voice content and language.

Requested video format: ${format === "9:16" ? "9:16 vertical" : "16:9 landscape"}.

Return valid JSON only, using this structure:
{
  "language": "detected language",
  "topic": "main topic",
  "summary": "short summary",
  "scenes": [
    {
      "scene": 1,
      "visual": "what should appear on screen",
      "animation": "2D animation and motion graphics",
      "text": "short on-screen text",
      "voice_context": "what part of the narration this scene represents"
    }
  ],
  "music_mood": "suitable background music mood"
}

Create enough scenes to cover the whole recording.
Use professional flat vector illustrations, animated typography,
icons, charts and smooth transitions.
Do not invent facts that are not in the voice recording.
`;

    const contents = createUserContent([
      createPartFromUri(geminiFile.uri, geminiFile.mimeType),
      prompt
    ]);

    console.log("Starting voice analysis...");

    const response = await generateWithRetry(ai, contents);
    const resultText = response.text || "";

    const cleaned = resultText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();

    let plan;

    try {
      plan = JSON.parse(cleaned);
    } catch {
      plan = {
        rawAnalysis: resultText,
        note: "AI response was not returned as structured JSON."
      };
    }

    return res.json({
      success: true,
      message: "Voice analysis completed!",
      plan
    });

  } catch (error) {
    console.error("Analysis error:", error);

    if (!res.headersSent) {
      res.status(503).json({
        success: false,
        message: "AI service is temporarily busy. Please try again later.",
        details: error.message
      });
    }

  } finally {
    if (geminiFile?.name && process.env.GEMINI_API_KEY) {
      try {
        const ai = new GoogleGenAI({
          apiKey: process.env.GEMINI_API_KEY
        });

        await ai.files.delete({ name: geminiFile.name });
      } catch (error) {
        console.error("Gemini file cleanup error:", error.message);
      }
    }
  }
});

app.get("/", (req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

app.use((err, req, res, next) => {
  console.error("Server error:", err);

  res.status(400).json({
    success: false,
    message: err.message || "Request failed."
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("My AI Animation Studio running on port " + PORT);
});
