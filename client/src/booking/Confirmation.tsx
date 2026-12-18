import { useEffect, useRef, useState } from 'react';
import { formatPrice, providerLabel } from '../flights/format.ts';
import Alert from '../ui/Alert.tsx';
import Loading from '../ui/Loading.tsx';
import StatusBadge from '../ui/StatusBadge.tsx';
import { appPath, pageSearchParams } from '../ui/paths.ts';
import { btnPrimary, btnSecondary, btnText, panel } from '../ui/styles.ts';
import { bookingStatusLabel, bookingTone } from '../ui/text.ts';
import { loadBooking, resumeCheckout, type PublicBooking } from './api.ts';
import Steps from './Steps.tsx';

export default function Confirmation() {
  const reference = pageSearchParams().get('reference') ?? '';
  const [booking, setBooking] = useState<PublicBooking | null>(null);
  const [message, setMessage] = useState(reference ? '' : 'Référence de réservation manquante.');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(Boolean(reference));
  const [watch, setWatch] = useState(0);
  const paying = useRef(false);

  useEffect(() => {
    if (!reference) {
      return;
    }
    let stopped = false;
    let timer = 0;
    let attempts = 0;
    setChecking(true);

    async function tick() {
      try {
        const next = await loadBooking(reference);
        if (stopped) {
          return;
        }
        if (!next) {
          setChecking(false);
          setMessage('Réservation introuvable.');
          return;
        }
        setBooking(next);
        const waiting = next.status === 'pending' && next.fareState === 'matched';
        if (waiting && attempts < 15) {
          attempts += 1;
          timer = window.setTimeout(() => {
            void tick();
          }, 2000);
          return;
        }
        setChecking(false);
      } catch (error) {
        if (!stopped) {
          setChecking(false);
          setMessage(error instanceof Error ? error.message : 'La confirmation est indisponible.');
        }
      }
    }

    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [reference, watch]);

  async function accept() {
    if (!booking || paying.current) {
      return;
    }
    paying.current = true;
    setBusy(true);
    setMessage('');
    const result = await resumeCheckout(booking.reference);
    paying.current = false;
    setBusy(false);
    if (result.kind === 'checkout') {
      window.location.assign(result.checkoutUrl);
      return;
    }
    if (result.kind === 'price_changed') {
      setBooking({
        ...booking,
        fareState: 'price_changed',
        status: 'pending',
        previousAmountCents: result.priceChange.previousCents,
        amountCents: result.priceChange.nextCents,
        currency: result.priceChange.currency,
      });
      return;
    }
    setMessage(result.message);
  }

  const priceChanged =
    booking?.status === 'pending' &&
    booking.fareState === 'price_changed' &&
    booking.previousAmountCents !== null;

  return (
    <>
      <Steps current="confirmation" />
      <section className="mx-auto max-w-3xl px-4 pb-10">
        <h2 className="mb-4 text-lg font-bold">Confirmation</h2>
        {!booking && message && <Alert>{message}</Alert>}
        {!booking && !message && <Loading label="Lecture du statut…" />}
        {booking && (
          <article className={`${panel} p-4`}>
            <p className="text-sm text-muted">Référence {booking.reference}</p>
            <div className="mt-2">
              <StatusBadge tone={bookingTone(booking.status)}>{bookingStatusLabel(booking.status)}</StatusBadge>
            </div>
            {booking.status === 'confirmed' && (
              <>
                <h3 className="mt-3 text-xl font-bold">Réservation confirmée</h3>
                <p className="mt-3 text-2xl font-bold tabular-nums">
                  {formatPrice(booking.amountCents, booking.currency)}
                </p>
              </>
            )}
            {booking.status === 'pending' && booking.fareState === 'matched' && checking && (
              <div className="mt-3">
                <Loading
                  plain
                  label="Paiement en cours de vérification. Cette page se met à jour toute seule."
                />
              </div>
            )}
            {booking.status === 'pending' && booking.fareState === 'matched' && !checking && (
              <div className="mt-3">
                <Alert>
                  <p>Le paiement n’est pas encore confirmé.</p>
                  <p className="mt-2">
                    S’il a été accepté, une nouvelle vérification le récupère. Sinon, reprenez le paiement.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button className={btnSecondary} type="button" onClick={() => setWatch((value) => value + 1)}>
                      Vérifier à nouveau
                    </button>
                    <button className={btnPrimary} disabled={busy} type="button" onClick={() => void accept()}>
                      {busy ? 'Paiement…' : 'Reprendre le paiement'}
                    </button>
                  </div>
                </Alert>
              </div>
            )}
            {booking.status === 'cancelled' && (
              <h3 className="mt-3 text-xl font-bold">
                {booking.fareState === 'unavailable'
                  ? "Cette offre n'est plus disponible."
                  : 'Réservation annulée.'}
              </h3>
            )}
            {booking.status === 'anomalie' && (
              <div className="mt-3">
                <Alert>Anomalie de paiement. Aucun encaissement.</Alert>
              </div>
            )}
            {priceChanged && booking.previousAmountCents !== null && (
              <div className="mt-3">
                <Alert tone="warning">
                  <p className="font-semibold">Le tarif a changé.</p>
                  <p className="mt-2">
                    Ancien prix :{' '}
                    <strong>{formatPrice(booking.previousAmountCents, booking.currency)}</strong>
                  </p>
                  <p>
                    Nouveau prix : <strong>{formatPrice(booking.amountCents, booking.currency)}</strong>
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button className={btnPrimary} disabled={busy} type="button" onClick={() => void accept()}>
                      {busy ? 'Paiement…' : `Accepter ${formatPrice(booking.amountCents, booking.currency)}`}
                    </button>
                    <a
                      className={btnSecondary}
                      href={appPath(`/?reprise=${encodeURIComponent(booking.reference)}&etape=offre`)}
                    >
                      Choisir une autre offre
                    </a>
                  </div>
                </Alert>
              </div>
            )}
            {booking.offer && (
              <p className="mt-4 text-sm">
                {booking.offer.airline} · {providerLabel(booking.offer.provider)} · {booking.offer.origin} → {booking.offer.destination}
              </p>
            )}
            <ul className="mt-2 text-sm">
              {booking.travelers.map((traveler, index) => (
                <li key={`${traveler.familyName}-${index}`}>
                  {traveler.givenName} {traveler.familyName}
                </li>
              ))}
            </ul>
            {message && (
              <div className="mt-3">
                <Alert>{message}</Alert>
              </div>
            )}
          </article>
        )}
        <a className={`${btnText} mt-4`} href={appPath('/')}>
          Retour à la recherche
        </a>
      </section>
    </>
  );
}
