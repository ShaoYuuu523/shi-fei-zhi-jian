// =========================================
// AI 結局改寫模組（只在伺服器端執行）
//   buildMessages(game) → 把遊戲紀錄組成 prompt
//   writeEnding(game)   → 呼叫 AI，回傳整理好的結局文字
// 金鑰從 process.env 讀取，這個檔案不會被送到瀏覽器。
// =========================================

const STAT_LABELS = {
  trust: '勞資信任',
  stamina: '員工體力',
  satisfaction: '旅客滿意度',
  assets: '資產',
};

// 失敗結局的「死因」，給 AI 當故事的方向（對應提案第 9 頁的八種結局）
const CAUSE_HINTS = {
  trust: {
    zero: '勞資信任歸零：工會發動罷工，連假全面停飛。',
    max:  '勞資信任爆表：對工會照單全收，工會被質疑和公司走太近、淪為「御用工會」，股東認為公司失控。',
  },
  stamina: {
    zero: '員工體力歸零：第一線組員過勞病倒，民航局介入開罰。',
    max:  '員工體力爆表：排班過鬆、運能不足，連假大量減班，人力成本失控。',
  },
  satisfaction: {
    zero: '旅客滿意度歸零：旅客抵制，旅行社集體求償。',
    max:  '旅客滿意度爆表：為了討好旅客縱容奧客，空服員在機上遭到暴力對待。',
  },
  assets: {
    zero: '資產歸零：資金斷鏈，公司被迫重整。',
    max:  '資產爆表：獲利創新高、年終卻很低，遭到輿論圍剿。',
  },
};

const TYPE_TONE = {
  bad:    '遊戲失敗。語氣沉重、寫實，但不要說教，讓讀者自己感受到這個結果是怎麼一步步累積出來的。',
  normal: '撐過了 15 天，但有些指標失衡。語氣平靜，表面上一切照常，卻寫出被藏在數字後面的代價。',
  good:   '撐過了 15 天，四項指標都還算平衡。語氣溫和、帶一點希望，但不要粉飾太平：平衡是靠很多人的退讓換來的。',
};

// 系統提示：世界觀與寫作規則（每一局都一樣）
const SYSTEM_PROMPT = `你是卡牌遊戲《是飛之間 Between Right and Flight》的結局作者。

【世界觀】
2026 年 12 月，台灣航空業運量創下新高，但第一線人力嚴重流失。此時正是連假前夕，是一年中旅運需求最高、公司最怕停飛、旅客也最容易被激怒的時刻。
玩家扮演虛構的「雲島航空」高層，在 15 天內面對各方事件做出選擇，在勞資信任、員工體力、旅客滿意度、資產四項指標之間求平衡。

【這個遊戲想說的事】
- 不站在勞方或資方任何一邊。衝突往往不是好人對抗壞人，而是兩種正當權益（例如勞工的健康與旅客的通行）在制度下的碰撞。
- 玩家看到的是「員工體力 -10」這種冰冷數字，但對真實的人來說，那是休息時間、家庭生活、健康與尊嚴。你的工作就是把數字還原成人。

【寫作規則】
1. 用繁體中文（台灣用語），寫一段 100～150 字的結局，最多不要超過 180 字。
2. 從一位被玩家決策影響的人物視角來寫，例如座艙長、空服員、機師、地勤、工會幹部、旅客或財務主管；人物用虛構的名字或職稱。
3. 具體寫出玩家做過的 1～2 個關鍵選擇帶來的影響，但不要逐條列出選擇。
4. 不要出現任何數字、指標名稱或遊戲術語（例如「勞資信任」「第 3 天」「+10」）。
5. 不要評判玩家是好人或壞人，不要說教，結尾留一點餘韻。
6. 只能用「雲島航空」，不要提到任何真實的航空公司或真實人物。
7. 只輸出結局內文：不要標題、不要引號包住全文、不要 Markdown 符號。`;

// 從選擇紀錄裡挑出「關鍵選擇」：數值變動最大的幾次，加上最後一次（通常是致命的那一步）
function pickKeyChoices(history, max) {
  const scored = history.map((h, i) => {
    const delta = h.delta || {};
    const impact = Object.values(delta).reduce((sum, v) => sum + Math.abs(Number(v) || 0), 0);
    return { h, i, impact };
  });
  const top = scored.slice().sort((a, b) => b.impact - a.impact).slice(0, max);
  const last = scored[scored.length - 1];
  if (last && !top.includes(last)) top[top.length - 1] = last;
  return top.sort((a, b) => a.i - b.i).map(x => x.h);   // 照時間順序排回來
}

function describeDelta(delta) {
  const parts = [];
  for (const key in delta) {
    const v = Number(delta[key]);
    if (!v || !STAT_LABELS[key]) continue;
    parts.push(`${STAT_LABELS[key]}${v > 0 ? '上升' : '下降'}${Math.abs(v) >= 15 ? '很多' : ''}`);
  }
  return parts.length ? parts.join('、') : '沒有明顯影響';
}

