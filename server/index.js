import express from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ── CLI 参数解析 ──────────────────────────────────────────
function parseArgs() {
  const args = process.argv.slice(2);
  const config = {
    port: 3000,
    rateLimit: 60,           // 每分钟请求数
    windowMs: 60_000,        // 时间窗口（毫秒）
    maxFileSize: 10,         // 最大文件大小（MB）
    bandwidthKbps: 0,        // 上传带宽限制（KB/s），0 表示不限制
  };
  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--port':        config.port = parseInt(args[++i]); break;
      case '--rate-limit':  config.rateLimit = parseInt(args[++i]); break;
      case '--window-ms':   config.windowMs = parseInt(args[++i]); break;
      case '--max-file-size': config.maxFileSize = parseFloat(args[++i]); break;
      case '--bandwidth-kbps': config.bandwidthKbps = parseInt(args[++i]); break;
      case '--help': case '-h':
        console.log(`
  图像灰度化服务器 - 限速选项

  --port <number>          端口号 (默认: 3000)
  --rate-limit <number>    每分钟最大请求数 (默认: 60)
  --window-ms <number>     限流时间窗口, 毫秒 (默认: 60000)
  --max-file-size <number> 最大上传文件大小, MB (默认: 10)
  --bandwidth-kbps <number> 上传带宽限制, KB/s, 0=不限 (默认: 0)

  示例:
    node index.js --rate-limit 30 --max-file-size 5
    node index.js --bandwidth-kbps 512 --rate-limit 100
`);
        process.exit(0);
    }
  }
  return config;
}

const config = parseArgs();

// ── WASM 初始化 ──────────────────────────────────────────
let wasmExports = null;
let wasmMemory = null;

async function initWasm() {
  const wasmPath = path.join(__dirname, 'wasm', 'grayscale.wasm');
  const wasmBuffer = fs.readFileSync(wasmPath);
  const { instance } = await WebAssembly.instantiate(wasmBuffer, {});
  wasmExports = instance.exports;
  wasmMemory = wasmExports.memory;
  console.log(`WASM initialized. memory pages: ${wasmMemory.buffer.byteLength / 65536}`);
}

function ensureMemory(size) {
  const needed = size + 8;
  if (wasmMemory.buffer.byteLength < needed) {
    const pages = Math.ceil((needed - wasmMemory.buffer.byteLength) / 65536);
    wasmMemory.grow(pages);
  }
}

// ── 带宽限制中间件 ────────────────────────────────────────
function bandwidthLimiter(maxKbps) {
  if (maxKbps <= 0) return (req, res, next) => next();
  return (req, res, next) => {
    let totalBytes = 0;
    let lastCheck = Date.now();
    const maxBytesPerSec = maxKbps * 1024;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      const elapsed = (Date.now() - lastCheck) / 1000;
      if (elapsed > 0 && totalBytes / elapsed > maxBytesPerSec) {
        const delay = (totalBytes / maxBytesPerSec - elapsed) * 1000;
        req.pause();
        setTimeout(() => {
          totalBytes = 0;
          lastCheck = Date.now();
          req.resume();
        }, delay);
      }
    });
    next();
  };
}

// ── 服务器配置 ──────────────────────────────────────────
const app = express();
const PORT = config.port;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxFileSize * 1024 * 1024 },
});

// 全局限速（仅 API 路由）
const apiLimiter = rateLimit({
  windowMs: config.windowMs,
  max: config.rateLimit,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: '请求过于频繁',
    limit: config.rateLimit,
    windowMs: config.windowMs,
    retryAfterMs: config.windowMs,
  },
});

app.use(express.static(path.join(__dirname, '../public')));
app.use('/api/', apiLimiter);
app.use('/api/grayscale', bandwidthLimiter(config.bandwidthKbps));

// ── 当前配置查询接口 ─────────────────────────────────────
app.get('/api/config', (req, res) => {
  res.json({
    port: config.port,
    rateLimit: config.rateLimit,
    windowMs: config.windowMs,
    maxFileSizeMB: config.maxFileSize,
    bandwidthKbps: config.bandwidthKbps,
    rateLimitDesc: `每 ${config.windowMs / 1000} 秒内最多 ${config.rateLimit} 次请求`,
    bandwidthDesc: config.bandwidthKbps > 0 ? `上传带宽限制: ${config.bandwidthKbps} KB/s` : '上传带宽: 不限制',
  });
});

// ── 灰度化接口 ───────────────────────────────────────────
app.post('/api/grayscale', upload.single('image'), async (req, res) => {
  try {
    if (!wasmExports) return res.status(503).json({ error: 'WASM not ready' });
    if (!req.file) return res.status(400).json({ error: 'No image uploaded' });

    const img = sharp(req.file.buffer);
    const metadata = await img.metadata();
    const width = metadata.width;
    const height = metadata.height;
    const totalBytes = width * height * 4;

    const { data } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });

    ensureMemory(totalBytes);

    const mem = new Uint8Array(wasmMemory.buffer);
    const offset = 0;
    mem.set(data, offset);

    wasmExports.grayscale(offset, totalBytes);

    const outputData = Buffer.from(mem.subarray(offset, offset + totalBytes));
    const outputBuffer = await sharp(outputData, {
      raw: { width, height, channels: 4 },
    }).png().toBuffer();

    res.setHeader('Content-Type', 'image/png');
    res.send(outputBuffer);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// ── 启动 ────────────────────────────────────────────────
initWasm().then(() => {
  app.listen(PORT, () => {
    console.log(`\n  服务器已启动:`);
    console.log(`    地址:     http://localhost:${PORT}`);
    console.log(`    请求限速: ${config.rateLimit} 次 / ${config.windowMs / 1000}秒`);
    console.log(`    文件上限: ${config.maxFileSize} MB`);
    console.log(`    上传带宽: ${config.bandwidthKbps > 0 ? config.bandwidthKbps + ' KB/s' : '不限制'}`);
    console.log(`    配置查询: http://localhost:${PORT}/api/config\n`);
  });
});
