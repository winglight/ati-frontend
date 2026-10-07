/** One deployment creation followed by retryable starts of that same ID. */
export function deploymentLaunch(
  create: () => Promise<{ deploymentId: number }>,
  start: (id: number) => Promise<unknown>,
  onCreated: (id: number) => void,
) {
  let id: number | null = null;
  let running: Promise<number> | null = null;
  return {
    get deploymentId(): number | null { return id; },
    run(): Promise<number> {
      if (running) return running;
      running = (async () => {
        if (id === null) {
          const result = await create();
          id = result.deploymentId;
          onCreated(id);
        }
        await start(id);
        return id;
      })().finally(() => { running = null; });
      return running;
    },
  };
}
