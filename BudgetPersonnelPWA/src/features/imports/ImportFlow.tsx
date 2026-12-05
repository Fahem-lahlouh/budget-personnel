import { useCallback, useRef, useState } from 'react'
import { useData } from '@/app/DataContext'
import { useToast } from '@/app/ToastContext'
import { Sheet } from '@/components/Sheet'
import { Card, EmptyState, SectionHeader, TagChip } from '@/components/Card'
import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { AmountInput, DateField } from '@/components/Field'
import { Icon } from '@/design-system/Icon'
import { haptic } from '@/utils/haptics'
import {
  expenseRepository,
  merchantRepository,
  importSessionRepository,
  importedTransactionRepository,
  merchantAliasRepository,
  categorizationRuleRepository,
  categoryRepository,
} from '@/repositories'
import { preprocessImageForOcr, ImageDecodeError } from '@/services/ocr/imagePreprocess'
import { runOcr, OcrCancelledError, type OcrRunHandle } from '@/services/ocr/tesseractClient'
import { parseStatementText, type ParsedLine } from '@/services/ocr/transactionParser'
import { APPLE_PAY_SOURCE, newPayments, parseApplePayLog } from '@/services/ocr/applePayLog'
import { brandKey, normalizeMerchantLabel } from '@/services/ocr/merchantNormalizer'
import { guessCategory, type CategoryIdea } from '@/services/ocr/categoryGuesser'
import { computeFingerprint } from '@/services/ocr/fingerprint'
import { buildExistingFingerprints, isDuplicateFingerprint } from '@/services/ocr/duplicateDetector'
import { proposeCategorization } from '@/services/ocr/categorizationEngine'
import type { ConfidenceLevel, ImportedTransaction, ImportSession } from '@/models/import'
import type { TransactionKind } from '@/models/import'
import { money, monthName } from '@/services/format'
import { makeMonthKey, parseMonthKey } from '@/models/types'
import type { ExpenseType } from '@/models/types'
import './ImportFlow.css'

/**
 * D'où viennent les opérations : une image lue par OCR, ou le journal des
 * paiements Apple Pay que l'iPhone tient lui-même (voir `applePayLog`).
 */
export type ImportSource = 'image' | 'applePay'

interface ImportFlowProps {
  open: boolean
  onClose: () => void
  source?: ImportSource
}

type Step = 'pick' | 'processing' | 'review' | 'saving' | 'error'

interface ReviewRow {
  tempId: string
  rawLine: string
  date: string | null
  label: string
  amount: number | null
  kind: TransactionKind
  /** Date déduite d'un jour relatif (« Mardi », « Hier ») : à vérifier. */
  relativeDate: boolean
  categoryId: string | null
  /** Catégorie devinée qui n'existe pas encore : proposée à la création. */
  newCategory: CategoryIdea | null
  merchantId: string | null
  suggestedMerchantName: string | null
  merchantConfidence: ConfidenceLevel
  categoryConfidence: ConfidenceLevel
  fingerprint: string
  isDuplicate: boolean
  decision: 'valider' | 'ignorer'
  memorize: boolean
  editing: boolean
}

function newTempId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `row-${Math.random()}`
}

/**
 * Seule une dépense est importable : l'app ne modélise pas les revenus (le
 * salaire se règle dans les paramètres du mois). Valider un crédit ici le
 * comptabiliserait comme un débit et fausserait tout le budget — on l'affiche
 * donc, mais on refuse de l'enregistrer.
 */
function canValidateRow(row: ReviewRow): boolean {
  return row.kind === 'depense' && row.categoryId !== null && row.date !== null && !!row.amount && row.amount > 0
}

/**
 * Import de dépenses depuis une photo ou une capture d'écran de relevé
 * bancaire : OCR local (Tesseract.js, aucune image ni texte envoyé où que ce
 * soit), proposition de catégorie/enseigne à partir de ce que l'app a déjà
 * appris, puis un écran de validation ligne à ligne — jamais de dépense créée
 * automatiquement.
 */
