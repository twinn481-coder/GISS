import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  process.env.MAPSTEPS_ROOT || path.dirname(fileURLToPath(import.meta.url)),
);
const comfyUrl = (process.env.COMFYUI_URL || "http://127.0.0.1:8188").replace(/\/$/, "");
const envFile = path.join(path.dirname(fileURLToPath(import.meta.url)), ".env");
try {
  const envText = await fs.readFile(envFile, "utf8");
  for (const line of envText.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
} catch {}
const openAiModel = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const chatRateLimits = new Map();
let chatUsageDay = new Date().toISOString().slice(0, 10);
let chatUsageCount = 0;
const maxDailyChatRequests = Math.max(
  1,
  Number.parseInt(process.env.OPENAI_DAILY_REQUEST_LIMIT || "30", 10) || 30,
);
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
};

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function readJson(req, maxBytes = 12_000) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > maxBytes) throw new Error("Yêu cầu quá lớn.");
  }
  return JSON.parse(body || "{}");
}

function takeChatSlot(req) {
  const now = Date.now();
  const ip = req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "unknown";
  const recent = (chatRateLimits.get(ip) || []).filter((time) => now - time < 60_000);
  if (recent.length >= 12) {
    chatRateLimits.set(ip, recent);
    return false;
  }
  recent.push(now);
  chatRateLimits.set(ip, recent);
  if (chatRateLimits.size > 5000) {
    for (const [key, times] of chatRateLimits) {
      if (!times.some((time) => now - time < 60_000)) chatRateLimits.delete(key);
    }
  }
  return true;
}

async function askOpenAi(messages, locale = "vi") {
  const instructions =
    locale === "zh-TW"
      ? "你是 Mapsteps 學習助理，專長為 GIS、遙測、QGIS、ArcGIS Pro 與 BIM/Revit。請全程使用臺灣繁體中文，提供清楚、可操作的步驟；不確定時說明假設，不要捏造資料、軟體版本或分析結果。必要時提醒使用者確認資料來源、座標系統與授權。不要生成或描述生成圖片。"
      : "Bạn là trợ lý học tập Mapsteps, chuyên GIS, viễn thám, QGIS, ArcGIS Pro và BIM/Revit. Trả lời bằng tiếng Việt tự nhiên, rõ ràng, ưu tiên từng bước thực hành; nếu người học hỏi bằng tiếng Trung thì dùng chữ phồn thể và thêm pinyin khi phù hợp. Không bịa dữ liệu, phiên bản phần mềm hay kết quả phân tích. Nêu giả định và nhắc kiểm tra giấy phép/nguồn dữ liệu khi cần. Không tạo hoặc mô tả việc tạo ảnh.";
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: openAiModel,
      instructions,
      input: messages,
      max_output_tokens: 1000,
    }),
    signal: AbortSignal.timeout(45_000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result.error?.message || "OpenAI API không xử lý được yêu cầu.";
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  const answer =
    result.output_text ||
    result.output
      ?.flatMap((item) => item.content || [])
      .filter((item) => item.type === "output_text")
      .map((item) => item.text)
      .join("\n");
  if (!answer) throw new Error("AI chưa trả về nội dung. Miu thử gửi lại nhé.");
  return answer;
}

async function checkComfy() {
  try {
    const [system, checkpoints] = await Promise.all([
      fetch(`${comfyUrl}/system_stats`, { signal: AbortSignal.timeout(2500) }),
      fetch(`${comfyUrl}/models/checkpoints`, { signal: AbortSignal.timeout(2500) }),
    ]);
    if (!system.ok || !checkpoints.ok) return { connected: false, models: [] };
    return { connected: true, models: await checkpoints.json() };
  } catch {
    return { connected: false, models: [] };
  }
}

function buildWorkflow(prompt, checkpoint) {
  const seed = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
  return {
    "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: checkpoint } },
    "2": {
      class_type: "CLIPTextEncode",
      inputs: { text: prompt, clip: ["1", 1] },
    },
    "3": {
      class_type: "CLIPTextEncode",
      inputs: {
        text: "blurry, unreadable text, misspelled labels, watermark, clutter, distorted interface, extra fingers, low quality",
        clip: ["1", 1],
      },
    },
    "4": {
      class_type: "EmptyLatentImage",
      inputs: { width: 640, height: 512, batch_size: 1 },
    },
    "5": {
      class_type: "KSampler",
      inputs: {
        seed,
        steps: 20,
        cfg: 6.5,
        sampler_name: "dpmpp_2m",
        scheduler: "karras",
        denoise: 1,
        model: ["1", 0],
        positive: ["2", 0],
        negative: ["3", 0],
        latent_image: ["4", 0],
      },
    },
    "6": {
      class_type: "VAEDecode",
      inputs: { samples: ["5", 0], vae: ["1", 2] },
    },
    "7": {
      class_type: "SaveImage",
      inputs: { filename_prefix: "mapsteps/tutorial", images: ["6", 0] },
    },
  };
}

