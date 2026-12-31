/**
 * Value to send for an optional field that an admin may empty.
 *
 * `null` tells the API to remove the saved value, so it is sent only when there
 * was one and the admin blanked it. A field that was empty and stays empty sends
 * `undefined`, which leaves it out of the request.
 */
export function clearable(input: string, saved: string | number | null | undefined): string | null | undefined;
export function clearable<T>(
  input: string,
  saved: string | number | null | undefined,
  parse: (value: string) => T
): T | null | undefined;
export function clearable(
  input: string,
  saved: string | number | null | undefined,
  parse: (value: string) => unknown = (value) => value
) {
  const value = input.trim();
  if (value) return parse(value);
  return saved === undefined || saved === null || saved === "" ? undefined : null;
}
