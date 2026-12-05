import { useCallback, useEffect, useState } from 'react'
import { useData } from '@/app/DataContext'
import { useLock } from '@/app/LockContext'
import { Button } from '@/components/Button'
import { Icon } from '@/design-system/Icon'
import { pinService } from '@/services/crypto'
import { isPlatformAuthenticatorAvailable, webauthnService } from '@/services/webauthn'
import { haptic } from '@/utils/haptics'
import { PinDots, PinPad } from './PinPad'
import './LockScreen.css'

type Step = 'new' | 'confirm' | 'biometrics'

/**
 * Création du code d'accès, au premier lancement.
 *
 * Le code est obligatoire : l'adresse de l'app est publique, et rien de ce
 * qu'elle contient ne doit s'afficher avant que le propriétaire du téléphone
 * ait choisi son code. Une fois le code confirmé, Face ID est proposé pour
 * les ouvertures suivantes ; c'est le seul pas que l'on peut remettre à plus
 * tard (il reste activable dans les Réglages).
 */
export function LockSetup() {
  const lock = useLock()
  const data = useData()
  const pinLength = data.settings?.pinLength ?? 6
  const [step, setStep] = useState<Step>('new')
  const [entry, setEntry] = useState('')
  const [first, setFirst] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const [enrolling, setEnrolling] = useState(false)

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
      await data.updateSettings({ lockEnabled: true, pinLength: data.settings?.pinLength ?? 6 })
      haptic('success')
      setEntry('')
      setMessage(null)
      // Sans Face ID ni Touch ID utilisables ici, rien d'autre à proposer.
      if (await isPlatformAuthenticatorAvailable()) setStep('biometrics')
      else lock.completeSetup()
    },
    [step, first, fail, data, lock],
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

  // Saisie au clavier physique, pour l'usage sur ordinateur.
  useEffect(() => {
    if (step === 'biometrics') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (/^\d$/.test(event.key)) append(event.key)
      else if (event.key === 'Backspace') setEntry((current) => current.slice(0, -1))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [append, step])

  const enableBiometrics = async () => {
    setEnrolling(true)
    setMessage(null)
    const ok = await webauthnService.enroll()
    setEnrolling(false)
    if (!ok) {
      haptic('error')
      setMessage('Face ID n’a pas pu être activé. Réessayez, ou passez : le code suffit.')
      return
    }
    await data.updateSettings({ biometricsEnabled: true })
    haptic('success')
    lock.completeSetup()
  }

  if (step === 'biometrics') {
    return (
      <div className="lock-screen">
        <div className="lock-screen__content">
          <div className="lock-screen__brand">
            <span className="lock-screen__badge">
              <Icon name="faceId" size={30} />
            </span>
            <h1 className="lock-screen__title">Ouvrir avec Face ID</h1>
            <p className="lock-screen__hint">
              Votre code est enregistré. Activez Face ID pour ouvrir l’app d’un regard ; le code
              restera demandé si Face ID échoue.
            </p>
            {message ? <p className="lock-screen__hint is-error">{message}</p> : null}
          </div>
          <div className="lock-screen__actions">
            <Button block onClick={() => void enableBiometrics()} disabled={enrolling}>
              {enrolling ? 'Activation…' : 'Activer Face ID'}
            </Button>
            <Button block variant="ghost" onClick={() => lock.completeSetup()} disabled={enrolling}>
              Plus tard
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="lock-screen">
      <div className="lock-screen__content">
        <div className="lock-screen__brand">
          <span className="lock-screen__badge">
            <Icon name="shield" size={30} />
          </span>
          <h1 className="lock-screen__title">
            {step === 'new' ? 'Créez votre code d’accès' : 'Confirmez le code'}
          </h1>
          <p className={`lock-screen__hint ${error ? 'is-error' : ''}`}>
            {message ??
              (step === 'new'
                ? `Il sera demandé à chaque ouverture. Choisissez ${pinLength} chiffres.`
                : 'Saisissez-le une seconde fois.')}
          </p>
        </div>
        <PinDots filled={entry.length} total={pinLength} error={error} />
        <PinPad onDigit={append} onDelete={() => setEntry((current) => current.slice(0, -1))} />
      </div>
    </div>
  )
}
