import { AsyncLocalStorage } from "node:async_hooks";

// Carried through the calls a render makes, so a command started deep inside a step stops with it without every
// function between taking a signal.
const commandSignal = new AsyncLocalStorage<AbortSignal>();

export const runWithAbortSignal = <Result>(signal: AbortSignal, work: () => Promise<Result>): Promise<Result> => commandSignal.run(signal, work);

export const currentAbortSignal = (): AbortSignal | undefined => commandSignal.getStore();
