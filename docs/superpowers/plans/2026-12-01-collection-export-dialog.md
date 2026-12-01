# Collection Export Dialog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the collection export out of the Collection Settings modal into its own "Export Collection" dialog, modelled on the import dialog. It opens from the collection dropdown, the command palette and the native Collection menu.

**Architecture:** A new `CollectionExport` dialog (`src/renderer/view/`) replaces `ExportEditor`. It shows one tab per exporter (built-in ZIP plus plugin exporters), their options, a flow separator and an in-dialog target picker, and closes after a successful export. Its open state lives in `viewStore` and the dialog is mounted in `App.tsx`, so all three entry points open the same instance. File targets use a new save mode of `FileDropZone`/`FilePicker`; directory targets use the existing directory mode. The main process export API does not change.

**Tech Stack:** React 19, Zustand + Immer, shadcn/ui (Dialog, Tabs), Electron menu + IPC events, Vitest + Testing Library.

**Spec:** No separate spec. The decisions were made in the conversation of 2026-12-01 and are listed under Decisions.

## Decisions

- Export is an action, not a setting: remove the Export tab from `CollectionSettingsModal`.
- Entry points: an "Export Collection" item in `CollectionDropdown` directly below "Import Collection", an "Export collection" command palette action, and an "Export Collection…" item in the native Collection menu.
- Formats are **tabs**, one per exporter, like the importer tabs of `CollectionImport`.
- The target is picked **in the dialog before exporting**. File exporters use a new save mode of the picker that opens the OS save dialog. Directory exporters (Bruno) use the existing directory mode.
- The dialog **closes after a successful export**, including one with warnings (the warnings toast stays). It stays open if the export fails. Cancelling the target picker leaves the dialog unchanged.
- Work happens on the current branch `feature/1156-bruno-export`.

## Global Constraints

- Explicit return types on exported functions and components, no `any`, no broad casts (AGENTS.md).
- Named exports only for new code.
- Run `yarn test`, `yarn lint`, `yarn typecheck` and `yarn prettier-check` after every task.
- Do not run `yarn e2e` or `yarn package`.
- The user commits. Don't run `git commit`; the last task prints one commit message.

## Review Focus

1. **Switching tabs after picking a target.** The target, the option values and the "Include secrets" state belong to the exporter they were entered for. Switching from ZIP (file `my-api.zip`) to Bruno must not export Bruno into `my-api.zip`. Test in Task 2.
2. **A plugin is disabled while the dialog is open.** The dialog falls back to ZIP with empty options and no target. An export that is already running keeps running and is not sent twice. Test in Task 2.
3. **Reopening after closing.** No password or target from an earlier export is still in the dialog. It is mounted only while open (Task 3). Test in Task 3.
4. **Stale picker callbacks.** `FileDropZone.onClick` currently memoizes with deps `[disabled]` only. The save mode reads `saveDialog`, which differs per exporter, so the deps must cover everything it reads. Test in Task 1.
5. **Dropping a file onto a save target.** A save target names a file that may not exist yet, so the save mode ignores drops instead of exporting over the dropped file. Test in Task 1.

---

### Task 1: Save mode for `FileDropZone` / `FilePicker`

**Files:**
- Modify: `src/renderer/components/ui/file-drop-zone.tsx`
- Test: `src/renderer/components/ui/file-drop-zone.test.tsx` (new)

**Interfaces:**
- Produces: `FileDropZoneProps.saveDialog?: Electron.SaveDialogOptions`. `FilePickerProps` inherits it automatically (it extends `Omit<FileDropZoneProps, 'children'>`). When it's set, a click calls `RendererEventService.instance.showSaveDialog(saveDialog)`. If the dialog isn't canceled and returns a `filePath`, `onFileSelected({ path: filePath, name: filePath, isDirectory: false })` is called, using the full path as the name like directory mode does. Drops are ignored. The hidden `<input type="file">` is not rendered.

