import { useCallback, useRef, useState } from 'react'
import { useData } from '@/app/DataContext'
import { useToast } from '@/app/ToastContext'
import { Sheet } from '@/components/Sheet'
import { Card, EmptyState, SectionHeader, TagChip } from '@/components/Card'
import { Button } from '@/components/Button'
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
} from '@/repositories'
import { preprocessImageForOcr, ImageDecodeError } from '@/services/ocr/imagePreprocess'
import { runOcr, OcrCancelledError, type OcrRunHandle } from '@/services/ocr/tesseractClient'
import { parseStatementText } from '@/services/ocr/transactionParser'
import { normalizeMerchantLabel } from '@/services/ocr/merchantNormalizer'
import { computeFingerprint } from '@/services/ocr/fingerprint'
import { buildExistingFingerprints, isDuplicateFingerprint } from '@/services/ocr/duplicateDetector'
import { proposeCategorization } from '@/services/ocr/categorizationEngine'
import type { ConfidenceLevel, ImportedTransaction, ImportSession } from '@/models/import'
import type { TransactionKind } from '@/models/import'
import { money } from '@/services/format'
import type { ExpenseType } from '@/models/types'
import './ImportFlow.css'

interface ImportFlowProps {
  open: boolean
  onClose: () => void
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
export function ImportFlow({ open, onClose }: ImportFlowProps) {
  const data = useData()
  const { notify } = useToast()

  const [step, setStep] = useState<Step>('pick')
  const [progress, setProgress] = useState(0)
  const [phase, setPhase] = useState<'preparing' | 'reading'>('preparing')
  const [rows, setRows] = useState<ReviewRow[]>([])
  const [sourceLabel, setSourceLabel] = useState('')
  const [failure, setFailure] = useState<{ title: string; message: string } | null>(null)
  const ocrHandleRef = useRef<OcrRunHandle | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const reset = useCallback(() => {
    setStep('pick')
    setProgress(0)
    setPhase('preparing')
    setRows([])
    setFailure(null)
    ocrHandleRef.current = null
  }, [])

  const fail = useCallback((title: string, message: string) => {
    setFailure({ title, message })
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
      if (parsed.length === 0) {
        fail(
          'Aucune opération reconnue',
          text.trim().length === 0
            ? 'Aucun texte n’a pu être lu sur cette image. Vérifiez qu’elle est nette, bien éclairée et prise droit, sans reflet.'
            : 'Du texte a été lu, mais aucune opération datée avec un montant (ex. « 05/09 CARREFOUR -45,90 » ou « Auchan 18,46 € » suivi de « Mardi »). Cadrez la liste des opérations, dates comprises.',
        )
        return
      }

      const [rules, aliases, allExpenses, importedFingerprints] = await Promise.all([
        categorizationRuleRepository.all(),
        merchantAliasRepository.all(),
        expenseRepository.all(),
        importedTransactionRepository.allFingerprints(),
      ])
      const existingFingerprints = buildExistingFingerprints(allExpenses, data.merchantName)
      for (const fp of importedFingerprints) existingFingerprints.add(fp)

      const nextRows: ReviewRow[] = parsed.map((line) => {
        const proposal = proposeCategorization(line.label, {
          rules,
          aliases,
          merchants: data.merchants,
          expenses: allExpenses,
        })
        const fingerprint = computeFingerprint(line.date, line.amount, line.label)
        const isDuplicate = isDuplicateFingerprint(fingerprint, existingFingerprints)
        const row: ReviewRow = {
          tempId: newTempId(),
          rawLine: line.rawLine,
          date: line.date,
          label: line.label,
          amount: line.amount,
          kind: line.kind,
          relativeDate: line.relativeDate,
          categoryId: proposal.categoryId,
          merchantId: proposal.merchantId,
          suggestedMerchantName: proposal.merchantId ? null : proposal.suggestedMerchantName,
          merchantConfidence: proposal.merchantConfidence,
          categoryConfidence: proposal.categoryConfidence,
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
  // Cartes Apple et nombre d'applications n'écrivent pas le signe des achats :
  // l'app ne tranche pas seule, mais un geste suffit à les déclarer tous.
  const unsignedCount = rows.filter((row) => row.kind === 'inconnu').length
  const hasRelativeDates = rows.some((row) => row.relativeDate)
  const markUnsignedAsExpenses = () => {
    haptic('light')
    setRows((current) =>
      current.map((row) => {
        if (row.kind !== 'inconnu') return row
        const updated: ReviewRow = { ...row, kind: 'depense' }
        if (!updated.isDuplicate && canValidateRow(updated)) updated.decision = 'valider'
        return updated
      }),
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

    for (const row of rows) {
      if (row.decision !== 'valider') {
        importedRows.push(toImportedTransaction(row, sessionId, row.isDuplicate ? 'doublon' : 'ignoree', null))
        continue
      }

      let merchantId = row.merchantId
      if (!merchantId && row.suggestedMerchantName) {
        const created = await merchantRepository.create(row.suggestedMerchantName)
        merchantId = created.id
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

    await data.refresh()
    notify(addedCount > 0 ? `${addedCount} dépense${addedCount > 1 ? 's' : ''} importée${addedCount > 1 ? 's' : ''}` : 'Import terminé, aucune dépense ajoutée')
    close()
  }

  return (
    <Sheet
      open={open}
      title="Importer une image"
      onClose={close}
      tall={step === 'review'}
      action={
        step === 'review'
          ? { label: `Importer (${selectedCount})`, onClick: () => void commit(), disabled: selectedCount === 0 }
          : undefined
      }
    >
      {step === 'pick' ? (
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
          <span className="import-flow__picker-icon import-flow__picker-icon--warning">
            <Icon name="alert" size={26} />
          </span>
          <div>
            <p>{failure.title}</p>
            <p className="import-flow__hint">{failure.message}</p>
          </div>
          <Button icon={<Icon name="upload" size={17} />} onClick={() => reset()}>
            Choisir une autre image
          </Button>
        </div>
      ) : null}

      {step === 'processing' ? (
        <div className="import-flow__progress">
          <div className="import-flow__progress-ring" style={{ '--pct': Math.round(progress * 100) } as React.CSSProperties}>
            <span className="import-flow__progress-inner">{Math.round(progress * 100)}%</span>
          </div>
          <p className="import-flow__progress-label">
            {phase === 'preparing' ? 'Préparation de l’image…' : 'Lecture du texte en cours…'}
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
              title={`${rows.length} opération${rows.length > 1 ? 's' : ''} détectée${rows.length > 1 ? 's' : ''}`}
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

          {unsignedCount > 0 ? (
            <div className="review-bulk">
              <p className="import-flow__hint">
                {unsignedCount === 1
                  ? '1 montant n’a pas de signe + ou − : l’image ne dit pas s’il s’agit d’une dépense.'
                  : `${unsignedCount} montants n’ont pas de signe + ou − : l’image ne dit pas s’il s’agit de dépenses.`}
              </p>
              <Button variant="soft" onClick={markUnsignedAsExpenses}>
                {unsignedCount === 1 ? 'C’est une dépense' : 'Ce sont des dépenses'}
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
          {rows.length > 0 && selectableRows.length === 0 ? (
            <p className="import-flow__hint">
              Une catégorie est nécessaire pour enregistrer une dépense. Touchez « Compléter »
              sur une ligne pour la choisir — les suivantes seront reconnues toutes seules.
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
                />
              ))}
            </ul>
          )}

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

function ReviewRowCard({ row, onChange }: { row: ReviewRow; onChange: (patch: Partial<ReviewRow>) => void }) {
  const data = useData()
  const categoryName = row.categoryId ? data.categoryName(row.categoryId) : undefined
  const merchantName = row.merchantId ? data.merchantName(row.merchantId) : row.suggestedMerchantName

  const toggleDecision = () => {
    haptic('light')
    onChange({ decision: row.decision === 'valider' ? 'ignorer' : 'valider' })
  }

  return (
    <li
      className={`review-row ${row.isDuplicate ? 'review-row--duplicate' : ''} ${row.decision === 'ignorer' ? 'review-row--ignored' : ''}`}
    >
      <div className="review-row__head">
        <div>
          <div className="review-row__label">{row.label}</div>
          <div className="review-row__raw">{row.rawLine}</div>
          <div className="review-row__badges">
            {row.isDuplicate ? <TagChip label="Doublon probable" tone="warning" /> : null}
            {row.kind === 'inconnu' ? <TagChip label="Type à préciser" tone="warning" /> : null}
            {row.kind === 'depense' ? <TagChip label="Dépense" tone="negative" /> : null}
            {row.kind === 'revenu' ? <TagChip label="Revenu" tone="positive" /> : null}
            {!row.categoryId ? <TagChip label="Catégorie à choisir" tone="neutral" /> : null}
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
        <span>{categoryName ?? 'Sans catégorie'}</span>
        {merchantName ? (
          <>
            <span>·</span>
            <span>{merchantName}</span>
          </>
        ) : null}
      </div>

      <div className="review-row__actions">
        <Button variant="soft" onClick={() => onChange({ editing: !row.editing })}>
          {row.editing ? 'Fermer' : 'Modifier'}
        </Button>
        {/* Une ligne incomplète n'est pas un cul-de-sac : le bouton ouvre le
            formulaire sur ce qui manque au lieu d'être grisé sans explication. */}
        {row.decision === 'ignorer' && !canValidateRow(row) ? (
          <Button variant="primary" onClick={() => onChange({ editing: true })}>
            Compléter
          </Button>
        ) : (
          <Button variant={row.decision === 'valider' ? 'danger' : 'primary'} onClick={toggleDecision}>
            {row.decision === 'valider' ? 'Ignorer' : 'Valider'}
          </Button>
        )}
      </div>

      {row.editing ? (
        <div className="review-row__form">
          <AmountInput label="Montant" value={row.amount ?? 0} onChange={(value) => onChange({ amount: value })} />
          <DateField label="Date" value={row.date ?? ''} onChange={(value) => onChange({ date: value })} />

          {/* Toujours modifiable : l'OCR confond « - » et « — », ou perd le
              signe d'un montant collé au libellé. */}
          <div className="field">
            <span className="field__label">Type d’opération</span>
            <div className="review-row__form-grid">
              <Button
                variant={row.kind === 'depense' ? 'primary' : 'soft'}
                onClick={() => onChange({ kind: 'depense' })}
              >
                Dépense
              </Button>
              <Button
                variant={row.kind === 'revenu' ? 'primary' : 'soft'}
                onClick={() => onChange({ kind: 'revenu' })}
              >
                Revenu
              </Button>
            </div>
            {row.kind === 'revenu' ? (
              <p className="review-row__note">
                Un revenu ne s’importe pas ici : renseignez votre salaire dans les réglages du
                mois. Choisissez « Dépense » si l’opération en est une.
              </p>
            ) : null}
          </div>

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
