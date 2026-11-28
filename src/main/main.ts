import './logging/logger';

import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron';
import { CollectionStateService } from 'main/collection-state/collection-state-service';
import { MainEventService } from 'main/event/main-event-service';
import { MenuBuilder } from 'main/menu';
import path from 'node:path';
import quit from 'electron-squirrel-startup';
import { SettingsService } from './persistence/service/settings-service';
import { StateService } from './persistence/service/state-service';
import { once } from 'node:events';
import process from 'node:process';
import { BodyStore } from 'main/network/service/body-store';
import { isScriptPromise } from 'main/scripting/script-realm';
import { FileSystemService } from 'main/filesystem/filesystem-service';
import { MainProcessEvent, RendererEvent } from 'shim/event-service';
import { sendToRenderer } from 'main/event/send-to-renderer';
import { closeAfterFlush } from 'main/close-window';
import { PluginService } from 'main/plugin/plugin-service';
import { McpServerService } from 'main/mcp/mcp-server-service';
import { updateElectronApp } from 'update-electron-app';

declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const MAIN_WINDOW_VITE_NAME: string;

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (quit) {
  app.quit();
}

/**
 * Starts the application update process in the background. It shows a dialog to the user if an
 * update is available.
 */
function checkForUpdates() {
  const prefixMessage = (message: string) => `[UPDATER]: ${message}`;
  updateElectronApp({
    logger: {
      log: (message: string) => logger.info(prefixMessage(message)),
      info: (message: string) => logger.info(prefixMessage(message)),
      error: (message: string) => logger.error(prefixMessage(message)),
      warn: (message: string) => logger.warn(prefixMessage(message)),
    },
    updateInterval: '1 hour',
  });
}

function showError(error?: unknown, title = 'Error') {
  console.error(title + ':', error);
  dialog.showErrorBox(title, error instanceof Error ? error.message : String(error));
  app.quit();
}

process.on('uncaughtException', showError);
process.on('unhandledRejection', (reason, promise) => {
  // a script that does not handle a rejection, e.g. of `trufos.response.json()`, is not an error
  // of the app. The reason is not logged, as it may contain values of the script.
  if (isScriptPromise(promise)) {
    logger.warn('A script did not handle the rejection of a promise');
    return;
  }
  showError(reason);
});

const createWindow = async () => {
  try {
    const settingsService = SettingsService.instance;
    const stateService = StateService.instance;
    const collectionState = CollectionStateService.instance;
    const mainEventService = MainEventService.instance;

    // initialize services in correct order
    await app.whenReady();

    // A CI runner has no desktop password manager for Chromium to store the key in, so safe
    // storage would be unavailable and the check below would abort startup. Electron's documented
    // fallback keeps the key in memory instead. Ignored in a packaged build, so a release can
    // never be made to downgrade how it stores secrets.
    if (!app.isPackaged && process.env.CI) {
      logger.warn('Using plain text safe storage. Secrets are not encrypted at rest.');
      safeStorage.setUsePlainTextEncryption(true);
    }

    if (!(await safeStorage.isAsyncEncryptionAvailable())) {
      throw new Error('Safe storage is not available');
    }
    await settingsService.init();
    await PluginService.instance.init();
    await stateService.init();
    await collectionState.init();
    // a server that cannot start is reported in the settings, the app starts anyway
    await McpServerService.instance.init();
    checkForUpdates();

    // create the browser window
    const mainWindow = new BrowserWindow({
      name: 'main',
      windowStatePersistence: true,
      minWidth: 1024,
      minHeight: 728,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
      },
      show: false,
    });

    // pass the main window to MainEventService for push notifications and dialog parenting
    mainEventService.window = mainWindow;

    // register the native application menu
    new MenuBuilder(mainWindow).buildMenu();

    // show once the renderer has loaded and applied the saved theme
    once(ipcMain, RendererEvent.RendererReady).then(() => mainWindow.show());

    // open links in default browser
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });

    // handle window close event
    let isClosing = false;
    mainWindow.on('close', async (event) => {
      if (!isClosing) {
        isClosing = true;
        event.preventDefault();
        setImmediate(() => sendToRenderer(mainWindow.webContents, MainProcessEvent.BeforeClose));

        // wait for renderer to be ready to close, or give up after 30s, then write the changes the
        // renderer flushed, and any still debounced, before quitting
        await closeAfterFlush(
          once(ipcMain, RendererEvent.ReadyToClose, { signal: AbortSignal.timeout(30_000) }),
          () => collectionState.flush(),
          () => {
            mainWindow.close();
            app.quit();
          }
        );
      }
    });

    // load the index.html of the app.
    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      await mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
    } else {
      await mainWindow.loadFile(
        path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`)
      );
    }
  } catch (e) {
    console.error('Could not start Trufos:', e);
    showError('Could not start Trufos: ' + (e as Error).message);
    app.quit();
  }
};

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on('ready', createWindow);

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  void McpServerService.instance.stop();
  BodyStore.instance.shutdown();
  FileSystemService.instance.deleteTemporaryFiles();
});

app.on('activate', async () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    await createWindow();
  }
});

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and import them here.
