import { parseStatementDate } from './amountParser'

/**
 * Repérage des dates dans le texte OCR d'une capture bancaire, sous toutes les
 * formes qu'on y croise :
 *
 * - chiffrées : `26/11/26`, `26/11`, `2026-11-26` (relevés, applications) ;
 * - en toutes lettres : `26 nov.`, `1er décembre 2026`, `Lundi 30 novembre` ;
 * - relatives : `Aujourd'hui`, `Hier`, `Mardi`, `Il y a 2 heures` — c'est ainsi
 *   que Cartes Apple (Wallet) et beaucoup d'applications datent les
 *   opérations des derniers jours. Elles sont converties à partir du jour de
 *   référence (aujourd'hui), et signalées comme telles pour que l'écran de
 *   validation invite à vérifier.
 */

export interface DateMatch {
  /** Texte exact de la date dans la ligne, à retirer du libellé. */
  text: string
  /** Date ISO `aaaa-mm-jj`. */
  date: string
  /** Date déduite d'un jour relatif (« Mardi », « Hier ») plutôt qu'écrite. */
  relative: boolean
  /** La ligne ne contient rien d'autre que cette date (en-tête, ligne de date). */
  standalone: boolean
}

const NUMERIC_DATE = /\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}(?:\/\d{2,4})?/

/**
 * `26 nov.`, `1er décembre 2026`… Le mois ne doit pas être suivi d'une lettre :
 * « 12 marseille » n'est pas un 12 mars.
 */
const MONTH_NAME_DATE =
  /\b(\d{1,2})(?:er)?\s+(janv(?:ier)?|f[ée]vr?(?:ier)?|mars|avr(?:il)?|mai|juin|juil(?:let)?|ao[uû]t|sept?(?:embre)?|oct(?:obre)?|nov(?:embre)?|d[ée]c(?:embre)?)\.?(?:\s+(\d{4}))?(?![\p{L}])/iu

const WEEKDAYS: Record<string, number> = {
  dimanche: 0,
  lundi: 1,
  mardi: 2,
  mercredi: 3,
  jeudi: 4,
  vendredi: 5,
  samedi: 6,
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
}

const WEEKDAY_WORD = new RegExp(`\\b(?:${Object.keys(WEEKDAYS).join('|')})\\b`, 'g')

/** Mots qui accompagnent une date sans rien dire de l'opération. */
const FILLER_WORDS = /\b(?:le|du|au|a|en|attente|cours|et)\b/g

const TIME = /\b\d{1,2}\s?[:h]\s?\d{2}\b/g

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
}

function toIso(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function daysBefore(today: Date, days: number): string {
  return toIso(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days))
}

function monthNumber(word: string): number | null {
  const key = normalize(word)
  if (key.startsWith('juin')) return 6
  if (key.startsWith('juil')) return 7
  const byPrefix: Record<string, number> = {
    jan: 1,
    fev: 2,
    mar: 3,
    avr: 4,
    mai: 5,
    aou: 8,
    sep: 9,
    oct: 10,
    nov: 11,
    dec: 12,
  }
  return byPrefix[key.slice(0, 3)] ?? null
}

/**
 * Une date écrite sans année prend l'année de référence — sauf si cela la
 * placerait dans le futur : « 28/12 » lu le 2 janvier est celui de l'an passé.
 */
function settleYearless(iso: string, today: Date): string {
  if (iso <= toIso(today)) return iso
  const year = Number.parseInt(iso.slice(0, 4), 10)
  if (year !== today.getFullYear()) return iso
  return `${year - 1}${iso.slice(4)}`
}

/**
 * Nombre de jours écoulés pour une expression relative occupant toute la
 * ligne, `null` si la ligne n'en est pas une. Exiger la ligne entière évite de
 * prendre « Samedi Boulangerie » ou un libellé contenant « hier » pour une date.
 */
function relativeDaysAgo(line: string, today: Date): number | null {
  const text = normalize(line)
    .replace(TIME, ' ')
    .replace(/\b(?:en attente|en cours)\b/g, ' ')
    .replace(/[·•,;|>›»\-–—.()]/g, ' ')
    .replace(/\s+a\s*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return null

  if (/^(?:aujourdhui|aujourd hui|today|a linstant|maintenant|just now)$/.test(text)) return 0
  if (/^(?:hier|yesterday)$/.test(text)) return 1
  if (/^avant hier$/.test(text)) return 2

  if (/^il y a (?:\d+|une?|quelques) (?:s|sec|secondes?|mn|min|minutes?|h|heures?)$/.test(text)) return 0
  if (/^\d+ ?(?:min|mins|minutes?|h|hrs?|hours?) ago$/.test(text)) return 0

  const daysAgo = /^il y a (\d+|un) jours?$/.exec(text)
  if (daysAgo) return daysAgo[1] === 'un' ? 1 : Number.parseInt(daysAgo[1], 10)

  const weekday = /^(\p{L}+)(?: dernier)?$/u.exec(text)
  if (weekday && weekday[1] in WEEKDAYS) {
    // Le jour nommé le plus récent, aujourd'hui exclu : « Mardi » lu un jeudi
    // est l'avant-veille ; lu un mardi, c'est celui de la semaine passée.
    const diff = (today.getDay() - WEEKDAYS[weekday[1]] + 7) % 7
    return diff === 0 ? 7 : diff
  }

  return null
}

/** Rien d'autre qu'une date dans la ligne : jour de la semaine, heure, liaisons. */
function isStandalone(line: string, dateText: string): boolean {
  const rest = normalize(line.replace(dateText, ' '))
    .replace(TIME, ' ')
    .replace(WEEKDAY_WORD, ' ')
    .replace(FILLER_WORDS, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
  return rest.length === 0
}

export function findDateInLine(line: string, referenceYear: number, today: Date): DateMatch | null {
  const numeric = NUMERIC_DATE.exec(line)
  if (numeric) {
    const parsed = parseStatementDate(numeric[0], referenceYear)
    if (parsed) {
      const yearless = /^\d{2}\/\d{2}$/.test(numeric[0])
      return {
        text: numeric[0],
        date: yearless ? settleYearless(parsed, today) : parsed,
        relative: false,
        standalone: isStandalone(line, numeric[0]),
      }
    }
  }

  const named = MONTH_NAME_DATE.exec(line)
  if (named) {
    const [text, dayText, monthText, yearText] = named
    const day = Number.parseInt(dayText, 10)
    const month = monthNumber(monthText)
    if (month && day >= 1 && day <= 31) {
      const year = yearText ? Number.parseInt(yearText, 10) : referenceYear
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      return {
        text,
        date: yearText ? iso : settleYearless(iso, today),
        relative: false,
        standalone: isStandalone(line, text),
      }
    }
  }

  const daysAgo = relativeDaysAgo(line, today)
  if (daysAgo !== null) {
    return { text: line, date: daysBefore(today, daysAgo), relative: true, standalone: true }
  }

  return null
}
