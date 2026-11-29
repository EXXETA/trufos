import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSDeferredPromise,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSWASMModule,
  type VmCallResult,
} from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-ng-wasmfile-release-sync';
import { getSteadyTimestamp, raceTimeout } from 'main/util/time-util';
import { nameAndMessage, QuickJSValues } from './quickjs-values';

let module: Promise<QuickJSWASMModule> | undefined;

/**
 * Returns the QuickJS engine scripts run in. The WebAssembly module is loaded on the first call;
 * every script creates its own runtime from it.
 */
export function getQuickJS(): Promise<QuickJSWASMModule> {
  return (module ??= newQuickJSWASMModuleFromVariant(variant));
}

/** The limits of a {@link ScriptRuntime}. */
export interface ScriptRuntimeOptions {
  /** How long the script may run in milliseconds, from {@link ScriptRuntime.run} on, including what it awaits. */
  timeoutMs: number;
  /** The memory the script may allocate, in bytes. */
  memoryLimit: number;
  /**
   * The stack the script may use, in bytes. The engine runs on the stack of the main process, so a
   * script that recurses endlessly gets a `RangeError` before it overflows that stack.
   */
  stackSize: number;
  /** The engine to create the runtime from, by default {@link getQuickJS}. */
  module?: QuickJSWASMModule;
}

/** Thrown by {@link ScriptRuntime.run} if the script did not finish in time. */
export class ScriptTimeoutError extends Error {
  /** @param timeoutMs the timeout of the script */
  constructor(timeoutMs: number) {
    super(`The script did not finish within ${timeoutMs / 1000} seconds.`);
    this.name = ScriptTimeoutError.name;
  }
}

/**
 * A QuickJS runtime that runs one script: it copies the API of the host into the script's context,
 * drives the script's jobs, settles the promises the host hands to it, and stops it at its
 * deadline. Dispose it once the script ran.
 */
export class ScriptRuntime {
  /** The context the script runs in. */
  private readonly context: QuickJSContext;
  private readonly values: QuickJSValues;
  /** The promises handed to the script that the host has not settled yet. */
  private readonly pending = new Set<QuickJSDeferredPromise>();
  /**
   * Settles with the script: fulfilled once its promise is, rejected with what it rejects with or
   * with the failure of a job, which cannot be caught in the script (interrupted, out of memory).
   */
  private readonly finished = Promise.withResolvers<void>();
  /** The promise of the running script. */
  private script: QuickJSHandle | undefined;
  private deadline = Infinity;
  /** Whether the interrupt handler stopped the script at its deadline. */
  private interrupted = false;

  private constructor(
    private readonly runtime: QuickJSRuntime,
    private readonly timeoutMs: number
  ) {
    this.context = runtime.newContext();
    this.values = new QuickJSValues(this.context, (promise) => this.toGuestPromise(promise));
    this.finished.promise.catch(() => {}); // only raced, see run()
    runtime.setInterruptHandler(() => (this.interrupted ||= getSteadyTimestamp() > this.deadline));
  }

  /** Creates a runtime with the given limits. */
  public static async create({
    timeoutMs,
    memoryLimit,
    stackSize,
    module,
  }: ScriptRuntimeOptions): Promise<ScriptRuntime> {
    const runtime = (module ?? (await getQuickJS())).newRuntime();
    runtime.setMemoryLimit(memoryLimit);
    runtime.setMaxStackSize(stackSize);
    return new ScriptRuntime(runtime, timeoutMs);
  }

  /**
   * Copies an API of the host into the script's context, one non-writable, non-configurable global
   * per property, see {@link QuickJSValues.toGuestApi}.
   */
  public expose(api: object): void {
    for (const [name, value] of Object.entries(api)) {
      this.values
        .toGuestApi(value, name)
        .consume((handle) =>
          this.context.defineProp(this.context.global, name, { value: handle, enumerable: true })
        );
    }
  }

