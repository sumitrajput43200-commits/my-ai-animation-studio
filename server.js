import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs/promises";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { Agent, setGlobalDispatcher } from "undici";
import { GoogleGenAI, createPartFromUri, createUserContent } from "@google/genai";
import { renderExplainer } from "./renderer.js";

setGlobalDispatcher(new Agent({ headersTimeout:900000, bodyTimeout:900000 }));
const app = express();
const PORT = process.env.PORT || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadDir = path.join(__dirname,"uploads");
const outputDir = path.join(__dirname,"renders");
await fs.mkdir(uploadDir,{recursive:true});
await fs.mkdir(outputDir,{recursive:true});
app.use(express.json({limit:"2mb"}));
app.use(express.static(path.join(__dirname,"public")));

const allowed = {".mp3":"audio/mpeg",".wav":"audio/wav",".m4a":"audio/mp4",".aac":"audio/aac",".ogg":"audio/ogg",".webm":"audio/webm"};
const storage = multer.diskStorage({
  destination:uploadDir,
  filename:(req,file,cb)=>cb(null,crypto.randomUUID()+path.extname(file.originalname).toLowerCase())
});
const upload = multer({storage,limits:{fileSize:100*1024*1024},fileFilter:(req,file,cb)=>{
  const ext=path.extname(file.originalname).toLowerCase();
  if(allowed[ext]) return cb(null,true);
  cb(new Error("Unsupported audio format."));
}});
const jobs = new Map();
const sleep = ms => new Promise(r=>setTimeout(r,ms));
function temporary(e){return /503|UNAVAILABLE|high demand|429|RESOURCE_EXHAUSTED|500|INTERNAL|TIMEOUT|timed out|UND_ERR_HEADERS_TIMEOUT/i.test(String(e?.message||e));}
async function generateWithRetry(ai,contents){
  let last;
  for(const model of ["gemini-3.5-flash-lite","gemini-3.8-flash"]){
    for(let attempt=1;attempt<=2;attempt++){
      try{return await ai.models.generateContent({model,contents});}
      catch(e){last=e;if(!temporary(e))throw e;if(attempt<2)await sleep(3000*attempt);}
    }
  }
  throw last;
}
app.get("/api/health",(req,res)=>res.json({ok:true,service:"My AI Animation Studio"}));
app.post("/api/upload",upload.single("voice"),(req,res)=>{
  if(!req.file)return res.status(400).json({success:false,message:"Please select a supported audio file."});
  console.log("[UPLOAD] saved:",req.file.filename,"bytes:",req.file.size);
  res.json({success:true,message:"Voice uploaded successfully!",fileName:req.file.filename,originalName:req.file.originalname});
});
app.post("/api/analyze",async(req,res)=>{
  let geminiFile;
  try{
    if(!process.env.GEMINI_API_KEY)return res.status(500).json({success:false,message:"Gemini API key is not configured."});
    const {fileName,format}=req.body;
    if(typeof fileName!=="string"||path.basename(fileName)!==fileName)return res.status(400).json({success:false,message:"Invalid audio file."});
    const filePath=path.join(uploadDir,fileName);await fs.access(filePath);
    const mimeType=allowed[path.extname(fileName).toLowerCase()];
    if(!mimeType)return res.status(400).json({success:false,message:"Unsupported audio format."});
    const ai=new GoogleGenAI({apiKey:process.env.GEMINI_API_KEY});
    geminiFile=await ai.files.upload({file:filePath,config:{mimeType}});
    const prompt=`Listen carefully to the uploaded voice and create a detailed scene plan in the same language. Format: ${format==="9:16"?"9:16 vertical":"16:9 landscape"}. Include visible human characters, places, objects, money, numbers and charts wherever narration mentions them. Make enough scenes to cover the complete recording. Do not invent facts. Return valid JSON only: {"language":"...","topic":"...","summary":"...","scenes":[{"scene":1,"visual":"detailed visual description","animation":"what moves on screen","text":"short visible text","voice_context":"narration represented"}],"music_mood":"..."}`;
    const response=await generateWithRetry(ai,createUserContent([createPartFromUri(geminiFile.uri,geminiFile.mimeType),prompt]));
    const cleaned=(response.text||"").replace(/^```json\s*/i,"").replace(/^```\s*/i,"").replace(/\s*```$/,"").trim();
    let plan;try{plan=JSON.parse(cleaned);}catch{throw new Error("AI ने Scene Plan सही JSON में नहीं दिया। दोबारा कोशिश करें।");}
    res.json({success:true,message:"Voice analysis completed!",plan});
  }catch(e){console.error("[ANALYSIS ERROR]",e);if(!res.headersSent)res.status(503).json({success:false,message:"Voice analysis failed. Please try again.",details:e.message});}
  finally{if(geminiFile?.name&&process.env.GEMINI_API_KEY){try{const ai=new GoogleGenAI({apiKey:process.env.GEMINI_API_KEY});await ai.files.delete({name:geminiFile.name});}catch(e){console.error("Gemini cleanup:",e.message);}}}
});
app.post("/api/render",async(req,res)=>{
  try{
    const {fileName,format,plan}=req.body;
    if(typeof fileName!=="string"||path.basename(fileName)!==fileName)return res.status(400).json({success:false,message:"Invalid audio file."});
    if(!plan||!Array.isArray(plan.scenes)||!plan.scenes.length)return res.status(400).json({success:false,message:"पहले Voice Analysis पूरा करें।"});
    const audioPath=path.join(uploadDir,fileName);
    await fs.access(audioPath);
    const id=crypto.randomUUID();
    jobs.set(id,{status:"queued",progress:0,error:null,file:null});
    console.log("[RENDER START]",{jobId:id,fileName,sceneCount:plan.scenes.length,format});
    res.status(202).json({success:true,jobId:id,message:"Video rendering started."});
    (async()=>{
      const job=jobs.get(id);
      job.status="rendering";
      try{
        const result=await renderExplainer({audioPath,plan,format,outputDir,onProgress:p=>{
          job.progress=p;
          if(p===3||p===10||p===25||p===50||p===75||p===100)console.log("[RENDER PROGRESS]",id,p+"%");
        }});
        job.status="completed";job.file=path.basename(result.outputPath);job.duration=result.duration;job.width=result.width;job.height=result.height;
        console.log("[RENDER COMPLETE]",id,job.file);
      }catch(e){
        console.error("[RENDER FAILED]",id,e?.stack||e);
        job.status="failed";job.error=e?.message||String(e);
      }
    })();
  }catch(e){
    console.error("[RENDER REQUEST ERROR]",e?.stack||e);
    if(!res.headersSent)res.status(400).json({success:false,message:e?.message||"Render request failed."});
  }
});
app.get("/api/render/:id",(req,res)=>{
  const job=jobs.get(req.params.id);
  if(!job)return res.status(404).json({success:false,message:"Render job not found. Server may have restarted. Please upload the voice and analyze again."});
  res.set("Cache-Control","no-store");
  res.json({success:true,...job,downloadUrl:job.status==="completed"?`/api/download/${req.params.id}`:null});
});
app.get("/api/download/:id",async(req,res)=>{
  const job=jobs.get(req.params.id);
  if(!job||job.status!=="completed"||!job.file)return res.status(404).send("Video is not ready.");
  const file=path.join(outputDir,job.file);
  try{await fs.access(file);res.download(file,`my-ai-animation-${req.params.id}.mp4`);}
  catch{res.status(404).send("Video file is no longer available. Please render again.");}
});
app.get("/",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.use((err,req,res,next)=>{
  console.error("[EXPRESS ERROR]",err?.stack||err);
  if(res.headersSent)return next(err);
  res.status(err.status||400).json({success:false,message:err.message||"Request failed."});
});
app.listen(PORT,"0.0.0.0",()=>console.log("My AI Animation Studio running on port "+PORT));
