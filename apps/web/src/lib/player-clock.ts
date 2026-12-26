export function formatPlayerClock(remainingMs: number, phase: "main" | "byoyomi") {
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = String(Math.floor(seconds / 60)).padStart(2, "0");
  const remainder = String(seconds % 60).padStart(2, "0");
  return { text: `${minutes}:${remainder}`, low: seconds <= (phase === "main" ? 30 : 5) };
}