- [ ] **Step 1: Write the failing tests** in `file-drop-zone.test.tsx`. Mock `@/services/event/renderer-event-service` with `{ RendererEventService: { instance: { showSaveDialog, showOpenDialog } } }`.
  - `it('asks where to save in save mode')`: render `<FileDropZone saveDialog={{ defaultPath: 'my-api.zip' }} onFileSelected={onSelected} title="Target" />`. `showSaveDialog` resolves `{ canceled: false, filePath: '/out/my-api.zip' }`. Click `getByRole('button', { name: /Target/ })`. Expect `showSaveDialog` to have been called with `{ defaultPath: 'my-api.zip' }` and `onSelected` with `{ path: '/out/my-api.zip', name: '/out/my-api.zip', isDirectory: false }`.
  - `it('selects nothing if the save dialog is canceled')`: the dialog resolves `{ canceled: true, filePath: '' }`, so `onSelected` is not called.
  - `it('uses the current save options after a rerender')`: render with `defaultPath: 'a.zip'`, rerender with `defaultPath: 'b.json'` and click. Expect `showSaveDialog` to have been called with `{ defaultPath: 'b.json' }`.
  - `it('ignores drops in save mode')`: `fireEvent.drop` on the zone with a `dataTransfer` whose `items[0]` is `{ kind: 'file', webkitGetAsEntry: () => ({ isFile: true, isDirectory: false }), getAsFile: () => new File([''], 'x.zip') }`. Expect `onSelected` not to have been called.
  - `it('renders no file input in save mode')`: `document.querySelector('input[type="file"]')` is `null`.

- [ ] **Step 2: Run the tests to make sure they fail**

Run: `yarn vitest run src/renderer/components/ui/file-drop-zone.test.tsx`
Expected: FAIL (`saveDialog` is unknown, the click opens the file input).

- [ ] **Step 3: Implement the save mode** in `file-drop-zone.tsx`. Doc comment on the prop: "Picks a file to write instead of one to read: a click opens the save dialog with these options, and nothing can be dropped." Fix the `onClick` deps to `[disabled, directoryMode, saveDialog, title, onFileSelectedCallback]`. Return early in `onDrop` when `saveDialog` is set.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `yarn vitest run src/renderer/components/ui/file-drop-zone.test.tsx`
Expected: PASS. Also run `yarn vitest run src/renderer/view/CollectionImport.test.tsx` and expect PASS, since the import dialog uses the same component.

### Task 2: `CollectionExport` dialog

**Files:**
- Create: `src/renderer/view/CollectionExport.tsx`
- Create: `src/renderer/components/shared/FlowSeparator.tsx`
- Modify: `src/renderer/view/CollectionImport.tsx` (use `FlowSeparator`)
- Test: `src/renderer/view/CollectionExport.test.tsx` (adapted copy of `components/shared/settings/ExportTab/ExportEditor.test.tsx`; the old files are deleted in Task 3, so this task stays green)

**Interfaces:**
- Consumes: `FilePicker` with `saveDialog` (Task 1); `BUILT_IN_EXPORTERS`, `ExporterInfo` from `shim/export`; `sanitizeTitle` from `shim/string`; `eventService.exportCollection(dirPath, targetPath, exporterId, { includeSecrets, settings })` (unchanged).
- Produces:
  - `export const CollectionExport = ({ onClose }: CollectionExportProps): ReactElement`, with `interface CollectionExportProps { onClose: () => void }`. It always renders an open `Dialog`; the caller mounts it only while it's open.
  - `export const FlowSeparator = (): ReactElement`: the line-arrow-line markup currently inline in `CollectionImport`'s `ImportTarget`, moved as is.

**Behaviour:**
- **Layout** follows `CollectionImport`. `DialogContent` uses the same classes and `DialogTitle` is "Export Collection".
- **Format tabs:** a `Tabs` with one `TabsTrigger` per exporter (`[...BUILT_IN_EXPORTERS, ...pluginExporters]`), labelled with `name`. They are disabled while exporting.
- **Tab content:**
  1. The muted line "Unsaved request changes and the request history are not exported."
  2. The option fields (`ExportOptionField`, moved over unchanged).
  3. The "Include secrets" checkbox, moved over unchanged.
  4. `<FlowSeparator />`.
  5. A controlled `FilePicker`. For `target === 'directory'` it uses `directoryMode`, title "Select directory to export to" and description "The {name} collection is written into this directory". For file exporters it uses `saveDialog={{ defaultPath: sanitizeTitle(title) + ext, filters }}` (built the same way as the current `pickTarget`), title "Select file to export to" and description "{name} exports {.ext} files". Use `FolderPlusIcon` for directories and `FileText` for files.
