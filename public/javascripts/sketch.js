// =========================================
// 1. 遊戲資料
// =========================================

// 四項指標（0～100）。歸零或爆表 → 遊戲失敗
const START_VALUE = 50;
let stats = { trust: START_VALUE, stamina: START_VALUE, satisfaction: START_VALUE, assets: START_VALUE};

const STAT_INFO = [
    // icon 用「只有圖案、背景透明」的版本，才不會蓋住底下的水位
    { key: 'trust',        label: '勞資信任',   icon: 'images/01_勞資信任_圖案.png' },
    { key: 'stamina',      label: '員工體力',   icon: 'images/02_員工體力_圖案.png' },
    { key: 'satisfaction', label: '旅客滿意度', icon: 'images/03_旅客滿意度_圖案.png' },
    { key: 'assets',       label: '資產',       icon: 'images/04_資產_圖案.png' },
]

// 主頁 → 三頁介紹 → 遊戲（結局畫面由 ending 判斷）
let screen = 'title';
let introPage = 0;

// 圖片素材（preload 載入）
const IMG = {};

// 指標變動時的提示動畫：{ key: { frame: 開始的幀數, up: 是不是增加 } }
let statFlash = {};

let shown = { ...stats};

// 事件卡：不寫死在這裡，開場時向伺服器 GET /api/events 拿（資料在 data/events.json）
let cards = [];
let loadError = null;    // 載入失敗時的錯誤訊息；null = 沒有錯誤
let cardIndex = 0;

// 玩家的選擇紀錄：每次選擇存一筆 { day, id, text, side, choice, delta }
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

// 暫停時仍繪製選單，但遊戲動畫的時間停在原地。
let gamePaused = false;
let gameFrame = 0;
const menuButton = { x: 889, y: 44, w: 42, h: 40 };
const pauseButtons = [
  { label: '繼續遊戲', x: 480, y: 216, w: 236, h: 46, primary: true, action: togglePause },
  { label: '重玩一次', x: 480, y: 276, w: 236, h: 46, action: restartGame },
  { label: '返回主頁', x: 480, y: 336, w: 236, h: 46, action: returnToTitle }
];
const endingButtons = [
  { label: '返回主頁', x: 380, y: 458, w: 180, h: 50, action: returnToTitle },
  { label: '再玩一次', x: 580, y: 458, w: 180, h: 50, primary: true, action: restartGame }
];

// =========================================
// 2. 卡片狀態
// =========================================
// 事件圖是 3:2 的橫式圖（2500×1667），卡片照同樣比例畫
const CARD_W = 360;
const CARD_H = 240;
const CARD_CY = 345;   // 卡片中心的 y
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
// 先把背景、指標 icon 載完再開始（事件圖比較多，在 loadEvents 之後才載）
function preload() {
    loadGameAudio();
    IMG.title   = loadImage('images/bg/title.jpg');     // 開始畫面（含 LOGO）
    IMG.game    = loadImage('images/bg/game.jpg');      // 遊戲中背景
    IMG.success = loadImage('images/bg/success.jpg');   // 撐完 15 天
    IMG.fail    = loadImage('images/bg/fail.jpg');      // 失敗
    IMG.plate   = loadImage('images/00_底板.png');      // 指標的空底板
    for (const s of STAT_INFO) s.img = loadImage(s.icon);
}

function setup(){
    createCanvas(960, 540);   // 16:9，和背景圖同比例
    loadEvents();             // 向伺服器拿事件卡（非同步）
}

function draw(){
    drawScreen();
    if (screen !== 'intro') drawSoundButton();
    if (gamePaused) drawPauseMenu(); // 最後畫遮罩，讓兩個右上角按鈕一起變暗
}

function drawScreen() {
    if (screen === 'intro') {
        drawIntro();
        return;
    }
    if (screen === 'title') {   // 開始畫面
        drawTitle();
        return;
    }
    if (ending) {               // 遊戲已結束 → 只畫結局畫面
        drawEnding();
        return;
    }
    image(IMG.game, 0, 0, width, height);
    if (cards.length === 0) {   // 卡片還沒到（或載入失敗）→ 只畫提示
        drawLoading();
        return;
    }
    if (!gamePaused) {
        gameFrame++;
        updateCard();
        if (ending) {
            drawEnding();
            return;
        }
    }
    drawProgress();         //回合進度
    drawStats();            //四項指標
    drawEventText();        //事件文字
    drawOptions();          //左右選項
    drawCard();             //卡片
    drawHint();             //操作提示
    drawMenuButton();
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
    fill(240, 232, 218);
    textSize(18);
    textAlign(LEFT, TOP);
    text(`第 ${day} / ${TOTAL_DAYS} 天`, 56, 36);   // 往內縮，避開背景四角的框線

    fill(190, 178, 160);
    textSize(14);
    textAlign(RIGHT, TOP);
    // text(`距目標還剩 ${TOTAL_DAYS - day} 天`, menuButton.x - 26, 36);
}

