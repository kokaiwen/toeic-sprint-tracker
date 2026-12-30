(function (global) {
  'use strict';

  var ToeicApp = (global.ToeicApp = global.ToeicApp || {});
  var Storage = ToeicApp.Storage;

  var SAMPLE_GEMINI_JSON = [
    {
      id: 'T1-P5-104',
      test: 1,
      part: 'Part 5',
      type: 'grammar',
      front: 'The board approved the proposal ______ the budget constraints.',
      answer: 'despite',
      explanation: '空格後接名詞片語（the budget constraints），不能選連接詞 although，須選介系詞 despite。',
      synonyms: ['in spite of', 'regardless of'],
      example: 'Despite the delay, the shipment arrived intact.'
    },
    {
      id: 'T1-P7-152',
      test: 1,
      part: 'Part 7',
      type: 'vocab',
      front: 'reimburse',
      answer: '補償、報銷（費用）',
      explanation: '多益商務高頻動詞，常搭配 travel expenses / receipt，表示公司核銷員工墊付的費用。',
      synonyms: ['refund', 'compensate', 'pay back'],
      example: 'The company will reimburse all employees for approved travel expenses.'
    }
  ];

  var GEMINI_PROMPT_TEMPLATE = [
    '你現在是專業的新制多益 785+ 衝刺家教。請根據我貼上的《國際學村 新制多益 狠準 6 回》錯題或生字，輸出**純 JSON 陣列**（不要額外廢話），嚴格遵守以下欄位格式：',
    '[',
    '  {',
    '    "id": "T1-P5-104",',
    '    "test": 1,',
    '    "part": "Part 5",',
    '    "type": "grammar", // 限 "vocab" | "grammar" | "listening" | "reading"',
    '    "front": "The board approved the proposal ______ the budget constraints.",',
    '    "answer": "despite",',
    '    "explanation": "白話考點解析，講清楚為什麼選它、容易混淆的陷阱是什麼。",',
    '    "synonyms": ["in spite of", "regardless of"],',
    '    "example": "Despite the delay, the shipment arrived intact."',
    '  }',
    ']',
    '規則：',
    '1. id 必須唯一，格式建議 T{回數}-P{Part}-{題號}。',
    '2. 若是 Part 5/6 挖空題，front 請用 ______ 標記空格。',
    '3. synonyms 請給 1～3 個常見多益同義替換詞。',
    '4. explanation 請用簡潔白話繁體中文。'
  ].join('\n');

  var currentSubView = 'study'; // 'study' | 'import' | 'manage'
  var studyMode = 'due'; // 'due' | 'all' | 'custom'
  var activeCardId = null;
  var isFlipped = false;
  var sessionQueue = [];
  var sessionReviewedCount = 0;
  var customQueueIds = [];
  var customRemainingIds = [];
  var customFilterSummary = '';

  function isValidDateStr(val) {
    return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
  }

  function stripCodeFences(text) {
    var trimmed = String(text || '').trim();
    var fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenceMatch) {
      return fenceMatch[1].trim();
    }
    // If prose wraps a fenced block, extract inside first fence
    var innerMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (innerMatch) {
      return innerMatch[1].trim();
    }
    return trimmed;
  }

  function normalizePart(partVal) {
    var s = String(partVal || '').trim();
    if (!s) return 'Part 5';
    var m = s.match(/([1-7])/);
    if (m) return 'Part ' + m[1];
    return s;
  }

  function normalizeType(typeVal) {
    var s = String(typeVal || '').trim().toLowerCase();
    if (['vocab', 'grammar', 'listening', 'reading'].indexOf(s) >= 0) return s;
    return 'vocab';
  }

  function importCardsArray(items, updateDuplicates) {
    if (!Array.isArray(items) || items.length === 0) {
      return {
        ok: true,
        added: 0,
        updated: 0,
        skipped: 0,
        invalid: 0,
        errors: []
      };
    }

    var today = Storage.getLocalDateStr(0);
    var added = 0;
    var updated = 0;
    var skipped = 0;
    var invalid = 0;
    var errors = [];
    var seenInBatch = {};

    Storage.updateState(function (state) {
      var existingIndexById = {};
      state.srs.cards.forEach(function (card, idx) {
        existingIndexById[card.id] = idx;
      });

      items.forEach(function (item, idx) {
        if (!item || typeof item !== 'object') {
          invalid++;
          errors.push('第 ' + (idx + 1) + ' 筆不是物件');
          return;
        }
        var id = String(item.id || '').trim();
        var front = String(item.front || '').trim();
        var answer = String(item.answer || '').trim();
        if (!id || !front || !answer) {
          invalid++;
          errors.push('第 ' + (idx + 1) + ' 筆缺少必要欄位（id / front / answer）');
          return;
        }
        if (seenInBatch[id]) {
          skipped++;
          return;
        }
        seenInBatch[id] = true;

        var testNum = Number(item.test);
        if (!Number.isFinite(testNum) || testNum < 1 || testNum > 6) testNum = 1;
        testNum = Math.round(testNum);

        var synonyms = [];
        if (Array.isArray(item.synonyms)) {
          synonyms = item.synonyms.map(function (s) { return String(s).trim(); }).filter(Boolean);
        } else if (typeof item.synonyms === 'string' && item.synonyms.trim()) {
          synonyms = item.synonyms.split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
        }

        var incomingAddedDate = isValidDateStr(item.addedDate) ? item.addedDate.trim() : null;

        var normalized = {
          id: id,
          test: testNum,
          part: normalizePart(item.part),
          type: normalizeType(item.type),
          front: front,
          answer: answer,
          explanation: String(item.explanation || '').trim(),
          synonyms: synonyms,
          example: String(item.example || '').trim(),
          addedDate: incomingAddedDate || today
        };

        if (Object.prototype.hasOwnProperty.call(existingIndexById, id)) {
          if (updateDuplicates) {
            var existing = state.srs.cards[existingIndexById[id]];
            existing.test = normalized.test;
            existing.part = normalized.part;
            existing.type = normalized.type;
            existing.front = normalized.front;
            existing.answer = normalized.answer;
            existing.explanation = normalized.explanation;
            existing.synonyms = normalized.synonyms;
            existing.example = normalized.example;
            if (incomingAddedDate) {
              existing.addedDate = incomingAddedDate;
            }
            updated++;
          } else {
            skipped++;
          }
          return;
        }

        var newCard = {
          id: normalized.id,
          test: normalized.test,
          part: normalized.part,
          type: normalized.type,
          front: normalized.front,
          answer: normalized.answer,
          explanation: normalized.explanation,
          synonyms: normalized.synonyms,
          example: normalized.example,
          level: 0,
          dueDate: today,
          lastReviewed: null,
          reviewCount: 0,
          addedDate: normalized.addedDate,
          createdAt: today
        };
        state.srs.cards.push(newCard);
        existingIndexById[id] = state.srs.cards.length - 1;
        added++;
      });
    });

    return {
      ok: true,
      added: added,
      updated: updated,
      skipped: skipped,
      invalid: invalid,
      errors: errors
    };
  }

  function importCardsFromJson(rawText, updateDuplicates) {
    var cleaned = stripCodeFences(rawText);
    if (!cleaned) {
      return { ok: false, error: '請先貼上 Gemini 產生的 JSON 內容。' };
    }

    var parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (e) {
      return { ok: false, error: 'JSON 解析失敗：' + e.message };
    }

    var items = Array.isArray(parsed) ? parsed : [parsed];
    if (items.length === 0) {
      return { ok: false, error: 'JSON 陣列為空，沒有可匯入的卡片。' };
    }

    return importCardsArray(items, updateDuplicates);
  }

  function getDueCards() {
    var today = Storage.getLocalDateStr(0);
    return Storage.getState().srs.cards
      .filter(function (c) {
        return !c.dueDate || c.dueDate <= today;
      })
      .slice()
      .sort(function (a, b) {
        if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
        if (a.level !== b.level) return a.level - b.level;
        return a.id.localeCompare(b.id, undefined, { numeric: true });
      });
  }

  function getFilteredPracticeCards() {
    var testFilter = document.getElementById('study-filter-test');
    var partFilter = document.getElementById('study-filter-part');
    var typeFilter = document.getElementById('study-filter-type');
    var tVal = testFilter ? testFilter.value : 'all';
    var pVal = partFilter ? partFilter.value : 'all';
    var tyVal = typeFilter ? typeFilter.value : 'all';

    return Storage.getState().srs.cards.filter(function (c) {
      if (tVal !== 'all' && String(c.test) !== tVal) return false;
      if (pVal !== 'all' && c.part !== pVal) return false;
      if (tyVal !== 'all' && c.type !== tyVal) return false;
      return true;
    });
  }

  function rateCard(cardId, levelIndex) {
    var lvlMeta = ToeicApp.SRS_LEVELS[levelIndex] || ToeicApp.SRS_LEVELS[0];
    var nextDue = Storage.getLocalDateStr(lvlMeta.intervalDays);
    var today = Storage.getLocalDateStr(0);
    var found = false;

    Storage.updateState(function (state) {
      for (var i = 0; i < state.srs.cards.length; i++) {
        if (state.srs.cards[i].id === cardId) {
          state.srs.cards[i].level = lvlMeta.level;
          state.srs.cards[i].dueDate = nextDue;
          state.srs.cards[i].lastReviewed = today;
          state.srs.cards[i].reviewCount = (state.srs.cards[i].reviewCount || 0) + 1;
          found = true;
          break;
        }
      }
    });

    if (!found) return null;
    return { level: lvlMeta.level, label: lvlMeta.label, intervalDays: lvlMeta.intervalDays, dueDate: nextDue };
  }

  function resetCardDueToday(cardId) {
    var today = Storage.getLocalDateStr(0);
    Storage.updateState(function (state) {
      for (var i = 0; i < state.srs.cards.length; i++) {
        if (state.srs.cards[i].id === cardId) {
          state.srs.cards[i].dueDate = today;
          break;
        }
      }
    });
    Storage.showToast('已設為今日到期，可立即抽考', 'info');
    refreshAll();
  }

  function deleteCard(cardId) {
    Storage.updateState(function (state) {
      state.srs.cards = state.srs.cards.filter(function (c) {
        return c.id !== cardId;
      });
    });
    sessionQueue = sessionQueue.filter(function (id) { return id !== cardId; });
    customQueueIds = customQueueIds.filter(function (id) { return id !== cardId; });
    customRemainingIds = customRemainingIds.filter(function (id) { return id !== cardId; });
    if (activeCardId === cardId) {
      activeCardId = null;
      isFlipped = false;
    }
    Storage.showToast('已刪除卡片 ' + cardId, 'info');
    refreshAll();
  }

  function getStats() {
    var cards = Storage.getState().srs.cards;
    var due = getDueCards().length;
    var mastered = cards.filter(function (c) { return c.level >= 3; }).length;
    return { total: cards.length, due: due, mastered: mastered };
  }

  function formatFrontText(text) {
    var safe = Storage.escapeHtml(text);
    return safe.replace(/_{3,}/g, '<span class="cloze-blank">______</span>');
  }

  function getLevelMeta(level) {
    return ToeicApp.SRS_LEVELS[level] || ToeicApp.SRS_LEVELS[0];
  }

  function syncBadges() {
    var stats = getStats();
    ['nav-due-badge', 'bottom-due-badge'].forEach(function (id) {
      var badge = document.getElementById(id);
      if (badge) {
        badge.textContent = stats.due;
        badge.hidden = stats.due === 0;
      }
    });
    var subDue = document.getElementById('srs-sub-due-badge');
    if (subDue) {
      subDue.textContent = stats.due;
      subDue.hidden = stats.due === 0;
    }
    var subTotal = document.getElementById('srs-sub-total-count');
    if (subTotal) subTotal.textContent = '(' + stats.total + ')';
    var modeDue = document.getElementById('mode-due-count');
    if (modeDue) modeDue.textContent = stats.due;
    var modeAll = document.getElementById('mode-all-count');
    if (modeAll) modeAll.textContent = stats.total;
    var statsInline = document.getElementById('srs-stats-inline');
    if (statsInline) {
      statsInline.textContent = '總卡片 ' + stats.total + ' ｜ 今日到期 ' + stats.due + ' ｜ 精通 ' + stats.mastered;
    }

    if (ToeicApp.Dashboard && typeof ToeicApp.Dashboard.renderOverview === 'function') {
      ToeicApp.Dashboard.renderOverview();
    }
  }

  function rebuildQueueIfNeeded() {
    var cardsMap = {};
    Storage.getState().srs.cards.forEach(function (c) {
      cardsMap[c.id] = c;
    });

    if (studyMode === 'due') {
      var due = getDueCards();
      sessionQueue = due.map(function (c) { return c.id; });
    } else if (studyMode === 'custom') {
      customRemainingIds = customRemainingIds.filter(function (id) {
        return Boolean(cardsMap[id]);
      });
      sessionQueue = customRemainingIds.slice();
    } else {
      var filtered = getFilteredPracticeCards();
      sessionQueue = filtered.map(function (c) { return c.id; });
    }

    if (!activeCardId || sessionQueue.indexOf(activeCardId) === -1) {
      activeCardId = sessionQueue.length > 0 ? sessionQueue[0] : null;
      isFlipped = false;
    }
  }

  function getActiveCard() {
    if (!activeCardId) return null;
    var cards = Storage.getState().srs.cards;
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].id === activeCardId) return cards[i];
    }
    return null;
  }

  function renderCustomBanner() {
    var banner = document.getElementById('srs-custom-banner');
    if (!banner) return;
    if (studyMode !== 'custom') {
      banner.hidden = true;
      banner.innerHTML = '';
      return;
    }
    var summaryText = customFilterSummary
      ? '自訂抽考條件：' + Storage.escapeHtml(customFilterSummary)
      : '自訂篩選批次抽考';
    banner.hidden = false;
    banner.innerHTML =
      '<div class="srs-custom-banner-text">🎯 <strong>' + summaryText + '</strong>（共 ' + customQueueIds.length + ' 張，剩餘 ' + customRemainingIds.length + ' 張）</div>' +
      '<button type="button" class="btn btn-secondary btn-sm" id="btn-exit-custom-study">返回今日到期</button>';
    var exitBtn = document.getElementById('btn-exit-custom-study');
    if (exitBtn) {
      exitBtn.addEventListener('click', function () {
        startDueSession();
      });
    }
  }

  function renderStudyView() {
    var stage = document.getElementById('srs-study-stage');
    var progressEl = document.getElementById('srs-queue-progress');
    var filtersEl = document.getElementById('srs-study-filters');
    if (!stage) return;

    if (filtersEl) filtersEl.hidden = studyMode !== 'all';

    document.querySelectorAll('[data-study-mode]').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-study-mode') === studyMode);
    });

    rebuildQueueIfNeeded();
    renderCustomBanner();

    var totalCards = Storage.getState().srs.cards.length;
    if (totalCards === 0) {
      if (progressEl) progressEl.textContent = '';
      stage.innerHTML =
        '<div class="srs-empty-state">' +
        '<div class="srs-empty-icon">🗂️</div>' +
        '<h3 class="srs-empty-title">題庫目前是空的</h3>' +
        '<p class="srs-empty-desc">請切換至「貼上 Gemini JSON 匯入」分頁，直接貼上 Gemini 幫你整理的錯題／單字 JSON，或是先填入範例體驗。</p>' +
        '<button type="button" class="btn btn-primary" id="btn-empty-goto-import">前往貼上 Gemini JSON →</button>' +
        '</div>';
      var goBtn = document.getElementById('btn-empty-goto-import');
      if (goBtn) {
        goBtn.addEventListener('click', function () {
          switchSubView('import');
        });
      }
      return;
    }

    var card = getActiveCard();
    if (!card) {
      if (progressEl) progressEl.textContent = sessionReviewedCount > 0 ? '本次已複習 ' + sessionReviewedCount + ' 張' : '';
      var isDueMode = studyMode === 'due';
      var isCustomMode = studyMode === 'custom';
      var emptyIcon = isDueMode || isCustomMode ? '🎉' : '🔍';
      var emptyTitle = isCustomMode
        ? '這批篩選卡片已全數刷完！'
        : isDueMode
          ? '太棒了！今日到期卡片已全數刷完'
          : '沒有符合篩選條件的卡片';
      var emptyDesc = isCustomMode
        ? '你已完成「' + (customFilterSummary || '目前篩選結果') + '」共 ' + customQueueIds.length + ' 張卡片，並同步更新 SRS 排程。'
        : isDueMode
          ? '所有到期卡片都已排入下次複習日（1 / 3 / 7 / 14 天後）。你可以切換「全部題庫自由練習」繼續複習，或匯入新錯題。'
          : '請調整上方 Test / Part / 類型篩選條件。';
      var emptyActions = '';
      if (isCustomMode) {
        emptyActions =
          '<div class="srs-empty-actions">' +
            '<button type="button" class="btn btn-primary" id="btn-replay-custom-batch">再刷一次這批卡片</button>' +
            '<button type="button" class="btn btn-secondary" id="btn-custom-back-due">回到今日到期</button>' +
          '</div>';
      } else if (isDueMode) {
        emptyActions = '<button type="button" class="btn btn-secondary" id="btn-switch-free-practice">切換全部題庫自由練習</button>';
      }
      stage.innerHTML =
        '<div class="srs-empty-state">' +
        '<div class="srs-empty-icon">' + emptyIcon + '</div>' +
        '<h3 class="srs-empty-title">' + Storage.escapeHtml(emptyTitle) + '</h3>' +
        '<p class="srs-empty-desc">' + Storage.escapeHtml(emptyDesc) + '</p>' +
        emptyActions +
        '</div>';
      var freeBtn = document.getElementById('btn-switch-free-practice');
      if (freeBtn) {
        freeBtn.addEventListener('click', function () {
          studyMode = 'all';
          activeCardId = null;
          renderStudyView();
        });
      }
      var replayBtn = document.getElementById('btn-replay-custom-batch');
      if (replayBtn) {
        replayBtn.addEventListener('click', function () {
          customRemainingIds = customQueueIds.slice();
          activeCardId = customRemainingIds.length > 0 ? customRemainingIds[0] : null;
          isFlipped = false;
          renderStudyView();
        });
      }
      var backDueBtn = document.getElementById('btn-custom-back-due');
      if (backDueBtn) {
        backDueBtn.addEventListener('click', function () {
          startDueSession();
        });
      }
      return;
    }

    var queuePos = sessionQueue.indexOf(card.id) + 1;
    if (progressEl) {
      progressEl.textContent = (studyMode === 'due'
        ? '待刷剩餘 ' + sessionQueue.length + ' 張'
        : studyMode === 'custom'
          ? '本批剩餘 ' + sessionQueue.length + ' / ' + customQueueIds.length + ' 張'
          : '第 ' + queuePos + ' / ' + sessionQueue.length + ' 張') +
        (sessionReviewedCount > 0 ? '｜本次已評 ' + sessionReviewedCount + ' 次' : '');
    }

    var lvlMeta = getLevelMeta(card.level);
    var typeLabel = ToeicApp.TYPE_LABELS[card.type] || card.type;

    var synonymsHtml = card.synonyms && card.synonyms.length
      ? card.synonyms.map(function (s) {
          return '<span class="synonym-pill">' + Storage.escapeHtml(s) + '</span>';
        }).join('')
      : '<span class="muted-text small-text">無</span>';

    var backHtml = isFlipped
      ? (
        '<div class="flashcard-back">' +
          '<div>' +
            '<div class="fc-section-label">正確答案</div>' +
            '<div class="fc-answer">' + Storage.escapeHtml(card.answer) + '</div>' +
          '</div>' +
          (card.explanation
            ? '<div><div class="fc-section-label">白話考點解析</div><div class="fc-explanation">' + Storage.escapeHtml(card.explanation) + '</div></div>'
            : '') +
          '<div>' +
            '<div class="fc-section-label">同義替換 (Synonyms)</div>' +
            '<div class="synonym-pills">' + synonymsHtml + '</div>' +
          '</div>' +
          (card.example
            ? '<div><div class="fc-section-label">例句</div><blockquote class="fc-example">' + Storage.escapeHtml(card.example) + '</blockquote></div>'
            : '') +
        '</div>'
      )
      : '<div class="flashcard-flip-prompt">點擊卡片或按 <kbd>Space</kbd> 翻面查看答案與白話解析</div>';

    var ratingsHtml = isFlipped
      ? (
        '<div class="srs-rating-grid" role="group" aria-label="熟練度評分">' +
          '<button type="button" class="srs-rate-btn rate-0" data-rate-level="0">' +
            '<span class="srs-rate-title"><kbd>1</kbd> 忘記</span>' +
            '<span class="srs-rate-sub">1 天後複習</span>' +
          '</button>' +
          '<button type="button" class="srs-rate-btn rate-1" data-rate-level="1">' +
            '<span class="srs-rate-title"><kbd>2</kbd> 有點印象</span>' +
            '<span class="srs-rate-sub">3 天後複習</span>' +
          '</button>' +
          '<button type="button" class="srs-rate-btn rate-2" data-rate-level="2">' +
            '<span class="srs-rate-title"><kbd>3</kbd> 熟悉</span>' +
            '<span class="srs-rate-sub">7 天後複習</span>' +
          '</button>' +
          '<button type="button" class="srs-rate-btn rate-3" data-rate-level="3">' +
            '<span class="srs-rate-title"><kbd>4</kbd> 精通</span>' +
            '<span class="srs-rate-sub">14 天後複習</span>' +
          '</button>' +
        '</div>'
      )
      : '';

    stage.innerHTML =
      '<div class="flashcard' + (isFlipped ? ' flipped' : '') + '" id="active-flashcard" tabindex="0">' +
        '<div class="flashcard-badges">' +
          '<span class="badge badge-gold">Test ' + card.test + '</span>' +
          '<span class="badge badge-accent">' + Storage.escapeHtml(card.part) + '</span>' +
          '<span class="badge badge-neutral">' + Storage.escapeHtml(typeLabel) + '</span>' +
          '<span class="badge ' + lvlMeta.badgeClass + '">' + Storage.escapeHtml(lvlMeta.shortLabel) + '</span>' +
          '<span class="flashcard-id">' + Storage.escapeHtml(card.id) + '</span>' +
        '</div>' +
        '<div class="flashcard-front-text">' + formatFrontText(card.front) + '</div>' +
        backHtml +
      '</div>' +
      ratingsHtml;

    var fcEl = document.getElementById('active-flashcard');
    if (fcEl) {
      fcEl.addEventListener('click', function () {
        if (!isFlipped) {
          isFlipped = true;
          renderStudyView();
        }
      });
    }

    stage.querySelectorAll('[data-rate-level]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var lvl = Number(btn.getAttribute('data-rate-level'));
        handleRate(lvl);
      });
    });
  }

  function handleRate(levelIndex) {
    var card = getActiveCard();
    if (!card) return;
    var prevIdx = sessionQueue.indexOf(card.id);
    var res = rateCard(card.id, levelIndex);
    if (!res) return;

    sessionReviewedCount++;
    isFlipped = false;

    if (studyMode === 'all' && sessionQueue.length > 1) {
      var nextIdx = (prevIdx + 1) % sessionQueue.length;
      activeCardId = sessionQueue[nextIdx];
    } else if (studyMode === 'custom') {
      customRemainingIds = customRemainingIds.filter(function (id) { return id !== card.id; });
      activeCardId = customRemainingIds.length > 0 ? customRemainingIds[0] : null;
    } else {
      activeCardId = null;
    }

    Storage.showToast('已評為「' + res.label + '」，將於 ' + res.intervalDays + ' 天後（' + res.dueDate + '）到期', 'success');
    syncBadges();
    renderStudyView();
    renderManageTable();
  }

  function populateManageDateOptions() {
    var dateSelect = document.getElementById('manage-filter-date');
    if (!dateSelect) return;

    var prevVal = dateSelect.value || 'all';
    var countsByDate = {};
    var unrecordedCount = 0;

    Storage.getState().srs.cards.forEach(function (c) {
      if (isValidDateStr(c.addedDate)) {
        var d = c.addedDate.trim();
        countsByDate[d] = (countsByDate[d] || 0) + 1;
      } else {
        unrecordedCount++;
      }
    });

    var dates = Object.keys(countsByDate).sort(function (a, b) {
      return b.localeCompare(a); // newest to oldest
    });

    var html = '<option value="all">全部日期</option>';
    dates.forEach(function (d) {
      html += '<option value="' + Storage.escapeHtml(d) + '">' + Storage.escapeHtml(d) + ' (' + countsByDate[d] + ')</option>';
    });
    if (unrecordedCount > 0) {
      html += '<option value="unrecorded">未記錄 (' + unrecordedCount + ')</option>';
    }

    dateSelect.innerHTML = html;

    var canRestore = prevVal === 'all' ||
      (prevVal === 'unrecorded' && unrecordedCount > 0) ||
      Object.prototype.hasOwnProperty.call(countsByDate, prevVal);
    dateSelect.value = canRestore ? prevVal : 'all';
  }

  function getManageFilterValues() {
    var searchEl = document.getElementById('manage-search');
    var testEl = document.getElementById('manage-filter-test');
    var partEl = document.getElementById('manage-filter-part');
    var typeEl = document.getElementById('manage-filter-type');
    var dueEl = document.getElementById('manage-filter-due');
    var dateEl = document.getElementById('manage-filter-date');
    return {
      q: searchEl ? (searchEl.value || '').trim().toLowerCase() : '',
      tVal: testEl ? testEl.value : 'all',
      pVal: partEl ? partEl.value : 'all',
      tyVal: typeEl ? typeEl.value : 'all',
      dueVal: dueEl ? dueEl.value : 'all',
      dateVal: dateEl ? dateEl.value : 'all'
    };
  }

  function getFilteredManageCards() {
    var f = getManageFilterValues();
    var today = Storage.getLocalDateStr(0);

    return Storage.getState().srs.cards.filter(function (c) {
      if (f.tVal !== 'all' && String(c.test) !== f.tVal) return false;
      if (f.pVal !== 'all' && c.part !== f.pVal) return false;
      if (f.tyVal !== 'all' && c.type !== f.tyVal) return false;
      if (f.dueVal === 'due' && c.dueDate > today) return false;
      if (f.dueVal === 'mastered' && c.level < 3) return false;
      if (f.dateVal === 'unrecorded' && isValidDateStr(c.addedDate)) return false;
      if (f.dateVal !== 'all' && f.dateVal !== 'unrecorded' && c.addedDate !== f.dateVal) return false;
      if (f.q) {
        var hay = (c.id + ' ' + c.front + ' ' + c.answer + ' ' + c.explanation).toLowerCase();
        if (hay.indexOf(f.q) === -1) return false;
      }
      return true;
    });
  }

  function buildFilterSummaryText() {
    var f = getManageFilterValues();
    var parts = [];
    if (f.dateVal === 'unrecorded') parts.push('日期：未記錄');
    else if (f.dateVal !== 'all') parts.push('日期：' + f.dateVal);
    if (f.tVal !== 'all') parts.push('Test ' + f.tVal);
    if (f.pVal !== 'all') parts.push(f.pVal);
    if (f.tyVal !== 'all') parts.push(ToeicApp.TYPE_LABELS[f.tyVal] || f.tyVal);
    if (f.dueVal === 'due') parts.push('今日到期');
    else if (f.dueVal === 'mastered') parts.push('精通');
    if (f.q) parts.push('關鍵字「' + f.q + '」');
    return parts.length > 0 ? parts.join('・') : '全部卡片';
  }

  function startFilteredSession() {
    var filtered = getFilteredManageCards();
    if (filtered.length === 0) {
      Storage.showToast('目前篩選結果為 0 張，無法開始抽考', 'warning');
      return false;
    }
    studyMode = 'custom';
    customQueueIds = filtered.map(function (c) { return c.id; });
    customRemainingIds = customQueueIds.slice();
    customFilterSummary = buildFilterSummaryText();
    activeCardId = customRemainingIds[0];
    isFlipped = false;
    sessionReviewedCount = 0;
    switchSubView('study');
    return true;
  }

  function renderManageTable() {
    var tbody = document.getElementById('manage-cards-tbody');
    if (!tbody) return;

    populateManageDateOptions();
    var filtered = getFilteredManageCards();
    var today = Storage.getLocalDateStr(0);

    var countEl = document.getElementById('manage-filter-count');
    if (countEl) {
      countEl.textContent = '目前符合 ' + filtered.length + ' 張卡片';
    }
    var studyBtn = document.getElementById('btn-study-filtered');
    if (studyBtn) {
      studyBtn.disabled = filtered.length === 0;
      studyBtn.textContent = '🎯 抽考目前篩選結果 (' + filtered.length + ')';
    }

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="muted-text" style="text-align:center; padding:24px;">目前沒有符合條件的卡片</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(function (c) {
      var lvl = getLevelMeta(c.level);
      var isDue = c.dueDate <= today;
      var addedHtml = isValidDateStr(c.addedDate)
        ? Storage.escapeHtml(c.addedDate)
        : '<span class="muted-text">未記錄</span>';
      return (
        '<tr>' +
          '<td><code>' + Storage.escapeHtml(c.id) + '</code></td>' +
          '<td><span class="badge badge-gold">T' + c.test + '</span> <span class="badge badge-accent">' + Storage.escapeHtml(c.part) + '</span> <span class="badge badge-neutral">' + Storage.escapeHtml(ToeicApp.TYPE_LABELS[c.type] || c.type) + '</span></td>' +
          '<td class="manage-front-cell" title="' + Storage.escapeHtml(c.front) + '">' + Storage.escapeHtml(c.front) + '</td>' +
          '<td><strong>' + Storage.escapeHtml(c.answer) + '</strong></td>' +
          '<td><span class="badge ' + lvl.badgeClass + '">' + Storage.escapeHtml(lvl.shortLabel) + ' (' + lvl.intervalDays + '天)</span></td>' +
          '<td>' + addedHtml + '</td>' +
          '<td>' + (isDue ? '<span class="badge badge-danger">今日到期</span>' : Storage.escapeHtml(c.dueDate)) + '</td>' +
          '<td class="manage-actions-cell">' +
            (!isDue ? '<button type="button" class="btn btn-secondary btn-sm" data-reset-due="' + Storage.escapeHtml(c.id) + '">今日重刷</button>' : '') +
            '<button type="button" class="btn btn-danger-outline btn-sm" data-delete-card="' + Storage.escapeHtml(c.id) + '">刪除</button>' +
          '</td>' +
        '</tr>'
      );
    }).join('');
  }

  function switchSubView(viewName) {
    currentSubView = viewName;
    document.querySelectorAll('[data-srs-view]').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-srs-view') === viewName);
    });
    ['study', 'import', 'manage'].forEach(function (name) {
      var el = document.getElementById('srs-view-' + name);
      if (el) el.classList.toggle('active', name === viewName);
    });
    if (viewName === 'study') renderStudyView();
    if (viewName === 'manage') renderManageTable();
  }

  function startDueSession() {
    studyMode = 'due';
    activeCardId = null;
    isFlipped = false;
    switchSubView('study');
  }

  function handleKeydown(e) {
    if (currentSubView !== 'study') return false;
    var card = getActiveCard();
    if (!card) return false;

    if (e.code === 'Space') {
      e.preventDefault();
      isFlipped = !isFlipped;
      renderStudyView();
      return true;
    }
    if (isFlipped && (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')) {
      e.preventDefault();
      handleRate(Number(e.key) - 1);
      return true;
    }
    return false;
  }

  function showImportFeedback(ok, message) {
    var box = document.getElementById('import-result-box');
    if (!box) return;
    box.hidden = false;
    box.className = 'import-result-box ' + (ok ? 'is-success' : 'is-error');
    box.innerHTML = message;
  }

  function bindEvents() {
    document.querySelectorAll('[data-srs-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchSubView(btn.getAttribute('data-srs-view'));
      });
    });

    document.querySelectorAll('[data-study-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        studyMode = btn.getAttribute('data-study-mode');
        activeCardId = null;
        isFlipped = false;
        renderStudyView();
      });
    });

    ['study-filter-test', 'study-filter-part', 'study-filter-type'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.addEventListener('change', function () {
          activeCardId = null;
          isFlipped = false;
          renderStudyView();
        });
      }
    });

    // Import controls
    document.getElementById('btn-fill-sample-json').addEventListener('click', function () {
      document.getElementById('gemini-json-input').value = JSON.stringify(SAMPLE_GEMINI_JSON, null, 2);
      Storage.showToast('已填入範例 JSON（包含 T1-P5-104 與 1 張單字卡）', 'info');
    });

    document.getElementById('btn-clear-json-input').addEventListener('click', function () {
      document.getElementById('gemini-json-input').value = '';
      var box = document.getElementById('import-result-box');
      if (box) box.hidden = true;
    });

    document.getElementById('btn-copy-gemini-prompt').addEventListener('click', function () {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(GEMINI_PROMPT_TEMPLATE).then(function () {
          Storage.showToast('已複製 Gemini 出題 Prompt 至剪貼簿', 'success');
        }).catch(function () {
          fallbackCopyText(GEMINI_PROMPT_TEMPLATE);
        });
      } else {
        fallbackCopyText(GEMINI_PROMPT_TEMPLATE);
      }
    });

    document.getElementById('btn-import-gemini-json').addEventListener('click', function () {
      var raw = document.getElementById('gemini-json-input').value;
      var updateDup = document.getElementById('chk-update-duplicate').checked;
      var res = importCardsFromJson(raw, updateDup);
      if (!res.ok) {
        showImportFeedback(false, '❌ ' + Storage.escapeHtml(res.error));
        Storage.showToast('匯入失敗，請檢查 JSON 格式', 'error');
        return;
      }
      var summary =
        '✅ 匯入完成：新增 <strong>' + res.added + '</strong> 張' +
        '、更新 <strong>' + res.updated + '</strong> 張' +
        '、重複略過 <strong>' + res.skipped + '</strong> 張' +
        (res.invalid > 0 ? '、格式不符 <strong>' + res.invalid + '</strong> 張' : '') + '。';
      if (res.errors.length > 0) {
        summary += '<div class="muted-text small-text" style="margin-top:6px;">' +
          res.errors.slice(0, 5).map(Storage.escapeHtml).join('<br>') + '</div>';
      }
      showImportFeedback(true, summary);
      Storage.showToast('新增 ' + res.added + ' 張卡片（略過重複 ' + res.skipped + ' 張）', 'success');
      refreshAll();
    });

    // Manage filters
    ['manage-search', 'manage-filter-test', 'manage-filter-part', 'manage-filter-type', 'manage-filter-due', 'manage-filter-date'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.addEventListener(id === 'manage-search' ? 'input' : 'change', renderManageTable);
      }
    });

    var studyFilteredBtn = document.getElementById('btn-study-filtered');
    if (studyFilteredBtn) {
      studyFilteredBtn.addEventListener('click', startFilteredSession);
    }

    document.getElementById('manage-cards-tbody').addEventListener('click', function (e) {
      var resetBtn = e.target.closest('[data-reset-due]');
      if (resetBtn) {
        resetCardDueToday(resetBtn.getAttribute('data-reset-due'));
        return;
      }
      var delBtn = e.target.closest('[data-delete-card]');
      if (delBtn) {
        var cardId = delBtn.getAttribute('data-delete-card');
        if (window.confirm('確定要刪除卡片 ' + cardId + ' 嗎？')) {
          deleteCard(cardId);
        }
      }
    });
  }

  function fallbackCopyText(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      Storage.showToast('已複製 Gemini 出題 Prompt 至剪貼簿', 'success');
    } catch (e) {
      Storage.showToast('複製失敗，請手動複製', 'warning');
    }
    document.body.removeChild(ta);
  }

  function refreshAll() {
    syncBadges();
    if (currentSubView === 'study') renderStudyView();
    if (currentSubView === 'manage') renderManageTable();
  }

  function init() {
    if (!document.getElementById('view-srs')) return;
    bindEvents();
    refreshAll();
  }

  ToeicApp.SRS = {
    init: init,
    refresh: refreshAll,
    getDueCards: getDueCards,
    getFilteredManageCards: getFilteredManageCards,
    getStats: getStats,
    importCardsArray: importCardsArray,
    importCardsFromJson: importCardsFromJson,
    rateCard: rateCard,
    stripCodeFences: stripCodeFences,
    startDueSession: startDueSession,
    startFilteredSession: startFilteredSession,
    switchSubView: switchSubView,
    handleKeydown: handleKeydown
  };
})(typeof window !== 'undefined' ? window : globalThis);
