// Frontend entry

import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import './styles.css';

import { invoke, isTauri } from '@tauri-apps/api/core';
import { applyTokens, tokensApplied } from './tokens';
import { initI18n, t } from './i18n';
import { sampleLibrary } from './data/sample';
import { applyToSample } from './data/library';
import { createLibraryStore, openLibrary } from './data/persist';
import { LibraryService } from './data/service';
import { parseBoards } from './data/boards';
import { BoardStore } from './data/board-store';
import { logError, setThemeBackground } from './data/tauri-io';
import { initTheme, onThemeChange, theme } from './theme';
import { initTransparency } from './transparency';
import type { Library } from './data/types';
import { App } from './app';

async function boot(): Promise<void> {
  applyTokens();
  initTheme();
  initTransparency();
  const params = new URLSearchParams(location.search);
  if (!params.get('ref')) {
    setThemeBackground(theme() === 'dark');
    onThemeChange((t) => setThemeBackground(t === 'dark'));
  }
  initI18n();
  const mount = document.getElementById('app');
  if (!mount) return;

  if (params.get('ref')) {
    const { bootReference } = await import('./ref/reference');
    await bootReference(params, mount);
    return;
  }

  const desktop = isTauri();
  if (desktop) {
    if (!tokensApplied()) logError('设计变量没有生效（--color-bg 为空），界面会缺少颜色和卡片样式');
    else void invoke('log_info', { msg: '启动自检：设计变量已生效' }).catch(() => {});
    window.addEventListener('error', (e) => logError(`未捕获错误 ${e.message} @ ${e.filename}:${e.lineno}`));
    window.addEventListener('unhandledrejection', (e) => logError(`未处理的 Promise 拒绝 ${String(e.reason)}`));
  }
  const store = createLibraryStore();
  let stored;
  try {
    stored = await openLibrary(store);
  } catch (error) {
    logError(`读取作品库失败：${String(error)}`);
    const message = document.createElement('p');
    message.setAttribute('role', 'alert');
    message.textContent = t('library.readFailed');
    const retry = document.createElement('button');
    retry.textContent = t('update.retry');
    retry.onclick = () => location.reload();
    mount.replaceChildren(message, retry);
    return;
  }
  const service = new LibraryService(stored.sets, store, desktop);
  const boards = new BoardStore(parseBoards(stored.boards), store);

  const sampleSetId = stored.sets.sets[0].id;
  const loadLibrary = async (): Promise<Library> => {
    if (desktop) return (await service.rescan()).lib;
    if (service.current.id !== sampleSetId) return { works: [], series: [] };
    const lib = sampleLibrary();
    applyToSample(lib, service.saved);
    return lib;
  };

  let lib: Library = { works: [], series: [] };
  let loading = false;
  if (desktop) loading = service.saved.sources.length > 0;
  else lib = await loadLibrary();
  const app = new App(mount, { lib, service, boards, initialIndex: desktop ? 0 : 3, loading, loadLibrary });
  if (import.meta.env.DEV) {
    (window as unknown as { app: App }).app = app;
  }

  if (desktop && loading) await app.reloadCurrent(true);
}

void boot();