async function generateWithComfy(prompt) {
  const { connected, models } = await checkComfy();
  if (!connected) {
    throw new Error("ComfyUI chưa chạy. Miu mở ComfyUI trước rồi thử lại nhé.");
  }
  if (!Array.isArray(models) || models.length === 0) {
    throw new Error("Chưa có model checkpoint. Tải model miễn phí và đặt vào ComfyUI/models/checkpoints.");
  }

  const queue = await fetch(`${comfyUrl}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: buildWorkflow(prompt, models[0]) }),
    signal: AbortSignal.timeout(10_000),
  });
  const queueData = await queue.json().catch(() => ({}));
  if (!queue.ok || !queueData.prompt_id) {
    throw new Error(queueData.error?.message || "ComfyUI không nhận được quy trình tạo ảnh.");
  }

  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const historyResponse = await fetch(`${comfyUrl}/history/${queueData.prompt_id}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!historyResponse.ok) continue;
    const history = await historyResponse.json();
    const outputs = history[queueData.prompt_id]?.outputs || {};
    const images = Object.values(outputs).flatMap((node) => node.images || []);
    if (!images.length) continue;
    const image = images[0];
    const params = new URLSearchParams({
      filename: image.filename,
      subfolder: image.subfolder || "",
      type: image.type || "output",
    });
    const imageResponse = await fetch(`${comfyUrl}/view?${params}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!imageResponse.ok) throw new Error("Không tải được ảnh đã tạo từ ComfyUI.");
    const bytes = Buffer.from(await imageResponse.arrayBuffer());
    return `data:image/png;base64,${bytes.toString("base64")}`;
  }
  throw new Error("Tạo ảnh mất quá lâu. Thử giảm độ phân giải hoặc số bước trong ComfyUI.");
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (req.method === "GET" && url.pathname === "/api/chat-status") {
    return sendJson(res, 200, {
      configured: Boolean(process.env.OPENAI_API_KEY),
      model: openAiModel,
    });
  }
  if (req.method === "POST" && url.pathname === "/api/chat") {
    if (process.env.MAPSTEPS_DISABLE_CHAT === "1") {
      return sendJson(res, 503, { error: "Chat AI đang tắt trên bản này." });
    }
    if (!process.env.OPENAI_API_KEY) {
      return sendJson(res, 503, {
        error: "Bot đã được tích hợp nhưng chưa bật: cần thêm OPENAI_API_KEY vào file .env trên máy chủ.",
      });
    }
    const today = new Date().toISOString().slice(0, 10);
    if (today !== chatUsageDay) {
      chatUsageDay = today;
      chatUsageCount = 0;
    }
    if (chatUsageCount >= maxDailyChatRequests) {
      return sendJson(res, 429, {
        error: "Bot đã chạm giới hạn lượt dùng trong ngày để kiểm soát chi phí. Thử lại ngày mai nhé.",
      });
    }
    if (!takeChatSlot(req)) {
      return sendJson(res, 429, {
        error: "Miu gửi hơi nhanh rồi; chờ một phút rồi thử lại nhé.",
      });
    }
    try {
      const { messages, locale } = await readJson(req, 20_000);
      if (!Array.isArray(messages) || messages.length < 1 || messages.length > 12) {
        return sendJson(res, 400, { error: "Cuộc trò chuyện cần từ 1 đến 12 tin nhắn gần nhất." });
      }
      const safeMessages = [];
      for (const message of messages) {
        if (
          !message ||
          !["user", "assistant"].includes(message.role) ||
          typeof message.content !== "string" ||
          !message.content.trim() ||
          message.content.length > 3000
        ) {
          return sendJson(res, 400, { error: "Tin nhắn không hợp lệ hoặc quá dài (tối đa 3.000 ký tự)." });
        }
        safeMessages.push({ role: message.role, content: message.content.trim() });
      }
      chatUsageCount += 1;
      return sendJson(res, 200, {
        reply: await askOpenAi(safeMessages, locale === "zh-TW" ? "zh-TW" : "vi"),
      });
    } catch (error) {
      const status = error.name === "TimeoutError" ? 504 : error.status === 429 ? 429 : 502;
      const message =
        error.status === 401
          ? "API key OpenAI chưa hợp lệ. Kiểm tra OPENAI_API_KEY trong file .env."
          : error.status === 429
            ? "OpenAI báo hết hạn mức hoặc thiếu credit API. Kiểm tra trang Billing của Platform."
            : error.message || "Không kết nối được với AI.";
      return sendJson(res, status, { error: message });
    }
  }
  if (req.method === "GET" && url.pathname === "/api/status") {
    const status = await checkComfy();
    return sendJson(res, 200, {
      connected: status.connected,
      modelCount: status.models.length,
      models: status.models,
      service: "ComfyUI local",
    });
  }
  if (req.method === "POST" && url.pathname === "/api/generate-image") {
    return sendJson(res, 410, { error: "Tạo ảnh AI đã được tắt trên Mapsteps." });
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendJson(res, 405, { error: "Method không được hỗ trợ." });
  }

  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") pathname = "/index.html";
  else if (pathname.endsWith("/")) pathname += "index.html";
  const target = path.resolve(root, `.${pathname}`);
  if (!target.startsWith(root + path.sep) && target !== root) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  try {
    const data = await fs.readFile(target);
    res.writeHead(200, {
      "Content-Type": mime[path.extname(target).toLowerCase()] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache",
    });
    return req.method === "HEAD" ? res.end() : res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }
});

const port = Number(process.env.PORT || 4317);
server.listen(port, "0.0.0.0", () => {
  console.log(`Mapsteps chạy tại http://127.0.0.1:${port}`);
  console.log(`LAN: http://<địa-chỉ-IP-máy-tính>:${port}`);
  console.log(`Image service: ComfyUI (${comfyUrl})`);
});
