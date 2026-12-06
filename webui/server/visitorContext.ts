// Copyright (c) ModelScope Contributors. All rights reserved.

/** Visitor credential of the turn currently executing on the server (exhibition mode keeps the token in the browser, so server-side tool calls have no header of their own). Agent tools self-call the local API over loopback HTTP; the fetch wrapper installed by vite.config.ts reads this store and attaches `x-swift-api-key` to those calls only. AsyncLocalStorage keeps concurrent turns of different visitors apart. */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface VisitorContext {
  /** Conversation token of the visitor whose turn is running (empty = machine-side credentials) */
  key: string;
}

/* One store for the whole process: a vite config reload re-evaluates this module, and a module-level instance would leave the fetch wrapper (installed by the previous module instance) reading a store that the new turn engine never writes - every loopback tool call would then lose the visitor's token. */
const globals = globalThis as { __TRAINBENCH_VISITOR_STORE__?: AsyncLocalStorage<VisitorContext> };
export const visitorStore: AsyncLocalStorage<VisitorContext> =
  (globals.__TRAINBENCH_VISITOR_STORE__ ??= new AsyncLocalStorage<VisitorContext>());

/** Token of the turn running on this async chain (empty outside a turn) */
export function currentVisitorKey(): string {
  return visitorStore.getStore()?.key ?? '';
}

/** Run a turn body with the visitor's token attached to every loopback API call it makes */
export function withVisitorKey<T>(key: string, fn: () => Promise<T>): Promise<T> {
  return visitorStore.run({ key }, fn);
}
