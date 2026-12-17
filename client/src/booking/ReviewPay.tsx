import { formatPrice, providerLabel, scheduleParts } from '../flights/format.ts';
import type { FlightOffer } from '../flights/types.ts';
import Alert from '../ui/Alert.tsx';
import { btnPrimary, btnSecondary, btnText, panel } from '../ui/styles.ts';
import type { ContactInput, PriceChange, TravelerInput } from './api.ts';

type ReviewPayProps = {
  offer: FlightOffer;
  travelers: TravelerInput[];
  contact: ContactInput;
  priceChange: PriceChange | null;
  demoEnabled: boolean;
  canResume: boolean;
  busy: boolean;
  message: string;
  onPay: (demoIncrease: boolean) => void;
  onChooseAnother: () => void;
  onBack: () => void;
};

export default function ReviewPay({
  offer,
  travelers,
  contact,
  priceChange,
  demoEnabled,
  canResume,
  busy,
  message,
  onPay,
  onChooseAnother,
  onBack,
}: ReviewPayProps) {
  const currency = priceChange?.currency ?? offer.currency;
  const currentCents = priceChange?.nextCents ?? offer.priceCents;
  const departure = scheduleParts(offer.departureAt);

  return (
    <section className="mx-auto max-w-3xl px-4 pb-10">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Vérification et paiement</h2>
        <button className={btnText} type="button" onClick={onBack}>
          Modifier les voyageurs
        </button>
      </div>

      {priceChange && (
        <div className="mb-4">
        <Alert tone="warning">
          <p className="font-semibold">Le tarif a changé.</p>
          <p className="mt-2">
            Ancien prix : <strong>{formatPrice(priceChange.previousCents, priceChange.currency)}</strong>
          </p>
          <p>
            Nouveau prix : <strong>{formatPrice(priceChange.nextCents, priceChange.currency)}</strong>
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={btnPrimary} disabled={busy} type="button" onClick={() => onPay(false)}>
              {busy ? 'Paiement…' : `Accepter ${formatPrice(priceChange.nextCents, priceChange.currency)}`}
            </button>
            <button className={btnSecondary} disabled={busy} type="button" onClick={onChooseAnother}>
              Choisir une autre offre
            </button>
          </div>
        </Alert>
        </div>
      )}

      {message && (
        <div className="mb-4">
          <Alert>{message}</Alert>
        </div>
      )}

      <article className={`${panel} p-4`}>
        <p className="font-semibold">{offer.airline}</p>
        <p className="mt-1 text-xs font-semibold text-muted">{providerLabel(offer.provider)}</p>
        <p className="mt-1 text-sm text-muted">
          {offer.origin} → {offer.destination} · {departure.day} {departure.time}
        </p>
        <p className="mt-4 text-2xl font-bold tabular-nums">{formatPrice(currentCents, currency)}</p>
        <h3 className="mt-4 text-sm font-semibold">Voyageurs</h3>
        <ul className="mt-1 text-sm">
          {travelers.map((traveler, index) => (
            <li key={`${traveler.familyName}-${index}`}>
              {traveler.givenName} {traveler.familyName}
              {traveler.birthDate ? ` · ${traveler.birthDate}` : ''}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-muted">
          {contact.email} · {contact.phone}
        </p>
      </article>

      {!priceChange && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            className={`${btnPrimary} px-6 text-base`}
            disabled={busy || (!offer.quoteToken && !canResume)}
            type="button"
            onClick={() => onPay(false)}
          >
            {busy ? 'Paiement…' : 'Payer'}
          </button>
          {demoEnabled && (
            <button className={btnSecondary} disabled={busy || !offer.quoteToken} type="button" onClick={() => onPay(true)}>
              Simuler une hausse
            </button>
          )}
        </div>
      )}
      {message && !priceChange && (
        <button className={`${btnText} mt-3`} type="button" onClick={onChooseAnother}>
          Choisir une autre offre
        </button>
      )}
    </section>
  );
}
