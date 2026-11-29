import { describe, expect, it, vi } from 'vitest';
import { QuickJSRuntime } from 'quickjs-emscripten-core';
import { getQuickJS, ScriptRuntime } from './quickjs-engine';

describe('getQuickJS()', () => {
  it('should evaluate code in a fresh context', async () => {
    // Arrange
    const context = (await getQuickJS()).newContext();

    // Act
    const handle = context.unwrapResult(context.evalCode('1 + 1'));
    const result: unknown = context.dump(handle);
    handle.dispose();
    context.dispose();

    // Assert
    expect(result).toBe(2);
  });

  it('should load the module once', async () => {
    expect(await getQuickJS()).toBe(await getQuickJS());
  });

  it('should load a new module after a runtime failed to dispose', async () => {
    // Arrange
    const before = await getQuickJS();
    const runtime = await ScriptRuntime.create({
      timeoutMs: 1000,
      memoryLimit: 1024 * 1024,
      stackSize: 256 * 1024,
    });
    // fails like a runtime with objects of the script still alive
    const dispose = QuickJSRuntime.prototype.dispose;
    vi.spyOn(QuickJSRuntime.prototype, 'dispose').mockImplementationOnce(function (
      this: QuickJSRuntime
    ) {
      dispose.call(this);
      throw new Error('Lifetime not alive');
    });
    const errors = vi.spyOn(logger, 'error').mockImplementation(() => logger);

    // Act
    runtime.dispose();

    // Assert
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('Failed to dispose'));
    expect(await getQuickJS()).not.toBe(before);
  });
});