function drawStats(){
    const size = 60, gap = 76, y = 26;     // y = 圖示上緣
    const totalW = STAT_INFO.length * size + (STAT_INFO.length - 1) * gap;
    const x0 = (width - totalW) / 2;       // 讓四個圖示整排置中

    // 拖曳時：會受影響的指標上方出現圓點（點越大變動越大，但不說是加還是減）
    let preview = {};
    if (state === 'dragging' && Math.abs(cardX) > 30) {
        preview = cardX < 0 ? cards[cardIndex].left.effects : cards[cardIndex].right.effects;
    }

    STAT_INFO.forEach((s, i) => {
        const x = x0 + i * (size + gap);
        const cx = x + size / 2, cy = y + size / 2;

        // 三層：① 空底板 → ② 淡橘色水位 → ③ 圖案（只畫水位以下）
        // 水位以「圓環內側的圓」為範圍：0 在圓的最底、100 在圓的最頂
        const innerR = size * 0.438;                       // 底板圓環內側的半徑（221 / 501 ≈ 0.44）
        const ratio = keepInRange(shown[s.key] / 100, 0, 1);
        const levelY = cy + innerR - 2 * innerR * ratio;   // 水面的 y

        // ① 空底板
        image(IMG.plate, x, y, size, size);

        // ② 淡橘色水位：用 canvas 的 clip 把矩形限制在圓裡面，畫出來就是圓的下半部
        const ctx = drawingContext;
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
        ctx.clip();
        noStroke();
        fill(224, 123, 44, 85);
        rect(x, levelY, size, y + size - levelY);
        if (ratio > 0.02 && ratio < 0.98) {                // 水面畫一條亮一點的線
            stroke(255, 185, 120, 170);
            strokeWeight(1.5);
            line(x, levelY, x + size, levelY);
        }
        ctx.restore();

        // ③ 圖案：只畫水位以下的部分 → 數值越高，亮起來的圖案越多
        if (levelY < y + size) {
            const srcTop = (levelY - y) / size * s.img.height;   // 對應到原圖的 y
            image(s.img, x, levelY, size, y + size - levelY,               // 畫在畫布上的位置
                         0, srcTop, s.img.width, s.img.height - srcTop);   // 從原圖裁下的範圍
        }

        // 3) 快出界（≤15 或 ≥85）→ 外圈紅光閃爍提醒
        const v = stats[s.key];
        if (v <= 15 || v >= 85) {
            noFill();
            stroke(235, 80, 60, 140 + 110 * sin(gameFrame * 0.15));
            strokeWeight(3);
            circle(cx, cy, size + 8);
        }

        // 4) 剛選完：外圈亮一下，旁邊出現 ▲ 或 ▼，約 1 秒後淡出
        const f = statFlash[s.key];
        if (f) {
            const age = gameFrame - f.frame;
            if (age < 60) {
                const a = map(age, 0, 60, 255, 0);
                noFill();
                stroke(f.up ? color(255, 240, 210, a) : color(150, 150, 150, a));
                strokeWeight(4);
                circle(cx, cy, size + 4 + age * 0.3);
                noStroke();
                fill(f.up ? color(255, 220, 160, a) : color(235, 90, 70, a));
                textSize(16);
                textAlign(LEFT, CENTER);
                text(f.up ? '▲' : '▼', x + size + 6, cy - age * 0.2);
            }
        }

        // 名稱
        noStroke();
        fill(230, 220, 205);
        textSize(13);
        textAlign(CENTER, TOP);
        text(s.label, cx, y + size + 6);

        // 預覽圓點
        if (preview[s.key] !== undefined) {
            const d = Math.abs(preview[s.key]) >= 15 ? 12 : 7;
            fill(224, 123, 44);
            circle(cx, y - 8, d);
        }
    });
}

