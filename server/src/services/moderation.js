// Filtre automatique des textes libres (commentaires, adresses, descriptions de dons).
// Exigence App Store (règle 1.2 — contenu généré par les utilisateurs) : les insultes
// et propos haineux les plus courants sont masqués avant enregistrement. La modération
// humaine reste assurée par les administrateurs (signalement d'abus, blocage de compte).

const BLOCKED_WORDS = [
  // Insultes courantes (FR)
  "connard", "connasse", "salope", "salaud", "pute", "putain", "encule", "enculer", "batard",
  "fdp", "ntm", "nique", "niquer", "pd", "pede", "tapette", "gouine", "bougnoule", "negro",
  "bicot", "youpin", "raton", "chintok", "sale arabe", "sale noir", "sale juif",
  // Insultes courantes (EN)
  "fuck", "fucking", "motherfucker", "bitch", "cunt", "nigger", "nigga", "faggot", "retard", "whore"
];

const normalize = (text) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Mot entier, pluriel / féminin tolérés (s, e, es, x).
const pattern = new RegExp(
  `(^|[^a-z0-9])(${BLOCKED_WORDS.map((w) => escape(normalize(w)).replace(/ /g, "\\s+")).join("|")})(s|e|es|x)?(?=$|[^a-z0-9])`,
  "gi"
);

export function cleanText(value) {
  if (typeof value !== "string" || !value) return value;
  const normalized = normalize(value);
  // La normalisation (NFD + suppression des accents) garde la même longueur,
  // ce qui permet de masquer les mêmes positions dans le texte d'origine.
  if (normalized.length !== value.length) {
    return normalized.replace(pattern, (match, before) => before + "*".repeat(match.length - before.length));
  }
  let result = value;
  for (const m of normalized.matchAll(pattern)) {
    const start = m.index + m[1].length;
    const end = m.index + m[0].length;
    result = result.slice(0, start) + "*".repeat(end - start) + result.slice(end);
  }
  return result;
}

export function containsBlockedWords(value) {
  if (typeof value !== "string" || !value) return false;
  pattern.lastIndex = 0;
  const found = pattern.test(normalize(value));
  pattern.lastIndex = 0;
  return found;
}
