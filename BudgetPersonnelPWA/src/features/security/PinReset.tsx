import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/Button'
import { Icon } from '@/design-system/Icon'
import { pinService } from '@/services/crypto'
import { isPlatformAuthenticatorAvailable, webauthnService } from '@/services/webauthn'
import { haptic } from '@/utils/haptics'
import { PinDots, PinPad } from './PinPad'

type Step = 'verify' | 'new' | 'confirm'

/**
 * « Code oublié ? » : redéfinir le code après avoir prouvé qu'on sait
 * déverrouiller l'iPhone lui-même (Face ID, Touch ID ou son code).
 *
 * L'app n'a ni serveur ni compte : pas de lien par mail possible. La
 * vérification de l'appareil est la preuve la plus forte disponible ici — et
 * elle vaut celle d'un mail, que l'on lit le plus souvent sur ce même
 * téléphone. Aucune donnée n'est effacée : seul le code change.
 */
export function PinReset({
  pinLength,
  onDone,
  onCancel,
}: {
  pinLength: number
  /** Appelé avec le nouveau code, déjà enregistré. */
  onDone: (newPin: string) => void
  onCancel: () => void
}) {
  const [step, setStep] = useState<Step>('verify')
  const [available, setAvailable] = useState<boolean | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [entry, setEntry] = useState('')
  const [first, setFirst] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    void isPlatformAuthenticatorAvailable().then(setAvailable)
  }, [])

  const verify = async () => {
    setVerifying(true)
    setMessage(null)
    const ok = await webauthnService.verifyDeviceOwner()
    setVerifying(false)
    if (ok) {
      haptic('success')
      setStep('new')
      return
    }
    haptic('error')
    setMessage('La vérification n’a pas abouti. Réessayez, et validez avec Face ID ou le code de l’iPhone.')
  }

  const fail = useCallback((text: string) => {
    haptic('error')
    setMessage(text)
    setError(true)
    setEntry('')
    window.setTimeout(() => setError(false), 600)
  }, [])

  const advance = useCallback(
    async (code: string) => {
      if (step === 'new') {
        setFirst(code)
        setEntry('')
        setMessage(null)
        setStep('confirm')
        return
      }
      if (code !== first) {
        setFirst('')
        setStep('new')
        fail('Les deux codes ne correspondent pas. Recommencez.')
        return
      }
      await pinService.setPin(code)
      haptic('success')
      onDone(code)
    },
    [step, first, fail, onDone],
  )

  const append = useCallback(
    (digit: string) => {
      setEntry((current) => {
        if (current.length >= pinLength) return current
        const next = current + digit
        if (next.length === pinLength) window.setTimeout(() => void advance(next), 120)
        return next
      })
    },
    [advance, pinLength],
  )

  useEffect(() => {
    if (step === 'verify') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (/^\d$/.test(event.key)) append(event.key)
      else if (event.key === 'Backspace') setEntry((current) => current.slice(0, -1))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [append, step])

  if (step === 'verify') {
    return (
      <div className="lock-screen__content">
        <div className="lock-screen__brand">
          <span className="lock-screen__badge">
            <Icon name="faceId" size={30} />
          </span>
          <h1 className="lock-screen__title">Code oublié</h1>
          <p className="lock-screen__hint">
            {available === false
              ? 'Cet appareil ne propose ni Face ID, ni Touch ID, ni code de verrouillage utilisable par le navigateur : le code ne peut pas être réinitialisé ici.'
              : 'Confirmez que c’est bien vous avec Face ID ou le code de votre iPhone, puis choisissez un nouveau code. Vos dépenses restent intactes.'}
          </p>
          {message ? <p className="lock-screen__hint is-error">{message}</p> : null}
        </div>
        <div className="lock-screen__actions">
          {available !== false ? (
            <Button block onClick={() => void verify()} disabled={verifying || available === null}>
              {verifying ? 'Vérification…' : 'Vérifier avec Face ID'}
            </Button>
          ) : null}
          <Button block variant="ghost" onClick={onCancel}>
            Retour
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="lock-screen__content">
      <div className="lock-screen__brand">
        <h1 className="lock-screen__title">{step === 'new' ? 'Nouveau code' : 'Confirmez le code'}</h1>
        <p className={`lock-screen__hint ${error ? 'is-error' : ''}`}>
          {message ??
            (step === 'new' ? `Choisissez un code à ${pinLength} chiffres.` : 'Saisissez-le une seconde fois.')}
        </p>
      </div>
      <PinDots filled={entry.length} total={pinLength} error={error} />
      <PinPad onDigit={append} onDelete={() => setEntry((current) => current.slice(0, -1))} />
    </div>
  )
}

/** Lien discret « Code oublié ? » sous le pavé numérique. */
export function ForgotPinLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="lock-screen__forgot" onClick={onClick}>
      Code oublié ?
    </button>
  )
}
