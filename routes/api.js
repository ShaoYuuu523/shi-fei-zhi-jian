// =========================================
// 遊戲用 API 路由（掛在 /api 底下）
//   GET  /api/events  → 讀 data/events.json，回傳事件卡陣列
//   POST /api/ending  → 由伺服器呼叫 AI，把這一局改寫成角色故事
// =========================================
var express = require('express');
var fs = require('fs');
var path = require('path');
var router = express.Router();
var ai = require('../lib/aiEnding');   // AI 結局模組（金鑰只在裡面用）
var writeEnding = ai.writeEnding;

// 事件資料放在 data/（不在 public/ 裡），前端只能透過這支 API 拿到
var EVENTS_PATH = path.join(__dirname, '..', 'data', 'events.json');

// ---------- GET /api/events ----------
router.get('/events', function (req, res) {
  // 每次請求都重新讀檔：組員改了 events.json，重新整理網頁就看得到，不用重開伺服器
  fs.readFile(EVENTS_PATH, 'utf8', function (err, raw) {
    if (err) {
      console.error('讀不到 events.json：', err.message);
      return res.status(500).json({ error: '讀不到事件資料（data/events.json）' });
    }
    try {
      var cards = JSON.parse(raw);
      res.json(cards);
    } catch (parseErr) {
      // 最常見的情況：JSON 少了逗號、多了逗號，或用了單引號
      console.error('events.json 格式錯誤：', parseErr.message);
      res.status(500).json({ error: 'events.json 格式錯誤：' + parseErr.message });
    }
  });
});

// ---------- GET /api/ai-check（診斷用，只能從本機打開）----------
// 檢查 .env 設定並實際呼叫一次 AI，回報哪裡出錯；絕對不會顯示金鑰本身
router.get('/ai-check', async function (req, res) {
  var ip = req.ip || '';
  if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) {
    return res.status(403).json({ error: '只能在跑伺服器的這台電腦上打開' });
  }
  var key = process.env.AI_API_KEY || '';
  var redact = function (text) { return key ? String(text).split(key).join('[金鑰已隱藏]') : String(text); };

  // 看 .env 檔裡有沒有重複或缺少的設定（只看設定名稱，不看內容）
  var envInfo = {};
  try {
    var raw = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
    var names = raw.split(/\r?\n/)
      .map(function (l) { return l.trim(); })
      .filter(function (l) { return l && l[0] !== '#' && l.indexOf('=') > 0; })
      .map(function (l) { return l.slice(0, l.indexOf('=')).trim(); });
    var count = {};
    names.forEach(function (n) { count[n] = (count[n] || 0) + 1; });
    envInfo.找到的設定 = names;
    envInfo.重複的設定 = Object.keys(count).filter(function (n) { return count[n] > 1; });
    envInfo.缺少的設定 = ['AI_MODE', 'AI_BASE_URL', 'AI_MODEL', 'AI_API_KEY'].filter(function (n) { return !count[n]; });
  } catch (e) {
    envInfo.錯誤 = '讀不到 .env 檔：' + e.code;
  }

  var report = {
    Node版本: process.version,
    有內建fetch: typeof fetch === 'function',
    env檔: envInfo,
    目前生效的設定: {
      AI_MODE: process.env.AI_MODE || '(沒設定，預設 mock)',
      AI_BASE_URL: process.env.AI_BASE_URL || '(沒設定)',
      AI_MODEL: process.env.AI_MODEL || '(沒設定)',
      AI_REASONING_EFFORT: process.env.AI_REASONING_EFFORT || '(沒設定)',
      AI_TIMEOUT_MS: process.env.AI_TIMEOUT_MS || '(沒設定，預設 15000)',
    },
    金鑰檢查: {
      有設定: key.length > 0 && key.indexOf('請填入') !== 0,
      長度: key.length,
      含有空白或引號: /[\s"'「」]/.test(key),
    },
  };

  if ((process.env.AI_MODE || 'mock') === 'mock') {
    report.實際呼叫 = '目前是 mock 模式，不會呼叫 AI。要測試請把 AI_MODE 改成 live 並重開伺服器。';
    return res.json(report);
  }

  // 網址參數（只影響這次診斷，不會改 .env）：
  //   ?models=1        列出可用模型
  //   ?ping=1          只請 AI 回一個字，量「純連線」時間
  //   ?model=名稱      暫時換模型測試
  //   ?effort=minimal  暫時換 reasoning_effort（effort=none 表示不送這個參數）
  var q = req.query;
  var override = { timeoutMs: 60000 };
  if (q.model) override.model = String(q.model);
  if (q.effort) override.effort = q.effort === 'none' ? '' : String(q.effort);
  report.這次測試用的模型 = override.model || process.env.AI_MODEL;
  report.這次測試用的effort = override.effort !== undefined ? (override.effort || '(不送)') : (process.env.AI_REASONING_EFFORT || '(不送)');

  if (q.models) {
    try {
      var ids = await ai.listModels();
      report.可用模型 = ids.filter(function (id) { return /gemini|gemma/i.test(id); });
    } catch (err) {
      report.可用模型 = redact(err.message);
    }
    return res.json(report);
  }

  var started = Date.now();
  try {
    if (q.ping) {
      var reply = await ai.callChatAPI([{ role: 'user', content: '只回覆「OK」兩個字母。' }], override);
      report.實際呼叫 = { 成功: true, 測試: 'ping', 花費毫秒: Date.now() - started, AI回覆: reply.slice(0, 50) };
    } else {
      var result = await writeEnding({
        type: 'good', day: 15, cause: null,
        stats: { trust: 50, stamina: 50, satisfaction: 50, assets: 50 },
        history: [], baseText: '你撐過了 15 天。',
      }, override);
      report.實際呼叫 = { 成功: true, 測試: '完整結局', 花費毫秒: Date.now() - started, 字數: result.text.length, AI回覆: result.text };
    }
  } catch (err) {
    report.實際呼叫 = { 成功: false, 花費毫秒: Date.now() - started, 錯誤: redact(err.message) };
  }
  res.json(report);
});

