// Entry for mod/hooks/speller.mjs: nspell with the en dictionary built in, for
// the mod (which has no Node to read files with). Rebuild after updating either:
//   cd eval && npx esbuild@0.24.0 speller-entry.mjs --bundle --format=esm --platform=neutral \
//     --main-fields=main --loader:.aff=text --loader:.dic=text --legal-comments=inline --outfile=../mod/hooks/speller.mjs
import nspell from 'nspell'
import aff from './node_modules/dictionary-en/index.aff'
import dic from './node_modules/dictionary-en/index.dic'

let made
/** The en speller, made on first use (parsing the dictionary takes a moment). */
export function speller() {
  made ??= nspell(aff, dic)
  return made
}
