(function (global) {
  'use strict';

  var ToeicApp = (global.ToeicApp = global.ToeicApp || {});
  var Storage = ToeicApp.Storage;

  var AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|aac|flac|webm)$/i;
  var SPEEDS = [0.8, 1, 1.15, 1.25];

  var tracks = []; // { key, name, relPath, file, url }
  var filteredTracks = [];
  var currentTrackKey = null;
  var currentFilter = 'all'; // 'all' | 'retry' | 'mastered' | 'unheard'
  var searchQuery = '';
  var loopA = null;
  var loopB = null;
  var abInterval = null;
  var isSeeking = false;
  var els = {};

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    var total = Math.floor(sec);
    var m = Math.floor(total / 60);
    var s = total % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function getStatusKey(track) {
    if (!track) return '';
    return String(track.name || track.key || '').trim();
  }

  function getTrackStatus(track) {
    var statuses = Storage.getState().listening.statuses || {};
    if (!track) return 'unheard';
    var nameKey = getStatusKey(track);
    if (nameKey && statuses[nameKey]) return statuses[nameKey];
    if (track.relPath && statuses[track.relPath]) return statuses[track.relPath];
    if (track.key && statuses[track.key]) return statuses[track.key];
    return 'unheard';
  }

  function getStatusCountsFromStorage() {
    var statuses = Storage.getState().listening.statuses || {};
    var retry = 0;
    var mastered = 0;
    Object.keys(statuses).forEach(function (k) {
      if (statuses[k] === 'retry') retry++;
      else if (statuses[k] === 'mastered') mastered++;
    });
    return { retry: retry, mastered: mastered };
  }

  function getLoadedCounts() {
    var counts = { all: tracks.length, retry: 0, mastered: 0, unheard: 0 };
    tracks.forEach(function (t) {
      var st = getTrackStatus(t);
      if (st === 'retry') counts.retry++;
      else if (st === 'mastered') counts.mastered++;
      else counts.unheard++;
    });
    return counts;
  }

  function getCurrentTrack() {
    if (!currentTrackKey) return null;
    for (var i = 0; i < tracks.length; i++) {
      if (tracks[i].key === currentTrackKey) return tracks[i];
    }
    return null;
  }

  function getCurrentFilteredIndex() {
    if (!currentTrackKey) return -1;
    for (var i = 0; i < filteredTracks.length; i++) {
      if (filteredTracks[i].key === currentTrackKey) return i;
    }
    return -1;
  }

  function getCurrentAllIndex() {
    if (!currentTrackKey) return -1;
    for (var i = 0; i < tracks.length; i++) {
      if (tracks[i].key === currentTrackKey) return i;
    }
    return -1;
  }

  function applyPlaybackRate() {
    if (!els.audio) return;
    var rate = Number(Storage.getState().settings.playbackRate) || 1;
    els.audio.playbackRate = rate;
  }

  function startAbMonitor() {
    stopAbMonitor();
    if (loopA === null || loopB === null) return;
    abInterval = setInterval(function () {
      if (!els.audio || els.audio.paused) return;
      if (loopA !== null && loopB !== null && els.audio.currentTime >= loopB) {
        els.audio.currentTime = loopA;
      }
    }, 50);
  }

  function stopAbMonitor() {
    if (abInterval !== null) {
      clearInterval(abInterval);
      abInterval = null;
    }
  }

  function clearAbLoop(silent) {
    loopA = null;
    loopB = null;
    stopAbMonitor();
    updateAbUI();
    if (!silent) Storage.showToast('已清除 A-B 區間循環', 'info');
  }

  function cycleAbLoop() {
    var track = getCurrentTrack();
    if (!track || !els.audio) return;
    var now = els.audio.currentTime || 0;
    var dur = Number.isFinite(els.audio.duration) ? els.audio.duration : 0;

    if (loopA === null) {
      loopA = now;
      loopB = null;
      Storage.showToast('已設定 A 點：' + formatTime(loopA), 'info');
    } else if (loopB === null) {
      var targetB = now;
      if (dur > 0 && Math.abs(targetB - loopA) < 0.25) {
        Storage.showToast('B 點須與 A 點相隔至少 0.25 秒', 'warning');
        return;
      }
      if (targetB < loopA) {
        loopB = loopA;
        loopA = targetB;
      } else {
        loopB = targetB;
      }
      els.audio.currentTime = loopA;
      startAbMonitor();
      Storage.showToast('A-B 循環已啟用：' + formatTime(loopA) + ' ～ ' + formatTime(loopB), 'success');
    } else {
      clearAbLoop(false);
      return;
    }
    updateAbUI();
  }

  function updateAbUI() {
    if (!els.btnAbLoop) return;
    var track = getCurrentTrack();
    els.btnAbLoop.disabled = !track;
    els.btnAbLoop.classList.remove('ab-btn-active-a', 'ab-btn-active-loop');

    if (loopA !== null && loopB !== null) {
      els.btnAbLoop.classList.add('ab-btn-active-loop');
      els.btnAbLoop.innerHTML = '循環中 ' + formatTime(loopA) + '-' + formatTime(loopB) + ' <kbd>A</kbd>';
      els.abStatusText.textContent = 'A-B 區間：' + formatTime(loopA) + ' ～ ' + formatTime(loopB);
      els.btnAbClear.hidden = false;
      els.btnAbClear.disabled = false;
    } else if (loopA !== null) {
      els.btnAbLoop.classList.add('ab-btn-active-a');
      els.btnAbLoop.innerHTML = '已設 A (' + formatTime(loopA) + ')，點設 B <kbd>A</kbd>';
      els.abStatusText.textContent = 'A 點：' + formatTime(loopA) + '（等待設定 B 點）';
      els.btnAbClear.hidden = false;
      els.btnAbClear.disabled = false;
    } else {
      els.btnAbLoop.innerHTML = 'A-B 區間循環 <kbd>A</kbd>';
      els.abStatusText.textContent = 'A-B 區間：未設定';
      els.btnAbClear.hidden = true;
      els.btnAbClear.disabled = true;
    }
    updateAbMarkers();
  }

  function updateAbMarkers() {
    if (!els.audio || !els.markerA) return;
    var dur = els.audio.duration;
    if (!Number.isFinite(dur) || dur <= 0 || loopA === null) {
      els.markerA.hidden = true;
      els.markerB.hidden = true;
      els.abHighlight.hidden = true;
      return;
    }
    var aPct = Math.max(0, Math.min(100, (loopA / dur) * 100));
    els.markerA.hidden = false;
    els.markerA.style.left = aPct + '%';

    if (loopB !== null) {
      var bPct = Math.max(0, Math.min(100, (loopB / dur) * 100));
      els.markerB.hidden = false;
      els.markerB.style.left = bPct + '%';
      els.abHighlight.hidden = false;
      els.abHighlight.style.left = aPct + '%';
      els.abHighlight.style.width = Math.max(0.5, bPct - aPct) + '%';
    } else {
      els.markerB.hidden = true;
      els.abHighlight.hidden = true;
    }
  }

  function revokeOldTracks() {
    tracks.forEach(function (t) {
      if (t.url) {
        try {
          URL.revokeObjectURL(t.url);
        } catch (e) {
          // ignore
        }
      }
    });
  }

  function loadAudioFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []).filter(function (f) {
      if (!f) return false;
      if (f.type && f.type.indexOf('audio/') === 0) return true;
      return AUDIO_EXT_RE.test(f.name || '');
    });

    if (files.length === 0) {
      Storage.showToast('所選範圍內找不到音檔（支援 MP3 / WAV / M4A / OGG）', 'warning');
      return;
    }

    files.sort(function (a, b) {
      var pa = a.webkitRelativePath || a.name;
      var pb = b.webkitRelativePath || b.name;
      return pa.localeCompare(pb, undefined, { numeric: true, sensitivity: 'base' });
    });

    revokeOldTracks();
    stopAbMonitor();
    loopA = null;
    loopB = null;

    var usedKeys = {};
    tracks = files.map(function (file) {
      var rel = file.webkitRelativePath || '';
      var baseKey = rel || file.name;
      var key = baseKey;
      var dup = 1;
      while (usedKeys[key]) {
        dup++;
        key = baseKey + '#' + dup;
      }
      usedKeys[key] = true;
      return {
        key: key,
        name: file.name,
        relPath: rel,
        file: file,
        url: URL.createObjectURL(file)
      };
    });

    applyFilterAndRender(false);

    if (filteredTracks.length > 0) {
      selectTrack(filteredTracks[0].key, false);
    } else if (tracks.length > 0) {
      currentFilter = 'all';
      applyFilterAndRender(false);
      selectTrack(tracks[0].key, false);
    }

    Storage.showToast('已載入 ' + tracks.length + ' 個本機音檔', 'success');
    syncNavAndDashboard();
  }

  function applyFilterAndRender(autoSelectIfMissing) {
    var q = searchQuery.trim().toLowerCase();
    filteredTracks = tracks.filter(function (t) {
      var st = getTrackStatus(t);
      if (currentFilter !== 'all' && st !== currentFilter) return false;
      if (q) {
        var hay = (t.relPath + ' ' + t.name).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    if (autoSelectIfMissing && filteredTracks.length > 0 && getCurrentFilteredIndex() === -1) {
      selectTrack(filteredTracks[0].key, false);
    }

    renderFilterCounts();
    renderPlaylist();
    updateNowPlayingUI();
  }

  function renderFilterCounts() {
    var counts = getLoadedCounts();
    if (els.filterAll) els.filterAll.textContent = counts.all;
    if (els.filterRetry) els.filterRetry.textContent = counts.retry;
    if (els.filterMastered) els.filterMastered.textContent = counts.mastered;
    if (els.filterUnheard) els.filterUnheard.textContent = counts.unheard;
    if (els.playlistCount) els.playlistCount.textContent = '(' + filteredTracks.length + ' / ' + tracks.length + ')';

    if (els.filterButtons) {
      els.filterButtons.forEach(function (btn) {
        btn.classList.toggle('active', btn.getAttribute('data-filter') === currentFilter);
      });
    }

    if (els.playlistStoredNote) {
      var stored = getStatusCountsFromStorage();
      els.playlistStoredNote.textContent = '已記錄：紅燈 ' + stored.retry + '／綠燈 ' + stored.mastered;
    }
  }

  function statusDotEmoji(status) {
    if (status === 'retry') return '🔴';
    if (status === 'mastered') return '🟢';
    return '⚪';
  }

  function statusLabelText(status) {
    if (status === 'retry') return '🔴 待重聽';
    if (status === 'mastered') return '🟢 已聽懂';
    return '⚪ 未聽';
  }

  function renderPlaylist() {
    if (!els.playlistList) return;
    if (tracks.length === 0) {
      els.playlistList.innerHTML =
        '<li class="playlist-empty">尚未載入任何 MP3 音檔。<br>點擊「選取 MP3 音檔（支援手機多選）」或拖曳檔案進來。</li>';
      return;
    }
    if (filteredTracks.length === 0) {
      var emptyMsg = currentFilter === 'retry'
        ? '目前沒有「待重聽（紅燈）」的音檔。<br>聽題時按 <kbd>R</kbd> 即可加入紅燈重聽清單。'
        : '符合篩選條件的音檔為 0 筆。';
      els.playlistList.innerHTML = '<li class="playlist-empty">' + emptyMsg + '</li>';
      return;
    }

    var html = filteredTracks.map(function (t, idx) {
      var st = getTrackStatus(t);
      var isActive = t.key === currentTrackKey;
      var folderHint = '';
      if (t.relPath && t.relPath !== t.name) {
        folderHint = t.relPath.slice(0, Math.max(0, t.relPath.length - t.name.length - 1));
      }
      return (
        '<li class="playlist-item' + (isActive ? ' active' : '') + '" data-track-key="' + Storage.escapeHtml(t.key) + '">' +
        '<button type="button" class="playlist-dot-btn" data-cycle-key="' + Storage.escapeHtml(t.key) + '" title="點擊切換狀態（未聽 → 待重聽 → 已聽懂）">' +
        statusDotEmoji(st) +
        '</button>' +
        '<div class="playlist-item-info">' +
        '<div class="playlist-item-name" title="' + Storage.escapeHtml(t.name) + '">' + Storage.escapeHtml(t.name) + '</div>' +
        (folderHint ? '<div class="playlist-item-sub">' + Storage.escapeHtml(folderHint) + '</div>' : '') +
        '</div>' +
        '<span class="playlist-item-num">#' + (idx + 1) + '</span>' +
        '</li>'
      );
    }).join('');

    els.playlistList.innerHTML = html;

    var activeEl = els.playlistList.querySelector('.playlist-item.active');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }

  function selectTrack(key, autoPlay) {
    var target = null;
    for (var i = 0; i < tracks.length; i++) {
      if (tracks[i].key === key) {
        target = tracks[i];
        break;
      }
    }
    if (!target || !els.audio) return;

    currentTrackKey = target.key;
    clearAbLoop(true);

    els.audio.src = target.url;
    els.audio.currentTime = 0;
    applyPlaybackRate();
    els.seek.value = 0;
    els.currentTime.textContent = '00:00';
    els.duration.textContent = '00:00';

    updateNowPlayingUI();
    renderPlaylist();

    if (autoPlay) {
      var p = els.audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function () {
          // autoplay blocked
        });
      }
    }
  }

  function updateNowPlayingUI() {
    if (!els.trackTitle) return;
    var track = getCurrentTrack();
    var hasTrack = Boolean(track);

    els.btnPlayPause.disabled = !hasTrack;
    els.btnPrev.disabled = !hasTrack;
    els.btnNext.disabled = !hasTrack;
    els.btnRewind.disabled = !hasTrack;
    els.btnForward.disabled = !hasTrack;
    els.seek.disabled = !hasTrack;
    els.btnStatusUnheard.disabled = !hasTrack;
    els.btnStatusRetry.disabled = !hasTrack;
    els.btnStatusMastered.disabled = !hasTrack;
    els.btnAbLoop.disabled = !hasTrack;

    if (!track) {
      els.trackIndex.textContent = tracks.length > 0 ? '已載入 ' + tracks.length + ' 題' : '尚未載入音檔';
      els.trackTitle.textContent = '請先載入本機 MP3 資料夾或音檔';
      els.trackPath.textContent = '';
      els.statusBadge.className = 'status-badge status-unheard';
      els.statusBadge.textContent = '⚪ 未聽';
      els.btnStatusUnheard.classList.remove('active');
      els.btnStatusRetry.classList.remove('active');
      els.btnStatusMastered.classList.remove('active');
      updatePlayPauseButton();
      updateAbUI();
      return;
    }

    var filteredIdx = getCurrentFilteredIndex();
    if (filteredIdx >= 0) {
      els.trackIndex.textContent = '清單第 ' + (filteredIdx + 1) + ' / ' + filteredTracks.length + ' 題';
    } else {
      var allIdx = getCurrentAllIndex();
      els.trackIndex.textContent = '全部第 ' + (allIdx + 1) + ' / ' + tracks.length + ' 題';
    }

    els.trackTitle.textContent = track.name;
    els.trackPath.textContent = track.relPath && track.relPath !== track.name ? track.relPath : '';

    var st = getTrackStatus(track);
    els.statusBadge.className = 'status-badge status-' + st;
    els.statusBadge.textContent = statusLabelText(st);

    els.btnStatusUnheard.classList.toggle('active', st === 'unheard');
    els.btnStatusRetry.classList.toggle('active', st === 'retry');
    els.btnStatusMastered.classList.toggle('active', st === 'mastered');

    updatePlayPauseButton();
    updateAbUI();
  }

  function updatePlayPauseButton() {
    if (!els.btnPlayPause || !els.audio) return;
    if (els.audio.paused) {
      els.btnPlayPause.innerHTML = '▶ 播放 <kbd>Space</kbd>';
    } else {
      els.btnPlayPause.innerHTML = '⏸ 暫停 <kbd>Space</kbd>';
    }
  }

  function togglePlayPause() {
    var track = getCurrentTrack();
    if (!track || !els.audio) return;
    if (els.audio.paused) {
      applyPlaybackRate();
      var p = els.audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function (err) {
          Storage.showToast('無法播放音檔：' + (err.message || err), 'error');
        });
      }
    } else {
      els.audio.pause();
    }
  }

  function seekRelative(deltaSeconds) {
    var track = getCurrentTrack();
    if (!track || !els.audio) return;
    var dur = Number.isFinite(els.audio.duration) ? els.audio.duration : 0;
    var next = (els.audio.currentTime || 0) + deltaSeconds;
    if (next < 0) next = 0;
    if (dur > 0 && next > dur) next = dur;
    els.audio.currentTime = next;
  }

  function stepTrack(offset, autoPlay) {
    var pool = filteredTracks.length > 0 ? filteredTracks : tracks;
    if (pool.length === 0) return;

    var idx = -1;
    for (var i = 0; i < pool.length; i++) {
      if (pool[i].key === currentTrackKey) {
        idx = i;
        break;
      }
    }

    var nextIdx;
    if (idx === -1) {
      nextIdx = 0;
    } else {
      nextIdx = (idx + offset + pool.length) % pool.length;
    }
    var shouldPlay = typeof autoPlay === 'boolean' ? autoPlay : !els.audio.paused;
    selectTrack(pool[nextIdx].key, shouldPlay);
  }

  function findTrackByKey(trackKey) {
    for (var i = 0; i < tracks.length; i++) {
      if (tracks[i].key === trackKey) return tracks[i];
    }
    return null;
  }

  function setTrackStatus(trackKey, newStatus) {
    var targetKey = trackKey || currentTrackKey;
    if (!targetKey) return;
    var track = findTrackByKey(targetKey);
    var statusKey = track ? getStatusKey(track) : String(targetKey);

    Storage.updateState(function (s) {
      if (newStatus === 'unheard') {
        delete s.listening.statuses[statusKey];
      } else {
        s.listening.statuses[statusKey] = newStatus;
      }
      // Clean up legacy relative-path key to avoid duplicate counts
      if (track && track.relPath && track.relPath !== statusKey) {
        delete s.listening.statuses[track.relPath];
      }
    });

    if (targetKey === currentTrackKey) {
      var label = newStatus === 'retry' ? '待重聽（紅燈）' : newStatus === 'mastered' ? '已聽懂（綠燈）' : '未聽';
      Storage.showToast('已標記為：' + label, newStatus === 'retry' ? 'warning' : newStatus === 'mastered' ? 'success' : 'info');
    }

    applyFilterAndRender(false);
    syncNavAndDashboard();
  }

  function cycleTrackStatus(trackKey) {
    var track = null;
    for (var i = 0; i < tracks.length; i++) {
      if (tracks[i].key === trackKey) {
        track = tracks[i];
        break;
      }
    }
    if (!track) return;
    var current = getTrackStatus(track);
    var next = current === 'unheard' ? 'retry' : current === 'retry' ? 'mastered' : 'unheard';
    setTrackStatus(track.key, next);
  }

  function setPlaybackRate(rate) {
    if (SPEEDS.indexOf(rate) === -1) return;
    Storage.updateState(function (s) {
      s.settings.playbackRate = rate;
    });
    applyPlaybackRate();
    if (els.speedButtons) {
      els.speedButtons.forEach(function (btn) {
        btn.classList.toggle('active', Number(btn.getAttribute('data-speed')) === rate);
      });
    }
  }

  function setSingleLoop(enabled) {
    Storage.updateState(function (s) {
      s.settings.singleLoop = Boolean(enabled);
    });
    if (els.toggleSingleLoop) {
      els.toggleSingleLoop.checked = Boolean(enabled);
    }
  }

  function setFilter(filterName) {
    currentFilter = filterName;
    applyFilterAndRender(true);
  }

  function activateRetryFilter() {
    currentFilter = 'retry';
    searchQuery = '';
    if (els.searchInput) els.searchInput.value = '';
    applyFilterAndRender(true);
    if (tracks.length === 0) {
      Storage.showToast('請先選取本機 MP3 音檔，系統會自動套用「待重聽」篩選', 'info');
    } else if (filteredTracks.length === 0) {
      Storage.showToast('目前清單內尚無「待重聽（紅燈）」題目', 'info');
    }
  }

  function syncNavAndDashboard() {
    var stored = getStatusCountsFromStorage();
    ['nav-retry-badge', 'bottom-retry-badge'].forEach(function (id) {
      var badge = document.getElementById(id);
      if (badge) {
        badge.textContent = stored.retry;
        badge.hidden = stored.retry === 0;
      }
    });
    if (ToeicApp.Dashboard && typeof ToeicApp.Dashboard.renderOverview === 'function') {
      ToeicApp.Dashboard.renderOverview();
    }
  }

  function handleKeydown(e) {
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlayPause();
      return true;
    }
    if (e.code === 'ArrowLeft') {
      e.preventDefault();
      seekRelative(-3);
      return true;
    }
    if (e.code === 'ArrowRight') {
      e.preventDefault();
      seekRelative(3);
      return true;
    }
    var k = e.key ? e.key.toLowerCase() : '';
    if (k === 'n') {
      e.preventDefault();
      stepTrack(1);
      return true;
    }
    if (k === 'p') {
      e.preventDefault();
      stepTrack(-1);
      return true;
    }
    if (k === 'l') {
      e.preventDefault();
      var nextLoop = !Storage.getState().settings.singleLoop;
      setSingleLoop(nextLoop);
      Storage.showToast(nextLoop ? '單題自動循環：開啟' : '單題自動循環：關閉', 'info');
      return true;
    }
    if (k === 'a') {
      e.preventDefault();
      cycleAbLoop();
      return true;
    }
    if (k === 'r') {
      e.preventDefault();
      if (currentTrackKey) setTrackStatus(currentTrackKey, 'retry');
      return true;
    }
    if (k === 'g') {
      e.preventDefault();
      if (currentTrackKey) setTrackStatus(currentTrackKey, 'mastered');
      return true;
    }
    return false;
  }

  function readDroppedEntries(dataTransfer, callback) {
    var items = dataTransfer.items;
    if (!items || !items.length || !items[0].webkitGetAsEntry) {
      callback(Array.prototype.slice.call(dataTransfer.files || []));
      return;
    }
    var collected = [];
    var pending = 0;
    function doneCheck() {
      if (pending === 0) callback(collected);
    }
    function traverse(entry, prefix) {
      if (!entry) return;
      if (entry.isFile) {
        pending++;
        entry.file(function (file) {
          if (prefix) {
            try {
              Object.defineProperty(file, 'webkitRelativePath', {
                value: prefix + file.name,
                configurable: true
              });
            } catch (e) {
              // ignore if non-configurable
            }
          }
          collected.push(file);
          pending--;
          doneCheck();
        }, function () {
          pending--;
          doneCheck();
        });
      } else if (entry.isDirectory) {
        pending++;
        var reader = entry.createReader();
        var readAll = function () {
          reader.readEntries(function (entries) {
            if (!entries.length) {
              pending--;
              doneCheck();
              return;
            }
            entries.forEach(function (ent) {
              traverse(ent, prefix + entry.name + '/');
            });
            readAll();
          }, function () {
            pending--;
            doneCheck();
          });
        };
        readAll();
      }
    }
    for (var i = 0; i < items.length; i++) {
      var ent = items[i].webkitGetAsEntry();
      if (ent) traverse(ent, '');
    }
    doneCheck();
  }

  function bindEvents() {
    els.btnLoadFolder.addEventListener('click', function () {
      els.folderInput.value = '';
      els.folderInput.click();
    });
    els.btnLoadFiles.addEventListener('click', function () {
      els.filesInput.value = '';
      els.filesInput.click();
    });
    els.folderInput.addEventListener('change', function (e) {
      loadAudioFiles(e.target.files);
    });
    els.filesInput.addEventListener('change', function (e) {
      loadAudioFiles(e.target.files);
    });

    // Drag and Drop
    ['dragenter', 'dragover'].forEach(function (evtName) {
      els.dropzone.addEventListener(evtName, function (e) {
        e.preventDefault();
        e.stopPropagation();
        els.dropzone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach(function (evtName) {
      els.dropzone.addEventListener(evtName, function (e) {
        e.preventDefault();
        e.stopPropagation();
        els.dropzone.classList.remove('dragover');
      });
    });
    els.dropzone.addEventListener('drop', function (e) {
      readDroppedEntries(e.dataTransfer, function (files) {
        loadAudioFiles(files);
      });
    });

    // Transport
    els.btnPlayPause.addEventListener('click', togglePlayPause);
    els.btnPrev.addEventListener('click', function () { stepTrack(-1); });
    els.btnNext.addEventListener('click', function () { stepTrack(1); });
    els.btnRewind.addEventListener('click', function () { seekRelative(-3); });
    els.btnForward.addEventListener('click', function () { seekRelative(3); });

    // Status toggles
    [els.btnStatusUnheard, els.btnStatusRetry, els.btnStatusMastered].forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!currentTrackKey) return;
        setTrackStatus(currentTrackKey, btn.getAttribute('data-set-status'));
      });
    });

    // Seek
    els.seek.addEventListener('input', function () {
      isSeeking = true;
      var val = Number(els.seek.value);
      els.currentTime.textContent = formatTime(val);
    });
    els.seek.addEventListener('change', function () {
      var val = Number(els.seek.value);
      if (els.audio && Number.isFinite(val)) {
        els.audio.currentTime = val;
      }
      isSeeking = false;
    });

    // Audio element events
    els.audio.addEventListener('loadedmetadata', function () {
      applyPlaybackRate();
      var dur = Number.isFinite(els.audio.duration) ? els.audio.duration : 0;
      els.seek.max = dur > 0 ? dur : 100;
      els.duration.textContent = formatTime(dur);
      updateAbMarkers();
    });

    els.audio.addEventListener('timeupdate', function () {
      if (!els.audio) return;
      var now = els.audio.currentTime || 0;
      if (loopA !== null && loopB !== null && now >= loopB) {
        els.audio.currentTime = loopA;
        now = loopA;
      }
      if (!isSeeking) {
        els.seek.value = now;
        els.currentTime.textContent = formatTime(now);
      }
    });

    els.audio.addEventListener('play', function () {
      applyPlaybackRate();
      updatePlayPauseButton();
      if (loopA !== null && loopB !== null) startAbMonitor();
    });

    els.audio.addEventListener('pause', function () {
      updatePlayPauseButton();
      stopAbMonitor();
    });

    els.audio.addEventListener('ended', function () {
      if (Storage.getState().settings.singleLoop) {
        els.audio.currentTime = loopA !== null ? loopA : 0;
        var p = els.audio.play();
        if (p && typeof p.catch === 'function') p.catch(function () {});
        return;
      }
      var pool = filteredTracks.length > 0 ? filteredTracks : tracks;
      if (pool.length > 1) {
        stepTrack(1, true);
      } else {
        updatePlayPauseButton();
      }
    });

    // Speed buttons
    els.speedButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setPlaybackRate(Number(btn.getAttribute('data-speed')));
      });
    });

    // Single loop toggle
    els.toggleSingleLoop.addEventListener('change', function () {
      setSingleLoop(els.toggleSingleLoop.checked);
    });

    // A-B loop buttons
    els.btnAbLoop.addEventListener('click', cycleAbLoop);
    els.btnAbClear.addEventListener('click', function () { clearAbLoop(false); });

    // Filter pills
    els.filterButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setFilter(btn.getAttribute('data-filter'));
      });
    });

    // Search
    els.searchInput.addEventListener('input', function () {
      searchQuery = els.searchInput.value || '';
      applyFilterAndRender(false);
    });

    // Playlist delegation
    els.playlistList.addEventListener('click', function (e) {
      var dotBtn = e.target.closest('[data-cycle-key]');
      if (dotBtn) {
        e.stopPropagation();
        cycleTrackStatus(dotBtn.getAttribute('data-cycle-key'));
        return;
      }
      var item = e.target.closest('[data-track-key]');
      if (item) {
        selectTrack(item.getAttribute('data-track-key'), true);
      }
    });
  }

  function init() {
    els = {
      audio: document.getElementById('audio-element'),
      dropzone: document.getElementById('audio-dropzone'),
      btnLoadFolder: document.getElementById('btn-load-folder'),
      btnLoadFiles: document.getElementById('btn-load-files'),
      folderInput: document.getElementById('folder-input'),
      filesInput: document.getElementById('files-input'),
      trackIndex: document.getElementById('player-track-index'),
      trackTitle: document.getElementById('player-track-title'),
      trackPath: document.getElementById('player-track-path'),
      statusBadge: document.getElementById('player-current-status-badge'),
      btnStatusUnheard: document.getElementById('btn-status-unheard'),
      btnStatusRetry: document.getElementById('btn-status-retry'),
      btnStatusMastered: document.getElementById('btn-status-mastered'),
      seek: document.getElementById('player-seek'),
      currentTime: document.getElementById('player-current-time'),
      duration: document.getElementById('player-duration'),
      abStatusText: document.getElementById('player-ab-status'),
      abHighlight: document.getElementById('progress-ab-highlight'),
      markerA: document.getElementById('progress-marker-a'),
      markerB: document.getElementById('progress-marker-b'),
      btnPrev: document.getElementById('btn-prev-track'),
      btnRewind: document.getElementById('btn-rewind-3'),
      btnPlayPause: document.getElementById('btn-play-pause'),
      btnForward: document.getElementById('btn-forward-3'),
      btnNext: document.getElementById('btn-next-track'),
      speedButtons: Array.prototype.slice.call(document.querySelectorAll('#speed-buttons .seg-btn')),
      toggleSingleLoop: document.getElementById('toggle-single-loop'),
      btnAbLoop: document.getElementById('btn-ab-loop'),
      btnAbClear: document.getElementById('btn-ab-clear'),
      filterButtons: Array.prototype.slice.call(document.querySelectorAll('.filter-pills .filter-pill')),
      filterAll: document.getElementById('filter-count-all'),
      filterRetry: document.getElementById('filter-count-retry'),
      filterMastered: document.getElementById('filter-count-mastered'),
      filterUnheard: document.getElementById('filter-count-unheard'),
      searchInput: document.getElementById('playlist-search'),
      playlistCount: document.getElementById('playlist-count'),
      playlistStoredNote: document.getElementById('playlist-stored-note'),
      playlistList: document.getElementById('playlist-list')
    };

    if (!els.audio) return;

    var settings = Storage.getState().settings;
    setPlaybackRate(Number(settings.playbackRate) || 1);
    setSingleLoop(Boolean(settings.singleLoop));
    bindEvents();
    applyFilterAndRender(false);
    syncNavAndDashboard();
  }

  function refresh() {
    applyFilterAndRender(false);
    syncNavAndDashboard();
  }

  ToeicApp.Player = {
    init: init,
    refresh: refresh,
    handleKeydown: handleKeydown,
    activateRetryFilter: activateRetryFilter,
    getStatusCountsFromStorage: getStatusCountsFromStorage,
    getStatusKey: getStatusKey,
    getTrackStatus: getTrackStatus,
    setTrackStatus: setTrackStatus,
    formatTime: formatTime
  };
})(typeof window !== 'undefined' ? window : globalThis);
