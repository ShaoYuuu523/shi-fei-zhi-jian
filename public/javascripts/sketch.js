// =========================================
// 1. 遊戲資料
// =========================================

// 四項指標（0～100）。歸零或爆表 → 遊戲失敗
const START_VALUE = 50;
let stats = { trust: START_VALUE, stamina: START_VALUE, satisfaction: START_VALUE, assets: START_VALUE};

const STAT_INFO = [
    { key: 'trust', label: '勞資信任'},
    { key: 'stamina', label: '員工體力'},
    { key: 'satisfaction', label: '旅客滿意度'},
    { key: 'assets', label: '資產'}
]

let shown = { ...stats};

// 事件卡：不寫死在這裡，開場時向伺服器 GET /api/events 拿（資料在 data/events.json）
let cards = [];
let loadError = null;    // 載入失敗時的錯誤訊息；null = 沒有錯誤
let cardIndex = 0;

// 玩家的選擇紀錄：每次選擇存一筆 { day, id, speaker, text, side, choice, delta }
// 結局時送給伺服器，讓 AI 改寫成角色故事
let choiceLog = [];

// AI 結局：{ status: 'loading' | 'done' | 'fallback', text }；null = 還沒請求
let aiEnding = null;
let endingRequestId = 0;          // 每局結局請求的編號，避免「重新開始」後舊的回覆蓋到新的一局
const AI_TIMEOUT_MS = 35000;      // 前端最多等 35 秒（要比 .env 的 AI_TIMEOUT_MS 長），超過就改用預寫結局
let cardX = 0;       // 卡片的水平位移，0 = 在正中間

//回合進度
const TOTAL_DAYS = 15;
let day = 1;

// 預寫結局：AI 產生失敗或逾時時的備援文字
// 失敗結局：每項指標「歸零 zero」和「爆表 max」各一個，共 8 種
const BAD_ENDINGS = {
    trust: {
        zero: '勞資信任歸零。工會宣布罷工，所有航班停飛，你被董事會撤換。',
        max:  '勞資信任爆表。工會的要求你照單全收，股東認為公司已經失控，你被迫下台。',
    },
    stamina: {
        zero: '員工體力歸零。第一線人員接連病倒，航班因人力不足大量取消。',
        max:  '員工體力爆表。班表排得太鬆，人力成本失控，公司宣布裁員重整。',
    },
    satisfaction: {
        zero: '旅客滿意度歸零。客訴與退票湧進，民航局介入調查，你引咎辭職。',
        max:  '旅客滿意度爆表。為了討好旅客不計代價，第一線員工集體出走。',
    },
    assets: {
        zero: '資產歸零。公司現金流斷裂，宣布破產重整。',
        max:  '資產爆表。帳面亮眼，但所有人都知道這些錢是從誰身上省下來的。',
    },
};
const NORMAL_ENDING = '你撐過了 15 天，雲島航空照常起飛。只是有些代價，被藏在數字後面。';
const GOOD_ENDING   = '你撐過了 15 天，而且各方都還站得住。這份平衡不完美，但所有人都還在。';
const GOOD_MIN = 30;   // 撐完 15 天時，四項都在 30～70 之間 → 好結局
const GOOD_MAX = 70;

let ending = null;     // 結局資料：{ type: 'bad' | 'normal' | 'good', text, cause? }；null = 遊戲進行中

// 重新開始按鈕
const BTN_W = 180;
const BTN_H = 50;
const BTN_CY = 510;

// =========================================
// 2. 卡片狀態
// =========================================
const CARD_W = 260;
const CARD_H = 280;
const CARD_CY = 395;   // 卡片中心的 y
const THRESHOLD = 120;   // 拖超過這個距離才算選擇

let state = 'idle';      // 'idle' 待機 | 'dragging' 拖曳中 | 'flying' 飛出去
let grabOffset = 0;      // 抓住卡片時，滑鼠和卡片的距離
let flyDir = 0;          // 飛出方向：-1 左、1 右

// =========================================
// 3. 小工具函式
// =========================================

// 把數值限制在 min～max 之間
function keepInRange(value, min, max) {
  if (value < min) {
    return min;
  } else if (value > max) {
    return max;
  } else {
    return value;
  }
}

// =========================================
// 4. p5 主流程
// =========================================
function setup(){
    createCanvas(960, 600);
    loadEvents();           // 向伺服器拿事件卡（非同步，拿到之前 draw 會顯示「載入中」）
}

