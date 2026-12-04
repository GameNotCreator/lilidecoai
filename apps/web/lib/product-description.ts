export const productDescriptionLimit = 2000;
export const boldMarker = "**";
const boldTextPattern = /\*\*([^*\s](?:[^*\r\n]*[^*\s])?)\*\*/g;

export function splitProductDescription(description: string) {
  return description.split(boldTextPattern);
}

export function plainProductDescription(description: string) {
  return splitProductDescription(description).join("");
}

export function boldTextAt(description: string, start: number, end: number) {
  for (const match of description.matchAll(boldTextPattern)) {
    const from = match.index;
    const to = from + match[0].length;
    if (from < end && to > start) {
      return { from, to, text: match[1] };
    }
  }
}