function drawEventText() {
  const card = cards[cardIndex];
  const lines = wrapText(card.text, 32);   // 每行最多 36 字，標點不放行首
  const lineH = 27;
  const startY = 170 - (lines.length - 1) * lineH / 2;   // 整段垂直置中在 y = 168

  noStroke();
  fill(245, 238, 226);
  textSize(18);
  textAlign(CENTER, CENTER);
  lines.forEach((line, i) => text(line, width / 2, startY + i * lineH));
}

function drawOptions() {
  const card = cards[cardIndex];
  const leftOn  = cardX < -30;
  const rightOn = cardX > 30;
  const gap = 28;                                   // 選項文字和卡片的距離
  const leftX  = width / 2 - CARD_W / 2 - gap;      // 左選項的右邊界
  const rightX = width / 2 + CARD_W / 2 + gap;      // 右選項的左邊界
  const lineH = 24;

  noStroke();
  textSize(16);

  // 選項文字可能很長（最長 30 字），每行 13 字自動換行
  const leftLines  = wrapText(`← ${card.left.label}`, 13);
  const rightLines = wrapText(`${card.right.label} →`, 13);

  textAlign(RIGHT, CENTER);
  fill(leftOn ? color(255, 200, 140) : color(185, 172, 155));
  leftLines.forEach((line, i) =>
    text(line, leftX, CARD_CY + (i - (leftLines.length - 1) / 2) * lineH));

  textAlign(LEFT, CENTER);
  fill(rightOn ? color(255, 200, 140) : color(185, 172, 155));
  rightLines.forEach((line, i) =>
    text(line, rightX, CARD_CY + (i - (rightLines.length - 1) / 2) * lineH));
}

function drawCard() {
  const card = cards[cardIndex];
  const cx = width / 2 + cardX;
  const angle = keepInRange(cardX * 0.001, -0.5, 0.5);   // 位移越大越斜（單位：弧度）

  push();
  translate(cx, CARD_CY);  // 原點移到卡片中心
  rotate(angle);           // 繞中心旋轉

  // 陰影（圓角，配合事件圖本身的圓角外框）
  noStroke();
  fill(0, 0, 0, 90);
  rect(-CARD_W / 2 + 6, -CARD_H / 2 + 8, CARD_W, CARD_H, 18);

  if (card.img) {
    // 事件圖：自帶外框和編號，直接整張畫上去
    image(card.img, -CARD_W / 2, -CARD_H / 2, CARD_W, CARD_H);
  } else {
    // 圖片還沒載入或載入失敗 → 先畫一張白卡
    fill(245, 242, 236);
    stroke(45);
    strokeWeight(3);
    rect(-CARD_W / 2, -CARD_H / 2, CARD_W, CARD_H, 18);
    noStroke();
    fill(120);
    textSize(18);
    textAlign(CENTER, CENTER);
    text(card.imgError ? `（${card.id} 圖片載入失敗）` : '圖片載入中⋯', 0, 0);
  }

  // 拖曳時卡片會蓋住那一側的選項文字 → 在卡片上方顯示「要選的那個選項」
  if (Math.abs(cardX) > 30) {
    const label = cardX < 0 ? card.left.label : card.right.label;
    const lines = wrapText(label, 18);
    const boxH = 20 + lines.length * 24;
    const alpha = map(Math.abs(cardX), 30, 90, 0, 235, true);   // 拖越遠越清楚
    noStroke();
    fill(42, 42, 42, alpha);
    rect(-CARD_W / 2 + 10, -CARD_H / 2 + 10, CARD_W - 20, boxH, 10);
    fill(255, 255, 255, alpha);
    textSize(16);
    textAlign(CENTER, CENTER);
    lines.forEach((line, i) => text(line, 0, -CARD_H / 2 + 10 + 10 + 12 + i * 24));
  }
  pop();
}

function drawHint() {
  noStroke();
  fill(0, 0, 0, 140);                               // 半透明底：避免字疊在跑道白線上
  rect(width / 2 - 130, height - 43, 260, 28, 10);
  fill(200, 188, 170);
  textSize(13);
  textAlign(CENTER, CENTER);
  text('操作：拖曳卡片，或按鍵盤 ← → 鍵', width / 2, height - 28);
}

// 主頁按鈕的繪製和點擊共用同一個範圍。
const startButton = { label: '點擊開始遊戲', x: 480, y: 456, w: 216, h: 88 };

