import fs from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import crypto from "node:crypto";
import ffmpegPath from "ffmpeg-static";
import { Resvg } from "@resvg/resvg-js";

const FPS = 8; // Lower frame rate reduces CPU and memory pressure on small Render instances.

function esc(value = "") {
  return String(value).replace(/[&<>"']/g, c => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;"
  }[c]));
}

function runFfmpeg(args, capture = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: capture ? ["ignore","ignore","pipe"] : ["pipe","ignore","pipe"] });
    let stderr = "";
    child.stderr.on("data", d => stderr += d.toString());
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(stderr) : reject(new Error(stderr.slice(-2500) || `FFmpeg exited ${code}`)));
  });
}

async function getDuration(audioPath) {
  const output = await runFfmpeg(["-hide_banner", "-i", audioPath, "-f", "null", "-"], true);
  const match = output.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) throw new Error("Audio duration could not be read. Try an MP3 or WAV file.");
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function makeSvg(scene, sceneIndex, frame, width, height, totalScenes) {
  const landscape = width > height;
  const scale = Math.min(width / 1920, height / 1080);
  const cx = width * 0.5;
  const cy = height * 0.58;
  const bob = Math.sin(frame * 0.16) * 12 * scale;
  const arm = Math.sin(frame * 0.22) * 22;
  const visual = String(scene.visual || scene.animation || "एक रोचक 2D एनिमेशन दृश्य");
  const caption = String(scene.text || visual).slice(0, 100);
  const topic = String(scene.voice_context || visual).slice(0, 180);
  const isMoney = /₹|रुप|पैस|बैंक|loan|deposit|money|cash|coin|नोट|ब्याज/i.test(visual + " " + caption);
  const isGraph = /graph|ग्राफ|chart|चार्ट|प्रतिशत|%|बढ़|घट|दर|rate/i.test(visual + " " + caption);
  const isBank = /bank|बैंक|deposit|जमा|loan|लोन/i.test(visual + " " + caption);
  const palette = ["#13294b","#173d4b","#392c55","#263d35","#4a3034","#26344f"];
  const bg = palette[sceneIndex % palette.length];
  const titleSize = landscape ? 58 : 66;
  const bodySize = landscape ? 34 : 39;
  const centerY = landscape ? height * 0.55 : height * 0.47;
  const charX = landscape ? width * 0.72 : width * 0.5;
  const charY = centerY + bob;
  const font = "Noto Sans Devanagari, Arial, sans-serif";

  let objects = "";
  if (isBank) {
    objects += `<g transform="translate(${width*.16} ${centerY-130*scale}) scale(${scale})">
      <path d="M0 70 L190 0 L380 70 Z" fill="#f4c95d"/>
      <rect x="25" y="70" width="330" height="190" rx="8" fill="#e9edf5"/>
      ${[65,145,225,305].map(x=>`<rect x="${x}" y="92" width="34" height="142" rx="5" fill="#4e6c91"/>`).join("")}
      <rect x="0" y="260" width="380" height="20" fill="#f4c95d"/>
      <text x="190" y="315" text-anchor="middle" font-size="34" font-weight="bold" fill="#fff">BANK</text>
    </g>`;
  }
  if (isGraph) {
    objects += `<g transform="translate(${width*.12} ${centerY+120*scale}) scale(${scale})">
      <path d="M0 0 V-220 H430" stroke="#fff" stroke-width="7" fill="none" opacity=".85"/>
      ${[90,160,250,340].map((x,i)=>`<rect x="${x}" y="${-45-(i+1)*32}" width="52" height="${45+(i+1)*32}" rx="8" fill="${["#5eead4","#f4c95d","#ff8b7b","#86b8ff"][i]}"/>`).join("")}
      <path d="M75 -75 L165 -120 L250 -150 L360 -215" stroke="#fff" stroke-width="9" fill="none" stroke-linecap="round"/>
      <path d="M340 -215 L360 -215 L357 -190" stroke="#fff" stroke-width="9" fill="none"/>
    </g>`;
  }
  if (isMoney) {
    objects += `<g transform="translate(${width*.18} ${centerY-210*scale}) scale(${scale})">
      <rect x="0" y="0" width="210" height="100" rx="12" fill="#72c99b" stroke="#d9ffe8" stroke-width="6" transform="rotate(-9 100 50)"/>
      <circle cx="105" cy="50" r="29" fill="#d9ffe8"/><text x="105" y="64" text-anchor="middle" font-size="42" fill="#287a55">₹</text>
      <circle cx="260" cy="30" r="55" fill="#f4c95d" stroke="#ffe7a0" stroke-width="7"/><text x="260" y="47" text-anchor="middle" font-size="48" fill="#855c12">₹</text>
    </g>`;
  }

  const char = `<g transform="translate(${charX} ${charY}) scale(${scale})">
    <ellipse cx="0" cy="215" rx="95" ry="18" fill="#071426" opacity=".35"/>
    <g transform="rotate(${arm} -34 45)"><path d="M-34 45 L-105 125" stroke="#f2b28b" stroke-width="25" stroke-linecap="round"/><circle cx="-108" cy="130" r="15" fill="#f2b28b"/></g>
    <g transform="rotate(${-arm} 34 45)"><path d="M34 45 L105 110" stroke="#f2b28b" stroke-width="25" stroke-linecap="round"/><circle cx="108" cy="115" r="15" fill="#f2b28b"/></g>
    <rect x="-62" y="25" width="124" height="140" rx="36" fill="#45a7d8"/>
    <path d="M-36 155 L-45 205 M36 155 L45 205" stroke="#e7edf7" stroke-width="29" stroke-linecap="round"/>
    <circle cx="0" cy="-28" r="56" fill="#f2b28b"/>
    <path d="M-53 -45 Q-48 -105 8 -90 Q55 -80 55 -38 Q15 -65 -53 -45" fill="#302b35"/>
    <circle cx="-19" cy="-25" r="6" fill="#202532"/><circle cx="19" cy="-25" r="6" fill="#202532"/>
    <path d="M-14 2 Q0 14 14 2" stroke="#9b4b43" stroke-width="5" fill="none" stroke-linecap="round"/>
  </g>`;

  const title = String(scene.text || scene.visual || `Scene ${sceneIndex+1}`).slice(0, 70);
  const safeTitle = esc(title);
  const safeTopic = esc(topic);
  const progress = ((sceneIndex + 1) / Math.max(1,totalScenes)) * 100;
  const footerY = height - (landscape ? 90 : 145);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${bg}"/><stop offset="1" stop-color="#101827"/></linearGradient></defs>
  <rect width="100%" height="100%" fill="url(#g)"/>
  <circle cx="${width*.86}" cy="${height*.13}" r="${height*.18}" fill="#fff" opacity=".035"/>
  <circle cx="${width*.08}" cy="${height*.83}" r="${height*.22}" fill="#fff" opacity=".025"/>
  ${objects}
  ${char}
  <text x="${width*.06}" y="${height*.12}" fill="#91e5ff" font-size="${bodySize}" font-family="${font}" font-weight="bold">${esc(`SCENE ${sceneIndex+1} / ${totalScenes}`)}</text>
  <text x="${width*.06}" y="${height*.22}" fill="#fff" font-size="${titleSize}" font-family="${font}" font-weight="bold">${safeTitle}</text>
  <foreignObject x="${width*.06}" y="${height*.27}" width="${width*.46}" height="${height*.2}">
    <div xmlns="http://www.w3.org/1999/xhtml" style="font-family:${font};font-size:${bodySize}px;color:#dce9f7;line-height:1.35">${safeTopic}</div>
  </foreignObject>
  <rect x="${width*.06}" y="${footerY}" width="${width*.88}" height="12" rx="6" fill="#ffffff" opacity=".2"/>
  <rect x="${width*.06}" y="${footerY}" width="${width*.88*progress/100}" height="12" rx="6" fill="#65d9ff"/>
  <text x="${width*.06}" y="${height-35}" fill="#c9d6e8" font-size="${bodySize*.58}" font-family="${font}">My AI Animation Studio</text>
  </svg>`;
}

export async function renderExplainer({ audioPath, plan, format, outputDir, onProgress = () => {} }) {
  const scenes = Array.isArray(plan?.scenes) ? plan.scenes.slice(0, 40) : [];
  if (!scenes.length) throw new Error("Scene Plan में कोई scene नहीं मिला। पहले Voice Analysis करें।");
  const duration = await getDuration(audioPath);
  if (!Number.isFinite(duration) || duration < 1) throw new Error("Audio duration is invalid.");
  if (duration > 600) throw new Error("इस शुरुआती renderer में अधिकतम 10 मिनट की voice supported है।");
  const portrait = format === "9:16";
  // Render working frames at 720p, then upscale in FFmpeg to a 1080p output.
  // This keeps the final MP4 dimensions Full HD while greatly reducing Resvg memory use.
  const outputWidth = portrait ? 1080 : 1920;
  const outputHeight = portrait ? 1920 : 1080;
  const width = portrait ? 720 : 1280;
  const height = portrait ? 1280 : 720;
  const frameCount = Math.ceil(duration * FPS);
  const jobName = crypto.randomUUID();
  await fs.mkdir(outputDir, { recursive: true });
  const outputPath = path.join(outputDir, `${jobName}.mp4`);

  const args = [
    "-y","-hide_banner","-loglevel","error",
    "-threads","1","-filter_threads","1",
    "-f","image2pipe","-vcodec","png","-framerate",String(FPS),"-i","pipe:0",
    "-i",audioPath,
    "-map","0:v:0","-map","1:a:0",
    "-vf",`scale=${outputWidth}:${outputHeight}:flags=fast_bilinear`,
    "-r","24","-c:v","libx264","-threads","1","-preset","ultrafast","-crf","23",
    "-pix_fmt","yuv420p","-c:a","aac","-b:a","128k",
    "-shortest","-movflags","+faststart",outputPath
  ];
  const child = spawn(ffmpegPath, args, { stdio:["pipe","ignore","pipe"] });
  let ffmpegError = "";
  child.stderr.on("data", d => ffmpegError += d.toString());
  const closed = new Promise((resolve,reject) => {
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error(ffmpegError.slice(-2500) || `FFmpeg exited ${code}`)));
  });

  try {
    for (let frame = 0; frame < frameCount; frame++) {
      const seconds = frame / FPS;
      const sceneIndex = Math.min(scenes.length - 1, Math.floor(seconds / duration * scenes.length));
      const svg = makeSvg(scenes[sceneIndex], sceneIndex, frame, width, height, scenes.length);
      const png = new Resvg(svg, { fitTo:{ mode:"width", value:width } }).render().asPng();
      if (!child.stdin.write(png)) await new Promise(resolve => child.stdin.once("drain", resolve));
      if (frame % FPS === 0) onProgress(Math.min(95, Math.round(frame / frameCount * 95)));
    }
    child.stdin.end();
    await closed;
    onProgress(100);
    return { outputPath, duration, width:outputWidth, height:outputHeight };
  } catch (error) {
    child.stdin.destroy();
    child.kill("SIGKILL");
    await fs.rm(outputPath,{force:true}).catch(()=>{});
    throw error;
  }
}