function draw(){
    background(245, 240, 230);
    if (cards.length === 0) {   // 卡片還沒到（或載入失敗）→ 只畫提示
        drawLoading();
        return;
    }
    if (ending) {           // 遊戲已結束 → 只畫結局畫面
        drawEnding();
        return;
    }
    updateCard();           //更新卡片位置與指標動畫
    drawProgress();         //回合進度
    drawStats();            //四項指標
    drawEventText();        //事件文字
    drawOptions();          //左右選項
    drawCard();             //卡片
    drawHint();             //操作提示
}

// =========================================
// 5. 更新（每一幀都跑）
// =========================================
function updateCard() {
  if (state === 'idle') {
    cardX = cardX + (0 - cardX) * 0.2;
  } else if (state === 'flying') {
    cardX += flyDir * 40;
    if (Math.abs(cardX) > width) nextCard();
  }

  // 指標動畫
  for (const s of STAT_INFO) {
    shown[s.key] = shown[s.key] + (stats[s.key] - shown[s.key]) * 0.1;
  }
}

// =========================================
// 6. 繪圖
// =========================================
function drawProgress(){
    noStroke();
    fill(60);
    textSize(18);
    textAlign(LEFT, TOP);
    text(`第 ${day} / ${TOTAL_DAYS} 天`, 24,20);

    fill(130);
    textSize(14);
    textAlign(RIGHT, TOP);
    text(`距目標還剩 ${TOTAL_DAYS - day} 天`,  width - 24, 22);
}

function drawStats(){
    const size = 56, gap = 80, y=40;           // y = 圖示上緣
    const totalW = STAT_INFO.length* size + (STAT_INFO.length - 1) * gap;     //這邊是在算數值總長度 + 中間間隔的長度 = 數值面板的長度
    const x0 = (width - totalW) / 2;        //讓四個圖示整排置中

    let preview = {};
    if (state === 'dragging' && Math.abs(cardX) > 30) {
    preview = cardX < 0 ? cards[cardIndex].left.effects : cards[cardIndex].right.effects;
    }
    STAT_INFO.forEach((s, i) => {
        const x = x0 + i * (size + gap);    //單側與各自離左右兩邊的距離

        //底色
        noStroke();
        fill(220);
        rect(x, y, size, size);     //以x,y這點開始，繪製一個rect

        //填色：從下往上長
        const h  = size * shown[s.key] / 100;
        fill(70 ,110, 150);
        rect(x, y + size - h, size, h);

        //外框
        noFill();
        stroke(60);
        strokeWeight(2);
        rect(x, y, size, size);

        //名稱
        noStroke();
        fill(60);
        textSize(14);
        textAlign(CENTER, TOP);
        text(s.label, x + size / 2, y + size + 6);

        if (preview[s.key] !== undefined) {
        const d = Math.abs(preview[s.key]) >= 15 ? 12 : 7;
        fill(60);
        circle(x + size / 2, y - 12, d);
        }
    });
}

function drawEventText() {
  const card = cards[cardIndex];
  const str = `「${card.text}」`;
  const perLine = 20;      // 每行幾個字
  const lineH = 28;        // 行高
  const rows = Math.ceil(str.length / perLine);
  const startY = 170 - (rows - 1) * lineH / 2;   // 整段文字垂直置中在 y = 170

  noStroke();
  fill(40);
  textSize(20);
  textAlign(CENTER, CENTER);

  //每20個字切一行
  let row = 0;
  for (let i = 0; i < str.length; i += perLine) {
    text(str.substring(i, i + perLine), width / 2, startY + row * lineH);
    row++;
  }
}

function drawOptions() {
  const card = cards[cardIndex];
  const leftOn  = cardX < -30;
  const rightOn = cardX > 30;

  noStroke();
  textSize(18);

  textAlign(RIGHT, CENTER);
  fill(leftOn ? 40 : 150);
  text(`← ${card.left.label}`, width / 2 - CARD_W / 2 - 40, CARD_CY);

  textAlign(LEFT, CENTER);
  fill(rightOn ? 40 : 150);
  text(`${card.right.label} →`, width / 2 + CARD_W / 2 + 40, CARD_CY);
}


function drawCard() {
  const card = cards[cardIndex];
  const cx = width / 2 + cardX;
  const angle = keepInRange(cardX * 0.001, -0.5, 0.5);   // 位移越大越斜（單位：弧度）

  push();
  translate(cx, CARD_CY);  // 原點移到卡片中心
  rotate(angle);           // 繞中心旋轉

  // 陰影
  noStroke();
  fill(0, 0, 0, 30);
  rect(-CARD_W / 2 + 6, -CARD_H / 2 + 8, CARD_W, CARD_H);

  // 卡片本體（原點在中心，所以左上角是 -寬/2, -高/2）
  fill(255);
  stroke(60);
  strokeWeight(2);
  rect(-CARD_W / 2, -CARD_H / 2, CARD_W, CARD_H);

  // 發話角色（之後換成角色插圖）
  noStroke();
  fill(60);
  textSize(24);
  textAlign(CENTER, CENTER);
  text(card.speaker, 0, 0);
  pop();
}

