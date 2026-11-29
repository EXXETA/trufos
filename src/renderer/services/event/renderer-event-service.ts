import { MainProcessError } from '@/error/MainProcessError';
import { DisplayableError } from 'shim/error/DisplayableError';
import {
  IEventService,
  IpcResult,
  MainProcessEvent,
  MainProcessEventListener,
  RendererEvent,
  RendererEventPayloads,
} from 'shim/event-service';

/**
 * Creates a method that sends an IPC event to the main process and returns the result. If the
 * result is an error, it is thrown.
 * @param methodName The name of the event method to call in the main process.
 */
function createEventMethod<T extends keyof IEventService>(methodName: T) {
  return async function (
    ...args: Parameters<IEventService[T]>
  ): Promise<Awaited<ReturnType<IEventService[T]>>> {
    const result: IpcResult<Awaited<ReturnType<IEventService[T]>>> =
      await window.electron.ipcRenderer.invoke(methodName, ...args);
    if (result.ok) return result.value;
    throw DisplayableError.isSerialized(result.error)
      ? DisplayableError.deserialize(result.error)
      : new MainProcessError(result.error.message);
  };
}

export class RendererEventService implements IEventService {
  public static readonly instance = new RendererEventService();

  /**
   * Listens to an event pushed by the main process.
   * @param event the event
   * @param listener receives the event, see {@link MainProcessEventListener}
   */
  on<E extends MainProcessEvent>(event: E, listener: MainProcessEventListener<E>): this {
    window.electron.ipcRenderer.on(event, listener);
    return this;
  }

  /**
   * Sends an event to the main process.
   * @param event the event
   * @param payload the payload of the event, see {@link RendererEventPayloads}
   */
  emit<E extends RendererEvent>(event: E, ...payload: RendererEventPayloads[E]): this {
    window.electron.ipcRenderer.send(event, ...payload);
    return this;
  }

  /**
   * Stops listening to an event pushed by the main process.
   * @param event the event
   * @param listener the listener passed to {@link on}
   */
  removeListener<E extends MainProcessEvent>(
    event: E,
    listener: MainProcessEventListener<E>
  ): this {
    window.electron.ipcRenderer.removeListener(event, listener);
    return this;
  }

  getCollectionState = createEventMethod('getCollectionState');
  dispatch = createEventMethod('dispatch');
  sendRequest = createEventMethod('sendRequest');
  getRequestAsCurl = createEventMethod('getRequestAsCurl');
  abortRequest = createEventMethod('abortRequest');
  discoverOAuth2Endpoints = createEventMethod('discoverOAuth2Endpoints');
  getAppVersion = createEventMethod('getAppVersion');
  getActiveEnvironmentVariables = createEventMethod('getActiveEnvironmentVariables');
  getVariable = createEventMethod('getVariable');
  resolveVariablesInString = createEventMethod('resolveVariablesInString');
  openCollection = createEventMethod('openCollection');
  createCollection = createEventMethod('createCollection');
  closeCollection = createEventMethod('closeCollection');
  isCollectionTrusted = createEventMethod('isCollectionTrusted');
  trustCollection = createEventMethod('trustCollection');
  flushCollection = createEventMethod('flushCollection');
  reloadCollection = createEventMethod('reloadCollection');
  reloadCollectionIfChanged = createEventMethod('reloadCollectionIfChanged');
  saveCollectionUiState = createEventMethod('saveCollectionUiState');
  showOpenDialog = createEventMethod('showOpenDialog');
  showSaveDialog = createEventMethod('showSaveDialog');
  listCollections = createEventMethod('listCollections');
  importCollection = createEventMethod('importCollection');
  exportCollection = createEventMethod('exportCollection');
  downloadBody = createEventMethod('downloadBody');
  getAppSettings = createEventMethod('getAppSettings');
  saveAppSettings = createEventMethod('saveAppSettings');
  openLogDirectory = createEventMethod('openLogDirectory');
  getHistory = createEventMethod('getHistory');
  getHistoryEntry = createEventMethod('getHistoryEntry');
  clearHistory = createEventMethod('clearHistory');
  getPlugins = createEventMethod('getPlugins');
  setPluginEnabled = createEventMethod('setPluginEnabled');
  getMcpServerStatus = createEventMethod('getMcpServerStatus');
  getMcpToken = createEventMethod('getMcpToken');
  regenerateMcpToken = createEventMethod('regenerateMcpToken');
}
