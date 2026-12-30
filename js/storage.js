(function (global) {
  'use strict';

  var ToeicApp = (global.ToeicApp = global.ToeicApp || {});

  var STORAGE_KEY = 'toeic_sprint_tracker_v1';
  var GOAL_SCORE = 785;

  var PART_META = [
    { num: 1, code: 'Part 1', short: 'P1', name: '照片描述', maxQuestions: 6, section: 'L' },
    { num: 2, code: 'Part 2', short: 'P2', name: '應答問題', maxQuestions: 25, section: 'L' },
    { num: 3, code: 'Part 3', short: 'P3', name: '簡短對話', maxQuestions: 39, section: 'L' },
    { num: 4, code: 'Part 4', short: 'P4', name: '簡短獨白', maxQuestions: 30, section: 'L' },
    { num: 5, code: 'Part 5', short: 'P5', name: '句子填空', maxQuestions: 30, section: 'R' },
    { num: 6, code: 'Part 6', short: 'P6', name: '段落填空', maxQuestions: 16, section: 'R' },
    { num: 7, code: 'Part 7', short: 'P7', name: '閱讀測驗', maxQuestions: 54, section: 'R' }
  ];

  var SRS_LEVELS = [
    { level: 0, label: '新卡片／忘記', shortLabel: '忘記', intervalDays: 1, badgeClass: 'badge-danger' },
    { level: 1, label: '有點印象', shortLabel: '有點印象', intervalDays: 3, badgeClass: 'badge-warning' },
    { level: 2, label: '熟悉', shortLabel: '熟悉', intervalDays: 7, badgeClass: 'badge-accent' },
    { level: 3, label: '精通', shortLabel: '精通', intervalDays: 14, badgeClass: 'badge-success' }
  ];

  var TYPE_LABELS = {
    vocab: '單字',
    grammar: '文法',
    listening: '聽力',
    reading: '閱讀'
  };

  function getLocalDateStr(offsetDays) {
    var d = new Date();
    d.setHours(12, 0, 0, 0);
    if (offsetDays) {
      d.setDate(d.getDate() + Number(offsetDays));
    }
    var yyyy = d.getFullYear();
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return yyyy + '-' + mm + '-' + dd;
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function createEmptyPartErrors() {
    return { 1: null, 2: null, 3: null, 4: null, 5: null, 6: null, 7: null };
  }

  function createEmptyTests() {
    var tests = {};
    for (var i = 1; i <= 6; i++) {
      tests[i] = {
        test: i,
        date: '',
        listening: null,
        reading: null,
        partErrors: createEmptyPartErrors()
      };
    }
    return tests;
  }

  function createDefaultState() {
    return {
      schemaVersion: 1,
      settings: {
        theme: 'dark',
        playbackRate: 1,
        singleLoop: false,
        goalScore: GOAL_SCORE
      },
      listening: {
        statuses: {} // key (relPath or filename) -> 'unheard' | 'retry' | 'mastered'
      },
      srs: {
        cards: []
      },
      dashboard: {
        tests: createEmptyTests()
      }
    };
  }

  function toOptionalInt(val, min, max) {
    if (val === null || val === undefined || val === '') return null;
    var n = Number(val);
    if (!Number.isFinite(n)) return null;
    n = Math.round(n);
    if (typeof min === 'number' && n < min) return null;
    if (typeof max === 'number' && n > max) return null;
    return n;
  }

  function mergeWithDefaults(raw) {
    var base = createDefaultState();
    if (!raw || typeof raw !== 'object') return base;

    if (raw.settings && typeof raw.settings === 'object') {
      base.settings.theme = raw.settings.theme === 'light' ? 'light' : 'dark';
      var allowedRates = [0.8, 1, 1.15, 1.25];
      var rate = Number(raw.settings.playbackRate);
      base.settings.playbackRate = allowedRates.indexOf(rate) >= 0 ? rate : 1;
      base.settings.singleLoop = Boolean(raw.settings.singleLoop);
      base.settings.goalScore = GOAL_SCORE;
    }

    if (raw.listening && raw.listening.statuses && typeof raw.listening.statuses === 'object') {
      var cleanStatuses = {};
      Object.keys(raw.listening.statuses).forEach(function (k) {
        var st = raw.listening.statuses[k];
        if (st === 'retry' || st === 'mastered') {
          cleanStatuses[k] = st;
        }
      });
      base.listening.statuses = cleanStatuses;
    }

    if (raw.srs && Array.isArray(raw.srs.cards)) {
      var seenIds = {};
      base.srs.cards = raw.srs.cards
        .filter(function (c) {
          if (!c || typeof c !== 'object') return false;
          var id = String(c.id || '').trim();
          if (!id || seenIds[id]) return false;
          seenIds[id] = true;
          return true;
        })
        .map(function (c) {
          var lvl = toOptionalInt(c.level, 0, 3);
          return {
            id: String(c.id).trim(),
            test: toOptionalInt(c.test, 1, 6) || 1,
            part: String(c.part || 'Part 5').trim(),
            type: ['vocab', 'grammar', 'listening', 'reading'].indexOf(c.type) >= 0 ? c.type : 'vocab',
            front: String(c.front || '').trim(),
            answer: String(c.answer || '').trim(),
            explanation: String(c.explanation || '').trim(),
            synonyms: Array.isArray(c.synonyms)
              ? c.synonyms.map(function (s) { return String(s).trim(); }).filter(Boolean)
              : [],
            example: String(c.example || '').trim(),
            level: lvl === null ? 0 : lvl,
            dueDate: typeof c.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.dueDate)
              ? c.dueDate
              : getLocalDateStr(0),
            lastReviewed: typeof c.lastReviewed === 'string' ? c.lastReviewed : null,
            reviewCount: toOptionalInt(c.reviewCount, 0, 999999) || 0,
            addedDate: typeof c.addedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.addedDate.trim())
              ? c.addedDate.trim()
              : null,
            createdAt: typeof c.createdAt === 'string' ? c.createdAt : getLocalDateStr(0)
          };
        });
    }

    if (raw.dashboard && raw.dashboard.tests && typeof raw.dashboard.tests === 'object') {
      for (var i = 1; i <= 6; i++) {
        var src = raw.dashboard.tests[i] || raw.dashboard.tests[String(i)];
        if (!src || typeof src !== 'object') continue;
        var partErrors = createEmptyPartErrors();
        if (src.partErrors && typeof src.partErrors === 'object') {
          PART_META.forEach(function (pm) {
            var v = src.partErrors[pm.num];
            if (v === undefined) v = src.partErrors[String(pm.num)];
            partErrors[pm.num] = toOptionalInt(v, 0, pm.maxQuestions);
          });
        }
        base.dashboard.tests[i] = {
          test: i,
          date: typeof src.date === 'string' ? src.date : '',
          listening: toOptionalInt(src.listening, 0, 495),
          reading: toOptionalInt(src.reading, 0, 495),
          partErrors: partErrors
        };
      }
    }

    return base;
  }

  var state = createDefaultState();

  function hasLocalStorage() {
    try {
      return typeof localStorage !== 'undefined' && localStorage !== null;
    } catch (e) {
      return false;
    }
  }

  function loadState() {
    if (!hasLocalStorage()) {
      state = createDefaultState();
      return state;
    }
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        state = createDefaultState();
      } else {
        state = mergeWithDefaults(JSON.parse(raw));
      }
    } catch (e) {
      console.error('Failed to load state from localStorage:', e);
      state = createDefaultState();
    }
    return state;
  }

  function saveState(nextState) {
    if (nextState) state = nextState;
    if (!hasLocalStorage()) return true;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      console.error('Failed to save state to localStorage:', e);
      showToast('儲存至瀏覽器 LocalStorage 失敗，請立即匯出 JSON 備份！', 'error');
      return false;
    }
  }

  function getState() {
    return state;
  }

  function updateState(mutator) {
    mutator(state);
    saveState(state);
    return state;
  }

  function getBackupObject() {
    return {
      app: 'TOEIC-Sprint-Tracker',
      exportedAt: new Date().toISOString(),
      data: state
    };
  }

  function parseBackupJson(jsonText) {
    var parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch (e) {
      return { ok: false, error: 'JSON 格式錯誤：' + e.message };
    }
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: '備份檔案內容不是有效的 JSON 物件。' };
    }
    var payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
    if (!payload.srs && !payload.dashboard && !payload.listening) {
      return { ok: false, error: '找不到 TOEIC-Sprint-Tracker 的備份欄位（srs / dashboard / listening）。' };
    }
    var merged = mergeWithDefaults(payload);
    var recordedTests = 0;
    for (var i = 1; i <= 6; i++) {
      var t = merged.dashboard.tests[i];
      if (t.listening !== null || t.reading !== null || t.date) recordedTests++;
    }
    var retryCount = 0;
    Object.keys(merged.listening.statuses).forEach(function (k) {
      if (merged.listening.statuses[k] === 'retry') retryCount++;
    });
    return {
      ok: true,
      data: merged,
      summary: {
        cardCount: merged.srs.cards.length,
        recordedTests: recordedTests,
        retryCount: retryCount
      }
    };
  }

  function exportBackup() {
    if (typeof document === 'undefined') return;
    var jsonStr = JSON.stringify(getBackupObject(), null, 2);
    var blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'toeic-sprint-backup-' + getLocalDateStr(0) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    showToast('已匯出 JSON 備份檔案', 'success');
  }

  function showToast(message, type) {
    if (typeof document === 'undefined') return;
    var container = document.getElementById('toast-container');
    if (!container) return;
    var el = document.createElement('div');
    el.className = 'toast toast-' + (type || 'info');
    el.textContent = message;
    container.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) {
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.2s ease';
        setTimeout(function () {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, 220);
      }
    }, 2800);
  }

  loadState();

  ToeicApp.STORAGE_KEY = STORAGE_KEY;
  ToeicApp.GOAL_SCORE = GOAL_SCORE;
  ToeicApp.PART_META = PART_META;
  ToeicApp.SRS_LEVELS = SRS_LEVELS;
  ToeicApp.TYPE_LABELS = TYPE_LABELS;

  ToeicApp.Storage = {
    getLocalDateStr: getLocalDateStr,
    escapeHtml: escapeHtml,
    createDefaultState: createDefaultState,
    mergeWithDefaults: mergeWithDefaults,
    loadState: loadState,
    saveState: saveState,
    getState: getState,
    updateState: updateState,
    getBackupObject: getBackupObject,
    parseBackupJson: parseBackupJson,
    exportBackup: exportBackup,
    showToast: showToast
  };
})(typeof window !== 'undefined' ? window : globalThis);
