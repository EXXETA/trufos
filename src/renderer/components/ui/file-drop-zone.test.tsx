import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FileDropZone } from './file-drop-zone';

const eventService = vi.hoisted(() => ({
  showSaveDialog: vi.fn(),
  showOpenDialog: vi.fn(),
}));

vi.mock('@/services/event/renderer-event-service', () => ({
  RendererEventService: { instance: eventService },
}));

describe('FileDropZone', () => {
  const onSelected = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    // lets a drop select a file, so the save mode has to ignore it on purpose
    vi.stubGlobal('electron', { getAbsoluteFilePath: (file: File) => `/${file.name}` });
    eventService.showSaveDialog.mockResolvedValue({
      canceled: false,
      filePath: '/out/my-api.zip',
    });
  });

  it('asks where to save in save mode', async () => {
    render(
      <FileDropZone
        mode={{ type: 'save', options: { defaultPath: 'my-api.zip' } }}
        onFileSelected={onSelected}
        title="Target"
      />
    );

    await userEvent.click(screen.getByRole('button', { name: /Target/ }));

    expect(eventService.showSaveDialog).toHaveBeenCalledWith({ defaultPath: 'my-api.zip' });
    expect(onSelected).toHaveBeenCalledWith({
      path: '/out/my-api.zip',
      name: '/out/my-api.zip',
      isDirectory: false,
    });
  });

  it('selects nothing if the save dialog is canceled', async () => {
    eventService.showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' });
    render(
      <FileDropZone
        mode={{ type: 'save', options: { defaultPath: 'my-api.zip' } }}
        onFileSelected={onSelected}
        title="Target"
      />
    );

    await userEvent.click(screen.getByRole('button', { name: /Target/ }));

    expect(eventService.showSaveDialog).toHaveBeenCalled();
    expect(onSelected).not.toHaveBeenCalled();
  });

  it('uses the current save options after a rerender', async () => {
    const { rerender } = render(
      <FileDropZone
        mode={{ type: 'save', options: { defaultPath: 'a.zip' } }}
        onFileSelected={onSelected}
        title="T"
      />
    );
    rerender(
      <FileDropZone
        mode={{ type: 'save', options: { defaultPath: 'b.json' } }}
        onFileSelected={onSelected}
        title="T"
      />
    );

    await userEvent.click(screen.getByRole('button', { name: /T/ }));

    expect(eventService.showSaveDialog).toHaveBeenCalledWith({ defaultPath: 'b.json' });
  });

  it('ignores drops in save mode', () => {
    render(
      <FileDropZone
        mode={{ type: 'save', options: { defaultPath: 'my-api.zip' } }}
        onFileSelected={onSelected}
        title="Target"
      />
    );

    fireEvent.drop(screen.getByRole('button', { name: /Target/ }), {
      dataTransfer: {
        items: [
          {
            kind: 'file',
            webkitGetAsEntry: () => ({ isFile: true, isDirectory: false }),
            getAsFile: () => new File([''], 'x.zip'),
          },
        ],
      },
    });

    expect(onSelected).not.toHaveBeenCalled();
  });

  it('does not highlight drags in save mode', () => {
    render(
      <FileDropZone
        mode={{ type: 'save', options: { defaultPath: 'my-api.zip' } }}
        onFileSelected={onSelected}
        title="Target"
      />
    );
    const zone = screen.getByRole('button', { name: /Target/ });

    fireEvent.dragOver(zone);

    expect(zone.classList.contains('border-primary')).toBe(false);
  });

  it('asks for a directory in directory mode', async () => {
    eventService.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/dir'] });
    render(<FileDropZone mode={{ type: 'directory' }} onFileSelected={onSelected} title="Dir" />);

    await userEvent.click(screen.getByRole('button', { name: /Dir/ }));

    expect(eventService.showOpenDialog).toHaveBeenCalledWith(
      expect.objectContaining({ properties: ['openDirectory', 'createDirectory'] })
    );
    expect(onSelected).toHaveBeenCalledWith({ name: '/dir', path: '/dir', isDirectory: true });
  });

  it('accepts the given file types when opening a file', () => {
    render(
      <FileDropZone mode={{ type: 'open-file', accept: '.json' }} onFileSelected={onSelected} />
    );

    expect(document.querySelector('input[type="file"]')?.getAttribute('accept')).toBe('.json');
  });

  it('renders no file input in save mode', () => {
    render(
      <FileDropZone
        mode={{ type: 'save', options: { defaultPath: 'my-api.zip' } }}
        onFileSelected={onSelected}
      />
    );

    expect(document.querySelector('input[type="file"]')).toBeNull();
  });
});
