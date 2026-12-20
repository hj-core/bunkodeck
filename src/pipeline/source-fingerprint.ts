import type { Episode, ParagraphPart } from '@/domain/translation';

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

/** One part as a tagged array, so different part sequences cannot concatenate alike. */
function canonicalPart(part: ParagraphPart): string[] {
  return part.kind === 'text' ? ['text', part.text] : ['ruby', part.base, part.reading];
}

/**
 * Returns a stable fingerprint of an episode's body source: its paragraph IDs
 * and parts in document order. The title is excluded. It is a change detector,
 * not a security hash; a collision misses a change (TR-28).
 */
export function sourceFingerprint(episode: Episode): string {
  const canonical = JSON.stringify(
    episode.paragraphs.map((paragraph) => [paragraph.id, paragraph.parts.map(canonicalPart)]),
  );
  return fnv1a64(canonical);
}