function drawTitle() {
  image(IMG.title, 0, 0, width, height);
  noStroke();
  textAlign(CENTER, CENTER);

  if (loadError) {
    fill(0, 0, 0, 170);
    rect(width / 2 - 300, 420, 600, 80, 10);
    fill(255, 150, 120);
    textSize(16);
    text('事件卡載入失敗：' + loadError, width / 2, 445);
    fill(220);
    textSize(13);
    text('請確認是用 npm start 啟動伺服器，並從 http://localhost:3000 開啟', width / 2, 472);
    return;
  }

  if (cards.length === 0) {
    fill(220, 210, 195);
    textSize(16);
    text('載入中⋯', width / 2, 455);
    return;
  }

  const b = startButton;
  const hover = isOnButton(b);
  const a = hover ? 255 : 170 + 65 * sin(frameCount * 0.07);
  fill(hover ? color(155, 75, 20, 215) : color(0, 0, 0, 155));
  rect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 14);
  textSize(22);
  fill(0, 0, 0, a * 0.5);
  text(b.label, b.x + 2, b.y - 10);
  fill(250, 244, 232, a);
  text(b.label, b.x, b.y - 12);
  fill(245, 232, 211, 135 + a * 0.3);
  textSize(13);
  text('或按 Enter 開始', b.x, b.y + 19);
}

// 介紹只讀取素材，不操作真正的卡牌或指標。
function openIntro() {
  introPage = 0;
  screen = 'intro';
}

function turnIntro(step) {
  if (introPage + step >= 3) startGame();
  else introPage = Math.max(0, introPage + step);
}

// 同一份按鈕資料用於繪圖與點擊，避免位置不一致。
function introButtons() {
  const buttons = [
    { label: '跳過介紹', x: 100, w: 116, action: startGame },
    { label: introPage === 2 ? '開始挑戰' : '下一頁 →',
      x: 710, w: 150, primary: true, action: () => turnIntro(1) }
  ];
  if (introPage > 0) buttons.push({ label: '← 上一頁', x: 570, w: 122, action: () => turnIntro(-1) });
  return buttons;
}

function overIntroButton(b) {
  return mouseX >= b.x && mouseX <= b.x + b.w && mouseY >= 425 && mouseY <= 469;
}

function drawIntro() {
  push();
  image(IMG.game, 0, 0, width, height);
  noStroke();
  fill(12, 12, 12, 95);
  rect(0, 0, width, height);
  fill(32, 30, 28, 245);
  rect(68, 42, 824, 456, 18);
  const titles = ['每一次起飛，都是一場抉擇', '向左或向右，做出決定', '你的任務：維持平衡'];
  const pages = [
    [
      '你剛接任「雲島航空」的經營者。',
      '看似平穩的營運背後，員工對工作待遇的不滿逐漸累積，旅客對服務品質的要求日益提高，公司也面臨著營運成本的壓力。',
      '接下來的十五天，你將面對一連串難以兩全的抉擇。',
      '當每一方都有合理的訴求，你又該如何取捨？'
    ],
    [
      '按住卡牌向左或向右拖曳放開，便會選定該側的方案。如果拖得不夠遠，卡牌就會回到中央。',
      '拖曳卡牌時，受影響的指標上方會出現橘色圓點。',
      '圓點大小代表變動值的大小，至於是增加或減少，要由你自行判斷。',
      '也可以直接按鍵盤的 ← 或 → 方向鍵做出選擇。'
    ],
    [
      '接下來的 ' + TOTAL_DAYS + ' 天，每天一項營運決策，共 ' + TOTAL_DAYS + ' 回合。\n你要兼顧四項指標：',
      STAT_INFO.map(s => s.label).join('・'),
      '留意指標的水位。任何一項見底或滿格，遊戲就會提前結束。',
      '旅客盼著準時起飛，機組員也需要足夠的休息。當兩者難以兼顧，決定權就在你手上。'
    ]
  ];
  const closing = ['雲島航空的未來，掌握在你的手中。', '選擇前，先看看會影響哪些數值。', '你會帶領雲島航空走向怎樣的未來？'];
  textAlign(LEFT, CENTER);
  fill(240, 159, 88);
  textSize(20);
  text('遊戲說明', 106, 82);
  textAlign(RIGHT, CENTER);
  text('0' + (introPage + 1) + '   /   03', 860, 82);
  textAlign(LEFT, CENTER);
  fill(250, 244, 232);
  textSize(26);
  text(titles[introPage], 374, 121);
  textSize(16);
  let y = 165;
  for (const paragraph of pages[introPage]) {
    for (const row of wrapText(paragraph, 28)) {
      text(row, 374, y);
      y += 23;
    }
    y += 6;
  }
  fill(255, 200, 140);
  textSize(19);
  text(closing[introPage], 374, 360);
  drawIntroArt();
  stroke(255, 235, 210, 40);
  line(100, 405, 860, 405);
  noStroke();
  textAlign(CENTER, CENTER);
  textSize(16);
  for (const b of introButtons()) {
    const hover = overIntroButton(b);
    if (b.primary) fill(hover ? color(190, 98, 30) : color(224, 123, 44));
    else fill(255, 255, 255, hover ? 40 : 14);
    rect(b.x, 425, b.w, 44, 10);
    fill(255, 248, 238);
    text(b.label, b.x + b.w / 2, 447);
  }
  pop();
}