export function ImportFlow({ open, onClose, source = 'image' }: ImportFlowProps) {
  const applePay = source === 'applePay'
  const data = useData()
  const { notify } = useToast()

  const [step, setStep] = useState<Step>('pick')
  const [progress, setProgress] = useState(0)
  const [phase, setPhase] = useState<'preparing' | 'reading'>('preparing')
  const [rows, setRows] = useState<ReviewRow[]>([])
  const [sourceLabel, setSourceLabel] = useState('')
  const [failure, setFailure] = useState<{ title: string; message: string; calm?: boolean } | null>(null)
  /** Journal Apple Pay : paiements déjà récupérés, et lignes illisibles. */
  const [knownCount, setKnownCount] = useState(0)
  const [unreadableCount, setUnreadableCount] = useState(0)
  /** Crédits (+) lus sur l'image, écartés : seules les dépenses s'importent. */
  const [creditCount, setCreditCount] = useState(0)
  const [categoryOfferOpen, setCategoryOfferOpen] = useState(false)
  const ocrHandleRef = useRef<OcrRunHandle | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const reset = useCallback(() => {
    setStep('pick')
    setProgress(0)
    setPhase('preparing')
    setRows([])
    setFailure(null)
    setCreditCount(0)
    setKnownCount(0)
    setUnreadableCount(0)
    setCategoryOfferOpen(false)
    ocrHandleRef.current = null
  }, [])

  const fail = useCallback((title: string, message: string, calm = false) => {
    setFailure({ title, message, calm })
    setStep('error')
    ocrHandleRef.current = null
  }, [])

  const close = () => {
    ocrHandleRef.current?.cancel()
    reset()
    onClose()
  }

  const onFileChosen = async (file: File) => {
    setSourceLabel(file.name || 'Capture')
    setStep('processing')
    setPhase('preparing')
    setProgress(0)

    try {
      const processed = await preprocessImageForOcr(file)
      setPhase('reading')
      const handle = runOcr(processed, setProgress)
      ocrHandleRef.current = handle
      const text = await handle.result
      ocrHandleRef.current = null

      const parsed = parseStatementText(text, data.year)
      // L'app ne suit que les dépenses : un crédit signé « + » (remboursement,
      // virement reçu) est écarté d'office, et tout le reste est une dépense —
      // Cartes Apple n'écrit d'ailleurs aucun signe devant ses achats.
      const credits = parsed.filter((line) => line.kind === 'revenu')
      const debits = parsed.filter((line) => line.kind !== 'revenu')
      setCreditCount(credits.length)
      if (parsed.length > 0 && debits.length === 0) {
        fail(
          'Aucune dépense sur cette image',
          'Seuls des crédits (montants précédés d’un « + ») ont été lus. L’app ne suit que les dépenses : le salaire se règle dans le mois.',
        )
        return
      }
      if (parsed.length === 0) {
        fail(
          'Aucune opération reconnue',
          text.trim().length === 0
            ? 'Aucun texte n’a pu être lu sur cette image. Vérifiez qu’elle est nette, bien éclairée et prise droit, sans reflet.'
            : 'Du texte a été lu, mais aucune opération datée avec un montant (ex. « 05/09 CARREFOUR -45,90 » ou « Auchan 18,46 € » suivi de « Mardi »). Cadrez la liste des opérations, dates comprises.',
        )
        return
      }

      await showReview(debits)
    } catch (error) {
      if (error instanceof OcrCancelledError) {
        reset()
        return
      }
      if (error instanceof ImageDecodeError) {
        fail(
          'Image illisible',
          'Ce fichier n’a pas pu être ouvert comme une image. Depuis un iPhone, choisissez la photo dans « Photothèque » plutôt que dans « Choisir un fichier », ou faites une capture d’écran du relevé.',
        )
        return
      }
      fail(
        'La lecture a échoué',
        `Le moteur de lecture s’est interrompu : ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  /**
   * Journal Apple Pay : le fichier est relu en entier à chaque fois, seuls les
   * paiements pas encore récupérés sont proposés.
   */
  const onLogChosen = async (file: File) => {
    setSourceLabel(APPLE_PAY_SOURCE)
    setStep('processing')
    setPhase('reading')
    setProgress(0)
    try {
      const { lines, unreadable } = parseApplePayLog(await file.text())
      setUnreadableCount(unreadable)
      if (lines.length === 0) {
        fail(
          'Aucun paiement dans ce fichier',
          unreadable > 0
            ? `${unreadable} ligne${unreadable > 1 ? 's' : ''} sans date ou sans montant lisible. Chaque ligne doit contenir la date, le montant et le commerçant, séparés par « ; ».`
            : 'Le fichier est vide. Les paiements Apple Pay s’y ajouteront dès que l’automatisation de l’iPhone sera en place.',
        )
        return
      }
      const fresh = newPayments(lines, await importedTransactionRepository.seenRawLines(APPLE_PAY_SOURCE))
      setKnownCount(lines.length - fresh.length)
      if (fresh.length === 0) {
        fail(
          'Aucun nouveau paiement',
          `Les ${lines.length} paiement${lines.length > 1 ? 's' : ''} de ce fichier ${lines.length > 1 ? 'ont' : 'a'} déjà été récupéré${lines.length > 1 ? 's' : ''}. Les prochains s’y ajouteront à chaque paiement Apple Pay.`,
          true,
        )
        return
      }
      await showReview(fresh)
    } catch (error) {
      fail(
        'Fichier illisible',
        `Le fichier n’a pas pu être lu : ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  /** Propose catégorie, enseigne et doublons, puis ouvre l'écran de validation. */
  const showReview = async (debits: ParsedLine[]) => {
    const [rules, aliases, allExpenses, importedFingerprints] = await Promise.all([
      categorizationRuleRepository.all(),
      merchantAliasRepository.all(),
      expenseRepository.all(),
      importedTransactionRepository.allFingerprints(),
    ])
    const existingFingerprints = buildExistingFingerprints(allExpenses, data.merchantName)
    for (const fp of importedFingerprints) existingFingerprints.add(fp)

    const nextRows: ReviewRow[] = debits.map((line) => {
      const proposal = proposeCategorization(line.label, {
        rules,
        aliases,
        merchants: data.merchants,
        expenses: allExpenses,
      })
      // Rien d'appris pour ce libellé : on devine d'après le type de
      // commerce (« Restaurant », « Auchan »…), quitte à proposer une
      // catégorie qui n'existe pas encore.
      const guess = proposal.categoryId ? null : guessCategory(line.label, data.categories)
      const fingerprint = computeFingerprint(line.date, line.amount, line.label)
      const isDuplicate = isDuplicateFingerprint(fingerprint, existingFingerprints)
      const row: ReviewRow = {
        tempId: newTempId(),
        rawLine: line.rawLine,
        date: line.date,
        label: line.label,
        amount: line.amount,
        kind: 'depense',
        relativeDate: line.relativeDate,
        categoryId: proposal.categoryId ?? guess?.categoryId ?? null,
        newCategory: guess?.newCategory ?? null,
        merchantId: proposal.merchantId,
        suggestedMerchantName: proposal.merchantId ? null : proposal.suggestedMerchantName,
        merchantConfidence: proposal.merchantConfidence,
        categoryConfidence: guess?.categoryId ? 'moyenne' : proposal.categoryConfidence,
        fingerprint,
        isDuplicate,
        decision: 'ignorer',
        memorize: true,
        editing: false,
      }
      row.decision = !isDuplicate && canValidateRow(row) ? 'valider' : 'ignorer'
      return row
    })

    setRows(nextRows)
    setStep('review')
    // Des catégories à créer ? On les propose tout de suite, d'un seul « oui ».
    if (nextRows.some((row) => !row.categoryId && row.newCategory)) setCategoryOfferOpen(true)
  }

  const updateRow = (tempId: string, patch: Partial<ReviewRow>) => {
    setRows((current) =>
      current.map((row) => {
        if (row.tempId !== tempId) return row
        const updated = { ...row, ...patch }
        // Une date corrigée à la main n'est plus une déduction à vérifier.
        if (patch.date !== undefined) updated.relativeDate = false
        // Renseigner ce qui manquait vaut sélection : sans cela il faudrait
        // encore toucher « Valider » sur une ligne qu'on vient de compléter.
        if (!canValidateRow(row) && canValidateRow(updated) && !updated.isDuplicate) {
          updated.decision = 'valider'
        }
        return updated
      }),
    )
  }

  const selectableRows = rows.filter((row) => !row.isDuplicate && canValidateRow(row))
  const selectedCount = rows.filter((row) => row.decision === 'valider').length

  const selectAll = () => {
    haptic('light')
    setRows((current) =>
      current.map((row) => (canValidateRow(row) ? { ...row, decision: 'valider' } : row)),
    )
  }
  const hasRelativeDates = rows.some((row) => row.relativeDate)

  /** Catégories proposées à la création, chacune avec les dépenses concernées. */
  const categoryOffers = (() => {
    const byName = new Map<string, { idea: CategoryIdea; labels: string[] }>()
    for (const row of rows) {
      if (row.categoryId || !row.newCategory) continue
      const entry = byName.get(row.newCategory.name) ?? { idea: row.newCategory, labels: [] }
      entry.labels.push(row.label)
      byName.set(row.newCategory.name, entry)
    }
    return [...byName.values()]
  })()

  /** Range une ligne dans une catégorie, et avec elle les lignes du même commerce. */
  const assignCategory = (tempId: string, categoryId: string) => {
    haptic('light')
    setRows((current) => {
      const source = current.find((row) => row.tempId === tempId)
      const brand = source ? brandKey(normalizeMerchantLabel(source.label)) : ''
      return current.map((row) => {
        const sameShop =
          row.tempId === tempId ||
          (!row.categoryId && brand.length >= 3 && brandKey(normalizeMerchantLabel(row.label)) === brand)
        if (!sameShop) return row
        const updated: ReviewRow = { ...row, categoryId, newCategory: null, categoryConfidence: 'haute' }
        if (!updated.isDuplicate && canValidateRow(updated)) updated.decision = 'valider'
        return updated
      })
    })
  }

  /**
   * Crée les catégories proposées (ou retrouve celles qui existent déjà sous
   * ce nom), les applique aux dépenses concernées et les sélectionne.
   */
  const acceptCategoryOffers = async (names?: string[]) => {
    setCategoryOfferOpen(false)
    const wanted = categoryOffers.filter((offer) => !names || names.includes(offer.idea.name))
    if (wanted.length === 0) return
    const created = new Map<string, string>()
    for (const { idea } of wanted) {
      const existing = data.categories.find((category) => category.name.toLowerCase() === idea.name.toLowerCase())
      created.set(idea.name, existing ? existing.id : (await categoryRepository.create(idea.name, idea.icon)).id)
    }
    await data.refresh()
    setRows((current) =>
      current.map((row) => {
        const categoryId = row.newCategory && !row.categoryId ? created.get(row.newCategory.name) : undefined
        if (!categoryId) return row
        const updated: ReviewRow = { ...row, categoryId, newCategory: null, categoryConfidence: 'moyenne' }
        if (!updated.isDuplicate && canValidateRow(updated)) updated.decision = 'valider'
        return updated
      }),
    )
    haptic('success')
    notify(
      wanted.length === 1
        ? `Catégorie « ${wanted[0].idea.name} » ajoutée`
        : `${wanted.length} catégories ajoutées`,
      'success',
    )
  }

  const selectNone = () => {
    haptic('light')
    setRows((current) => current.map((row) => ({ ...row, decision: 'ignorer' })))
  }

  const commit = async () => {
    setStep('saving')
    const importedRows: ImportedTransaction[] = []
    let addedCount = 0
    let totalAmountAdded = 0
    const sessionId = newTempId()
    const addedMonths: string[] = []
    // Deux achats chez un même nouveau commerce ne doivent créer qu'une enseigne.
    const createdMerchants = new Map<string, string>()

    try {
      for (const row of rows) {
        if (row.decision !== 'valider') {
          importedRows.push(toImportedTransaction(row, sessionId, row.isDuplicate ? 'doublon' : 'ignoree', null))
          continue
        }

        let merchantId = row.merchantId
        if (!merchantId && row.suggestedMerchantName) {
          const key = row.suggestedMerchantName.toLowerCase()
          merchantId = createdMerchants.get(key) ?? (await merchantRepository.create(row.suggestedMerchantName)).id
          createdMerchants.set(key, merchantId)
        }

        const expense = await expenseRepository.create({
          date: row.date!,
          categoryId: row.categoryId!,
          merchantId: merchantId ?? '',
          description: row.label,
          amount: row.amount!,
          type: 'variable' as ExpenseType,
          plannedAmount: null,
          status: 'paye',
          note: '',
          confidential: false,
          recurringId: null,
        })
        addedCount += 1
        totalAmountAdded += row.amount!
        addedMonths.push(expense.monthKey)

        if (row.memorize) {
          const normalized = normalizeMerchantLabel(row.label)
          if (merchantId) await merchantAliasRepository.learn(normalized, merchantId)
          if (row.categoryId) {
            await categorizationRuleRepository.learn(normalized, row.categoryId, merchantId)
          }
        }

        importedRows.push(toImportedTransaction(row, sessionId, 'validee', expense.id))
      }

      const session: Omit<ImportSession, 'id'> = {
        createdAt: new Date().toISOString(),
        sourceLabel,
        imageRetained: false,
        detectedCount: rows.length,
        addedCount,
        ignoredCount: rows.filter((r) => r.decision === 'ignorer' && !r.isDuplicate).length,
        duplicateCount: rows.filter((r) => r.isDuplicate).length,
        totalAmountAdded,
        status: 'terminee',
      }
      const created = await importSessionRepository.create(session)
      await importedTransactionRepository.bulkCreate(
        importedRows.map((row) => ({ ...row, sessionId: created.id })),
      )
    } catch (error) {
      // Ne jamais laisser l'écran figé sur « Import en cours… » : on dit ce
      // qui s'est passé, et ce qui a déjà été enregistré le reste.
      await data.refresh()
      setStep('review')
      notify(
        `L’import s’est interrompu${addedCount > 0 ? ` après ${addedCount} dépense${addedCount > 1 ? 's' : ''}` : ''} : ${
          error instanceof Error ? error.message : String(error)
        }`,
        'error',
      )
      return
    }

    await data.refresh()
    notify(importSummary(addedMonths, makeMonthKey(data.year, data.month)), addedCount > 0 ? 'success' : 'neutral')
    close()
  }

  return (
    <Sheet
      open={open}
      title={applePay ? 'Paiements Apple Pay' : 'Importer une image'}
      onClose={close}
      tall={step === 'review'}
      action={
        step === 'review'
          ? { label: `Importer (${selectedCount})`, onClick: () => void commit(), disabled: selectedCount === 0 }
          : undefined
      }
    >
      {step === 'pick' && applePay ? (
        <div className="import-flow__picker">
          <span className="import-flow__picker-icon">
            <Icon name="wallet" size={26} />
          </span>
          <div>
            <p>Choisissez le fichier « Paiements.txt » où votre iPhone note chaque paiement Apple Pay.</p>
            <p className="import-flow__hint">
              Il se trouve dans iCloud Drive, dossier Raccourcis (ou Shortcuts). Seuls les paiements
              pas encore récupérés vous sont proposés, avec leur catégorie.
            </p>
          </div>
          <Button icon={<Icon name="wallet" size={17} />} onClick={() => fileInputRef.current?.click()}>
            Choisir le fichier
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,text/plain"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void onLogChosen(file)
            }}
          />
          <ApplePaySetupGuide />
        </div>
      ) : null}

      {step === 'pick' && !applePay ? (
        <div className="import-flow__picker">
          <span className="import-flow__picker-icon">
            <Icon name="upload" size={26} />
          </span>
          <div>
            <p>Choisissez une capture ou une photo de relevé bancaire.</p>
            <p className="import-flow__hint">
              La lecture se fait entièrement sur cet appareil, hors ligne. Aucune image n’est
              envoyée où que ce soit et rien n’est enregistré tant que vous n’avez pas validé
              chaque opération.
            </p>
          </div>
          <Button
            icon={<Icon name="upload" size={17} />}
            onClick={() => fileInputRef.current?.click()}
          >
            Choisir une image
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void onFileChosen(file)
            }}
          />
        </div>
      ) : null}

      {step === 'error' && failure ? (
        <div className="import-flow__picker">
          <span
            className={`import-flow__picker-icon ${failure.calm ? '' : 'import-flow__picker-icon--warning'}`}
          >
            <Icon name={failure.calm ? 'check' : 'alert'} size={26} />
          </span>
          <div>
            <p>{failure.title}</p>
            <p className="import-flow__hint">{failure.message}</p>
          </div>
          {failure.calm ? (
            <Button onClick={close}>Fermer</Button>
          ) : (
            <Button icon={<Icon name="upload" size={17} />} onClick={() => reset()}>
              {applePay ? 'Choisir un autre fichier' : 'Choisir une autre image'}
            </Button>
          )}
        </div>
      ) : null}

      {step === 'processing' ? (
        <div className="import-flow__progress">
          <div className="import-flow__progress-ring" style={{ '--pct': Math.round(progress * 100) } as React.CSSProperties}>
            <span className="import-flow__progress-inner">{Math.round(progress * 100)}%</span>
          </div>
          <p className="import-flow__progress-label">
            {applePay
              ? 'Lecture des paiements…'
              : phase === 'preparing'
                ? 'Préparation de l’image…'
                : 'Lecture du texte en cours…'}
          </p>
          <Button
            variant="soft"
            onClick={() => {
              ocrHandleRef.current?.cancel()
              reset()
            }}
          >
            Annuler
          </Button>
        </div>
      ) : null}

      {step === 'review' || step === 'saving' ? (
        <div className="stack">
          <div className="review-summary">
            <SectionHeader
              title={
                applePay
                  ? `${rows.length} nouveau${rows.length > 1 ? 'x' : ''} paiement${rows.length > 1 ? 's' : ''}`
                  : `${rows.length} opération${rows.length > 1 ? 's' : ''} détectée${rows.length > 1 ? 's' : ''}`
              }
              subtitle={`${selectedCount} sélectionnée${selectedCount > 1 ? 's' : ''} pour import`}
            />
            <div className="review-summary__actions">
              <Button variant="soft" onClick={selectAll} disabled={selectableRows.length === 0}>
                Tout sélectionner
              </Button>
              <Button variant="ghost" onClick={selectNone}>
                Tout ignorer
              </Button>
            </div>
          </div>

          {knownCount > 0 || unreadableCount > 0 ? (
            <p className="import-flow__hint">
              {[
                knownCount > 0
                  ? `${knownCount} paiement${knownCount > 1 ? 's' : ''} déjà récupéré${knownCount > 1 ? 's' : ''} auparavant, non reproposé${knownCount > 1 ? 's' : ''}.`
                  : '',
                unreadableCount > 0
                  ? `${unreadableCount} ligne${unreadableCount > 1 ? 's' : ''} illisible${unreadableCount > 1 ? 's' : ''} ignorée${unreadableCount > 1 ? 's' : ''}.`
                  : '',
              ]
                .filter(Boolean)
                .join(' ')}
            </p>
          ) : null}

          {creditCount > 0 ? (
            <p className="import-flow__hint">
              {creditCount === 1
                ? '1 crédit (montant en « + ») a été écarté : seules les dépenses s’importent.'
                : `${creditCount} crédits (montants en « + ») ont été écartés : seules les dépenses s’importent.`}
            </p>
          ) : null}

          {categoryOffers.length > 0 && !categoryOfferOpen ? (
            <div className="review-bulk">
              <p className="import-flow__hint">
                {categoryOffers.length === 1
                  ? `Catégorie proposée : « ${categoryOffers[0].idea.name} ».`
                  : `Catégories proposées : ${categoryOffers.map((offer) => `« ${offer.idea.name} »`).join(', ')}.`}
              </p>
              <Button variant="soft" onClick={() => void acceptCategoryOffers()}>
                Ajouter
              </Button>
            </div>
          ) : null}

          {hasRelativeDates ? (
            <p className="import-flow__hint">
              Les jours écrits en toutes lettres (« Mardi », « Hier »…) ont été convertis en dates à
              partir d’aujourd’hui. Si la capture est plus ancienne, corrigez-les avec « Modifier ».
            </p>
          ) : null}

          {/* Au tout premier import, l'app n'a encore rien appris : aucune ligne
              n'a de catégorie, donc aucune n'est importable. Sans un mot
              d'explication, l'écran semble bloqué. */}
          {rows.some((row) => !row.categoryId) ? (
            <p className="import-flow__hint">
              Touchez une catégorie sous chaque dépense restante : elle sera retenue, et ce
              commerce sera reconnu tout seul la prochaine fois.
            </p>
          ) : null}

          {rows.length === 0 ? (
            <Card>
              <EmptyState icon={<Icon name="upload" size={26} />} title="Rien à importer" message="" />
            </Card>
          ) : (
            <ul className="review-list">
              {rows.map((row) => (
                <ReviewRowCard
                  key={row.tempId}
                  row={row}
                  onChange={(patch) => updateRow(row.tempId, patch)}
                  onPickCategory={(categoryId) => assignCategory(row.tempId, categoryId)}
                  onCreateCategory={(name) => void acceptCategoryOffers([name])}
                />
              ))}
            </ul>
          )}

          <ConfirmDialog
            open={categoryOfferOpen && categoryOffers.length > 0}
            title={
              categoryOffers.length === 1
                ? `Ajouter la catégorie « ${categoryOffers[0]?.idea.name} » ?`
                : `Ajouter ${categoryOffers.length} catégories ?`
            }
            message={`${categoryOffers
              .map((offer) => `« ${offer.idea.name} » pour ${offer.labels.join(', ')}`)
              .join(' ; ')}. ${
              categoryOffers.length === 1 ? 'Elle sera ajoutée' : 'Elles seront ajoutées'
            } à vos catégories et appliquée${categoryOffers.length === 1 ? '' : 's'} à ces dépenses.`}
            confirmLabel="Ajouter"
            destructive={false}
            onConfirm={() => void acceptCategoryOffers()}
            onCancel={() => setCategoryOfferOpen(false)}
          />

          <div className="import-flow__footer">
            <Button block onClick={() => void commit()} disabled={selectedCount === 0 || step === 'saving'}>
              {step === 'saving' ? 'Import en cours…' : `Importer ${selectedCount} dépense${selectedCount > 1 ? 's' : ''}`}
            </Button>
          </div>
        </div>
      ) : null}
    </Sheet>
  )
}

