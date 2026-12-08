
import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs/promises";
import crypto from "crypto";
import { fileURLToPath } from "url";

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

const allowedExtensions = [
  ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".webm"
];

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, crypto.randomUUID() + ext);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: 100 * 1024 * 1024
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();

    if (!allowedExtensions.includes(ext)) {
      return cb(new Error("Unsupported audio format"));
    }

    cb(null, true);
  }
});

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "My AI Animation Studio"
  });
});

app.post("/api/upload", upload.single("voice"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({
      success: false,
      message: "Please upload an audio file."
    });
  }

  res.json({
    success: true,
    message: "Voice uploaded successfully!",
    fileName: req.file.filename,
    originalName: req.file.originalname,
    size: req.file.size
  });
});

app.use((err, req, res, next) => {
  res.status(400).json({
    success: false,
    message: err.message || "Upload failed"
  });
});

app.get("/", (req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Animation Studio running on port ${PORT}`);
});
