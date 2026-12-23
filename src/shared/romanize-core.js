"use strict";

// Lightweight offline Japanese (Hiragana/Katakana -> Hepburn) & Korean (Hangul -> Revised Romanization)
// romanizer for the Lyrics drawer. Leaves Latin/English lines unchanged.

const HIRA_DIGRAPHS = {
  きゃ: "kya", きゅ: "kyu", きょ: "kyo", ぎゃ: "gya", ぎゅ: "gyu", ぎょ: "gyo",
  しゃ: "sha", しゅ: "shu", しょ: "sho", じゃ: "ja", じゅ: "ju", じょ: "jo",
  ちゃ: "cha", ちゅ: "chu", ちょ: "cho", にゃ: "nya", にゅ: "nyu", にょ: "nyo",
  ひゃ: "hya", ひゅ: "hyu", ひょ: "hyo", びゃ: "bya", びゅ: "byu", びょ: "byo",
  ぴゃ: "pya", ぴゅ: "pyu", ぴょ: "pyo", みゃ: "mya", みゅ: "myu", みょ: "myo",
  りゃ: "rya", りゅ: "ryu", りょ: "ryo", ふぁ: "fa", ふぃ: "fi", ふぇ: "fe", ふぉ: "fo",
  てぃ: "ti", でぃ: "di", ゔぁ: "va", ゔぃ: "vi", ゔぇ: "ve", ゔぉ: "vo",
};

const HIRA_SINGLE = {
  あ: "a", い: "i", う: "u", え: "e", お: "o",
  か: "ka", き: "ki", く: "ku", け: "ke", こ: "ko",
  が: "ga", ぎ: "gi", ぐ: "gu", げ: "ge", ご: "go",
  さ: "sa", し: "shi", す: "su", せ: "se", そ: "so",
  ざ: "za", じ: "ji", ず: "zu", ぜ: "ze", ぞ: "zo",
  た: "ta", ち: "chi", つ: "tsu", て: "te", と: "to",
  だ: "da", ぢ: "ji", づ: "zu", で: "de", ど: "do",
  な: "na", に: "ni", ぬ: "nu", ね: "ne", の: "no",
  は: "ha", ひ: "hi", ふ: "fu", へ: "he", ほ: "ho",
  ば: "ba", び: "bi", ぶ: "bu", べ: "be", ぼ: "bo",
  ぱ: "pa", ぴ: "pi", ぷ: "pu", ぺ: "pe", ぽ: "po",
  ま: "ma", み: "mi", む: "mu", め: "me", も: "mo",
  や: "ya", ゆ: "yu", よ: "yo",
  ら: "ra", り: "ri", る: "ru", れ: "re", ろ: "ro",
  わ: "wa", ゐ: "wi", ゑ: "we", を: "o", ん: "n",
  ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o",
  ゃ: "ya", ゅ: "yu", ょ: "yo", ゔ: "vu",
};

const HANGUL_INITIAL = [
  "g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p", "h",
];
const HANGUL_MEDIAL = [
  "a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we", "wi", "yu", "eu", "ui", "i",
];
const HANGUL_FINAL = [
  "", "k", "k", "k", "n", "n", "n", "t", "l", "k", "m", "p", "l", "l", "p", "l", "m", "p", "p", "t", "t", "ng", "t", "t", "k", "t", "p", "t",
];

function katakanaToHiragana(ch) {
  const code = ch.charCodeAt(0);
  if (code >= 0x30a1 && code <= 0x30f6) {
    return String.fromCharCode(code - 0x60);
  }
  return ch;
}

function hasRomanizableScript(text) {
  if (typeof text !== "string" || !text) return false;
  return /[\u3040-\u30ff\uac00-\ud7a3]/.test(text);
}

function romanizeLine(text) {
  if (typeof text !== "string" || !text || !hasRomanizableScript(text)) return "";
  let normalized = "";
  for (let i = 0; i < text.length; i++) {
    normalized += katakanaToHiragana(text[i]);
  }

  let out = "";
  let doubleNext = false;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const code = ch.charCodeAt(0);

    // Korean Hangul syllable block (U+AC00..U+D7A3)
    if (code >= 0xac00 && code <= 0xd7a3) {
      const idx = code - 0xac00;
      const ini = Math.floor(idx / 588);
      const med = Math.floor((idx % 588) / 28);
      const fin = idx % 28;
      out += HANGUL_INITIAL[ini] + HANGUL_MEDIAL[med] + HANGUL_FINAL[fin];
      doubleNext = false;
      continue;
    }

    // Japanese sokuon (small tsu doubles following consonant)
    if (ch === "っ") {
      doubleNext = true;
      continue;
    }

    // Prolonged sound mark (katakana choonpu)
    if (ch === "ー") {
      const last = out.slice(-1);
      if ("aeiou".includes(last)) out += last;
      continue;
    }

    // Digraph check (e.g. きゃ, しょ)
    const pair = normalized.slice(i, i + 2);
    let rom = HIRA_DIGRAPHS[pair];
    if (rom) {
      i += 1;
    } else {
      rom = HIRA_SINGLE[ch];
    }

    if (rom !== undefined) {
      if (doubleNext && rom.length > 0 && /^[bcdfghjklmnpqrstvwxyz]/.test(rom)) {
        out += rom[0] === "c" && rom.startsWith("ch") ? "t" : rom[0];
      }
      doubleNext = false;
      out += rom;
    } else {
      doubleNext = false;
      out += ch;
    }
  }

  const trimmed = out.replace(/\s+/g, " ").trim();
  return trimmed && trimmed !== text.trim() ? trimmed : "";
}

module.exports = {
  hasRomanizableScript,
  romanizeLine,
};