function drawHint() {
  noStroke();
  fill(140);
  textSize(14);
  textAlign(CENTER, BOTTOM);
  text('操作：拖曳卡片，或按鍵盤 ← → 鍵', width / 2, height - 10);
}

function drawEnding() {
  // 標題
  const titles = { bad: '遊戲失敗', normal: '一般結局', good: '好結局' };
  noStroke();
  fill(40);
  textSize(30);
  textAlign(CENTER, CENTER);
  text(titles[ending.type], width / 2, 80);

  // 結局內文：生成中 → 顯示等待；完成 → AI 結局；失敗 → 預寫結局
  textSize(18);
  fill(60);
  if (!aiEnding || aiEnding.status === 'loading') {
    const dots = '．'.repeat(1 + floor(frameCount / 20) % 3);
    fill(120);
    text('結局生成中' + dots, width / 2, 240);
  } else {
    const lines = wrapText(aiEnding.text, 30);
    lines.forEach((line, i) => text(line, width / 2, 140 + i * 30));
  }

  // 最後的四項數值
  textSize(15);
  fill(120);
  const summary = STAT_INFO.map(s => `${s.label} ${stats[s.key]}`).join('　');
  text(`撐到第 ${day} 天｜${summary}`, width / 2, 420);

  // AI 失敗時的小提示（發表時不會卡住，只是換成預寫結局）
  if (aiEnding && aiEnding.status === 'fallback') {
    textSize(13);
    fill(160);
    text('（AI 暫時無法連線，顯示預設結局）', width / 2, 448);
  }

  // 重新開始按鈕
  const hover = isOnButton(mouseX, mouseY);
  fill(hover ? 50 : 70, hover ? 90 : 110, hover ? 130 : 150);
  rect(width / 2 - BTN_W / 2, BTN_CY - BTN_H / 2, BTN_W, BTN_H, 8);
  fill(255);
  textSize(18);
  text('重新開始', width / 2, BTN_CY);

  fill(140);
  textSize(14);
  textAlign(CENTER, BOTTOM);
  text('或按 Enter 重新開始', width / 2, height - 10);
}

// 把文字切成每行最多 perLine 個字；遇到換行符號會另起一行，
// 標點符號不放在行首（會黏到上一行的尾巴）
function wrapText(str, perLine) {
  const NO_START = '，。、！？；：」』）…⋯';
  const lines = [];
  for (const para of String(str).split('\n')) {
    let line = '';
    for (const ch of para) {
      if (line.length >= perLine && !NO_START.includes(ch)) {
        lines.push(line);
        line = '';
      }
      line += ch;
    }
    if (line) lines.push(line);
  }
  return lines.slice(0, 9);   // 最多 9 行，避免蓋到下面的數值
}

function drawLoading() {
  noStroke();
  textAlign(CENTER, CENTER);
  if (loadError) {
    fill(170, 60, 60);
    textSize(20);
    text('事件卡載入失敗', width / 2, height / 2 - 20);
    fill(120);
    textSize(14);
    text(loadError, width / 2, height / 2 + 14);
    text('請確認是用 npm start 啟動伺服器，並從 http://localhost:3000 開啟', width / 2, height / 2 + 40);
  } else {
    fill(120);
    textSize(18);
    text('載入事件卡中⋯', width / 2, height / 2);
  }
}

function isOnButton(px, py) {
  return Math.abs(px - width / 2) < BTN_W / 2 && Math.abs(py - BTN_CY) < BTN_H / 2;
}

// =========================================
// 7. 操作
// =========================================
function mousePressed() {
  if (cards.length === 0) return;   // 卡片還沒載入
  if (ending) {
    if (isOnButton(mouseX, mouseY)) restartGame();
    return;
  }
  if (state !== 'idle') return;
  const cx = width / 2 + cardX;
  const insideCard = Math.abs(mouseX - cx) < CARD_W / 2 && Math.abs(mouseY - CARD_CY) < CARD_H / 2;
  if (insideCard) {
    state = 'dragging';
    grabOffset = mouseX - cardX;
  }
}

function mouseDragged() {
  if (state === 'dragging') cardX = mouseX - grabOffset;
}

function mouseReleased() {
  if (state !== 'dragging') return;
  if (cardX > THRESHOLD) choose('right');
  else if (cardX < -THRESHOLD) choose('left');
  else state = 'idle'; // 沒過門檻 → 回到 idle，updateCard 會讓它彈回去
}