- **Per-exporter input:** replace the current `settings` state with one state `{ exporterId: string; values: Record<string, string>; target?: DroppedEntryInfo }`. It applies only if `exporterId` matches the shown exporter, otherwise the values are `{}` and there is no target. This keeps a single code path for both tab switches and the plugin-disabled fallback. `includeSecrets` stays global, as it is today.
- **Footer:** a Button labelled `Exporting…` (with spinner) while exporting, otherwise `Export as {name}`, without an ellipsis since no dialog follows. It is disabled without a target or while exporting.
- **Result:** after a successful export, show the existing success or warnings toast, then call `onClose()`. If the export fails, call `showError('Failed to export collection', error)` and keep the dialog open.
- `pickTarget` is removed; the picker replaces it.

- [ ] **Step 1: Copy and adapt the tests.** Copy `ExportEditor.test.tsx` to `src/renderer/view/CollectionExport.test.tsx` and render `<CollectionExport onClose={onClose} />` with `const onClose = vi.fn()`. Replace `selectFormat(name)` with `userEvent.click(screen.getByRole('tab', { name }))`. Add a helper `pickTarget()` that clicks `getByRole('button', { name: /Select (file|directory) to export to/ })`; the event service mock already resolves the save and open dialogs. Each existing test picks the target before clicking `Export as …`. Adapted and new assertions:
  - The ZIP default: `showSaveDialog` was called with `{ defaultPath: 'my-api.zip', filters: [{ name: 'ZIP', extensions: ['zip'] }] }` when the target was picked. After export: `exportCollection('/collection', '/out', 'Zip', { includeSecrets: false, settings: { password: 'pw' } })`, `toast.success` was called and `onClose` was called.
  - `it('disables the export until a target is picked')`: `Export as ZIP` is disabled, then enabled after `pickTarget()`.
  - `it('closes after an export with warnings')`: `exportCollection` resolves `{ warnings: [{ message: 'Not supported', itemName: 'request' }] }`. Expect `toast.warning` to have been called with `('Export incomplete', expect.anything())` and `onClose` to have been called.
  - `it('stays open if the export fails')`: `exportCollection` rejects `new Error('disk full')`. Mock `@/error/errorHandler` (`showError: vi.fn()`). Expect `showError` to have been called and `onClose` not.
  - `it('does not take the target of one exporter over to another')`: with a Bruno directory exporter, pick a ZIP target and switch to the Bruno tab. Expect the target picker to be empty there (`getByRole('button', { name: /Select directory to export to/ })`) and `Export as Bruno` to be disabled.
  - The fallback test, `'keeps the export running when the exporter falls back to ZIP'`: assert that the tabs are disabled instead of the combobox (`getByRole('tab', { name: 'Postman' })` has `disabled: true`). Keep the assertions that the button stays `Exporting…` and `exportCollection` was called once.
  - `'does not send the settings of a plugin that was disabled meanwhile to ZIP'`: after `receiveExporters()` the ZIP tab has no target, so call `pickTarget()` again before exporting. Expect `settings: {}`.
  - The directory exporter test: `showOpenDialog` was called with `expect.objectContaining({ properties: ['openDirectory', 'createDirectory'] })`, and `exportCollection` was called with `'/bruno'`.
  - Drop `'does not export if the user cancels the dialog'` and replace it with `it('keeps the dialog without a target if picking is canceled')`: `showSaveDialog` resolves `{ canceled: true }`, so `Export as ZIP` stays disabled and `exportCollection` is not called.

- [ ] **Step 2: Run the tests to make sure they fail**

Run: `yarn vitest run src/renderer/view/CollectionExport.test.tsx`
Expected: FAIL (`./CollectionExport` does not exist).

- [ ] **Step 3: Implement `FlowSeparator`, use it in `CollectionImport`, and implement `CollectionExport`** as described under Behaviour. Move `ExportOptionField` instead of duplicating it: `ExportEditor` imports it from `CollectionExport` until Task 3 deletes `ExportEditor`.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `yarn vitest run src/renderer/view && yarn typecheck && yarn lint`
Expected: PASS for `CollectionExport.test.tsx` and `CollectionImport.test.tsx`; typecheck and lint clean.

### Task 3: Entry points, wiring and removal of the settings tab

**Files:**
- Modify: `src/renderer/state/viewStore.ts`
- Modify: `src/renderer/App.tsx`
- Modify: `src/renderer/components/sidebar/CollectionDropdown.tsx`
- Modify: `src/renderer/components/commandPalette/CommandPalette.tsx` + `CommandPalette.test.tsx`
- Modify: `src/shim/event-service.ts`
- Modify: `src/main/menu.ts` + `src/main/menu.test.ts`
- Modify: `src/renderer/components/shared/settings/CollectionSettingsModal.tsx` + `CollectionSettingsModal.test.tsx`
- Modify: `src/shim/export.ts`, `src/shim/plugin/manifest.ts`, `docs/architecture/04_plugin_architecture.md` (wording only)