function drawIntroArt() {
  push();
  translate(220, 240);
  textAlign(CENTER, CENTER);
  fill(224, 123, 44, 24);
  circle(0, 0, 222);
  if (introPage === 0) {
    // 俯視飛機與航跡
    rotate(-0.45);
    stroke(255, 201, 145, 150);
    strokeWeight(2);
    for (let x = -104; x < -48; x += 15) line(x, 0, x + 7, 0);
    noStroke();
    fill(224, 123, 44);
    quad(-20, 0, -42, -68, -28, -68, 32, 0);
    quad(-20, 0, -42, 68, -28, 68, 32, 0);
    fill(250, 233, 203);
    triangle(-54, -26, -54, 26, -27, 0);
    ellipse(10, 0, 136, 18);
  } else if (introPage === 1) {
    // 取第一張卡的實際影響，示範向左拖曳的預覽。
    const card = cards[0];
    STAT_INFO.forEach((s, i) => {
      const x = i * 48 - 72;
      image(IMG.plate, x - 18, -86, 36, 36);
      image(s.img, x - 18, -86, 36, 36);
      if (card.left.effects[s.key] !== undefined) {
        fill(224, 123, 44);
        circle(x, -94, 7);
      }
    });
    fill(255, 200, 140);
    textSize(26);
    text('←', -108, 20);
    text('→', 108, 20);
    textSize(14);
    text('向左拖曳時的預覽', 0, 100);
    rotate(-0.1);
    if (card.img) image(card.img, -84, -34, 156, 104);
    else rect(-84, -34, 156, 104, 10);
  } else {
    // 正面飛行的客機，四周放上要兼顧的指標，不提示結局門檻。
    noFill();
    stroke(255, 201, 145, 85);
    strokeWeight(1.5);
    circle(0, 0, 184);
    noStroke();
    STAT_INFO.forEach((s, i) => {
      const x = i % 2 === 0 ? -65 : 65;
      const y = i < 2 ? -65 : 65;
      fill(42, 37, 32);
      circle(x, y, 52);
      image(IMG.plate, x - 24, y - 24, 48, 48);
      image(s.img, x - 24, y - 24, 48, 48);
    });
    fill(224, 123, 44);
    triangle(-6, -8, 0, -42, 6, -8);
    for (const side of [-1, 1]) {
      fill(250, 233, 203);
      quad(0, 0, side * 83, -10, side * 76, -3, 0, 12);
      circle(side * 39, 10, 18);
      fill(66, 49, 37);
      circle(side * 39, 10, 11);
    }
    fill(250, 233, 203);
    ellipse(0, 0, 38, 44);
    fill(66, 49, 37);
    rect(-13, -11, 12, 7, 3);
    rect(1, -11, 12, 7, 3);
  }
  pop();
}

function startGame() {
  restartGame();
  screen = 'game';
}

