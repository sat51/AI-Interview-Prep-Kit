/**
 * Extracts balanced JSON substrings from model output.
 * Handles markdown code fences, conversational preambles, and strings containing braces.
 */

export function extractBalancedJson(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Find the first opening brace '{' or '['
  let startIdx = -1;
  let openChar = "";
  let closeChar = "";

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "{" || ch === "[") {
      startIdx = i;
      openChar = ch;
      closeChar = ch === "{" ? "}" : "]";
      break;
    }
  }

  if (startIdx === -1) return null;

  let depth = 0;
  let inString = false;
  let isEscaped = false;

  for (let i = startIdx; i < trimmed.length; i++) {
    const ch = trimmed[i];

    if (inString) {
      if (isEscaped) {
        isEscaped = false;
      } else if (ch === "\\") {
        isEscaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return trimmed.slice(startIdx, i + 1);
      }
    }
  }

  return null;
}
