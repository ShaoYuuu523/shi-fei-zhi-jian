// createAudio 建立播放器，.elt 取得 HTML 音訊元素。
const sounds = {};
let soundMuted = false;

function loadGameAudio() {
  // 更換音檔時只要修改下面的路徑。音量範圍為 0～1。
  sounds.bgm = createAudio('audio/bgm.wav');
  sounds.button = createAudio('audio/button.wav');
  sounds.choice = createAudio('audio/choice.wav');
  sounds.success = createAudio('audio/success.wav');
  sounds.fail = createAudio('audio/fail.wav');

  sounds.bgm.elt.loop = true;
  sounds.bgm.elt.volume = 0.22;
  sounds.button.elt.volume = 0.25;
  sounds.choice.elt.volume = 0.36;
  sounds.success.elt.volume = 0.42;
  sounds.fail.elt.volume = 0.42;
  // 瀏覽器允許時立即播放；若被擋下，主頁的 playButton 會在操作時重試。
  playSound(sounds.bgm);
}

function endingMusic() {
  return ending.type === 'bad' ? sounds.fail : sounds.success;
}

function playSound(sound, resume = false) {
  if (soundMuted) return;
  const audio = sound.elt;
  if (sound === sounds.bgm) {
    if (!audio.paused || gamePaused || ending) return;
  } else if (!resume) {
    audio.currentTime = 0; // 連續按按鈕時，每次都從頭播放
  }
  // 使用原生 play 的 Promise，播放被瀏覽器擋下時遊戲仍能繼續。
  audio.play().catch(err => {
    if (sound === sounds.bgm && err.name === 'NotAllowedError') return;
    if (err.name !== 'AbortError') console.warn('音訊播放失敗', audio.currentSrc, err);
  });
}

function playButton(action) {
  playSound(sounds.button);
  action();
  if (!gamePaused && !ending) playSound(sounds.bgm);
}

function toggleSound() {
  soundMuted = !soundMuted;
  for (const sound of Object.values(sounds)) {
    sound.elt.muted = soundMuted;
    if (soundMuted) sound.pause();
  }
  if (!soundMuted) {
    playSound(sounds.button);
    if (!ending) playSound(sounds.bgm);
    else if (!endingMusic().elt.ended) playSound(endingMusic(), true);
  }
}

// 遊戲中排在暫停鍵左邊，介紹頁不顯示。
function soundButton() {
  const x = screen === 'game' && !ending ? 845 : 900;
  return { x, y: 49, w: 42, h: 40 };
}

function drawSoundButton() {
  const b = soundButton();
  push();
  translate(b.x, b.y);
  stroke(255, 194, 124);
  strokeWeight(1.5);
  fill(!gamePaused && isOnButton(b) ? color(190, 98, 30) : color(99, 58, 29));
  rect(-b.w / 2, -b.h / 2, b.w, b.h, 10);
  noStroke();
  fill(255, 244, 224);
  rect(-12, -4, 6, 8, 1);
  quad(-7, -4, 0, -9, 0, 9, -7, 4);
  noFill();
  stroke(255, 244, 224);
  strokeWeight(2);
  if (soundMuted) {
    line(5, -4, 12, 4);
    line(5, 4, 12, -4);
  } else {
    arc(0, 0, 13, 13, -0.75, 0.75);
    arc(0, 0, 23, 23, -0.75, 0.75);
  }
  pop();
}
