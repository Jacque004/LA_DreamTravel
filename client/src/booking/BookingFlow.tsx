import { useEffect, useRef, useState } from 'react';
import FlightSearch from '../flights/FlightSearch.tsx';
import type { FlightOffer, FlightSearchPayload, FlightSearchResponse } from '../flights/types.ts';
import {
  createBooking,
  loadBooking,
  loadBookingConfig,
  resumeCheckout,
  searchAgain,
  type ContactInput,
  type PriceChange,
  type TravelerInput,
} from './api.ts';
import Alert from '../ui/Alert.tsx';
import Loading from '../ui/Loading.tsx';
import { pageSearchParams } from '../ui/paths.ts';
import { btnText } from '../ui/styles.ts';
import ReviewPay from './ReviewPay.tsx';
import Steps, { type BookingStep } from './Steps.tsx';
import TravelerForm from './TravelerForm.tsx';

const emptyTraveler = (): TravelerInput => ({ givenName: '', familyName: '', birthDate: '' });

export default function BookingFlow() {
  const [step, setStep] = useState<Exclude<BookingStep, 'confirmation'>>('search');
  const [payload, setPayload] = useState<FlightSearchPayload | null>(null);
  const [result, setResult] = useState<FlightSearchResponse | null>(null);
  const [offer, setOffer] = useState<FlightOffer | null>(null);
  const [travelers, setTravelers] = useState<TravelerInput[]>([emptyTraveler()]);
  const [contact, setContact] = useState<ContactInput>({ email: '', phone: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [priceChange, setPriceChange] = useState<PriceChange | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const paying = useRef(false);
  const [message, setMessage] = useState('');
  const [booting, setBooting] = useState(
    () => Boolean(pageSearchParams().get('reprise')),
  );

  useEffect(() => {
    void loadBookingConfig().then(setDemoEnabled);
  }, []);

  useEffect(() => {
    const params = pageSearchParams();
    const reprise = params.get('reprise');
    if (!reprise) {
      return;
    }
    let cancelled = false;
    void loadBooking(reprise)
      .then(async (booking) => {
        if (cancelled || !booking) {
          if (!cancelled) {
            setMessage('Réservation introuvable.');
          }
          return;
        }
        setReference(booking.reference);
        setContact(booking.contact);
        setTravelers(booking.travelers.length > 0 ? booking.travelers : [emptyTraveler()]);
        if (!booking.offer || !booking.search) {
          setMessage('Cette réservation se poursuit depuis l’espace agence.');
          return;
        }
        setPayload(booking.search);
        setOffer({ ...booking.offer, priceCents: booking.amountCents, currency: booking.currency });
        if (booking.fareState === 'price_changed' && booking.previousAmountCents !== null) {
          setPriceChange({
            previousCents: booking.previousAmountCents,
            nextCents: booking.amountCents,
            currency: booking.currency,
          });
        }
        if (params.get('etape') === 'offre') {
          try {
            const found = await searchAgain(booking.search);
            if (!cancelled) {
              setResult(found);
              setStep('offer');
            }
          } catch {
            if (!cancelled) {
              setStep('search');
              setMessage('Relancez la recherche pour choisir une autre offre.');
            }
          }
          return;
        }
        if (!cancelled) {
          setStep('review');
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setMessage(error instanceof Error ? error.message : 'La réservation est illisible.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setBooting(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function clearError(name: string) {
    setErrors((current) => {
      if (current[name] === undefined) {
        return current;
      }
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  function resizeTravelers(count: number) {
    setTravelers((current) =>
      Array.from({ length: count }, (_, index) => current[index] ?? emptyTraveler()),
    );
  }

  function chooseAnother() {
    setPriceChange(null);
    setMessage('');
    setReference(null);
    setStep('offer');
  }

  async function pay(demoIncrease: boolean) {
    if (!offer || paying.current) {
      return;
    }
    paying.current = true;
    setBusy(true);
    setMessage('');
    let redirecting = false;
    try {
      const token = !demoIncrease && priceChange?.nextQuoteToken ? priceChange.nextQuoteToken : offer.quoteToken;
      const useExisting = Boolean(reference) && !demoIncrease && !priceChange?.nextQuoteToken;
      const resultCall = useExisting && reference
        ? await resumeCheckout(reference)
        : token
          ? await createBooking({
              quoteToken: token,
              contact,
              travelers,
              ...(demoIncrease ? { demoIncrease: true } : {}),
            })
          : { kind: 'message' as const, message: 'Relancez la recherche pour obtenir un devis.' };

      if (resultCall.kind === 'checkout') {
        redirecting = true;
        setReference(resultCall.reference);
        window.location.assign(resultCall.checkoutUrl);
        return;
      }
      if (resultCall.kind === 'price_changed') {
        setPriceChange(resultCall.priceChange);
        if (offer) {
          setOffer({
            ...offer,
            priceCents: resultCall.priceChange.nextCents,
            currency: resultCall.priceChange.currency,
            ...(resultCall.priceChange.nextQuoteToken
              ? { quoteToken: resultCall.priceChange.nextQuoteToken }
              : {}),
          });
        }
        return;
      }
      if (resultCall.kind === 'invalid') {
        setErrors(resultCall.fields ?? {});
        setMessage(resultCall.message);
        if (resultCall.fields) {
          setStep('travelers');
        }
        return;
      }
      setMessage(resultCall.message);
    } finally {
      if (!redirecting) {
        paying.current = false;
        setBusy(false);
      }
    }
  }

  const initial = payload
    ? {
        origin: payload.origin,
        destination: payload.destination,
        tripType: payload.tripType,
        departureDate: payload.departureDate,
        returnDate: payload.returnDate ?? '',
        travelers: String(payload.travelers),
      }
    : undefined;

  if (booting) {
    return (
      <>
        <Steps current="search" />
        <div className="mx-auto max-w-6xl px-4">
          <Loading label="Lecture de la réservation…" />
        </div>
      </>
    );
  }

  return (
    <>
      <Steps current={step} />
      {(step === 'search' || step === 'offer') && (
        <>
          {step === 'offer' && (
            <div className="mx-auto max-w-6xl px-4 pt-2">
              <button className={btnText} type="button" onClick={() => setStep('search')}>
                Modifier la recherche
              </button>
            </div>
          )}
          {message && step === 'search' && (
            <div className="mx-auto max-w-6xl px-4 pt-3">
              <Alert>{message}</Alert>
            </div>
          )}
          <FlightSearch
            key={
              payload
                ? `${payload.origin}-${payload.destination}-${payload.departureDate}-${payload.returnDate ?? ''}-${payload.tripType}-${payload.travelers}`
                : 'draft'
            }
            initial={initial}
            result={result}
            view={step === 'search' ? 'form' : 'results'}
            onChoose={(chosen) => {
              setOffer(chosen);
              setPriceChange(null);
              setReference(null);
              setMessage('');
              resizeTravelers(payload?.travelers ?? 1);
              setStep('travelers');
            }}
            onSearched={(nextPayload, nextResult) => {
              setPayload(nextPayload);
              setResult(nextResult);
              setOffer(null);
              setPriceChange(null);
              setReference(null);
              setMessage('');
              resizeTravelers(nextPayload.travelers);
              setStep('offer');
            }}
          />
        </>
      )}
      {step === 'travelers' && (
        <TravelerForm
          contact={contact}
          errors={errors}
          travelers={travelers}
          onBack={() => setStep('offer')}
          onClearError={clearError}
          onContact={setContact}
          onSubmit={() => {
            setMessage('');
            setStep('review');
          }}
          onTravelers={setTravelers}
        />
      )}
      {step === 'review' && offer && (
        <ReviewPay
          busy={busy}
          canResume={Boolean(reference)}
          contact={contact}
          demoEnabled={demoEnabled}
          message={message}
          offer={offer}
          priceChange={priceChange}
          travelers={travelers}
          onBack={() => setStep('travelers')}
          onChooseAnother={chooseAnother}
          onPay={(demoIncrease) => {
            void pay(demoIncrease);
          }}
        />
      )}
    </>
  );
}

