import {
  type QuickJSContext,
  type QuickJSHandle,
  Scope,
  type VmCallResult,
} from 'quickjs-emscripten-core';
import { z } from 'zod';

/** A function of the API. It is called with copies of what the script passes, so it validates them. */
type HostFunction = (...args: unknown[]) => unknown;

/**
 * What the copies use of the script's context, taken before the script runs, so the script cannot
 * replace them.
 */
interface Intrinsics {
  freeze: QuickJSHandle;
  parse: QuickJSHandle;
  construct: QuickJSHandle;
  isError: QuickJSHandle;
  /** The error types a host error keeps in the script, by its name. Others become an `Error`. */
  errors: {
    Error: QuickJSHandle;
    TypeError: QuickJSHandle;
    RangeError: QuickJSHandle;
    SyntaxError: QuickJSHandle;
  };
}

/** Copies values between the host and the context of a script, in both directions. */
export class QuickJSValues {
  private readonly intrinsics: Intrinsics;

  /**
   * Create it before the script runs, see {@link Intrinsics}.
   * @param toGuestPromise hands a promise a function of the API returns to the script
   */
  constructor(
    private readonly context: QuickJSContext,
    private readonly toGuestPromise: (promise: Promise<unknown>) => QuickJSHandle
  ) {
    const global = (name: string) => context.getProp(context.global, name);
    const member = (object: string, name: string) =>
      global(object).consume((handle) => context.getProp(handle, name));
    this.intrinsics = {
      freeze: member('Object', 'freeze'),
      parse: member('JSON', 'parse'),
      construct: member('Reflect', 'construct'),
      isError: member('Error', 'isError'),
      errors: {
        Error: global('Error'),
        TypeError: global('TypeError'),
        RangeError: global('RangeError'),
        SyntaxError: global('SyntaxError'),
      },
    };
  }

  /** Disposes what it took of the context. Call before disposing the context. */
  public dispose(): void {
    const { freeze, parse, construct, isError, errors } = this.intrinsics;
    for (const handle of [freeze, parse, construct, isError, ...Object.values(errors)]) {
      handle.dispose();
    }
  }

  /**
   * Copies a value of the script out of its context, e.g. an argument it passes to the API. Errors
   * become host `Error`s with the name, message and stack of the script's error, values that cannot
   * be copied become a description such as `[function f]`.
   */
  public toHost(handle: QuickJSHandle): unknown {
    const { context } = this;
    switch (context.typeof(handle)) {
      case 'function':
        return `[function ${context.getProp(handle, 'name').consume((name) => context.getString(name))}]`;
      case 'symbol':
        return String(context.getSymbol(handle));
      case 'bigint':
        return `${context.getBigInt(handle)}n`;
      case 'object':
        if (this.isError(handle)) return toError(context.dump(handle));
    }
    // `dump()` disposes promises, so it gets a copy
    return handle.dup().consume((copy) => context.dump(copy));
  }

  /**
   * Copies a value of the API into the script:
   *
   * - Its objects and arrays become frozen objects and arrays of the script.
   * - Its functions become functions of the script. The arguments the script passes are copied out,
   *   see {@link toHost}. What they return, or what a promise they return resolves with, is copied
   *   in as data, see {@link toGuestData}. What they throw becomes an error of the script.
   * @param name the name of a function in the script's stack traces
   */
  public toGuestApi(value: unknown, name: string): QuickJSHandle {
    if (isHostFunction(value)) return this.toGuestFunction(value, name);
    if (typeof value !== 'object' || value === null) {
      return this.context.unwrapResult(this.toGuestData(value));
    }
    const { context } = this;
    const handle = Array.isArray(value) ? context.newArray() : context.newObject();
    try {
      for (const [key, member] of Object.entries(value)) {
        this.toGuestApi(member, key).consume((copy) => context.setProp(handle, key, copy));
      }
      this.call(this.intrinsics.freeze, handle).dispose();
    } catch (error) {
      handle.dispose();
      throw error;
    }
    return handle;
  }