function drawEnding() {
  const bad = ending.type === 'bad';
  image(bad ? IMG.fail : IMG.success, 0, 0, width, height);

  // 文字底板：失敗用深色、成功用淺色，讓字在背景圖上讀得清楚
  const PX = 170, PY = 44, PW = 620, PH = 330;
  const ink = bad ? color(245, 238, 226) : color(40);
  const sub = bad ? color(185, 172, 155) : color(110);
  noStroke();
  fill(bad ? color(18, 18, 18, 215) : color(250, 246, 240, 232));
  rect(PX, PY, PW, PH, 16);

  // 標題
  const titles = { bad: '遊戲失敗', normal: '一般結局', good: '好結局' };
  fill(bad ? color(235, 120, 60) : color(214, 110, 35));
  textSize(28);
  textAlign(CENTER, CENTER);
  text(titles[ending.type], width / 2, PY + 36);

  // 結局內文：生成中 → 顯示等待；完成 → AI 結局；失敗 → 預寫結局
  textSize(16);
  if (!aiEnding || aiEnding.status === 'loading') {
    const dots = '．'.repeat(1 + floor(frameCount / 20) % 3);
    fill(sub);
    text('結局生成中' + dots, width / 2, PY + 150);
  } else {
    fill(ink);
    const lines = wrapText(aiEnding.text, 32).slice(0, 8);
    lines.forEach((line, i) => text(line, width / 2, PY + 80 + i * 25));
  }

  // 最後的四項數值
  textSize(13);
  fill(sub);
  const summary = STAT_INFO.map(s => `${s.label} ${stats[s.key]}`).join('　');
  text(`撐到第 ${day} 天｜${summary}`, width / 2, PY + PH - 34);

  // AI 失敗時的小提示（發表時不會卡住，只是換成預寫結局）
  if (aiEnding && aiEnding.status === 'fallback') {
    textSize(12);
    text('（AI 暫時無法連線，顯示預設結局）', width / 2, PY + PH - 14);
  }

  endingButtons.forEach(drawActionButton);
  fill(0, 0, 0, 120);
  textSize(13);
  text('按 Enter 再玩一次', width / 2 + 1, 498);
  fill(245, 238, 226);
  text('按 Enter 再玩一次', width / 2, 497);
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
    fill(255, 150, 120);
    textSize(20);
    text('事件卡載入失敗', width / 2, height / 2 - 20);
    fill(210);
    textSize(14);
    text(loadError, width / 2, height / 2 + 14);
    text('請確認是用 npm start 啟動伺服器，並從 http://localhost:3000 開啟', width / 2, height / 2 + 40);
  } else {
    fill(210);
    textSize(18);
    text('載入事件卡中⋯', width / 2, height / 2);
  }
}

// 暫停選單與結局共用按鈕，x、y 都是按鈕中心。
function isOnButton(b) {
  return Math.abs(mouseX - b.x) < b.w / 2 && Math.abs(mouseY - b.y) < b.h / 2;
}

function drawActionButton(b) {
  const hover = isOnButton(b);
  noStroke();
  if (b.primary) fill(hover ? color(190, 98, 30) : color(224, 123, 44));
  else fill(hover ? color(102, 83, 65) : color(66, 57, 50));
  rect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 10);
  fill(255, 248, 238);
  textSize(18);
  textAlign(CENTER, CENTER);
  text(b.label, b.x, b.y);
}

function drawMenuButton() {
  const b = menuButton;
  push();
  const hover = !gamePaused && isOnButton(b);
  stroke(255, 194, 124);
  strokeWeight(1.5);
  fill(hover ? color(190, 98, 30) : color(99, 58, 29));
  rect(b.x - b.w / 2 + 13, b.y - b.h / 2 + 5, b.w, b.h, 10);
  noStroke();
  fill(255, 244, 224);
  rect(b.x - 8 + 13, b.y - 9 + 5, 5, 18, 1.5);
  rect(b.x + 3 + 13, b.y - 9 + 5, 5, 18, 1.5);
  pop();
}

function drawPauseMenu() {
  push();
  noStroke();
  fill(0, 0, 0, 155);
  rect(0, 0, width, height);
  fill(32, 30, 28, 250);
  rect(310, 100, 340, 340, 18);
  textAlign(CENTER, CENTER);
  fill(250, 244, 232);
  textSize(26);
  text('遊戲暫停', width / 2, 149);
  pauseButtons.forEach(drawActionButton);
  fill(210, 194, 174);
  textSize(14);
  text('按 Esc 繼續遊戲', width / 2, 398);
  pop();
}

function togglePause() {
  gamePaused = !gamePaused;
  if (gamePaused) sounds.bgm.pause();
  // 尚未放開的拖曳不算決策，繼續時回到中央。已飛出的卡牌則保留進度。
  if (gamePaused && state === 'dragging') state = 'idle';
}

function returnToTitle() {
  restartGame(); // 清除本局資料，讓尚未收到的結局回覆失效
  screen = 'title';
}