**Interfaces:**
- Consumes: `CollectionExport` (Task 2).
- Produces:
  - `viewStore`: state `isCollectionExportOpen: boolean` (initially `false`, doc "Whether the collection export dialog is open") and actions `openCollectionExport(): void` and `closeCollectionExport(): void`, modelled on `openCollectionRunner` and `closeCollectionRunner`.
  - `MainProcessEvent.ShowCollectionExport = 'show-collection-export'`, documented as "Opens the collection export dialog (Collection menu).", with the payload `[]` in the event map. Insert it in alphabetical order before `ShowCollectionRunner`.

- [ ] **Step 1: Write the failing tests**
  - `menu.test.ts`: in the Collection menu test, add `const exportItem = items.find((item) => item.label === 'Export Collection…')!`. Click it and expect `sendMock` to have been called with `MainProcessEvent.ShowCollectionExport`. Add "export" to the test name.
  - `CommandPalette.test.tsx`: add `openCollectionExport: openCollectionExportMock` to the `useViewActions` mock. Add `it('clicking "Export collection" in the Actions tab opens the export dialog and closes the palette')`, which follows the "New request" test and expects `openCollectionExportMock` and `onClose` to have been called.
  - `CollectionSettingsModal.test.tsx`: remove the `ExportEditor` mock. Add `it('has no Export tab')`, which expects `queryByRole('tab', { name: 'Export' })` to be `null`.

- [ ] **Step 2: Run the tests to make sure they fail**

Run: `yarn vitest run src/main/menu.test.ts src/renderer/components/commandPalette src/renderer/components/shared/settings/CollectionSettingsModal.test.tsx`
Expected: FAIL. The menu item and the palette action don't exist yet, and the settings modal still imports the deleted `ExportEditor`.

- [ ] **Step 3: Implement the wiring**
  - `viewStore.ts`: add the state and actions.
  - `App.tsx`: render `{isCollectionExportOpen && <CollectionExport onClose={closeCollectionExport} />}` next to `CollectionSettingsModal`. Mounting it only while it's open resets its state, as `CollectionDropdown` already does for `CollectionImport`. Register and remove a listener for `MainProcessEvent.ShowCollectionExport` that calls `useViewStore.getState().openCollectionExport()`, the same way as `onShowCollectionRunner`.
  - `CollectionDropdown.tsx`: add `<DropdownMenuItem onClick={openCollectionExport} className={'px-4 py-3'}><span>Export Collection</span></DropdownMenuItem>` directly below "Import Collection". The sticky header gains a row, so the list's `max-h-[calc(75vh-102px)]` becomes `max-h-[calc(75vh-136px)]`, keeping the current value's assumption of 34px per item.
  - `CommandPalette.tsx`: add the entry `{ value: 'export collection', section: 'Collection', icon: Download (lucide), label: 'Export collection', onSelect: () => runAndClose(openCollectionExport) }` directly before 'collection settings'.
  - `menu.ts`: add `{ label: 'Export Collection…', click: () => sendToRenderer(this.mainWindow.webContents, MainProcessEvent.ShowCollectionExport) }` after "Reload from Disk" and before the separator. It has no accelerator.
  - `CollectionSettingsModal.tsx`: remove the Export tab and its import, then delete `src/renderer/components/shared/settings/ExportTab/` (`ExportEditor.tsx` and `ExportEditor.test.tsx`).
  - Wording: replace "the Export tab" with "the export dialog" in `src/shim/export.ts` (3 comments), `src/shim/plugin/manifest.ts:105` and `docs/architecture/04_plugin_architecture.md` (lines 297, 313, 316).

- [ ] **Step 4: Run all checks**

Run: `yarn test && yarn lint && yarn typecheck && yarn prettier-check`
Expected: all pass. `grep -rn "ExportEditor\|Export tab" src docs/architecture` prints nothing.

- [ ] **Step 5: Hand over the commit message** (the user commits)

```
feat: move the collection export into its own dialog

Export is an action, not a setting: in Collection Settings its tab
showed a Save button that did nothing and exported the saved collection
instead of the unsaved changes next to it. The new Export Collection
dialog mirrors the import dialog with a tab per format and an in-dialog
target picker, opens from the collection dropdown, the command palette
and the Collection menu, and closes after a successful export.
```