/**
 * Mode d'emploi pour l'iPhone, affiché sous le bouton : l'app ne peut pas
 * créer l'automatisation elle-même, c'est l'utilisateur qui la pose une fois
 * dans l'app Raccourcis.
 */
function ApplePaySetupGuide() {
  return (
    <details className="import-flow__setup">
      <summary>Première fois : préparer l’iPhone (2 minutes)</summary>
      <ol>
        <li>
          Ouvrez l’app <b>Raccourcis</b>, onglet <b>Automatisation</b>, puis touchez <b>+</b>.
        </li>
        <li>
          Choisissez <b>Transaction</b>. Sélectionnez vos cartes, gardez toutes les catégories,
          choisissez <b>Exécuter immédiatement</b>, puis <b>Suivant</b>.
        </li>
        <li>
          Touchez <b>Nouveau raccourci vide</b>, puis ajoutez l’action <b>Ajouter au fichier texte</b>.
        </li>
        <li>
          Dans le texte, insérez les variables <b>Date actuelle</b>, <b>Montant</b> et{' '}
          <b>Commerçant</b> (ces deux dernières dans <b>Entrée du raccourci</b>), séparées par{' '}
          <b>;</b> — par exemple <code>Date actuelle ; Montant ; Commerçant</code>.
        </li>
        <li>
          Comme fichier, indiquez <b>Paiements.txt</b>, laissez <b>Nouvelle ligne</b> activé, puis
          touchez <b>OK</b>.
        </li>
      </ol>
      <p>
        Ensuite, chaque paiement Apple Pay ajoute une ligne au fichier, sans rien vous demander.
        Revenez ici quand vous voulez : les nouveaux paiements s’ajoutent en deux touches.
      </p>
    </details>
  )
}

