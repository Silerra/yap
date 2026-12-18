import { beforeEach, describe, expect, it, vi } from 'vitest';

import { writeJsonFile } from '../../src/main/json-file';

const fs = vi.hoisted(() => ({
  mkdir: vi.fn(),
  writeFile: vi.fn(),
  rename: vi.fn(),
  open: vi.fn(),
  sync: vi.fn(),
  close: vi.fn(),
}));

vi.mock('node:fs/promises', () => ({
  mkdir: fs.mkdir,
  writeFile: fs.writeFile,
  rename: fs.rename,
  open: fs.open,
}));

const directory = '/test/user-data';
const file = `${directory}/history.json`;
const temporaryFile = `${file}.${process.pid}.tmp`;

beforeEach(() => {
  vi.resetAllMocks();
  fs.open.mockResolvedValue({ sync: fs.sync, close: fs.close });
});

describe('writeJsonFile', () => {
  it('syncs the temporary file before renaming, then waits for the directory sync', async () => {
    let finishSync!: () => void;
    fs.sync.mockImplementation(() => new Promise<void>((resolve) => {
      finishSync = resolve;
    }));
    const saved = vi.fn();
    const write = writeJsonFile(file, [], false, { durable: true }).then(saved);

    await vi.waitFor(() => expect(fs.sync).toHaveBeenCalledOnce());
    expect(fs.writeFile).toHaveBeenCalledWith(temporaryFile, '[]\n', { encoding: 'utf8', flush: true });
    expect(fs.rename).toHaveBeenCalledWith(temporaryFile, file);
    expect(fs.open).toHaveBeenCalledWith(directory, 'r');
    expect(fs.writeFile).toHaveBeenCalledBefore(fs.rename);
    expect(fs.rename).toHaveBeenCalledBefore(fs.open);
    expect(saved).not.toHaveBeenCalled();

    finishSync();
    await write;
    expect(fs.close).toHaveBeenCalledOnce();
    expect(saved).toHaveBeenCalledOnce();
  });

  it('keeps unsynced writes as the default', async () => {
    await writeJsonFile(file, []);

    expect(fs.writeFile).toHaveBeenCalledWith(temporaryFile, '[]\n', { encoding: 'utf8', flush: false });
    expect(fs.rename).toHaveBeenCalledWith(temporaryFile, file);
    expect(fs.open).not.toHaveBeenCalled();
  });

  it('leaves the previous file in place when the flushed temporary write fails', async () => {
    const error = new Error('file sync failed');
    fs.writeFile.mockRejectedValueOnce(error);

    await expect(writeJsonFile(file, [], false, { durable: true })).rejects.toBe(error);
    expect(fs.rename).not.toHaveBeenCalled();
    expect(fs.open).not.toHaveBeenCalled();
  });

  it('rejects on directory sync failure, closes the handle and permits another write', async () => {
    const error = new Error('directory sync failed');
    fs.sync.mockRejectedValueOnce(error);

    await expect(writeJsonFile(file, [], false, { durable: true })).rejects.toBe(error);
    expect(fs.close).toHaveBeenCalledOnce();

    await writeJsonFile(file, [], false, { durable: true });
    expect(fs.close).toHaveBeenCalledTimes(2);
  });
});
