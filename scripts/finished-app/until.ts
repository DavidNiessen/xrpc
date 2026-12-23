const LIMIT = 60_000;

/** Tries again until there is an answer. */
export async function until<T>(
  what: string,
  attempt: () => T | Promise<T>,
): Promise<NonNullable<T>> {
  const end = Date.now() + LIMIT;
  for (;;) {
    const answer = await attempt();
    if (answer) {
      console.log(`✓ ${what}`);
      return answer;
    }
    if (Date.now() > end) throw new Error(`Still waiting after a minute: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