  /**
   * Runs a script, which may use `await` at its top level, until it settles or its deadline passes.
   * @param code the source code of the script
   * @param filename the name of the script in its stack traces
   * @throws what the script throws, copied out of the engine, or a {@link ScriptTimeoutError}
   */
  public async run(code: string, filename: string): Promise<void> {
    this.deadline = getSteadyTimestamp() + this.timeoutMs;
    try {
      // on the first line, so the line numbers of errors are those of the code
      const evaluated = enterEngine(() =>
        this.context.evalCode(`(async () => {${code}\n})()`, filename)
      );
      if (evaluated.error) {
        throw enterEngine(() => evaluated.error.consume((error) => this.values.toHost(error)));
      }
      this.script = evaluated.value;
      this.runJobs();
      await raceTimeout(
        this.finished.promise,
        Math.max(0, this.deadline - getSteadyTimestamp()),
        () => new ScriptTimeoutError(this.timeoutMs)
      );
    } catch (error) {
      // the engine fails an interrupted script with an error of its own
      throw this.interrupted ? new ScriptTimeoutError(this.timeoutMs) : error;
    }
  }

  /**
   * Disposes the runtime with everything of the script, so callbacks the script left behind never
   * run and promises the host settles later are ignored. A script that still runs fails.
   */
  public dispose(): void {
    this.finished.reject(new Error('The script was stopped.'));
    this.script?.dispose();
    this.script = undefined;
    for (const deferred of this.pending) deferred.dispose();
    this.pending.clear();
    this.values.dispose();
    this.context.dispose();
    try {
      this.runtime.dispose();
    } catch (error) {
      // objects of the script are still alive, which is a bug of the runtime
      logger.error(
        `Failed to dispose a script runtime with ${error instanceof Error ? error.name : typeof error}`
      );
      // the state of the module is not guaranteed anymore, so the next script loads a fresh one
      module = undefined;
    }
  }

  /**
   * Hands a promise of the host to the script. Once it settles, the script continues. It is ignored
   * if it settles after the runtime was disposed.
   */
  private toGuestPromise(promise: Promise<unknown>): QuickJSHandle {
    const deferred = this.context.newPromise();
    this.pending.add(deferred);
    const settle = (toGuest: () => VmCallResult<QuickJSHandle>) => {
      if (!this.pending.delete(deferred) || !this.context.alive) return;
      this.runJobs(() => {
        const copy = toGuest();
        if (copy.error) copy.error.consume((error) => deferred.reject(error));
        else copy.value.consume((value) => deferred.resolve(value));
      });
    };
    promise.then(
      (value) => settle(() => this.values.toGuestData(value)),
      (error: unknown) => settle(() => ({ error: this.values.toGuestError(error) }))
    );
    return deferred.handle;
  }

  /**
   * Runs a step that settles a promise of the script, then the jobs of the runtime, e.g. the
   * script's code after an `await`. A failure of either fails the script instead of throwing, as
   * this runs in callbacks of the host.
   */
  private runJobs(step?: () => void): void {
    try {
      step?.();
      const result = this.runtime.executePendingJobs();
      if (result.error) {
        this.finished.reject(result.error.consume((error) => this.values.toHost(error)));
      } else {
        result.dispose();
        this.checkFinished();
      }
    } catch (error) {
      this.finished.reject(fromEngine(error));
    }
  }

  /**
   * Settles {@link finished} once the script's promise settled. It is read by its state in the
   * engine, not with its `then()`, which the script can replace.
   */
  private checkFinished(): void {
    if (this.script == null) return;
    const state = this.context.getPromiseState(this.script);
    if (state.type === 'pending') return;
    this.script.dispose();
    this.script = undefined;
    if (state.type === 'fulfilled') {
      state.value.dispose();
      this.finished.resolve();
    } else {
      this.finished.reject(state.error.consume((error) => this.values.toHost(error)));
    }
  }
}

/** Calls into the engine, see {@link fromEngine}. */
function enterEngine<T>(call: () => T): T {
  try {
    return call();
  } catch (error) {
    throw fromEngine(error);
  }
}

/**
 * Turns an exception the engine threw on the host side, e.g. because a script nested a value too
 * deeply for the stack of the main process, into an error of the script. Its stack is that of the
 * app, so only its name and message are kept.
 */
function fromEngine(error: unknown): Error {
  const { name, message } = nameAndMessage(error);
  const copy = new Error(message);
  copy.name = name;
  copy.stack = `${name}: ${message}`;
  return copy;
}
