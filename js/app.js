(function (global) {
  'use strict';

  var ToeicApp = (global.ToeicApp = global.ToeicApp || {});
  var Storage = ToeicApp.Storage;

  var activeTab = 'dashboard';

  function applyTheme(theme) {
    var resolved = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', resolved);
    var icon = document.getElementById('theme-icon');
    if (icon) icon.textContent = resolved === 'dark' ? '☀️' : '🌙';
    var metaTheme = document.getElementById('meta-theme-color');
    if (metaTheme) metaTheme.setAttribute('content', resolved === 'dark' ? '#0b1120' : '#f1f5f9');
  }

  function toggleTheme() {
    var next = Storage.getState().settings.theme === 'light' ? 'dark' : 'light';
    Storage.updateState(function (s) {
      s.settings.theme = next;
    });
    applyTheme(next);
  }

  function switchTab(tabName) {
    if (['dashboard', 'player', 'srs'].indexOf(tabName) === -1) return;
    activeTab = tabName;

    document.querySelectorAll('.nav-tab[data-tab], .bottom-nav-btn[data-tab]').forEach(function (btn) {
      var isActive = btn.getAttribute('data-tab') === tabName;
      btn.classList.toggle('active', isActive);
      if (isActive) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    ['dashboard', 'player', 'srs'].forEach(function (name) {
      var section = document.getElementById('view-' + name);
      if (section) section.classList.toggle('active', name === tabName);
    });

    if (tabName === 'dashboard' && ToeicApp.Dashboard) {
      ToeicApp.Dashboard.refresh();
    } else if (tabName === 'srs' && ToeicApp.SRS) {
      ToeicApp.SRS.refresh();
    } else if (tabName === 'player' && ToeicApp.Player) {
      ToeicApp.Player.refresh();
    }
  }

  function openShortcutModal() {
    var modal = document.getElementById('shortcut-modal');
    if (modal) modal.hidden = false;
  }

  function closeShortcutModal() {
    var modal = document.getElementById('shortcut-modal');
    if (modal) modal.hidden = true;
  }

  function isTypingTarget(target) {
    if (!target) return false;
    var tag = (target.tagName || '').toLowerCase();
    if (tag === 'textarea' || tag === 'select') return true;
    if (tag === 'input') {
      var type = (target.type || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio' || type === 'button' || type === 'submit' || type === 'range') {
        return false;
      }
      return true;
    }
    return Boolean(target.isContentEditable);
  }

  function handleGlobalKeydown(e) {
    var modal = document.getElementById('shortcut-modal');
    if (e.key === 'Escape' && modal && !modal.hidden) {
      closeShortcutModal();
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (isTypingTarget(e.target)) return;

    if (e.key === '?' && modal && modal.hidden) {
      e.preventDefault();
      openShortcutModal();
      return;
    }

    if (modal && !modal.hidden) return;

    if (activeTab === 'player' && ToeicApp.Player) {
      ToeicApp.Player.handleKeydown(e);
    } else if (activeTab === 'srs' && ToeicApp.SRS) {
      ToeicApp.SRS.handleKeydown(e);
    }
  }

  function bindBackupRestore() {
    var exportBtn = document.getElementById('btn-export-backup');
    var importBtn = document.getElementById('btn-import-backup');
    var importInput = document.getElementById('import-backup-input');

    exportBtn.addEventListener('click', function () {
      Storage.exportBackup();
    });

    importBtn.addEventListener('click', function () {
      importInput.value = '';
      importInput.click();
    });

    importInput.addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var res = Storage.parseBackupJson(String(reader.result || ''));
        if (!res.ok) {
          Storage.showToast('還原失敗：' + res.error, 'error');
          return;
        }
        var msg =
          '確定要用此備份覆蓋目前本機資料嗎？\n\n' +
          '備份內含：\n' +
          '• SRS 卡片：' + res.summary.cardCount + ' 張\n' +
          '• 已登錄測驗：' + res.summary.recordedTests + ' 回\n' +
          '• 聽力待重聽（紅燈）紀錄：' + res.summary.retryCount + ' 筆';
        if (!window.confirm(msg)) return;

        Storage.saveState(res.data);
        applyTheme(res.data.settings.theme);
        if (ToeicApp.Player) ToeicApp.Player.refresh();
        if (ToeicApp.SRS) ToeicApp.SRS.refresh();
        if (ToeicApp.Dashboard) {
          ToeicApp.Dashboard.populateFormForTest(1);
          ToeicApp.Dashboard.refresh();
        }
        Storage.showToast('已成功還原備份資料！', 'success');
      };
      reader.onerror = function () {
        Storage.showToast('讀取備份檔案失敗', 'error');
      };
      reader.readAsText(file, 'utf-8');
    });
  }

  function init() {
    applyTheme(Storage.getState().settings.theme);

    document.querySelectorAll('.nav-tab[data-tab], .bottom-nav-btn[data-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchTab(btn.getAttribute('data-tab'));
        if (window.matchMedia && window.matchMedia('(max-width: 768px)').matches) {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
      });
    });

    document.getElementById('btn-theme-toggle').addEventListener('click', toggleTheme);
    document.getElementById('btn-shortcut-help').addEventListener('click', openShortcutModal);
    document.getElementById('btn-close-shortcut-modal').addEventListener('click', closeShortcutModal);
    document.getElementById('shortcut-modal').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeShortcutModal();
    });

    // Home Overview quick CTAs
    var homeStartSrs = document.getElementById('btn-home-start-srs');
    if (homeStartSrs) {
      homeStartSrs.addEventListener('click', function () {
        switchTab('srs');
        if (ToeicApp.SRS) ToeicApp.SRS.startDueSession();
      });
    }
    var homePlayRetry = document.getElementById('btn-home-play-retry');
    if (homePlayRetry) {
      homePlayRetry.addEventListener('click', function () {
        switchTab('player');
        if (ToeicApp.Player) ToeicApp.Player.activateRetryFilter();
      });
    }

    bindBackupRestore();

    if (ToeicApp.Player) ToeicApp.Player.init();
    if (ToeicApp.SRS) ToeicApp.SRS.init();
    if (ToeicApp.Dashboard) ToeicApp.Dashboard.init();

    document.addEventListener('keydown', handleGlobalKeydown);
    switchTab('dashboard');
  }

  document.addEventListener('DOMContentLoaded', init);

  ToeicApp.App = {
    switchTab: switchTab,
    toggleTheme: toggleTheme
  };
})(typeof window !== 'undefined' ? window : globalThis);
