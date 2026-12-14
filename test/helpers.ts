// The test kit of `./testing`, plus what only these tests need.
export * from "../src/testing/index";

/** Lets pending promise callbacks (storage writes, engine start) run, and the platform's
 *  compression streams, which finish on later turns of the event loop. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 500; i++) await Promise.resolve();
  await new Promise((done) => setTimeout(done, 20));
}
