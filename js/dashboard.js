(function (global) {
  'use strict';

  var ToeicApp = (global.ToeicApp = global.ToeicApp || {});
  var Storage = ToeicApp.Storage;
  var GOAL = ToeicApp.GOAL_SCORE || 785;

  var SAMPLE_SCORE_JSON = {
    test: 1,
    date: '2026-12-28',
    listeningScore: 300,
    readingScore: 250,
    partErrors: {
      part1: 1,
      part2: 8,
      part3: 12,
      part4: 10,
      part5: 11,
      part6: 5,
      part7: 18
    },
    cards: [
      {
        id: 'T1-P5-104',
        test: 1,
        part: 'Part 5',
        type: 'grammar',
        front: 'The board approved the proposal ______ the budget constraints.',
        answer: 'despite',
        explanation: '空格後接名詞片語，不能選連接詞 although，須選介系詞 despite。',
        synonyms: ['in spite of', 'regardless of'],
        example: 'Despite the delay, the shipment arrived intact.'
      }
    ]
  };

  var GEMINI_SCORE_PROMPT = [
    '你現在是新制多益 785+ 衝刺家教。請根據我貼上的《國際學村 新制多益 狠準 6 回》成績與錯題，輸出**純 JSON**（不要多餘文字），嚴格符合以下格式：',
    '{',
    '  "test": 1,',
    '  "date": "2026-12-28",',
    '  "listeningScore": 300,',
    '  "readingScore": 250,',
    '  "partErrors": {',
    '    "part1": 1,',
    '    "part2": 8,',
    '    "part3": 12,',
    '    "part4": 10,',
    '    "part5": 11,',
    '    "part6": 5,',
    '    "part7": 18',
    '  },',
    '  "cards": [',
    '    {',
    '      "id": "T1-P5-104",',
    '      "test": 1,',
    '      "part": "Part 5",',
    '      "type": "grammar",',
    '      "front": "The board approved the proposal ______ the budget constraints.",',
    '      "answer": "despite",',
    '      "explanation": "空格後接名詞片語，不能選連接詞 although，須選介系詞 despite。",',
    '      "synonyms": ["in spite of", "regardless of"],',
    '      "example": "Despite the delay, the shipment arrived intact."',
    '    }',
    '  ]',
    '}',
    '規則：',
    '1. test 為整數 1～6；listeningScore 與 readingScore 為 0～495。',
    '2. partErrors 上限為 part1:6, part2:25, part3:39, part4:30, part5:30, part6:16, part7:54。',
    '3. cards 為選填（若無錯題卡可省略或給 []）；若有提供，type 限 "vocab" | "grammar" | "listening" | "reading"。'
  ].join('\n');

  var selectedTestNum = 1;

  function stripCodeFences(text) {
    var trimmed = String(text || '').trim();
    var fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenceMatch) return fenceMatch[1].trim();
    var innerMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (innerMatch) return innerMatch[1].trim();
    return trimmed;
  }

  function parseOptionalScore(rawVal, min, max, label) {
    if (rawVal === undefined || rawVal === null || rawVal === '') return { ok: true, value: null };
    var n = Number(rawVal);
    if (!Number.isFinite(n)) {
      return { ok: false, error: label + '必須是數字。' };
    }
    var rounded = Math.round(n);
    if (rounded < min || rounded > max) {
      return { ok: false, error: label + '必須介於 ' + min + ' ～ ' + max + ' 之間。' };
    }
    return { ok: true, value: rounded };
  }

  function lookupPartError(partErrorsObj, partNum) {
    if (!partErrorsObj || typeof partErrorsObj !== 'object') return undefined;
    var candidates = [
      'part' + partNum,
      'Part' + partNum,
      'Part ' + partNum,
      'p' + partNum,
      'P' + partNum,
      String(partNum)
    ];
    for (var i = 0; i < candidates.length; i++) {
      var k = candidates[i];
      if (Object.prototype.hasOwnProperty.call(partErrorsObj, k)) {
        return partErrorsObj[k];
      }
    }
    return undefined;
  }

  function importScoresFromJson(rawText) {
    var cleaned = stripCodeFences(rawText);
    if (!cleaned) {
      return { ok: false, error: '請先貼上 Gemini 產生的成績 JSON 內容。' };
    }

    var parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (e) {
      return { ok: false, error: 'JSON 解析失敗：' + e.message };
    }

    var items = Array.isArray(parsed) ? parsed : [parsed];
    if (items.length === 0) {
      return { ok: false, error: 'JSON 陣列為空，沒有可匯入的成績資料。' };
    }

    var validatedEntries = [];
    var collectedCards = [];

    for (var idx = 0; idx < items.length; idx++) {
      var item = items[idx];
      var prefix = items.length > 1 ? '第 ' + (idx + 1) + ' 筆：' : '';
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return { ok: false, error: prefix + '成績資料必須是 JSON 物件 {...}。' };
      }

      var rawTest = Number(item.test);
      if (!Number.isInteger(rawTest) || rawTest < 1 || rawTest > 6) {
        return { ok: false, error: prefix + 'test 欄位必須為 1 ～ 6 的整數。' };
      }

      var dateVal = '';
      if (item.date !== undefined && item.date !== null && String(item.date).trim() !== '') {
        dateVal = String(item.date).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
          return { ok: false, error: prefix + 'date 格式須為 YYYY-MM-DD（收到：' + dateVal + '）。' };
        }
      }

      var rawL = item.listeningScore !== undefined ? item.listeningScore : item.listening;
      var rawR = item.readingScore !== undefined ? item.readingScore : item.reading;

      var parsedL = parseOptionalScore(rawL, 0, 495, prefix + '聽力分數');
      if (!parsedL.ok) return parsedL;
      var parsedR = parseOptionalScore(rawR, 0, 495, prefix + '閱讀分數');
      if (!parsedR.ok) return parsedR;

      if (item.partErrors !== undefined && item.partErrors !== null && (typeof item.partErrors !== 'object' || Array.isArray(item.partErrors))) {
        return { ok: false, error: prefix + 'partErrors 必須是物件（包含 part1 ～ part7）。' };
      }

      var partErrors = { 1: null, 2: null, 3: null, 4: null, 5: null, 6: null, 7: null };
      if (item.partErrors && typeof item.partErrors === 'object') {
        for (var pIdx = 0; pIdx < ToeicApp.PART_META.length; pIdx++) {
          var pm = ToeicApp.PART_META[pIdx];
          var rawErr = lookupPartError(item.partErrors, pm.num);
          if (rawErr !== undefined) {
            var parsedErr = parseOptionalScore(rawErr, 0, pm.maxQuestions, prefix + pm.code + ' 錯題數');
            if (!parsedErr.ok) return parsedErr;
            partErrors[pm.num] = parsedErr.value;
          }
        }
      }

      if (item.cards !== undefined && item.cards !== null) {
        if (!Array.isArray(item.cards)) {
          return { ok: false, error: prefix + 'cards 欄位（選填）必須是陣列。' };
        }
        item.cards.forEach(function (card) {
          if (card && typeof card === 'object') {
            var copy = Object.assign({}, card);
            if (copy.test === undefined || copy.test === null || copy.test === '') {
              copy.test = rawTest;
            }
            collectedCards.push(copy);
          } else {
            collectedCards.push(card);
          }
        });
      }

      validatedEntries.push({
        test: rawTest,
        date: dateVal,
        listening: parsedL.value,
        reading: parsedR.value,
        partErrors: partErrors
      });
    }

    // Atomic state update for all validated test records
    Storage.updateState(function (state) {
      validatedEntries.forEach(function (entry) {
        state.dashboard.tests[entry.test] = {
          test: entry.test,
          date: entry.date,
          listening: entry.listening,
          reading: entry.reading,
          partErrors: entry.partErrors
        };
      });
    });

    // Optional SRS cards sync with deduplication
    var cardResult = null;
    if (collectedCards.length > 0 && ToeicApp.SRS && typeof ToeicApp.SRS.importCardsArray === 'function') {
      cardResult = ToeicApp.SRS.importCardsArray(collectedCards, false);
      if (typeof ToeicApp.SRS.refresh === 'function') {
        ToeicApp.SRS.refresh();
      }
    }

    var message;
    if (validatedEntries.length === 1) {
      var single = validatedEntries[0];
      var singleTotal = computeTestTotal(single);
      message = singleTotal !== null
        ? '已成功匯入 Test ' + single.test + ' 成績，總分 ' + singleTotal + ' 分'
        : '已成功匯入 Test ' + single.test + ' 成績';
    } else {
      var summaryParts = validatedEntries.map(function (entry) {
        var tot = computeTestTotal(entry);
        return tot !== null ? 'Test ' + entry.test + '：' + tot + ' 分' : 'Test ' + entry.test;
      });
      message = '已成功匯入 ' + validatedEntries.length + ' 回成績（' + summaryParts.join('、') + '）';
    }

    if (cardResult) {
      message += '；同步新增 ' + cardResult.added + ' 張錯題卡';
      if (cardResult.skipped > 0) message += '（略過重複 ' + cardResult.skipped + ' 張）';
      if (cardResult.invalid > 0) message += '（格式不符 ' + cardResult.invalid + ' 張）';
    }

    return {
      ok: true,
      importedTests: validatedEntries,
      lastTestNum: validatedEntries[validatedEntries.length - 1].test,
      cardResult: cardResult,
      message: message
    };
  }

  function computeTestTotal(testObj) {
    if (!testObj) return null;
    if (testObj.listening === null || testObj.reading === null) return null;
    return Number(testObj.listening) + Number(testObj.reading);
  }

  function computeTestErrorSum(testObj) {
    if (!testObj || !testObj.partErrors) return null;
    var hasAny = false;
    var sum = 0;
    ToeicApp.PART_META.forEach(function (pm) {
      var v = testObj.partErrors[pm.num];
      if (v !== null && v !== undefined) {
        hasAny = true;
        sum += Number(v);
      }
    });
    return hasAny ? sum : null;
  }

  function computeWeaknessStats(testsMap) {
    var tests = testsMap || Storage.getState().dashboard.tests;
    var recordedTestsCount = 0;
    var perPart = ToeicApp.PART_META.map(function (pm) {
      return {
        num: pm.num,
        code: pm.code,
        short: pm.short,
        name: pm.name,
        section: pm.section,
        maxQuestions: pm.maxQuestions,
        errors: 0,
        recordedCount: 0,
        share: 0,
        avgPerTest: 0,
        errorRate: 0
      };
    });

    for (var i = 1; i <= 6; i++) {
      var t = tests[i];
      if (!t || !t.partErrors) continue;
      var testHasErr = false;
      perPart.forEach(function (p) {
        var val = t.partErrors[p.num];
        if (val !== null && val !== undefined) {
          testHasErr = true;
          p.errors += Number(val);
          p.recordedCount += 1;
        }
      });
      if (testHasErr) recordedTestsCount++;
    }

    var totalErrors = perPart.reduce(function (acc, p) { return acc + p.errors; }, 0);

    perPart.forEach(function (p) {
      p.share = totalErrors > 0 ? (p.errors / totalErrors) * 100 : 0;
      p.avgPerTest = p.recordedCount > 0 ? p.errors / p.recordedCount : 0;
      p.errorRate = p.recordedCount > 0 ? (p.errors / (p.recordedCount * p.maxQuestions)) * 100 : 0;
    });

    var ranked = perPart
      .filter(function (p) { return p.errors > 0; })
      .slice()
      .sort(function (a, b) {
        if (b.errors !== a.errors) return b.errors - a.errors;
        if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
        return a.num - b.num;
      });

    return {
      recordedTestsCount: recordedTestsCount,
      totalErrors: totalErrors,
      perPart: perPart,
      topTwo: ranked.slice(0, 2)
    };
  }

  function renderOverview() {
    // 1. Due SRS cards
    var dueCards = ToeicApp.SRS ? ToeicApp.SRS.getDueCards() : [];
    var dueCountEl = document.getElementById('home-due-count');
    var dueStatusEl = document.getElementById('home-due-status');
    var duePreviewEl = document.getElementById('home-due-preview');

    if (dueCountEl) dueCountEl.textContent = dueCards.length;
    if (dueStatusEl) {
      if (dueCards.length > 0) {
        dueStatusEl.className = 'badge badge-danger';
        dueStatusEl.textContent = '待複習';
      } else {
        dueStatusEl.className = 'badge badge-success';
        dueStatusEl.textContent = '已完成';
      }
    }
    if (duePreviewEl) {
      if (dueCards.length === 0) {
        var totalSrs = Storage.getState().srs.cards.length;
        duePreviewEl.innerHTML = totalSrs > 0
          ? '<li class="muted-text">今日到期卡片已全數刷完！做得好 🎉</li>'
          : '<li class="muted-text">目前尚無到期卡片，可至 SRS 抽考卡貼上 Gemini JSON 匯入題庫。</li>';
      } else {
        duePreviewEl.innerHTML = dueCards.slice(0, 3).map(function (c) {
          return (
            '<li class="due-preview-item">' +
              '<span class="badge badge-accent">T' + c.test + ' ' + Storage.escapeHtml(c.part) + '</span>' +
              '<span class="due-preview-text">' + Storage.escapeHtml(c.front) + '</span>' +
            '</li>'
          );
        }).join('');
      }
    }

    // 2. Listening retry count
    var counts = ToeicApp.Player
      ? ToeicApp.Player.getStatusCountsFromStorage()
      : { retry: 0, mastered: 0 };
    var retryEl = document.getElementById('home-retry-count');
    var listeningNoteEl = document.getElementById('home-listening-summary');
    if (retryEl) retryEl.textContent = counts.retry;
    if (listeningNoteEl) {
      listeningNoteEl.textContent =
        '已標記已聽懂 ' + counts.mastered + ' 題；載入資料夾後即可只循環播放紅燈題目。';
    }

    // 3. Goal 785 progress
    var tests = Storage.getState().dashboard.tests;
    var completed = 0;
    var latestTotal = null;
    var latestTestNum = null;
    for (var i = 1; i <= 6; i++) {
      var tot = computeTestTotal(tests[i]);
      if (tot !== null) {
        completed++;
        latestTotal = tot;
        latestTestNum = i;
      }
    }

    var latestScoreEl = document.getElementById('home-latest-score');
    var scoreGapEl = document.getElementById('home-score-gap');
    var goalBarEl = document.getElementById('home-goal-bar');
    var goalBadgeEl = document.getElementById('home-goal-badge');
    var goalNoteEl = document.getElementById('home-goal-note');

    if (latestScoreEl) latestScoreEl.textContent = latestTotal !== null ? latestTotal : '--';
    if (scoreGapEl) scoreGapEl.textContent = '已完成 ' + completed + ' / 6 回';
    if (goalBarEl) {
      var pct = latestTotal !== null ? Math.max(0, Math.min(100, (latestTotal / 990) * 100)) : 0;
      goalBarEl.style.width = pct.toFixed(1) + '%';
    }
    if (latestTotal === null) {
      if (goalBadgeEl) {
        goalBadgeEl.className = 'badge badge-gold';
        goalBadgeEl.textContent = '進行中';
      }
      if (goalNoteEl) {
        goalNoteEl.textContent = '在下方填入 Test 1 ～ Test 6 成績，系統將自動追蹤距離 785 分的差距。';
      }
    } else {
      var diff = latestTotal - GOAL;
      if (diff >= 0) {
        if (goalBadgeEl) {
          goalBadgeEl.className = 'badge badge-success';
          goalBadgeEl.textContent = '已達標';
        }
        if (goalNoteEl) {
          goalNoteEl.textContent = '最新 Test ' + latestTestNum + ' 已達目標 ' + GOAL + ' 分（超出 +' + diff + ' 分）！';
        }
      } else {
        if (goalBadgeEl) {
          goalBadgeEl.className = 'badge badge-warning';
          goalBadgeEl.textContent = '距目標 ' + Math.abs(diff) + ' 分';
        }
        if (goalNoteEl) {
          goalNoteEl.textContent = '最新 Test ' + latestTestNum + ' 為 ' + latestTotal + ' 分，再進步 ' + Math.abs(diff) + ' 分即可突破 785。';
        }
      }
    }
  }

  function renderWeakestParts(stats) {
    var container = document.getElementById('weakest-parts-container');
    if (!container) return;

    if (stats.topTwo.length === 0) {
      container.innerHTML =
        '<div class="weakest-empty">尚未填寫任何 Part 1～7 錯題數。完成一回測驗後，在下方登錄各 Part 錯題，系統將自動高亮最拖分的兩個 Part。</div>';
      return;
    }

    container.innerHTML = stats.topTwo.map(function (p, idx) {
      var rank = idx + 1;
      var badge = rank === 1 ? '🔥 頭號拖分弱點 (#1)' : '⚠️ 次要拖分弱點 (#2)';
      var sectionLabel = p.section === 'L' ? '聽力' : '閱讀';
      return (
        '<div class="weakest-card rank-' + rank + '">' +
          '<div class="weakest-card-head">' +
            '<span class="badge ' + (rank === 1 ? 'badge-danger' : 'badge-warning') + '">' + badge + '</span>' +
            '<span class="badge badge-neutral">' + sectionLabel + '</span>' +
          '</div>' +
          '<div class="weakest-part-name">' + Storage.escapeHtml(p.code) + '・' + Storage.escapeHtml(p.name) + '</div>' +
          '<div class="weakest-stats-row tabular">' +
            '<span>累計錯題：<strong>' + p.errors + '</strong> 題</span>' +
            '<span>佔比：<strong>' + p.share.toFixed(1) + '%</strong></span>' +
            '<span>平均錯率：<strong>' + p.errorRate.toFixed(1) + '%</strong>（每回 ' + p.avgPerTest.toFixed(1) + ' 題）</span>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function renderPartBreakdown(stats) {
    var container = document.getElementById('part-breakdown-container');
    var subtitle = document.getElementById('breakdown-subtitle');
    if (!container) return;

    if (subtitle) {
      subtitle.textContent = stats.totalErrors > 0
        ? '已統計 ' + stats.recordedTestsCount + ' 回｜累計總錯題 ' + stats.totalErrors + ' 題'
        : '尚無錯題紀錄';
    }

    var top1Num = stats.topTwo[0] ? stats.topTwo[0].num : -1;
    var top2Num = stats.topTwo[1] ? stats.topTwo[1].num : -1;
    var maxShare = stats.topTwo[0] ? Math.max(stats.topTwo[0].share, 1) : 100;

    container.innerHTML = stats.perPart.map(function (p) {
      var cls = 'breakdown-row';
      var rankTag = '';
      if (p.num === top1Num && p.errors > 0) {
        cls += ' is-weak-1';
        rankTag = '<span class="badge badge-danger">#1 弱點</span>';
      } else if (p.num === top2Num && p.errors > 0) {
        cls += ' is-weak-2';
        rankTag = '<span class="badge badge-warning">#2 弱點</span>';
      }
      var barWidth = stats.totalErrors > 0 ? Math.min(100, (p.share / maxShare) * 100) : 0;
      return (
        '<div class="' + cls + '">' +
          '<div class="breakdown-head">' +
            '<span class="breakdown-label">' + Storage.escapeHtml(p.code) + ' ' + Storage.escapeHtml(p.name) + ' ' + rankTag + '</span>' +
            '<span class="tabular"><strong>' + p.errors + '</strong> 題 (' + p.share.toFixed(1) + '%)</span>' +
          '</div>' +
          '<div class="breakdown-bar-track">' +
            '<div class="breakdown-bar-fill" style="width:' + barWidth.toFixed(1) + '%"></div>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function renderTrendChart() {
    var container = document.getElementById('trend-chart-container');
    var tooltip = document.getElementById('chart-tooltip');
    if (!container) return;

    var tests = Storage.getState().dashboard.tests;
    var W = 720;
    var H = 300;
    var padL = 48;
    var padR = 28;
    var padT = 26;
    var padB = 42;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;

    function xForTest(n) {
      return padL + ((n - 1) / 5) * plotW;
    }
    function yForScore(score) {
      return padT + plotH - (score / 990) * plotH;
    }

    var yTicks = [0, 200, 400, 600, 800, 990];
    var gridSvg = yTicks.map(function (tick) {
      var y = yForScore(tick);
      return (
        '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" stroke="var(--grid-line)" stroke-width="1" />' +
        '<text x="' + (padL - 8) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" class="chart-grid-text">' + tick + '</text>'
      );
    }).join('');

    var xLabelsSvg = '';
    for (var i = 1; i <= 6; i++) {
      xLabelsSvg +=
        '<text x="' + xForTest(i).toFixed(1) + '" y="' + (H - 14) + '" text-anchor="middle" class="chart-axis-text">Test ' + i + '</text>';
    }

    // Target 785 line
    var yGoal = yForScore(GOAL);
    var goalLineSvg =
      '<line x1="' + padL + '" y1="' + yGoal.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + yGoal.toFixed(1) + '" stroke="var(--gold)" stroke-width="2.5" stroke-dasharray="7 5" />' +
      '<rect x="' + (W - padR - 86) + '" y="' + (yGoal - 21).toFixed(1) + '" width="86" height="18" rx="9" fill="var(--gold)" />' +
      '<text x="' + (W - padR - 43) + '" y="' + (yGoal - 8).toFixed(1) + '" text-anchor="middle" fill="#0b1120" font-size="11" font-weight="800">目標 785 分</text>';

    var totalPts = [];
    var lPts = [];
    var rPts = [];
    var hitData = [];

    for (var tIdx = 1; tIdx <= 6; tIdx++) {
      var t = tests[tIdx];
      var x = xForTest(tIdx);
      var tot = computeTestTotal(t);
      if (tot !== null) totalPts.push({ test: tIdx, x: x, y: yForScore(tot), val: tot });
      if (t.listening !== null) lPts.push({ test: tIdx, x: x, y: yForScore(t.listening), val: t.listening });
      if (t.reading !== null) rPts.push({ test: tIdx, x: x, y: yForScore(t.reading), val: t.reading });
      if (tot !== null || t.listening !== null || t.reading !== null) {
        hitData.push({
          test: tIdx,
          x: x,
          date: t.date || '未填日期',
          listening: t.listening,
          reading: t.reading,
          total: tot
        });
      }
    }

    function buildPolyline(pts, color) {
      if (pts.length < 2) return '';
      var str = pts.map(function (p) { return p.x.toFixed(1) + ',' + p.y.toFixed(1); }).join(' ');
      return '<polyline fill="none" stroke="' + color + '" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" points="' + str + '" />';
    }

    function buildNodes(pts, color, radius, showLabel) {
      return pts.map(function (p) {
        return (
          '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="' + radius + '" fill="' + color + '" stroke="var(--bg-elevated)" stroke-width="2" />' +
          (showLabel
            ? '<text x="' + p.x.toFixed(1) + '" y="' + (p.y - 10).toFixed(1) + '" text-anchor="middle" fill="' + color + '" font-size="11" font-weight="800">' + p.val + '</text>'
            : '')
        );
      }).join('');
    }

    var emptyHint = hitData.length === 0
      ? '<text x="' + (padL + plotW / 2) + '" y="' + (padT + plotH / 2 + 12) + '" text-anchor="middle" fill="var(--text-muted)" font-size="14" font-weight="700">尚未登錄成績 — 請於下方輸入 Test 1 ～ Test 6 分數</text>'
      : '';

    var hitRects = hitData.map(function (d) {
      return (
        '<rect class="chart-hit-area" data-hit-test="' + d.test + '" x="' + (d.x - 36).toFixed(1) + '" y="' + padT + '" width="72" height="' + plotH + '" fill="transparent" />'
      );
    }).join('');

    container.innerHTML =
      '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="總分、聽力、閱讀趨勢折線圖，目標線 785 分">' +
        gridSvg +
        goalLineSvg +
        buildPolyline(lPts, 'var(--listening-color)') +
        buildPolyline(rPts, 'var(--reading-color)') +
        buildPolyline(totalPts, 'var(--total-color)') +
        buildNodes(lPts, 'var(--listening-color)', 4.5, false) +
        buildNodes(rPts, 'var(--reading-color)', 4.5, false) +
        buildNodes(totalPts, 'var(--total-color)', 5.5, true) +
        xLabelsSvg +
        emptyHint +
        hitRects +
      '</svg>';

    if (tooltip) {
      tooltip.hidden = true;
      var byTest = {};
      hitData.forEach(function (d) { byTest[d.test] = d; });

      container.querySelectorAll('[data-hit-test]').forEach(function (rect) {
        rect.addEventListener('mouseenter', function () {
          var d = byTest[Number(rect.getAttribute('data-hit-test'))];
          if (!d) return;
          var diffText = d.total !== null
            ? (d.total >= GOAL ? '+' + (d.total - GOAL) + ' (達標)' : (d.total - GOAL) + ' 分')
            : '--';
          tooltip.innerHTML =
            '<div class="chart-tooltip-title">Test ' + d.test + '（' + Storage.escapeHtml(d.date) + '）</div>' +
            '<div class="chart-tooltip-row"><span>總分</span><strong style="color:var(--total-color)">' + (d.total !== null ? d.total : '--') + '</strong></div>' +
            '<div class="chart-tooltip-row"><span>聽力 (L)</span><strong style="color:var(--listening-color)">' + (d.listening !== null ? d.listening : '--') + '</strong></div>' +
            '<div class="chart-tooltip-row"><span>閱讀 (R)</span><strong style="color:var(--reading-color)">' + (d.reading !== null ? d.reading : '--') + '</strong></div>' +
            '<div class="chart-tooltip-row"><span>距 785</span><strong>' + diffText + '</strong></div>';
          tooltip.hidden = false;
        });

        rect.addEventListener('mousemove', function (e) {
          var wrapRect = container.getBoundingClientRect();
          var left = e.clientX - wrapRect.left + 14;
          var top = e.clientY - wrapRect.top - 12;
          if (left + 180 > wrapRect.width) left = e.clientX - wrapRect.left - 176;
          if (top < 0) top = 6;
          tooltip.style.left = left + 'px';
          tooltip.style.top = top + 'px';
        });

        rect.addEventListener('mouseleave', function () {
          tooltip.hidden = true;
        });
      });
    }
  }

  function renderTestSelector() {
    var row = document.getElementById('test-selector-pills');
    if (!row) return;
    var tests = Storage.getState().dashboard.tests;
    var html = '';
    for (var i = 1; i <= 6; i++) {
      var tot = computeTestTotal(tests[i]);
      var cls = 'test-pill' + (i === selectedTestNum ? ' active' : '') + (tot !== null ? ' has-score' : '');
      html +=
        '<button type="button" class="' + cls + '" role="tab" aria-selected="' + (i === selectedTestNum) + '" data-select-test="' + i + '">' +
          '<span class="test-pill-title">Test ' + i + '</span>' +
          '<span class="test-pill-score">' + (tot !== null ? tot + ' 分' : '未填') + '</span>' +
        '</button>';
    }
    row.innerHTML = html;
  }

  function renderPartInputs() {
    var wrap = document.getElementById('part-error-inputs');
    if (!wrap) return;
    wrap.innerHTML = ToeicApp.PART_META.map(function (pm) {
      return (
        '<div class="field-group">' +
          '<label for="part-err-' + pm.num + '">' + pm.code + ' <span class="field-hint">/' + pm.maxQuestions + '</span></label>' +
          '<input type="number" id="part-err-' + pm.num + '" data-part-num="' + pm.num + '" min="0" max="' + pm.maxQuestions + '" step="1" placeholder="錯題">' +
        '</div>'
      );
    }).join('');
  }

  function populateFormForTest(num) {
    selectedTestNum = num;
    var t = Storage.getState().dashboard.tests[num];
    document.getElementById('score-date').value = t.date || '';
    document.getElementById('score-listening').value = t.listening !== null ? t.listening : '';
    document.getElementById('score-reading').value = t.reading !== null ? t.reading : '';

    ToeicApp.PART_META.forEach(function (pm) {
      var input = document.getElementById('part-err-' + pm.num);
      if (input) {
        var val = t.partErrors[pm.num];
        input.value = val !== null && val !== undefined ? val : '';
      }
    });

    document.getElementById('btn-save-test').textContent = '儲存 Test ' + num + ' 成績';
    document.getElementById('score-form-feedback').textContent = '';
    updateLiveTotal();
    renderTestSelector();
    renderSummaryTable();
  }

  function updateLiveTotal() {
    var lVal = document.getElementById('score-listening').value;
    var rVal = document.getElementById('score-reading').value;
    var liveEl = document.getElementById('score-live-total');
    if (!liveEl) return;

    if (lVal === '' || rVal === '') {
      liveEl.textContent = '--';
      return;
    }
    var l = Number(lVal);
    var r = Number(rVal);
    if (!Number.isFinite(l) || !Number.isFinite(r)) {
      liveEl.textContent = '--';
      return;
    }
    liveEl.textContent = Math.round(l + r);
  }

  function renderSummaryTable() {
    var tbody = document.getElementById('tests-summary-tbody');
    if (!tbody) return;
    var tests = Storage.getState().dashboard.tests;
    var rows = '';

    for (var i = 1; i <= 6; i++) {
      var t = tests[i];
      var tot = computeTestTotal(t);
      var errSum = computeTestErrorSum(t);
      var gapHtml = '--';
      if (tot !== null) {
        var diff = tot - GOAL;
        gapHtml = diff >= 0
          ? '<span class="gap-pos">+' + diff + '</span>'
          : '<span class="gap-neg">' + diff + '</span>';
      }
      var partCells = ToeicApp.PART_META.map(function (pm) {
        var v = t.partErrors[pm.num];
        return '<td>' + (v !== null && v !== undefined ? v : '-') + '</td>';
      }).join('');

      rows +=
        '<tr class="clickable-row' + (i === selectedTestNum ? ' selected-row' : '') + '" data-row-test="' + i + '">' +
          '<td><strong>Test ' + i + '</strong></td>' +
          '<td>' + (t.date ? Storage.escapeHtml(t.date) : '-') + '</td>' +
          '<td>' + (t.listening !== null ? t.listening : '-') + '</td>' +
          '<td>' + (t.reading !== null ? t.reading : '-') + '</td>' +
          '<td><strong>' + (tot !== null ? tot : '-') + '</strong></td>' +
          '<td>' + gapHtml + '</td>' +
          partCells +
          '<td>' + (errSum !== null ? errSum : '-') + '</td>' +
        '</tr>';
    }
    tbody.innerHTML = rows;
  }

  function handleSaveForm(e) {
    e.preventDefault();
    var feedback = document.getElementById('score-form-feedback');
    feedback.textContent = '';

    var dateVal = (document.getElementById('score-date').value || '').trim();
    var lRaw = document.getElementById('score-listening').value.trim();
    var rRaw = document.getElementById('score-reading').value.trim();

    var listening = null;
    if (lRaw !== '') {
      listening = Math.round(Number(lRaw));
      if (!Number.isFinite(listening) || listening < 0 || listening > 495) {
        feedback.textContent = '聽力分數必須介於 0 ～ 495 之間。';
        return;
      }
    }

    var reading = null;
    if (rRaw !== '') {
      reading = Math.round(Number(rRaw));
      if (!Number.isFinite(reading) || reading < 0 || reading > 495) {
        feedback.textContent = '閱讀分數必須介於 0 ～ 495 之間。';
        return;
      }
    }

    var partErrors = {};
    for (var i = 0; i < ToeicApp.PART_META.length; i++) {
      var pm = ToeicApp.PART_META[i];
      var raw = document.getElementById('part-err-' + pm.num).value.trim();
      if (raw === '') {
        partErrors[pm.num] = null;
      } else {
        var n = Math.round(Number(raw));
        if (!Number.isFinite(n) || n < 0 || n > pm.maxQuestions) {
          feedback.textContent = pm.code + ' 錯題數必須介於 0 ～ ' + pm.maxQuestions + ' 之間。';
          return;
        }
        partErrors[pm.num] = n;
      }
    }

    Storage.updateState(function (state) {
      state.dashboard.tests[selectedTestNum] = {
        test: selectedTestNum,
        date: dateVal,
        listening: listening,
        reading: reading,
        partErrors: partErrors
      };
    });

    Storage.showToast('已儲存 Test ' + selectedTestNum + ' 成績與錯題資料', 'success');
    refresh();
  }

  function handleClearTest() {
    if (!window.confirm('確定要清除 Test ' + selectedTestNum + ' 的所有分數與錯題紀錄嗎？')) return;
    Storage.updateState(function (state) {
      state.dashboard.tests[selectedTestNum] = {
        test: selectedTestNum,
        date: '',
        listening: null,
        reading: null,
        partErrors: { 1: null, 2: null, 3: null, 4: null, 5: null, 6: null, 7: null }
      };
    });
    Storage.showToast('已清除 Test ' + selectedTestNum + ' 資料', 'info');
    populateFormForTest(selectedTestNum);
    refresh();
  }

  function showScoreImportFeedback(ok, message) {
    var box = document.getElementById('score-import-result');
    if (!box) return;
    box.hidden = false;
    box.className = 'import-result-box ' + (ok ? 'is-success' : 'is-error');
    box.textContent = (ok ? '✅ ' : '❌ ') + message;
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
      Storage.showToast('已複製 Gemini 成績 Prompt 至剪貼簿', 'success');
    } catch (e) {
      Storage.showToast('複製失敗，請手動複製', 'warning');
    }
    document.body.removeChild(ta);
  }

  function bindEvents() {
    var fillScoreBtn = document.getElementById('btn-fill-score-sample');
    if (fillScoreBtn) {
      fillScoreBtn.addEventListener('click', function () {
        document.getElementById('dashboard-json-input').value = JSON.stringify(SAMPLE_SCORE_JSON, null, 2);
        Storage.showToast('已填入 Test 1 成績範例 JSON（含 1 張選填錯題卡）', 'info');
      });
    }

    var copyScorePromptBtn = document.getElementById('btn-copy-score-prompt');
    if (copyScorePromptBtn) {
      copyScorePromptBtn.addEventListener('click', function () {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(GEMINI_SCORE_PROMPT).then(function () {
            Storage.showToast('已複製 Gemini 成績 Prompt 至剪貼簿', 'success');
          }).catch(function () {
            fallbackCopyText(GEMINI_SCORE_PROMPT);
          });
        } else {
          fallbackCopyText(GEMINI_SCORE_PROMPT);
        }
      });
    }

    var clearScoreJsonBtn = document.getElementById('btn-clear-score-json');
    if (clearScoreJsonBtn) {
      clearScoreJsonBtn.addEventListener('click', function () {
        document.getElementById('dashboard-json-input').value = '';
        var box = document.getElementById('score-import-result');
        if (box) box.hidden = true;
      });
    }

    var importScoreBtn = document.getElementById('btn-import-score-json');
    if (importScoreBtn) {
      importScoreBtn.addEventListener('click', function () {
        var raw = document.getElementById('dashboard-json-input').value;
        var res = importScoresFromJson(raw);
        if (!res.ok) {
          showScoreImportFeedback(false, res.error);
          Storage.showToast('成績匯入失敗：' + res.error, 'error');
          return;
        }
        showScoreImportFeedback(true, res.message);
        Storage.showToast(res.message, 'success');
        populateFormForTest(res.lastTestNum);
        refresh();
      });
    }

    document.getElementById('test-selector-pills').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-select-test]');
      if (!btn) return;
      populateFormForTest(Number(btn.getAttribute('data-select-test')));
    });

    document.getElementById('tests-summary-tbody').addEventListener('click', function (e) {
      var row = e.target.closest('[data-row-test]');
      if (!row) return;
      populateFormForTest(Number(row.getAttribute('data-row-test')));
    });

    document.getElementById('score-listening').addEventListener('input', updateLiveTotal);
    document.getElementById('score-reading').addEventListener('input', updateLiveTotal);
    document.getElementById('test-score-form').addEventListener('submit', handleSaveForm);
    document.getElementById('btn-clear-test').addEventListener('click', handleClearTest);
  }

  function refresh() {
    var stats = computeWeaknessStats();
    renderOverview();
    renderWeakestParts(stats);
    renderPartBreakdown(stats);
    renderTrendChart();
    renderTestSelector();
    renderSummaryTable();
  }

  function init() {
    if (!document.getElementById('view-dashboard')) return;
    renderPartInputs();
    bindEvents();
    populateFormForTest(selectedTestNum);
    refresh();
  }

  ToeicApp.Dashboard = {
    init: init,
    refresh: refresh,
    renderOverview: renderOverview,
    computeWeaknessStats: computeWeaknessStats,
    populateFormForTest: populateFormForTest,
    importScoresFromJson: importScoresFromJson
  };
})(typeof window !== 'undefined' ? window : globalThis);