/**
 * « 6 dépenses importées », complété du mois où elles sont rangées quand ce
 * n'est pas celui affiché — sans quoi on les cherche en vain dans la liste.
 */
function importSummary(monthKeys: string[], displayedKey: string): string {
  const count = monthKeys.length
  if (count === 0) return 'Import terminé, aucune dépense ajoutée'
  const head = `${count} dépense${count > 1 ? 's' : ''} importée${count > 1 ? 's' : ''}`
  if (monthKeys.every((key) => key === displayedKey)) return head

  const perMonth = new Map<string, number>()
  for (const key of monthKeys) perMonth.set(key, (perMonth.get(key) ?? 0) + 1)
  const parts = [...perMonth.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([key, n]) => `${n} en ${monthName(parseMonthKey(key).month).toLowerCase()}`)
  return `${head} : ${parts.join(', ')}`
}

function toImportedTransaction(
  row: ReviewRow,
  sessionId: string,
  status: ImportedTransaction['status'],
  createdExpenseId: string | null,
): ImportedTransaction {
  return {
    id: row.tempId,
    sessionId,
    rawLine: row.rawLine,
    date: row.date,
    label: row.label,
    amount: row.amount,
    kind: row.kind,
    categoryId: row.categoryId,
    merchantId: row.merchantId,
    suggestedMerchantName: row.suggestedMerchantName,
    confidence: {
      date: !row.date ? 'faible' : row.relativeDate ? 'moyenne' : 'haute',
      amount: row.amount ? 'haute' : 'faible',
      merchant: row.merchantConfidence,
      category: row.categoryConfidence,
    },
    status,
    fingerprint: row.fingerprint,
    duplicateOfExpenseId: null,
    createdExpenseId,
  }
}

