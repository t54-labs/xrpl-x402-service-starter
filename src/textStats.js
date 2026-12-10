/** Longest text the paid endpoint accepts, in characters. */
export const MAX_TEXT_LENGTH = 20_000;

const WORDS_PER_MINUTE = 200;

/**
 * The paid work: simple statistics about a piece of text.
 * Replace this with whatever your service sells.
 */
export function textStats(text) {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/u) : [];
  const sentences = trimmed ? trimmed.split(/[.!?]+(?=\s|$)/u).filter((s) => s.trim()).length : 0;
  const paragraphs = trimmed ? trimmed.split(/\n\s*\n/u).filter((p) => p.trim()).length : 0;

  const counts = new Map();
  for (const word of words) {
    const normalized = word.toLowerCase().replace(/[^\p{L}\p{N}'-]/gu, "");
    if (normalized.length >= 3) counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
  }
  const topWords = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([word, count]) => ({ word, count }));

  return {
    characters: [...text].length,
    charactersWithoutSpaces: [...text.replace(/\s/gu, "")].length,
    words: words.length,
    sentences,
    paragraphs,
    readingTimeSeconds: Math.ceil((words.length / WORDS_PER_MINUTE) * 60),
    topWords,
  };
}