// 把這一局的資料組成給 AI 的訊息
function buildMessages(game) {
  const type = TYPE_TONE[game.type] ? game.type : 'normal';
  const lines = [];
  lines.push(`結局類型：${TYPE_TONE[type]}`);

  if (type === 'bad' && game.cause && CAUSE_HINTS[game.cause.stat]) {
    const hint = CAUSE_HINTS[game.cause.stat][game.cause.side];
    if (hint) lines.push(`失敗原因：${hint}`);
  }
  lines.push(`玩家撐了 ${game.day} 天（目標 15 天）。`);

  const stats = game.stats || {};
  const statText = Object.keys(STAT_LABELS)
    .map(k => `${STAT_LABELS[k]} ${stats[k]}`)
    .join('、');
  lines.push(`最後的狀態（0～100，僅供你理解，不要寫進結局）：${statText}`);

  const keyChoices = pickKeyChoices(game.history, 5);
  if (keyChoices.length) {
    lines.push('玩家的關鍵選擇（照時間順序）：');
    keyChoices.forEach(h => {
      const who = h.speaker ? `${h.speaker}提出` : '事件：';
      lines.push(`- ${who}「${h.text}」玩家選擇「${h.choice}」→ ${describeDelta(h.delta)}`);
    });
  }

  if (game.baseText) {
    lines.push(`原本預寫的結局（可以參考方向，但請重新寫成人物故事）：${game.baseText}`);
  }
  lines.push('請寫出這一局的結局。');

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: lines.join('\n') },
  ];
}

// 整理 AI 回傳的文字：去掉 Markdown 符號、多餘空白，太長就在句號處截斷
function cleanText(raw) {
  let text = String(raw || '')
    .replace(/[*#>`_]/g, '')
    .replace(/^[「『"]+|[」』"]+$/g, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
  // AI 有時會自己加一行標題（例如「結局」），第一行很短又不是句子就拿掉
  const firstBreak = text.indexOf('\n');
  if (firstBreak > 0 && firstBreak <= 12 && !/[。！？]/.test(text.slice(0, firstBreak))) {
    text = text.slice(firstBreak + 1).trim();
  }
  const LIMIT = 230;
  if (text.length > LIMIT) {
    const cut = text.slice(0, LIMIT);
    const lastStop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'));
    text = lastStop > 80 ? cut.slice(0, lastStop + 1) : cut + '⋯';
  }
  return text;
}

// 呼叫 AI（OpenAI 相容的 chat/completions 格式；Gemini、myai168 等都能用）
async function callChatAPI(messages, override) {
  override = override || {};
  const baseUrl = (process.env.AI_BASE_URL || '').replace(/\/+$/, '');
  const apiKey = process.env.AI_API_KEY;
  const model = override.model || process.env.AI_MODEL;
  const timeoutMs = override.timeoutMs || Number(process.env.AI_TIMEOUT_MS) || 15000;

  if (!baseUrl) throw new Error('.env 裡沒有設定 AI_BASE_URL');
  if (!apiKey || apiKey.startsWith('請填入')) throw new Error('.env 裡沒有設定 AI_API_KEY');
  if (!model) throw new Error('.env 裡沒有設定 AI_MODEL');
  if (typeof fetch !== 'function') throw new Error('Node.js 版本太舊，請升級到 18 以上（需要內建的 fetch）');

  const body = { model, messages, temperature: 0.9 };
  const effort = override.effort !== undefined ? override.effort : process.env.AI_REASONING_EFFORT;
  if (effort) body.reasoning_effort = effort;

  let res;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,   // 金鑰只出現在伺服器送給 AI 服務的請求裡
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new Error(`AI 超過 ${timeoutMs / 1000} 秒沒有回應`);
    }
    throw new Error('連不到 AI 服務：' + err.message);
  }

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`AI 服務回傳 ${res.status}：${detail}`);
  }
  const data = await res.json();
  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!content) throw new Error('AI 回傳的內容是空的');
  return content;
}

// 診斷用：列出這把金鑰能用的模型（GET {AI_BASE_URL}/models）
async function listModels() {
  const baseUrl = (process.env.AI_BASE_URL || '').replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/models`, {
    headers: { Authorization: `Bearer ${process.env.AI_API_KEY}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`列模型失敗 ${res.status}：${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return (data.data || []).map(m => m.id);
}

// 對外的主函式
async function writeEnding(game, override) {
  const mode = process.env.AI_MODE || 'mock';

  if (mode === 'mock') {
    // 開發用：不呼叫 AI、不花額度，直接用預寫結局
    return { text: (game.baseText || '（預寫結局）') + '\n（測試模式：AI_MODE=mock，沒有呼叫 AI）', source: 'mock' };
  }

  const raw = await callChatAPI(buildMessages(game), override);
  const text = cleanText(raw);
  if (text.length < 20) throw new Error('AI 回傳的結局太短：' + text);
  return { text, source: 'ai' };
}

module.exports = { writeEnding, buildMessages, cleanText, callChatAPI, listModels };
