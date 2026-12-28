/**
 * `event.key`, except that a letter outside the Latin alphabet becomes the Latin letter of its
 * key, in the case the layout typed. Follows latinLetterKey in apps/web/src/lib/surfaceShortcutKey.ts.
 */
export function latinLetterKey(
  event: Pick<KeyboardEvent, "key" | "code" | "shiftKey" | "getModifierState">,
): string {
  const { key } = event;
  // Latin layouts such as Dvorak and AZERTY keep what they type.
  if (!/^[\p{L}\p{M}]+$/u.test(key) || /\p{Script=Latin}/u.test(key)) return key;
  const letter = event.code.match(/^Key([A-Z])$/)?.[1];
  if (letter === undefined || event.getModifierState("AltGraph")) return key;
  const lower = key.toLowerCase();
  // Scripts without case, such as Hebrew, follow Shift and Caps Lock.
  const upper =
    lower === key.toUpperCase()
      ? event.shiftKey !== event.getModifierState("CapsLock")
      : lower !== key;
  return upper ? letter : letter.toLowerCase();
}
