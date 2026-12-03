/**
 * Name order people expect: accents sort with their letter (Ć with C, É with E), case is ignored,
 * and numbers compare as numbers ("Unit 2" before "Unit 10"). Postgres's lower() sorts by byte,
 * which puts every accented name after Z.
 */
const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
export const byName = <T>(key: (x: T) => string) => (a: T, b: T) => collator.compare(key(a), key(b));