// ---------- POST /api/ending ----------
// 前端送來：{ type, day, stats, cause, history: [{ day, id, speaker, text, side, choice, delta }], baseText }
// 回傳：    { text, source: 'ai' | 'mock', ms }
// 失敗時回傳 502，前端改顯示預寫結局
router.post('/ending', async function (req, res) {
  var game = cleanGame(req.body);
  if (!game) {
    return res.status(400).json({ error: '缺少 history（玩家的選擇紀錄）' });
  }

  var started = Date.now();
  try {
    var result = await writeEnding(game);
    var ms = Date.now() - started;
    console.log('AI 結局完成（' + result.source + '，' + ms + ' ms）');
    res.json({ text: result.text, source: result.source, ms: ms });
  } catch (err) {
    var k = process.env.AI_API_KEY;
    console.error('AI 結局產生失敗：', k ? err.message.split(k).join('[金鑰已隱藏]') : err.message);
    res.status(502).json({ error: 'AI 結局產生失敗' });
  }
});

// 只留下需要的欄位，並限制長度：前端送來的資料不能完全相信，也避免 prompt 被塞進奇怪的長文字
function cleanGame(body) {
  if (!body || !Array.isArray(body.history)) return null;
  var str = function (v, max) { return String(v == null ? '' : v).slice(0, max); };
  var num = function (v) { var n = Number(v); return isFinite(n) ? Math.round(n) : 0; };
  var STAT_KEYS = ['trust', 'stamina', 'satisfaction', 'assets'];

  var stats = {};
  STAT_KEYS.forEach(function (k) { stats[k] = num(body.stats && body.stats[k]); });

  var history = body.history.slice(0, 30).map(function (h) {
    h = h || {};
    var delta = {};
    STAT_KEYS.forEach(function (k) { if (h.delta && h.delta[k]) delta[k] = num(h.delta[k]); });
    return {
      day: num(h.day),
      id: str(h.id, 20),
      speaker: str(h.speaker, 20),
      text: str(h.text, 120),
      side: h.side === 'left' ? 'left' : 'right',
      choice: str(h.choice, 40),
      delta: delta,
    };
  });

  var cause = null;
  if (body.cause && STAT_KEYS.indexOf(body.cause.stat) >= 0) {
    cause = { stat: body.cause.stat, side: body.cause.side === 'max' ? 'max' : 'zero' };
  }

  return {
    type: ['bad', 'normal', 'good'].indexOf(body.type) >= 0 ? body.type : 'normal',
    day: num(body.day),
    stats: stats,
    cause: cause,
    history: history,
    baseText: str(body.baseText, 200),
  };
}

module.exports = router;
