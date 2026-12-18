// ==========================================================================
// 部訂成語大冒險 - 遊戲核心邏輯 (app.js)
// 包含五大模式：看故事猜成語、釋義/語境快問快答、成語填字捉蟲、消消樂、3D翻轉卡＆總表
// ==========================================================================
(function () {
  "use strict";

  const ALL_IDIOMS = Array.isArray(window.IDIOM_DATA) ? window.IDIOM_DATA : [];
  const STORAGE_KEY = "moe_idiom_adventure_v2";

  const state = {
    category: "all",
    level: "all",
    roundSize: "10",
    starredOnly: false,
    zhuyinOn: true,
    xp: 0,
    starredIds: new Set(),
    currentMode: "lobby",

    // Story mode (NEW)
    storyList: [],
    storyIndex: 0,
    storyScore: 0,
    storyCombo: 0,
    storyCorrectCount: 0,
    storyMissed: [],
    storyLocked: false,

    // Quiz mode
    quizList: [],
    quizIndex: 0,
    quizScore: 0,
    quizCombo: 0,
    quizCorrectCount: 0,
    quizMissed: [],
    quizLocked: false,
    quizPromptSpeech: "",

    // Blank mode
    blankList: [],
    blankIndex: 0,
    blankScore: 0,
    blankStreak: 0,
    blankCorrectCount: 0,
    blankMissed: [],
    blankLocked: false,
    blankCurrent: null,
    blankSlotValues: [], // map index in blankIndexes -> { tileIdx, char }
    blankTiles: [],

    // Match mode
    matchSelected: null,
    matchMatchedPairs: 0,
    matchTotalPairs: 6,
    matchStartTime: 0,
    matchTimerId: null,

    // Study mode
    fcIndex: 0,
    fcFlipped: false
  };

  // ==================== 工具函式 ====================
  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function shuffle(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function loadProgress() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (saved) {
        state.xp = Number(saved.xp) || 0;
        state.starredIds = new Set(saved.starredIds || []);
        if (typeof saved.zhuyinOn === "boolean") state.zhuyinOn = saved.zhuyinOn;
        if (saved.roundSize) state.roundSize = String(saved.roundSize);
      }
    } catch (e) {
      console.warn("無法讀取本機存檔", e);
    }
  }

  function saveProgress() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          xp: state.xp,
          starredIds: Array.from(state.starredIds),
          zhuyinOn: state.zhuyinOn,
          roundSize: state.roundSize
        })
      );
    } catch (e) {
      console.warn("無法寫入本機存檔", e);
    }
  }

  function getFilteredPool() {
    if (state.starredOnly) {
      const starred = ALL_IDIOMS.filter((item) => state.starredIds.has(item.id));
      if (starred.length > 0) return starred;
    }
    return ALL_IDIOMS.filter((item) => {
      const matchCat = state.category === "all" || item.category === state.category;
      const matchLvl = state.level === "all" || item.level === state.level;
      return matchCat && matchLvl;
    });
  }

  function getRoundPool() {
    const shuffled = shuffle(getFilteredPool());
    if (state.roundSize === "all") return shuffled;
    const limit = Number(state.roundSize) || 10;
    return shuffled.slice(0, Math.min(limit, shuffled.length));
  }

  function pickDistractors(target, count) {
    const sameCat = ALL_IDIOMS.filter((x) => x.id !== target.id && x.category === target.category);
    const sameLvl = sameCat.filter((x) => x.level === target.level);
    const pool1 = shuffle(sameLvl);
    const pool2 = shuffle(sameCat.filter((x) => x.level !== target.level));
    const pool3 = shuffle(ALL_IDIOMS.filter((x) => x.id !== target.id && x.category !== target.category));
    const combined = [...pool1, ...pool2, ...pool3];
    const picked = [];
    const seen = new Set([target.id]);
    for (const item of combined) {
      if (picked.length >= count) break;
      if (!seen.has(item.id)) {
        seen.add(item.id);
        picked.push(item);
      }
    }
    return picked;
  }

  // ==================== 語音朗讀 (zh-TW) ====================
  let activeSpeakBtn = null;

  function stopSpeech() {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (activeSpeakBtn) {
      activeSpeakBtn.classList.remove("speaking");
      if (activeSpeakBtn.dataset.defaultLabel) {
        activeSpeakBtn.textContent = activeSpeakBtn.dataset.defaultLabel;
      }
      activeSpeakBtn = null;
    }
  }

  function speakText(text, btnEl, rate = 0.92) {
    if (!("speechSynthesis" in window)) {
      alert("您的瀏覽器目前不支援語音朗讀功能，建議使用 Chrome、Edge 或 Safari。");
      return;
    }
    // 若重複點擊同一個正在朗讀的按鈕，則停止朗讀
    if (btnEl && activeSpeakBtn === btnEl && window.speechSynthesis.speaking) {
      stopSpeech();
      return;
    }
    stopSpeech();

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "zh-TW";
    utter.rate = rate;

    const voices = window.speechSynthesis.getVoices();
    const twVoice = voices.find((v) => /zh[-_]TW/i.test(v.lang)) || voices.find((v) => /^zh/i.test(v.lang));
    if (twVoice) utter.voice = twVoice;

    if (btnEl) {
      if (!btnEl.dataset.defaultLabel) btnEl.dataset.defaultLabel = btnEl.textContent;
      activeSpeakBtn = btnEl;
      btnEl.classList.add("speaking");
      btnEl.textContent = "⏹ 停止朗讀";
    }

    const cleanup = () => {
      if (btnEl && activeSpeakBtn === btnEl) {
        btnEl.classList.remove("speaking");
        if (btnEl.dataset.defaultLabel) btnEl.textContent = btnEl.dataset.defaultLabel;
        activeSpeakBtn = null;
      }
    };

    utter.onend = cleanup;
    utter.onerror = cleanup;
    window.speechSynthesis.speak(utter);
  }

  // ==================== 經驗值與介面同步 ====================
  function updateStatsUI() {
    document.getElementById("total-xp").textContent = state.xp;
    document.getElementById("starred-count").textContent = state.starredIds.size;

    const level = Math.floor(state.xp / 200) + 1;
    const progressPct = ((state.xp % 200) / 200) * 100;
    const titles = [
      "成語小學童",
      "書院優等生",
      "博學小秀才",
      "妙筆小舉人",
      "狀元小書生",
      "國學大師"
    ];
    const titleName = titles[Math.min(level - 1, titles.length - 1)];

    document.getElementById("player-title").textContent = `Lv.${level} ${titleName}`;
    document.getElementById("xp-bar").style.width = `${progressPct}%`;

    const starBtn = document.getElementById("btn-starred-mode");
    starBtn.classList.toggle("active", state.starredOnly);

    const zyBtn = document.getElementById("btn-zhuyin-toggle");
    zyBtn.classList.toggle("active", state.zhuyinOn);
    zyBtn.textContent = state.zhuyinOn ? "ㄅㄆ 注音：開" : "ㄅㄆ 注音：關";

    const roundSelect = document.getElementById("round-size-select");
    if (roundSelect) roundSelect.value = state.roundSize;

    const pool = getFilteredPool();
    const scopeEl = document.getElementById("scope-summary");
    if (state.starredOnly) {
      scopeEl.textContent = `⭐ 不熟收藏特訓 (${pool.length} 則)`;
    } else {
      const cText = state.category === "all" ? "全部主題" : state.category;
      const lText = state.level === "all" ? "全部難度" : state.level;
      scopeEl.textContent = `${cText} · ${lText} (${pool.length} 則)`;
    }
  }

  function addXP(amount) {
    state.xp += amount;
    saveProgress();
    updateStatsUI();
  }

  function toggleStar(idiomId) {
    if (state.starredIds.has(idiomId)) {
      state.starredIds.delete(idiomId);
    } else {
      state.starredIds.add(idiomId);
    }
    saveProgress();
    updateStatsUI();
  }

  function autoStarMissed(targetArray, item) {
    if (!targetArray.some((m) => m.id === item.id)) {
      targetArray.push(item);
      state.starredIds.add(item.id);
      saveProgress();
      updateStatsUI();
    }
  }

  function buildStarButton(btnEl, idiomId) {
    const sync = () => {
      const isStar = state.starredIds.has(idiomId);
      btnEl.textContent = isStar ? "★" : "☆";
      btnEl.classList.toggle("starred", isStar);
    };
    sync();
    btnEl.onclick = (e) => {
      e.stopPropagation();
      toggleStar(idiomId);
      sync();
    };
  }

  function switchView(viewName) {
    stopSpeech();
    if (state.matchTimerId) {
      clearInterval(state.matchTimerId);
      state.matchTimerId = null;
    }
    state.currentMode = viewName;
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add("active");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderRichFeedback(item, isCorrect, headerText, nextBtnId, onNext) {
    const synText = (item.synonyms || []).join("、") || "無";
    const antText = (item.antonyms || []).join("、") || "無";
    return {
      className: `feedback-banner ${isCorrect ? "success" : "error"}`,
      html: `
        <div class="fb-content">
          <div class="fb-title">${headerText}</div>
          <div class="fb-detail">
            <div><strong>注音：</strong>${escapeHtml(item.zhuyin)}</div>
            <div><strong>釋義：</strong>${escapeHtml(item.meaning)}</div>
            <div><strong>出處：</strong>${escapeHtml(item.origin)}</div>
            <div><strong>造句：</strong>${escapeHtml(item.example)}</div>
            <div><strong>近義詞：</strong>${escapeHtml(synText)}　｜　<strong>反義詞：</strong>${escapeHtml(antText)}</div>
          </div>
        </div>
        <div class="fb-actions">
          <button class="btn-tool" type="button" id="${nextBtnId}-speak">🔊 朗讀成語</button>
          <button class="${isCorrect ? "btn-primary" : "btn-vermilion"} btn-sm" type="button" id="${nextBtnId}">下一題 →</button>
        </div>
      `,
      bind: () => {
        const spBtn = document.getElementById(`${nextBtnId}-speak`);
        if (spBtn) spBtn.onclick = () => speakText(`${item.idiom}。${item.meaning}`, spBtn, 0.9);
        const nxtBtn = document.getElementById(nextBtnId);
        if (nxtBtn) nxtBtn.onclick = onNext;
      }
    };
  }

  function initSelectors() {
    const catSelect = document.getElementById("category-select");
    const lvlSelect = document.getElementById("level-select");
    const roundSelect = document.getElementById("round-size-select");

    const categories = [...new Set(ALL_IDIOMS.map((x) => x.category))];
    catSelect.innerHTML =
      `<option value="all">全部主題</option>` +
      categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");

    const levelOrder = ["基礎", "進階", "挑戰"];
    const levels = levelOrder.filter((l) => ALL_IDIOMS.some((x) => x.level === l));
    lvlSelect.innerHTML =
      `<option value="all">全部難度</option>` +
      levels.map((l) => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join("");

    catSelect.addEventListener("change", () => {
      state.starredOnly = false;
      state.category = catSelect.value;
      updateStatsUI();
      refreshCurrentModeIfActive();
    });

    lvlSelect.addEventListener("change", () => {
      state.starredOnly = false;
      state.level = lvlSelect.value;
      updateStatsUI();
      refreshCurrentModeIfActive();
    });

    roundSelect.addEventListener("change", () => {
      state.roundSize = roundSelect.value;
      saveProgress();
    });

    document.getElementById("btn-zhuyin-toggle").addEventListener("click", () => {
      state.zhuyinOn = !state.zhuyinOn;
      saveProgress();
      updateStatsUI();
      applyZhuyinVisibility();
    });

    document.getElementById("btn-starred-mode").addEventListener("click", () => {
      if (!state.starredOnly && state.starredIds.size === 0) {
        alert("目前還沒有收藏任何不熟的成語喔！在測驗答錯或點擊「☆」就能加入收藏清單。");
        return;
      }
      state.starredOnly = !state.starredOnly;
      updateStatsUI();
      refreshCurrentModeIfActive();
    });
  }

  function applyZhuyinVisibility() {
    // 動態更新當前畫面注音顯示，不用重置作答進度
    document.querySelectorAll(".toggleable-zy").forEach((el) => {
      el.classList.toggle("hidden", !state.zhuyinOn);
    });
    if (state.currentMode === "blank" && state.blankCurrent) {
      renderBlankSlots();
    }
    if (state.currentMode === "study") {
      renderFlashcardZhuyin();
      renderIdiomTable(document.getElementById("study-search").value);
    }
  }

  function refreshCurrentModeIfActive() {
    const pool = getFilteredPool();
    if (pool.length === 0) {
      alert("這個篩選條件下目前沒有成語，請換一個主題或難度試試看！");
      state.category = "all";
      state.level = "all";
      state.starredOnly = false;
      document.getElementById("category-select").value = "all";
      document.getElementById("level-select").value = "all";
      updateStatsUI();
      return;
    }
    if (state.currentMode === "story") startStoryMode();
    else if (state.currentMode === "quiz") startQuiz();
    else if (state.currentMode === "blank") startBlank();
    else if (state.currentMode === "match") startMatch();
    else if (state.currentMode === "study") startStudy();
  }

  // ========================================================================
  // 模式一：看故事猜成語 (NEW - Story Comprehension)
  // ========================================================================
  function startStoryMode() {
    const pool = getRoundPool();
    if (pool.length === 0) return;
    state.storyList = pool;
    state.storyIndex = 0;
    state.storyScore = 0;
    state.storyCombo = 0;
    state.storyCorrectCount = 0;
    state.storyMissed = [];
    switchView("story");
    renderStoryQuestion();
  }

  function renderStoryQuestion() {
    stopSpeech();
    const total = state.storyList.length;
    if (state.storyIndex >= total) {
      const acc = Math.round((state.storyCorrectCount / total) * 100);
      showResult("story", state.storyScore, acc, state.storyMissed);
      return;
    }

    state.storyLocked = false;
    const current = state.storyList[state.storyIndex];

    document.getElementById("story-progress-text").textContent = `第 ${state.storyIndex + 1} / ${total} 題`;
    document.getElementById("story-progress-bar").style.width = `${(state.storyIndex / total) * 100}%`;
    document.getElementById("story-score").textContent = state.storyScore;

    const comboBadge = document.getElementById("story-combo-badge");
    if (state.storyCombo >= 2) {
      comboBadge.textContent = `🔥 ${state.storyCombo} Combo!`;
      comboBadge.classList.remove("hidden");
    } else {
      comboBadge.classList.add("hidden");
    }

    document.getElementById("story-category").textContent = current.category;
    document.getElementById("story-level").textContent = current.level;
    buildStarButton(document.getElementById("story-star"), current.id);

    document.getElementById("story-title").textContent = `📖 ${current.storyTitle}`;
    document.getElementById("story-text").textContent = current.story;

    const speakBtn = document.getElementById("btn-story-speak");
    speakBtn.dataset.defaultLabel = "🔊 朗讀故事";
    speakBtn.textContent = "🔊 朗讀故事";
    speakBtn.classList.remove("speaking");
    speakBtn.onclick = () => speakText(`${current.storyTitle}。${current.story}`, speakBtn, 0.9);

    const hintBox = document.getElementById("story-hint-box");
    hintBox.classList.add("hidden");
    hintBox.innerHTML = "";
    const hintBtn = document.getElementById("btn-story-hint");
    hintBtn.onclick = () => {
      hintBox.classList.toggle("hidden");
      if (!hintBox.classList.contains("hidden")) {
        const synHint = (current.synonyms || []).length ? `相近提示：與「${current.synonyms[0]}」意思相近` : "";
        hintBox.innerHTML = `
          <div>💡 <strong>典故出處：</strong>${escapeHtml(current.origin)}</div>
          <div>📝 <strong>第一個字：</strong>「${escapeHtml(current.idiom[0])}」（${escapeHtml(current.zhuyin.split(" ")[0])}）${synHint ? `　｜　${escapeHtml(synHint)}` : ""}</div>
        `;
      }
    };

    const options = shuffle([current, ...pickDistractors(current, 3)]);
    const optionsEl = document.getElementById("story-options");
    const feedbackEl = document.getElementById("story-feedback");
    feedbackEl.className = "feedback-banner hidden";
    feedbackEl.innerHTML = "";
    optionsEl.innerHTML = "";

    options.forEach((opt) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-btn";
      btn.dataset.idiomId = opt.id;
      btn.innerHTML = `
        <span class="option-idiom">${escapeHtml(opt.idiom)}</span>
        <span class="option-zhuyin toggleable-zy ${state.zhuyinOn ? "" : "hidden"}">${escapeHtml(opt.zhuyin)}</span>
      `;
      btn.onclick = () => handleStoryAnswer(btn, opt, current);
      optionsEl.appendChild(btn);
    });
  }

  function handleStoryAnswer(btnEl, selectedOpt, current) {
    if (state.storyLocked) return;
    state.storyLocked = true;
    stopSpeech();

    document.querySelectorAll("#story-options .option-btn").forEach((b) => {
      b.disabled = true;
      if (b.dataset.idiomId === current.id) b.classList.add("correct");
    });

    const isCorrect = selectedOpt.id === current.id;
    let title = "";
    if (isCorrect) {
      state.storyCombo += 1;
      state.storyCorrectCount += 1;
      const gained = 15 + Math.min(state.storyCombo * 2, 10);
      state.storyScore += gained;
      addXP(gained);
      title = `🎉 答對了！正是「${escapeHtml(current.idiom)}」（+${gained} 經驗）`;
    } else {
      btnEl.classList.add("wrong");
      state.storyCombo = 0;
      autoStarMissed(state.storyMissed, current);
      title = `❌ 可惜！這個故事對應的是「${escapeHtml(current.idiom)}」`;
    }

    document.getElementById("story-score").textContent = state.storyScore;
    const feedbackEl = document.getElementById("story-feedback");
    const fb = renderRichFeedback(current, isCorrect, title, "btn-story-next", () => {
      state.storyIndex += 1;
      renderStoryQuestion();
    });
    feedbackEl.className = fb.className;
    feedbackEl.innerHTML = fb.html;
    fb.bind();
  }

  // ========================================================================
  // 模式二：釋義與語境快問快答 (Quiz)
  // ========================================================================
  function startQuiz() {
    const pool = getRoundPool();
    if (pool.length === 0) return;
    state.quizList = pool;
    state.quizIndex = 0;
    state.quizScore = 0;
    state.quizCombo = 0;
    state.quizCorrectCount = 0;
    state.quizMissed = [];
    switchView("quiz");
    renderQuizQuestion();
  }

  function renderQuizQuestion() {
    stopSpeech();
    const total = state.quizList.length;
    if (state.quizIndex >= total) {
      showResult("quiz", state.quizScore, Math.round((state.quizCorrectCount / total) * 100), state.quizMissed);
      return;
    }

    state.quizLocked = false;
    const current = state.quizList[state.quizIndex];

    document.getElementById("quiz-progress-text").textContent = `第 ${state.quizIndex + 1} / ${total} 題`;
    document.getElementById("quiz-progress-bar").style.width = `${(state.quizIndex / total) * 100}%`;
    document.getElementById("quiz-score").textContent = state.quizScore;

    const comboBadge = document.getElementById("quiz-combo-badge");
    if (state.quizCombo >= 2) {
      comboBadge.textContent = `🔥 ${state.quizCombo} Combo!`;
      comboBadge.classList.remove("hidden");
    } else {
      comboBadge.classList.add("hidden");
    }

    document.getElementById("quiz-category").textContent = current.category;
    document.getElementById("quiz-level").textContent = current.level;
    buildStarButton(document.getElementById("quiz-star"), current.id);

    const isCloze = Math.random() < 0.5 && current.example.includes(current.idiom);
    const mainTextEl = document.getElementById("quiz-main-text");
    const promptEl = document.getElementById("quiz-prompt-label");
    const typeBadge = document.getElementById("quiz-type-badge");

    if (isCloze) {
      typeBadge.textContent = "例句克漏字";
      promptEl.textContent = "請根據上下文語境，選出最適合填入空格的成語：";
      const parts = current.example.split(current.idiom);
      mainTextEl.innerHTML = parts.map((p) => escapeHtml(p)).join(`<span class="cloze-blank">　　</span>`);
      state.quizPromptSpeech = current.example.replace(current.idiom, "框框框框");
    } else {
      typeBadge.textContent = "釋義選擇";
      promptEl.textContent = "請選出最符合下列教育部釋義的成語：";
      mainTextEl.textContent = current.meaning;
      state.quizPromptSpeech = current.meaning;
    }

    const speakBtn = document.getElementById("btn-quiz-speak");
    speakBtn.dataset.defaultLabel = "🔊 朗讀題目";
    speakBtn.textContent = "🔊 朗讀題目";
    speakBtn.classList.remove("speaking");
    speakBtn.onclick = () => speakText(state.quizPromptSpeech, speakBtn, 0.92);

    const options = shuffle([current, ...pickDistractors(current, 3)]);
    const optionsEl = document.getElementById("quiz-options");
    const feedbackEl = document.getElementById("quiz-feedback");
    feedbackEl.className = "feedback-banner hidden";
    feedbackEl.innerHTML = "";
    optionsEl.innerHTML = "";

    options.forEach((opt) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-btn";
      btn.dataset.idiomId = opt.id;
      btn.innerHTML = `
        <span class="option-idiom">${escapeHtml(opt.idiom)}</span>
        <span class="option-zhuyin toggleable-zy ${state.zhuyinOn ? "" : "hidden"}">${escapeHtml(opt.zhuyin)}</span>
      `;
      btn.onclick = () => handleQuizAnswer(btn, opt, current);
      optionsEl.appendChild(btn);
    });
  }

  function handleQuizAnswer(btnEl, selectedOpt, current) {
    if (state.quizLocked) return;
    state.quizLocked = true;
    stopSpeech();

    document.querySelectorAll("#quiz-options .option-btn").forEach((b) => {
      b.disabled = true;
      if (b.dataset.idiomId === current.id) b.classList.add("correct");
    });

    const isCorrect = selectedOpt.id === current.id;
    let title = "";
    if (isCorrect) {
      state.quizCombo += 1;
      state.quizCorrectCount += 1;
      const gained = 10 + Math.min(state.quizCombo * 2, 10);
      state.quizScore += gained;
      addXP(gained);
      title = `🎉 答對了！「${escapeHtml(current.idiom)}」（+${gained} 經驗）`;
    } else {
      btnEl.classList.add("wrong");
      state.quizCombo = 0;
      autoStarMissed(state.quizMissed, current);
      title = `❌ 正確答案是「${escapeHtml(current.idiom)}」`;
    }

    document.getElementById("quiz-score").textContent = state.quizScore;
    const feedbackEl = document.getElementById("quiz-feedback");
    const fb = renderRichFeedback(current, isCorrect, title, "btn-quiz-next", () => {
      state.quizIndex += 1;
      renderQuizQuestion();
    });
    feedbackEl.className = fb.className;
    feedbackEl.innerHTML = fb.html;
    fb.bind();
  }

  // ========================================================================
  // 模式三：成語填字捉蟲 (Blank)
  // ========================================================================
  function startBlank() {
    const pool = getRoundPool();
    if (pool.length === 0) return;
    state.blankList = pool;
    state.blankIndex = 0;
    state.blankScore = 0;
    state.blankStreak = 0;
    state.blankCorrectCount = 0;
    state.blankMissed = [];
    switchView("blank");
    renderBlankQuestion();
  }

  function renderBlankQuestion() {
    stopSpeech();
    const total = state.blankList.length;
    if (state.blankIndex >= total) {
      showResult("blank", state.blankScore, Math.round((state.blankCorrectCount / total) * 100), state.blankMissed);
      return;
    }

    state.blankLocked = false;
    const current = state.blankList[state.blankIndex];
    state.blankCurrent = current;
    state.blankSlotValues = [];

    document.getElementById("blank-progress-text").textContent = `第 ${state.blankIndex + 1} / ${total} 題`;
    document.getElementById("blank-streak-text").textContent = `連續答對：${state.blankStreak}`;
    document.getElementById("blank-progress-bar").style.width = `${(state.blankIndex / total) * 100}%`;
    document.getElementById("blank-score").textContent = state.blankScore;

    document.getElementById("blank-category").textContent = current.category;
    document.getElementById("blank-level").textContent = current.level;
    document.getElementById("blank-meaning").textContent = `釋義提示：${current.meaning}`;
    buildStarButton(document.getElementById("blank-star"), current.id);

    const feedbackEl = document.getElementById("blank-feedback");
    feedbackEl.className = "feedback-banner hidden";
    feedbackEl.innerHTML = "";

    // 準備選項方塊：2 個正解字 + 4 個錯別字干擾項 = 6 個方塊
    const correctChars = current.blankIndexes.map((idx) => current.idiom[idx]);
    const wrongChars = (current.wrongChars || []).slice(0, 4);
    state.blankTiles = shuffle([...correctChars, ...wrongChars]).map((ch, idx) => ({
      id: idx,
      char: ch,
      used: false
    }));

    document.getElementById("btn-blank-hint").disabled = false;
    document.getElementById("btn-blank-clear").disabled = false;

    renderBlankSlots();
    renderBlankTiles();
  }

  function renderBlankSlots(statusMap = null) {
    const current = state.blankCurrent;
    const slotsEl = document.getElementById("blank-slots");
    const zyArr = current.zhuyin.split(" ");
    slotsEl.innerHTML = "";

    for (let i = 0; i < 4; i++) {
      const blankPos = current.blankIndexes.indexOf(i);
      const slot = document.createElement("div");

      if (blankPos === -1) {
        slot.className = "idiom-slot";
        slot.innerHTML = `
          <span class="slot-char">${escapeHtml(current.idiom[i])}</span>
          <span class="slot-zy">${state.zhuyinOn ? escapeHtml(zyArr[i]) : ""}</span>
        `;
      } else {
        const entry = state.blankSlotValues[blankPos];
        let cls = "idiom-slot blank-slot";
        if (entry) cls += " filled";
        if (statusMap && statusMap[blankPos]) cls += ` ${statusMap[blankPos]}`;
        slot.className = cls;
        slot.innerHTML = `
          <span class="slot-char">${entry ? escapeHtml(entry.char) : "？"}</span>
          <span class="slot-zy">${state.blankLocked && state.zhuyinOn ? escapeHtml(zyArr[i]) : ""}</span>
        `;
        slot.onclick = () => {
          if (state.blankLocked || !entry) return;
          state.blankTiles[entry.tileIdx].used = false;
          state.blankSlotValues[blankPos] = null;
          renderBlankSlots();
          renderBlankTiles();
        };
      }
      slotsEl.appendChild(slot);
    }
  }

  function renderBlankTiles() {
    const bankEl = document.getElementById("blank-char-bank");
    bankEl.innerHTML = "";
    state.blankTiles.forEach((tile, tileIdx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `char-tile ${tile.used ? "used" : ""}`;
      btn.textContent = tile.char;
      btn.disabled = tile.used || state.blankLocked;
      btn.onclick = () => handleTileClick(tileIdx);
      bankEl.appendChild(btn);
    });
  }

  function handleTileClick(tileIdx) {
    if (state.blankLocked) return;
    const current = state.blankCurrent;
    const emptyPos = current.blankIndexes.findIndex((_, pos) => !state.blankSlotValues[pos]);
    if (emptyPos === -1) return;

    state.blankTiles[tileIdx].used = true;
    state.blankSlotValues[emptyPos] = {
      tileIdx,
      char: state.blankTiles[tileIdx].char
    };

    renderBlankSlots();
    renderBlankTiles();

    const allFilled = current.blankIndexes.every((_, pos) => Boolean(state.blankSlotValues[pos]));
    if (allFilled) validateBlankAnswer();
  }

  function validateBlankAnswer() {
    state.blankLocked = true;
    const current = state.blankCurrent;
    const statusMap = {};
    let allCorrect = true;

    current.blankIndexes.forEach((charIdx, pos) => {
      const picked = state.blankSlotValues[pos].char;
      const expected = current.idiom[charIdx];
      if (picked === expected) {
        statusMap[pos] = "correct";
      } else {
        statusMap[pos] = "wrong";
        allCorrect = false;
      }
    });

    renderBlankSlots(statusMap);
    renderBlankTiles();
    document.getElementById("btn-blank-hint").disabled = true;
    document.getElementById("btn-blank-clear").disabled = true;

    let title = "";
    if (allCorrect) {
      state.blankStreak += 1;
      state.blankCorrectCount += 1;
      const gained = 15 + (state.blankStreak >= 3 ? 5 : 0);
      state.blankScore += gained;
      addXP(gained);
      title = `✍️ 完全正確！沒有半個錯別字：「${escapeHtml(current.idiom)}」（+${gained} 經驗）`;
    } else {
      state.blankStreak = 0;
      autoStarMissed(state.blankMissed, current);
      title = `❌ 有錯別字喔！正確寫法是：「${escapeHtml(current.idiom)}」`;
    }

    document.getElementById("blank-score").textContent = state.blankScore;
    document.getElementById("blank-streak-text").textContent = `連續答對：${state.blankStreak}`;

    const feedbackEl = document.getElementById("blank-feedback");
    const fb = renderRichFeedback(current, allCorrect, title, "btn-blank-next", () => {
      state.blankIndex += 1;
      renderBlankQuestion();
    });
    feedbackEl.className = fb.className;
    feedbackEl.innerHTML = fb.html;
    fb.bind();
  }

  function giveBlankHint() {
    if (state.blankLocked || !state.blankCurrent) return;
    const current = state.blankCurrent;
    // 找到第一個尚未填對的空格填入正確字
    for (let pos = 0; pos < current.blankIndexes.length; pos++) {
      const expectedChar = current.idiom[current.blankIndexes[pos]];
      const curEntry = state.blankSlotValues[pos];
      if (!curEntry || curEntry.char !== expectedChar) {
        if (curEntry) state.blankTiles[curEntry.tileIdx].used = false;
        const targetTileIdx = state.blankTiles.findIndex((t) => !t.used && t.char === expectedChar);
        if (targetTileIdx !== -1) {
          state.blankTiles[targetTileIdx].used = true;
          state.blankSlotValues[pos] = { tileIdx: targetTileIdx, char: expectedChar };
          renderBlankSlots();
          renderBlankTiles();
          const allFilled = current.blankIndexes.every((_, p) => Boolean(state.blankSlotValues[p]));
          if (allFilled) validateBlankAnswer();
        }
        break;
      }
    }
  }

  // ========================================================================
  // 模式四：成語釋義消消樂 (Match)
  // ========================================================================
  function startMatch() {
    const pool = shuffle(getFilteredPool()).slice(0, 6);
    if (pool.length === 0) return;

    state.matchTotalPairs = pool.length;
    state.matchMatchedPairs = 0;
    state.matchSelected = null;
    switchView("match");

    document.getElementById("match-pairs-count").textContent = `0 / ${state.matchTotalPairs}`;
    document.getElementById("match-timer").textContent = "0.0";
    state.matchStartTime = performance.now();
    state.matchTimerId = setInterval(() => {
      const elapsed = ((performance.now() - state.matchStartTime) / 1000).toFixed(1);
      document.getElementById("match-timer").textContent = elapsed;
    }, 100);

    const cards = [];
    pool.forEach((item) => {
      cards.push({ uid: `${item.id}-i`, item, type: "idiom", text: item.idiom });
      cards.push({ uid: `${item.id}-m`, item, type: "meaning", text: item.meaning });
    });

    const boardEl = document.getElementById("match-board");
    boardEl.innerHTML = "";
    shuffle(cards).forEach((card) => {
      const el = document.createElement("div");
      el.className = `match-card type-${card.type}`;
      el.textContent = card.text;
      el.onclick = () => handleMatchClick(el, card);
      boardEl.appendChild(el);
    });
  }

  function handleMatchClick(el, card) {
    if (el.classList.contains("matched") || el.classList.contains("selected")) return;

    if (!state.matchSelected) {
      state.matchSelected = { el, card };
      el.classList.add("selected");
      return;
    }

    const first = state.matchSelected;
    state.matchSelected = null;

    if (first.card.item.id === card.item.id && first.card.type !== card.type) {
      first.el.classList.remove("selected");
      first.el.classList.add("matched");
      el.classList.add("matched");
      state.matchMatchedPairs += 1;
      document.getElementById("match-pairs-count").textContent = `${state.matchMatchedPairs} / ${state.matchTotalPairs}`;

      if (state.matchMatchedPairs === state.matchTotalPairs) {
        const finalSec = ((performance.now() - state.matchStartTime) / 1000).toFixed(1);
        clearInterval(state.matchTimerId);
        state.matchTimerId = null;
        const gained = Math.max(30, Math.round(130 - Number(finalSec) * 1.4));
        addXP(gained);
        setTimeout(() => showResult("match", gained, `${finalSec} 秒`, []), 380);
      }
    } else {
      first.el.classList.remove("selected");
      first.el.classList.add("wrong-flash");
      el.classList.add("wrong-flash");
      setTimeout(() => {
        first.el.classList.remove("wrong-flash");
        el.classList.remove("wrong-flash");
      }, 420);
    }
  }

  // ========================================================================
  // 模式五：成語圖鑑＆3D翻轉卡 (Study)
  // ========================================================================
  function startStudy() {
    switchView("study");
    state.fcIndex = 0;
    state.fcFlipped = false;
    document.getElementById("study-search").value = "";
    renderFlashcard();
    renderIdiomTable("");
  }

  function renderFlashcardZhuyin() {
    const zyEl = document.getElementById("fc-zhuyin");
    if (zyEl) zyEl.classList.toggle("hidden", !state.zhuyinOn);
  }

  function renderFlashcard() {
    stopSpeech();
    const list = getFilteredPool();
    if (list.length === 0) return;
    if (state.fcIndex >= list.length) state.fcIndex = 0;
    if (state.fcIndex < 0) state.fcIndex = list.length - 1;

    const current = list[state.fcIndex];
    state.fcFlipped = false;
    document.getElementById("flashcard").classList.remove("flipped");

    document.getElementById("fc-category").textContent = current.category;
    document.getElementById("fc-level").textContent = current.level;
    document.getElementById("fc-zhuyin").textContent = current.zhuyin;
    renderFlashcardZhuyin();
    document.getElementById("fc-idiom").textContent = current.idiom;

    document.getElementById("fc-back-title").textContent = current.idiom;
    document.getElementById("fc-origin").textContent = current.origin;
    document.getElementById("fc-meaning").textContent = current.meaning;
    document.getElementById("fc-story-title").textContent = current.storyTitle;
    document.getElementById("fc-story").textContent = current.story;
    document.getElementById("fc-example").textContent = current.example;

    document.getElementById("fc-synonyms").innerHTML = (current.synonyms || [])
      .map((s) => `<span>${escapeHtml(s)}</span>`)
      .join("");
    document.getElementById("fc-antonyms").innerHTML = (current.antonyms || [])
      .map((a) => `<span>${escapeHtml(a)}</span>`)
      .join("");

    document.getElementById("fc-counter").textContent = `${state.fcIndex + 1} / ${list.length}`;

    buildStarButton(document.getElementById("fc-star"), current.id);

    const spIdiom = document.getElementById("fc-speak-idiom");
    spIdiom.dataset.defaultLabel = "🔊 朗讀成語";
    spIdiom.textContent = "🔊 朗讀成語";
    spIdiom.onclick = (e) => {
      e.stopPropagation();
      speakText(current.idiom, spIdiom, 0.85);
    };

    const spStory = document.getElementById("fc-speak-story");
    spStory.dataset.defaultLabel = "🔊 朗讀故事";
    spStory.textContent = "🔊 朗讀故事";
    spStory.onclick = (e) => {
      e.stopPropagation();
      speakText(`${current.storyTitle}。${current.story}`, spStory, 0.9);
    };

    const spMean = document.getElementById("fc-speak-meaning");
    spMean.dataset.defaultLabel = "🔊 朗讀釋義";
    spMean.textContent = "🔊 朗讀釋義";
    spMean.onclick = (e) => {
      e.stopPropagation();
      speakText(`${current.idiom}。${current.meaning}。例句：${current.example}`, spMean, 0.9);
    };
  }

  function renderIdiomTable(keyword) {
    const q = (keyword || "").trim().toLowerCase();
    const list = q
      ? ALL_IDIOMS.filter(
          (x) =>
            x.idiom.includes(q) ||
            x.zhuyin.includes(q) ||
            x.meaning.toLowerCase().includes(q) ||
            x.story.toLowerCase().includes(q) ||
            x.storyTitle.toLowerCase().includes(q) ||
            x.origin.toLowerCase().includes(q) ||
            x.example.toLowerCase().includes(q) ||
            (x.synonyms || []).some((s) => s.includes(q)) ||
            (x.antonyms || []).some((a) => a.includes(q))
        )
      : getFilteredPool();

    document.getElementById("table-count").textContent = list.length;
    const tbody = document.getElementById("study-table-body");
    tbody.innerHTML = list
      .map((item) => {
        const isStar = state.starredIds.has(item.id);
        return `
          <tr>
            <td>
              <button class="btn-star-toggle ${isStar ? "starred" : ""}" style="width:32px;height:32px;font-size:1rem;margin:0" data-star-id="${escapeHtml(item.id)}">
                ${isStar ? "★" : "☆"}
              </button>
            </td>
            <td>
              <div class="table-idiom">${escapeHtml(item.idiom)}</div>
              <div class="table-zy toggleable-zy ${state.zhuyinOn ? "" : "hidden"}">${escapeHtml(item.zhuyin)}</div>
            </td>
            <td>
              <div><span class="chapter-badge">${escapeHtml(item.category)}</span></div>
              <div style="margin-top:5px;"><span class="level-badge">${escapeHtml(item.level)}</span></div>
            </td>
            <td>
              <div>${escapeHtml(item.meaning)}</div>
              <div class="table-origin">出處：${escapeHtml(item.origin)}</div>
              <div class="table-ex">造句：${escapeHtml(item.example)}</div>
            </td>
            <td>
              <div style="display:flex;flex-direction:column;gap:6px;">
                <button class="btn-tool btn-tool-inline" type="button" data-story-id="${escapeHtml(item.id)}">📖 看故事</button>
                <button class="btn-tool btn-tool-inline" type="button" data-speak-id="${escapeHtml(item.id)}">🔊 朗讀</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    tbody.querySelectorAll("[data-star-id]").forEach((btn) => {
      btn.onclick = () => {
        toggleStar(btn.dataset.starId);
        renderIdiomTable(keyword);
      };
    });

    tbody.querySelectorAll("[data-story-id]").forEach((btn) => {
      btn.onclick = () => {
        const item = ALL_IDIOMS.find((x) => x.id === btn.dataset.storyId);
        if (item) openStoryModal(item);
      };
    });

    tbody.querySelectorAll("[data-speak-id]").forEach((btn) => {
      btn.onclick = () => {
        const item = ALL_IDIOMS.find((x) => x.id === btn.dataset.speakId);
        if (item) speakText(`${item.idiom}。${item.meaning}`, btn, 0.9);
      };
    });
  }

  function openStoryModal(item) {
    stopSpeech();
    document.getElementById("modal-cat").textContent = item.category;
    document.getElementById("modal-lvl").textContent = item.level;
    document.getElementById("modal-idiom").textContent = item.idiom;
    const zyEl = document.getElementById("modal-zhuyin");
    zyEl.textContent = item.zhuyin;
    zyEl.classList.toggle("hidden", !state.zhuyinOn);

    document.getElementById("modal-story-title").textContent = `📖 ${item.storyTitle}`;
    document.getElementById("modal-story-text").textContent = item.story;
    document.getElementById("modal-meaning").textContent = item.meaning;
    document.getElementById("modal-origin").textContent = item.origin;
    document.getElementById("modal-example").textContent = item.example;

    const spStory = document.getElementById("modal-speak-story");
    spStory.dataset.defaultLabel = "🔊 朗讀故事";
    spStory.textContent = "🔊 朗讀故事";
    spStory.onclick = () => speakText(`${item.storyTitle}。${item.story}`, spStory, 0.9);

    const spIdiom = document.getElementById("modal-speak-idiom");
    spIdiom.dataset.defaultLabel = "🔊 朗讀成語";
    spIdiom.textContent = "🔊 朗讀成語";
    spIdiom.onclick = () => speakText(`${item.idiom}。${item.meaning}`, spIdiom, 0.9);

    document.getElementById("story-modal").classList.remove("hidden");
  }

  function closeStoryModal() {
    stopSpeech();
    document.getElementById("story-modal").classList.add("hidden");
  }

  // ==================== 結算畫面 ====================
  function showResult(mode, score, metric, missedList) {
    switchView("result");
    document.getElementById("res-score").textContent = `+${score}`;
    document.getElementById("res-accuracy").textContent = typeof metric === "number" ? `${metric}%` : metric;
    document.getElementById("res-missed").textContent = `${missedList.length} 則`;

    const sealEl = document.getElementById("result-seal");
    if (typeof metric === "number") {
      if (metric >= 90) sealEl.textContent = "甲";
      else if (metric >= 70) sealEl.textContent = "乙";
      else sealEl.textContent = "勉";
    } else {
      sealEl.textContent = "捷";
    }

    const missedBox = document.getElementById("res-missed-box");
    const missedTags = document.getElementById("res-missed-tags");
    if (missedList.length > 0) {
      missedBox.classList.remove("hidden");
      missedTags.innerHTML = missedList.map((x) => `<span>${escapeHtml(x.idiom)}</span>`).join("");
    } else {
      missedBox.classList.add("hidden");
    }

    document.getElementById("btn-play-again").onclick = () => {
      if (mode === "story") startStoryMode();
      else if (mode === "quiz") startQuiz();
      else if (mode === "blank") startBlank();
      else if (mode === "match") startMatch();
    };
  }

  // ==================== 事件綁定 ====================
  function bindEvents() {
    document.getElementById("btn-home").addEventListener("click", () => switchView("lobby"));
    document.getElementById("btn-home").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") switchView("lobby");
    });

    document.querySelectorAll("[data-back]").forEach((btn) => {
      btn.addEventListener("click", () => switchView("lobby"));
    });

    document.querySelectorAll(".mode-card").forEach((card) => {
      card.addEventListener("click", () => {
        const mode = card.dataset.mode;
        if (mode === "story") startStoryMode();
        else if (mode === "quiz") startQuiz();
        else if (mode === "blank") startBlank();
        else if (mode === "match") startMatch();
        else if (mode === "study") startStudy();
      });
    });

    document.getElementById("btn-blank-hint").addEventListener("click", giveBlankHint);
    document.getElementById("btn-blank-clear").addEventListener("click", () => {
      if (state.blankLocked) return;
      state.blankSlotValues = [];
      state.blankTiles.forEach((t) => { t.used = false; });
      renderBlankSlots();
      renderBlankTiles();
    });

    document.getElementById("btn-match-restart").addEventListener("click", startMatch);

    document.querySelectorAll("[data-study-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll("[data-study-tab]").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        const target = tab.dataset.studyTab;
        document.querySelectorAll(".study-pane").forEach((p) => p.classList.remove("active"));
        document.getElementById(`study-${target}-pane`).classList.add("active");
      });
    });

    document.getElementById("flashcard").addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      state.fcFlipped = !state.fcFlipped;
      document.getElementById("flashcard").classList.toggle("flipped", state.fcFlipped);
    });

    document.getElementById("fc-prev").addEventListener("click", () => {
      state.fcIndex -= 1;
      renderFlashcard();
    });

    document.getElementById("fc-next").addEventListener("click", () => {
      state.fcIndex += 1;
      renderFlashcard();
    });

    document.getElementById("study-search").addEventListener("input", (e) => {
      renderIdiomTable(e.target.value);
    });

    document.getElementById("modal-close").addEventListener("click", closeStoryModal);
    document.getElementById("story-modal").addEventListener("click", (e) => {
      if (e.target.id === "story-modal") closeStoryModal();
    });

    // 3D 翻轉卡鍵盤快捷鍵
    document.addEventListener("keydown", (e) => {
      if (state.currentMode !== "study") return;
      const modalOpen = !document.getElementById("story-modal").classList.contains("hidden");
      if (e.key === "Escape" && modalOpen) {
        closeStoryModal();
        return;
      }
      if (modalOpen || document.activeElement.tagName === "INPUT") return;
      const fcActive = document.getElementById("study-flashcard-pane").classList.contains("active");
      if (!fcActive) return;

      if (e.key === "ArrowLeft") {
        state.fcIndex -= 1;
        renderFlashcard();
      } else if (e.key === "ArrowRight") {
        state.fcIndex += 1;
        renderFlashcard();
      } else if (e.key === " ") {
        e.preventDefault();
        state.fcFlipped = !state.fcFlipped;
        document.getElementById("flashcard").classList.toggle("flipped", state.fcFlipped);
      }
    });

    window.addEventListener("beforeunload", stopSpeech);
  }

  // ==================== 啟動 ====================
  if (ALL_IDIOMS.length === 0) {
    alert("成語資料庫 idioms.js 載入失敗，請確認所有檔案都在同一個資料夾內。");
    return;
  }

  loadProgress();
  initSelectors();
  bindEvents();
  updateStatsUI();
})();