function keyPressed() {
  if (cards.length === 0) return;   // 卡片還沒載入
  if (ending) {
    if (keyCode === ENTER) restartGame();
    return;
  }
  if (state !== 'idle') return;
  if (keyCode === LEFT_ARROW) choose('left');
  else if (keyCode === RIGHT_ARROW) choose('right');
}

// =========================================
// 8. 選擇、套用數值、換卡
// =========================================
function choose(side) {
  const card = cards[cardIndex];
  const before = { ...stats };
  applyEffects(card[side].effects);

  // 記下這一天的選擇與「實際」的數值變化（超出 0～100 被截掉的部分不算）
  const delta = {};
  for (const s of STAT_INFO) {
    const d = stats[s.key] - before[s.key];
    if (d !== 0) delta[s.key] = d;
  }
  choiceLog.push({
    day,
    id: card.id || `card${cardIndex}`,
    speaker: card.speaker,
    text: card.text,
    side,                       // 'left' | 'right'
    choice: card[side].label,
    delta,
  });
  flyDir = side === 'left' ? -1 : 1;
  state = 'flying';
}

function applyEffects(effects) {
  for (const key in effects) {
    stats[key] = keepInRange(stats[key] + effects[key], 0, 100);
  }
}

function nextCard() {
  cardX = 0;
  state = 'idle';

  // 卡片飛出去之後才判斷結局，讓玩家先看到選擇的結果
  ending = checkEnding();
  if (ending) {
    requestAIEnding();   // 遊戲結束 → 請伺服器產生 AI 結局
    return;
  }

  cardIndex = (cardIndex + 1) % cards.length; // 測試階段：假卡輪流出現（12/14 換成 15 張事件）
  day++;
}

// =========================================
// 9. 結局判斷
// =========================================

// 回傳結局資料；遊戲還沒結束就回傳 null
function checkEnding() {
  // 1) 提早死亡：任一指標歸零或爆表（照 STAT_INFO 順序找第一個）
  const dead = STAT_INFO.find(s => stats[s.key] <= 0 || stats[s.key] >= 100);
  if (dead) {
    const side = stats[dead.key] <= 0 ? 'zero' : 'max';
    return { type: 'bad', text: BAD_ENDINGS[dead.key][side], cause: { stat: dead.key, side } };
  }

  // 2) 撐完 15 天：四項都在 GOOD_MIN～GOOD_MAX 之間 → 好結局，否則一般結局
  if (day >= TOTAL_DAYS) {
    const balanced = STAT_INFO.every(s => stats[s.key] >= GOOD_MIN && stats[s.key] <= GOOD_MAX);
    return balanced ? { type: 'good', text: GOOD_ENDING } : { type: 'normal', text: NORMAL_ENDING };
  }

  return null;
}

function restartGame() {
  for (const s of STAT_INFO) stats[s.key] = START_VALUE;
  shown = { ...stats };
  day = 1;
  cardIndex = 0;
  cardX = 0;
  state = 'idle';
  ending = null;
  choiceLog = [];
  aiEnding = null;
  endingRequestId++;   // 讓還在路上的舊結局請求作廢
}

// =========================================
// 10. 和伺服器溝通（fetch）
// =========================================

// 開場時拿事件卡：GET /api/events
async function loadEvents() {
  try {
    const res = await fetch('/api/events');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `伺服器錯誤 ${res.status}`);
    if (!Array.isArray(data) || data.length === 0) throw new Error('events.json 裡沒有卡片');
    cards = data;
  } catch (err) {
    console.error('載入事件卡失敗：', err);
    loadError = err.message;
  }
}

// 結局時請伺服器產生 AI 結局：POST /api/ending
// 金鑰只在伺服器端，這裡只送「遊戲紀錄」，不碰任何金鑰
async function requestAIEnding() {
  const myId = ++endingRequestId;
  aiEnding = { status: 'loading', text: '' };

  try {
    const res = await fetch('/api/ending', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: ending.type,      // 'bad' | 'normal' | 'good'
        cause: ending.cause,    // 失敗原因 { stat, side }；成功結局沒有
        day,
        stats,
        history: choiceLog,     // 每天的選擇紀錄
        baseText: ending.text,  // 預寫結局，給 AI 參考方向
      }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),   // 逾時就放棄，改用預寫結局
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `伺服器錯誤 ${res.status}`);
    if (myId !== endingRequestId) return;   // 玩家已經重新開始了，丟掉這個回覆
    aiEnding = { status: 'done', text: data.text };
  } catch (err) {
    console.error('AI 結局失敗，改用預寫結局：', err);
    if (myId !== endingRequestId) return;
    aiEnding = { status: 'fallback', text: ending.text };
  }
}
