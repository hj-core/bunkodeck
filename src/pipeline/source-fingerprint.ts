import type { RawEpisode, SourcePart } from '@/domain/site';

const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

/** One FNV-1a step over one byte. */
function fnvStep(hash: bigint, byte: number): bigint {
  return ((hash ^ BigInt(byte)) * FNV_PRIME) & MASK_64;
}

/** Hashes the UTF-16 code units, low byte then high byte, as 16 lowercase hex digits. */
function fnv1a64(input: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < input.length; index += 1) {
    const codeUnit = input.charCodeAt(index);
    hash = fnvStep(hash, codeUnit & 0xff);
    hash = fnvStep(hash, codeUnit >> 8);
  }
  return hash.toString(16).padStart(16, '0');
}

/** One raw part as a tagged array, with ruby base and reading trimmed. */
function canonicalPart(part: SourcePart): [string, string] | [string, string, string] {
  return part.kind === 'text'
    ? ['text', part.text]
    : ['ruby', part.base.trim(), part.reading.trim()];
}

/**
 * Returns a stable fingerprint of an episode's raw source: the episode title's
 * raw parts first, then every section's paragraph IDs, section identity and raw
 * parts in the fixed order preface, body and afterword. Text parts are untrimmed;
 * ruby base and reading are trimmed; the work title is excluded. It is a change
 * detector, not a security hash; a collision misses a change (TR-28, TR-75).
 */
export function sourceFingerprint(raw: RawEpisode): string {
  const canonical = JSON.stringify([
    raw.episodeTitle.parts.map(canonicalPart),
    ...[raw.preface, raw.body, raw.afterword].flatMap((paragraphs) =>
      paragraphs.map((paragraph) => [
        paragraph.id,
        paragraph.section,
        paragraph.parts.map(canonicalPart),
      ]),
    ),
  ]);
  return fnv1a64(canonical);
}
