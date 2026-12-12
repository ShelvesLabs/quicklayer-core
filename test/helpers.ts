// The test kit of `./testing`, plus what only these tests need.
export * from "../src/testing/index";

/** Lets pending promise callbacks (storage writes, engine start) run. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 500; i++) await Promise.resolve();
}