  /**
   * Copies data into the script as a new value of the script, e.g. a string. Objects are copied
   * through JSON, which the script parses, so their objects are the script's. Unlike the API, they
   * are not frozen.
   * @returns the copy, or the error of the script's `JSON.parse`, e.g. if it ran out of memory
   */
  public toGuestData(value: unknown): VmCallResult<QuickJSHandle> {
    const { context } = this;
    switch (typeof value) {
      case 'undefined':
        return { value: context.undefined };
      case 'string':
        return { value: context.newString(value) };
      case 'number':
        return { value: context.newNumber(value) };
      case 'boolean':
        return { value: value ? context.true : context.false };
    }
    if (value === null) return { value: context.null };
    return context
      .newString(JSON.stringify(value))
      .consume((text) => context.callFunction(this.intrinsics.parse, context.undefined, text));
  }

  /** Copies an error into the script, as one of the same type if it is a standard one. */
  public toGuestError(error: unknown): QuickJSHandle {
    const { context } = this;
    const { name, message } = nameAndMessage(error);
    const { errors, construct } = this.intrinsics;
    const type = isKeyOf(errors, name) ? name : 'Error';
    return Scope.withScope((scope) => {
      const args = scope.manage(context.newArray());
      context.newString(message).consume((handle) => context.setProp(args, 0, handle));
      const copy = this.call(construct, errors[type], args);
      if (name !== type) {
        context.newString(name).consume((handle) => context.setProp(copy, 'name', handle));
      }
      return copy;
    });
  }

  /** Copies a function of the API into the script, see {@link toGuestApi}. */
  private toGuestFunction(fn: HostFunction, name: string): QuickJSHandle {
    return this.context.newFunction(name, (...args): VmCallResult<QuickJSHandle> => {
      try {
        const result = fn(...args.map((arg) => this.toHost(arg)));
        return result instanceof Promise
          ? { value: this.toGuestPromise(result) }
          : this.toGuestData(result);
      } catch (error) {
        return { error: this.toGuestError(error) };
      }
    });
  }

  /** Whether a value of the script is an error, by the script's `Error.isError`. */
  private isError(handle: QuickJSHandle): boolean {
    return this.call(this.intrinsics.isError, handle).consume(
      (value) => this.context.dump(value) === true
    );
  }

  /** Calls a function of the script without `this`. */
  private call(fn: QuickJSHandle, ...args: QuickJSHandle[]): QuickJSHandle {
    return this.context.unwrapResult(
      this.context.callFunction(fn, this.context.undefined, ...args)
    );
  }
}

const DumpedError = z.object({
  name: z.string().catch('Error'),
  message: z.string().catch(''),
  stack: z.string().optional().catch(undefined),
});

/** Turns an error a script dumped into a host error, which the request history can show. */
function toError(dumped: unknown): Error {
  const { name, message, stack } = DumpedError.catch({ name: 'Error', message: '' }).parse(dumped);
  const error = new Error(message);
  error.name = name;
  error.stack = `${name}: ${message}\n${stack ?? ''}`;
  return error;
}

/**
 * The name of what was thrown, which can be any value, for the app log: unlike the message, it
 * contains no values the script used.
 */
export function errorName(error: unknown): string {
  if (typeof error === 'object' && error != null && 'name' in error) return String(error.name);
  return typeof error;
}

/** The name and message of what was thrown, which can be any value. */
export function nameAndMessage(error: unknown): { name: string; message: string } {
  return error instanceof Error ? error : { name: 'Error', message: String(error) };
}

function isHostFunction(value: unknown): value is HostFunction {
  return typeof value === 'function';
}

function isKeyOf<T extends object>(object: T, key: string): key is Extract<keyof T, string> {
  return Object.hasOwn(object, key);
}