// =========================================
// 7. 操作
// =========================================
function mousePressed() {
  if (!gamePaused && screen !== 'intro' && isOnButton(soundButton())) {
    toggleSound();
    return;
  }
  if (screen === 'intro') {
    const button = introButtons().find(overIntroButton);
    if (button) playButton(button.action);
    return;
  }
  if (screen === 'title') {
    // 點背景只嘗試播放音樂，點開始按鈕才進入介紹。
    if (cards.length > 0 && isOnButton(startButton)) playButton(openIntro);
    else playSound(sounds.bgm);
    return;
  }
  if (cards.length === 0) return;   // 卡片還沒載入
  if (ending || gamePaused) {
    const buttons = ending ? endingButtons : pauseButtons;
    const button = buttons.find(isOnButton);
    if (button) playButton(button.action);
    return; // 點到遮罩或選單都不再處理下方的卡牌
  }
  if (isOnButton(menuButton)) {
    playButton(togglePause);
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
  if (gamePaused) return;
  if (state === 'dragging') cardX = mouseX - grabOffset;
}

function mouseReleased() {
  if (gamePaused) return;
  if (state !== 'dragging') return;
  if (cardX > THRESHOLD) choose('right');
  else if (cardX < -THRESHOLD) choose('left');
  else state = 'idle'; // 沒過門檻 → 回到 idle，updateCard 會讓它彈回去
}

function keyPressed(event) {
  if (event && event.repeat) return;
  if (!gamePaused && (key === 'm' || key === 'M')) {
    toggleSound();
    return false;
  }
  if (screen === 'intro') {
    if (keyCode === LEFT_ARROW && introPage > 0) playButton(() => turnIntro(-1));
    else if (keyCode === RIGHT_ARROW || keyCode === ENTER || key === ' ') playButton(() => turnIntro(1));
    else if (keyCode === ESCAPE) playButton(startGame);
    return false;
  }
  if (screen === 'title') {
    if (cards.length > 0 && keyCode === ENTER) playButton(openIntro);
    return;
  }
  if (cards.length === 0) return;   // 卡片還沒載入
  if (ending) {
    if (keyCode === ENTER) playButton(restartGame);
    return;
  }
  if (keyCode === ESCAPE) {
    playButton(togglePause);
    return false;
  }
  if (gamePaused) return false;
  if (state !== 'idle') return;
  if (keyCode === LEFT_ARROW) choose('left');
  else if (keyCode === RIGHT_ARROW) choose('right');
}

// =========================================
// 8. 選擇、套用數值、換卡
// =========================================
function choose(side) {
  playSound(sounds.choice);
  const card = cards[cardIndex];
  const before = { ...stats };
  applyEffects(card[side].effects);

  // 記下這一天的選擇與「實際」的數值變化（超出 0～100 被截掉的部分不算）
  const delta = {};
  for (const s of STAT_INFO) {
    const d = stats[s.key] - before[s.key];
    if (d !== 0) {
      delta[s.key] = d;
      statFlash[s.key] = { frame: gameFrame, up: d > 0 };   // 讓 icon 閃一下
    }
  }
  choiceLog.push({
    day,
    id: card.id || `card${cardIndex}`,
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
    sounds.bgm.pause();
    playSound(endingMusic());
    requestAIEnding();   // 遊戲結束 → 請伺服器產生 AI 結局
    return;
  }

  cardIndex = (cardIndex + 1) % cards.length; // 15 張事件照順序出現，一天一張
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
  sounds.success.stop();
  sounds.fail.stop();
  sounds.choice.stop();
  gamePaused = false;
  gameFrame = 0;
  for (const s of STAT_INFO) stats[s.key] = START_VALUE;
  shown = { ...stats };
  day = 1;
  cardIndex = 0;
  cardX = 0;
  state = 'idle';
  ending = null;
  choiceLog = [];
  statFlash = {};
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
    loadCardImages();
  } catch (err) {
    console.error('載入事件卡失敗：', err);
    loadError = err.message;
  }
}

// 每張卡的事件圖：原圖 2500px 太大，載入後縮成 720px 寬（卡片畫 360px，留兩倍給高解析度螢幕）
function loadCardImages() {
  for (const card of cards) {
    if (!card.image) continue;
    loadImage(card.image,
      img => { img.resize(720, 0); card.img = img; },
      ()  => { card.imgError = true; console.error('事件圖載入失敗：', card.image); });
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