function ReviewRowCard({
  row,
  onChange,
  onPickCategory,
  onCreateCategory,
}: {
  row: ReviewRow
  onChange: (patch: Partial<ReviewRow>) => void
  onPickCategory: (categoryId: string) => void
  onCreateCategory: (name: string) => void
}) {
  const data = useData()
  const categoryName = row.categoryId ? data.categoryName(row.categoryId) : undefined
  const merchantName = row.merchantId ? data.merchantName(row.merchantId) : row.suggestedMerchantName

  const toggleDecision = () => {
    haptic('light')
    onChange({ decision: row.decision === 'valider' ? 'ignorer' : 'valider' })
  }

  return (
    <li
      className={`review-row ${row.isDuplicate ? 'review-row--duplicate' : ''} ${row.decision === 'ignorer' && row.categoryId ? 'review-row--ignored' : ''}`}
    >
      <div className="review-row__head">
        <div>
          <div className="review-row__label">{row.label}</div>
          <div className="review-row__badges">
            {row.isDuplicate ? <TagChip label="Doublon probable" tone="warning" /> : null}
            {row.relativeDate ? <TagChip label="Date déduite" tone="neutral" /> : null}
          </div>
        </div>
        <span className="tnum" style={{ fontWeight: 700 }}>
          {row.amount !== null ? money(row.amount) : '—'}
        </span>
      </div>

      <div className="review-row__meta">
        <span>{row.date ?? 'Date inconnue'}</span>
        <span>·</span>
        <span>{categoryName ?? 'Catégorie à choisir'}</span>
        {merchantName ? (
          <>
            <span>·</span>
            <span>{merchantName}</span>
          </>
        ) : null}
      </div>

      {/* Sans catégorie, on la choisit d'un geste, ici même — sans ouvrir de
          formulaire. Une catégorie devinée mais absente des Réglages vient en
          tête, prête à être créée. */}
      {!row.categoryId ? (
        <div className="review-picker" role="group" aria-label={`Catégorie pour ${row.label}`}>
          {row.newCategory ? (
            <button
              type="button"
              className="review-picker__chip review-picker__chip--new"
              onClick={() => onCreateCategory(row.newCategory!.name)}
            >
              + {row.newCategory.name}
            </button>
          ) : null}
          {data.categories.map((category) => (
            <button
              key={category.id}
              type="button"
              className="review-picker__chip"
              onClick={() => onPickCategory(category.id)}
            >
              {category.name}
            </button>
          ))}
        </div>
      ) : null}

      <div className="review-row__actions">
        <Button variant="soft" onClick={() => onChange({ editing: !row.editing })}>
          {row.editing ? 'Fermer' : 'Modifier'}
        </Button>
        {canValidateRow(row) ? (
          <Button variant={row.decision === 'valider' ? 'danger' : 'primary'} onClick={toggleDecision}>
            {row.decision === 'valider' ? 'Ignorer' : 'Valider'}
          </Button>
        ) : null}
      </div>

      {row.editing ? (
        <div className="review-row__form">
          <AmountInput label="Montant" value={row.amount ?? 0} onChange={(value) => onChange({ amount: value })} />
          <DateField label="Date" value={row.date ?? ''} onChange={(value) => onChange({ date: value })} />

          <div className="field">
            <label className="field__label" htmlFor={`cat-${row.tempId}`}>
              Catégorie
            </label>
            <select
              id={`cat-${row.tempId}`}
              className="field__input"
              value={row.categoryId ?? ''}
              onChange={(event) => onChange({ categoryId: event.target.value || null })}
            >
              <option value="">Sans catégorie</option>
              {data.categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="field__label" htmlFor={`mer-${row.tempId}`}>
              Enseigne
            </label>
            <select
              id={`mer-${row.tempId}`}
              className="field__input"
              value={row.merchantId ?? ''}
              onChange={(event) =>
                onChange({ merchantId: event.target.value || null, suggestedMerchantName: null })
              }
            >
              <option value="">
                {row.suggestedMerchantName ? `Nouvelle : ${row.suggestedMerchantName}` : 'Aucune'}
              </option>
              {data.merchants.map((merchant) => (
                <option key={merchant.id} value={merchant.id}>
                  {merchant.name}
                </option>
              ))}
            </select>
          </div>

          <label className="review-row__memorize">
            <input
              type="checkbox"
              checked={row.memorize}
              onChange={(event) => onChange({ memorize: event.target.checked })}
            />
            Mémoriser ce choix pour les libellés similaires
          </label>
        </div>
      ) : null}
    </li>
  )
}
