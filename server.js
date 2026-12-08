import { Agent, setGlobalDispatcher } from "undici";

setGlobalDispatcher(new Agent({
  headersTimeout: 900000,
  bodyTimeout: 900000
}));
import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs/promises";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { GoogleGenAI, createPartFromUri, createUserContent } from "@google/genai";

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
    cb(null, Boolean(allowed[ext]));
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

    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: createUserContent([
        createPartFromUri(geminiFile.uri, geminiFile.mimeType),
        prompt
      ])
    });

    const resultText = response.text || "";

    let plan;
    const cleaned = resultText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();

    try {
      plan = JSON.parse(cleaned);
    } catch {
      plan = {
        rawAnalysis: resultText,
        note: "AI response was not returned as structured JSON."
      };
    }

    res.json({
      success: true,
      message: "Voice analysis completed!",
      plan
    });

  } catch (error) {
    console.error("Analysis error:", error);
    res.status(500).json({
      success: false,
      message: error.message || "Voice analysis failed."
    });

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
  res.status(400).json({
    success: false,
    message: err.message || "Request failed."
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("My AI Animation Studio running on port " + PORT);
});
