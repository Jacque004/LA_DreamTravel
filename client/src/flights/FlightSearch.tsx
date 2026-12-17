import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Alert from '../ui/Alert.tsx';
import { apiUrl } from '../ui/api.ts';
import Loading from '../ui/Loading.tsx';
import { btnPrimary, panel } from '../ui/styles.ts';
import { explainError, httpFailure } from '../ui/text.ts';
import { formatDuration, formatPrice, formatStops, providerLabel, scheduleParts } from './format.ts';
import type { FlightOffer, FlightSearchPayload, FlightSearchResponse, TripType } from './types.ts';

type FieldErrors = Record<string, string>;

type SearchState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string; warnings: string[] }
  | { kind: 'success'; result: FlightSearchResponse };

const inputClass =
  'w-full bg-transparent text-base font-semibold text-ink outline-none [color-scheme:light]';

type FlightSearchProps = {
  view?: 'all' | 'form' | 'results';
  initial?: {
    origin?: string;
    destination?: string;
    tripType?: TripType;
    departureDate?: string;
    returnDate?: string;
    travelers?: string;
  };
  result?: FlightSearchResponse | null;
  onSearched?: (payload: FlightSearchPayload, result: FlightSearchResponse) => void;
  onChoose?: (offer: FlightOffer) => void;
};

export default function FlightSearch({
  view = 'all',
  initial,
  result = null,
  onSearched,
  onChoose,
}: FlightSearchProps) {
  const [origin, setOrigin] = useState(initial?.origin ?? 'CDG');
  const [destination, setDestination] = useState(initial?.destination ?? 'JFK');
  const [tripType, setTripType] = useState<TripType>(initial?.tripType ?? 'round_trip');
  const [departureDate, setDepartureDate] = useState(initial?.departureDate ?? shiftDate(1));
  const [returnDate, setReturnDate] = useState(initial?.returnDate ?? shiftDate(8));
  const [travelers, setTravelers] = useState(initial?.travelers ?? '1');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [search, setSearch] = useState<SearchState>({ kind: 'idle' });
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  function clearField(name: string) {
    setFieldErrors((current) => {
      if (current[name] === undefined) {
        return current;
      }
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = buildPayload({
      origin,
      destination,
      tripType,
      departureDate,
      returnDate,
      travelers,
    });
    const errors = validate(payload, tripType, departureDate, returnDate, travelers);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setSearch({ kind: 'idle' });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setSearch({ kind: 'loading' });

    try {
      const result = await requestSearch(payload, controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      setSearch({ kind: 'success', result });
      onSearched?.(payload, result);
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      const failure = readFailure(error);
      if (failure.fields) {
        setFieldErrors(failure.fields);
      }
      setSearch({
        kind: 'error',
        message: failure.message,
        warnings: failure.warnings,
      });
    }
  }

  const shown: FlightSearchResponse | null =
    view === 'results'
      ? (result ?? (search.kind === 'success' ? search.result : null))
      : search.kind === 'success'
        ? search.result
        : null;

  const offerCount = shown
    ? shown.currencyGroups.reduce((sum, group) => sum + group.offers.length, 0)
    : 0;

  const gridClass =
    tripType === 'round_trip'
      ? 'lg:grid-cols-[1.15fr_1.15fr_1fr_1fr_0.7fr_auto]'
      : 'lg:grid-cols-[1.15fr_1.15fr_1fr_0.7fr_auto]';

  return (
    <>
      {view !== 'results' && (
      <div className="bg-navy">
        <form className="mx-auto max-w-6xl px-4 pb-6" noValidate onSubmit={onSubmit}>
          <h2 className="pt-5 text-lg font-bold text-white">Rechercher un vol</h2>
          <fieldset className="mb-3 mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-white">
            <legend className="sr-only">Type de trajet</legend>
            <TripChoice
              checked={tripType === 'round_trip'}
              label="Aller-retour"
              value="round_trip"
              onSelect={() => {
                setTripType('round_trip');
                clearField('tripType');
              }}
            />
            <TripChoice
              checked={tripType === 'one_way'}
              label="Aller simple"
              value="one_way"
              onSelect={() => {
                setTripType('one_way');
                clearField('returnDate');
              }}
            />
          </fieldset>

          <div className={`grid grid-cols-1 gap-2 ${gridClass}`}>
            <Cell error={fieldErrors.origin} id="origin" label="Départ">
              <input
                id="origin"
                aria-invalid={fieldErrors.origin ? true : undefined}
                aria-describedby={fieldErrors.origin ? 'origin-error' : undefined}
                autoCapitalize="characters"
                autoComplete="off"
                className={`${inputClass} uppercase`}
                maxLength={3}
                spellCheck={false}
                value={origin}
                onChange={(event) => {
                  setOrigin(event.target.value.toUpperCase().replace(/[^A-Za-z]/g, '').slice(0, 3));
                  clearField('origin');
                }}
              />
            </Cell>
            <Cell error={fieldErrors.destination} id="destination" label="Destination">
              <input
                id="destination"
                aria-invalid={fieldErrors.destination ? true : undefined}
                aria-describedby={fieldErrors.destination ? 'destination-error' : undefined}
                autoCapitalize="characters"
                autoComplete="off"
                className={`${inputClass} uppercase`}
                maxLength={3}
                spellCheck={false}
                value={destination}
                onChange={(event) => {
                  setDestination(
                    event.target.value.toUpperCase().replace(/[^A-Za-z]/g, '').slice(0, 3),
                  );
                  clearField('destination');
                }}
              />
            </Cell>
            <Cell error={fieldErrors.departureDate} id="departure-date" label="Aller">
              <input
                id="departure-date"
                aria-invalid={fieldErrors.departureDate ? true : undefined}
                aria-describedby={fieldErrors.departureDate ? 'departure-date-error' : undefined}
                className={inputClass}
                type="date"
                value={departureDate}
                onChange={(event) => {
                  setDepartureDate(event.target.value);
                  clearField('departureDate');
                }}
              />
            </Cell>
            {tripType === 'round_trip' && (
              <Cell error={fieldErrors.returnDate} id="return-date" label="Retour">
                <input
                  id="return-date"
                  aria-invalid={fieldErrors.returnDate ? true : undefined}
                  aria-describedby={fieldErrors.returnDate ? 'return-date-error' : undefined}
                  className={inputClass}
                  type="date"
                  value={returnDate}
                  onChange={(event) => {
                    setReturnDate(event.target.value);
                    clearField('returnDate');
                  }}
                />
              </Cell>
            )}
            <Cell error={fieldErrors.travelers} id="travelers" label="Voyageurs">
              <input
                id="travelers"
                aria-invalid={fieldErrors.travelers ? true : undefined}
                aria-describedby={fieldErrors.travelers ? 'travelers-error' : undefined}
                className={inputClass}
                inputMode="numeric"
                max={9}
                min={1}
                type="number"
                value={travelers}
                onChange={(event) => {
                  setTravelers(event.target.value);
                  clearField('travelers');
                }}
              />
            </Cell>
            <button
              className={`${btnPrimary} w-full px-6 text-base lg:min-h-full`}
              aria-busy={search.kind === 'loading'}
              disabled={search.kind === 'loading'}
              type="submit"
            >
              {search.kind === 'loading' ? 'Recherche…' : 'Rechercher'}
            </button>
          </div>
        </form>
      </div>
      )}

      {view !== 'results' && search.kind === 'loading' && (
        <div className="mx-auto max-w-6xl px-4 py-5">
          <Loading label="Recherche en cours…" />
        </div>
      )}

      {view !== 'results' && search.kind === 'error' && (
        <div className="mx-auto max-w-6xl px-4 py-5">
          <Alert>
            <p className="font-semibold">{search.message}</p>
            {search.warnings.length > 0 && (
              <ul className="mt-2 space-y-1">
                {search.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
          </Alert>
        </div>
      )}

      {view !== 'form' && (
      <section
        aria-busy={search.kind === 'loading'}
        aria-live="polite"
        className="mx-auto max-w-6xl px-4 py-5"
      >
        {shown && (
          <div>
            {shown.warnings.length > 0 && (
              <div className="mb-3">
                <Alert tone="warning">
                  <ul className="space-y-1">
                    {shown.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </Alert>
              </div>
            )}
            {offerCount === 0 ? (
              <p className={`${panel} px-4 py-6 text-sm text-muted`}>Aucun vol pour cette recherche.</p>
            ) : (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-bold">
                    {offerCount === 1 ? '1 résultat' : `${offerCount} résultats`}
                  </h2>
                  <p className="rounded border border-blue bg-white px-3 py-1.5 text-sm font-semibold text-blue">
                    Le moins cher
                  </p>
                </div>
                {shown.currencyGroups.map((group) => (
                  <div key={group.currency} className="mb-4">
                    {shown.currencyGroups.length > 1 && (
                      <h3 className="mb-2 text-sm font-semibold text-muted">Prix en {group.currency}</h3>
                    )}
                    <ul className="space-y-3">
                      {group.offers.map((flight) => (
                        <li key={`${flight.provider}-${flight.id}`}>
                          <OfferRow offer={flight} onChoose={onChoose} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
        {view === 'results' && !shown && (
          <p className={`${panel} px-4 py-6 text-sm text-muted`}>Lancez une recherche pour voir les offres.</p>
        )}
      </section>
      )}
    </>
  );
}

function OfferRow({
  offer,
  onChoose,
}: {
  offer: FlightOffer;
  onChoose?: (offer: FlightOffer) => void;
}) {
  const hasReturn = Boolean(offer.returnDepartureAt && offer.returnArrivalAt);

  return (
    <article className={`${panel} p-4`}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold">{offer.airline}</p>
            <span className="rounded-full border border-line px-2 py-0.5 text-xs font-semibold text-muted">
              {providerLabel(offer.provider)}
            </span>
          </div>
          <Leg
            arrivalAt={offer.arrivalAt}
            departureAt={offer.departureAt}
            destination={offer.destination}
            durationMinutes={offer.durationMinutes}
            origin={offer.origin}
            stops={offer.stops}
          />
          {hasReturn && offer.returnDepartureAt && offer.returnArrivalAt && (
            <div className="mt-3 border-t border-line pt-3">
              <Leg
                arrivalAt={offer.returnArrivalAt}
                departureAt={offer.returnDepartureAt}
                destination={offer.origin}
                durationMinutes={offer.returnDurationMinutes ?? offer.durationMinutes}
                origin={offer.destination}
                stops={offer.returnStops ?? offer.stops}
              />
            </div>
          )}
        </div>
        <div className="border-t border-line pt-3 text-right sm:w-40 sm:shrink-0 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
          <p className="text-2xl font-bold tabular-nums leading-none">
            {formatPrice(offer.priceCents, offer.currency)}
          </p>
          <p className="mt-1 text-xs text-muted">prix total</p>
          {onChoose && (
            <button
              className={`${btnPrimary} mt-3 w-full`}
              disabled={!offer.quoteToken}
              type="button"
              onClick={() => onChoose(offer)}
            >
              {offer.quoteToken ? 'Choisir' : 'Indisponible'}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function Leg({
  arrivalAt,
  departureAt,
  destination,
  durationMinutes,
  origin,
  stops,
}: {
  arrivalAt: string;
  departureAt: string;
  destination: string;
  durationMinutes: number;
  origin: string;
  stops: number;
}) {
  const departure = scheduleParts(departureAt);
  const arrival = scheduleParts(arrivalAt);

  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_5.5rem] items-center gap-3 sm:grid-cols-[7rem_minmax(0,1fr)_7rem]">
      <TimePlace code={origin} day={departure.day} time={departure.time} align="left" />
      <div className="text-center">
        <p className="text-xs text-muted">{formatDuration(durationMinutes)}</p>
        <div className="relative my-1 h-px bg-field">
          <span className="absolute top-1/2 left-0 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-field" />
          <span className="absolute top-1/2 right-0 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-field" />
        </div>
        <p className="text-xs text-muted">{formatStops(stops)}</p>
      </div>
      <TimePlace code={destination} day={arrival.day} time={arrival.time} align="right" />
    </div>
  );
}

function TimePlace({
  align,
  code,
  day,
  time,
}: {
  align: 'left' | 'right';
  code: string;
  day: string;
  time: string;
}) {
  const side = align === 'right' ? 'text-right' : 'text-left';
  return (
    <div className={side}>
      <p className="text-lg font-bold tabular-nums leading-none">{time}</p>
      <p className="mt-1 text-xs text-muted">{code}</p>
      <p className="text-xs text-muted">{day}</p>
    </div>
  );
}

function Cell({
  children,
  error,
  id,
  label,
}: {
  children: ReactNode;
  error?: string;
  id: string;
  label: string;
}) {
  return (
    <label className="block min-w-0 rounded border border-field bg-white px-3 py-2" htmlFor={id}>
      <span className="block text-[11px] text-muted">{label}</span>
      {children}
      {error && (
        <span className="mt-1 block text-xs text-danger" id={`${id}-error`}>
          {error}
        </span>
      )}
    </label>
  );
}

function TripChoice({
  checked,
  label,
  onSelect,
  value,
}: {
  checked: boolean;
  label: string;
  onSelect: () => void;
  value: TripType;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
      <input
        checked={checked}
        className="accent-warning"
        name="trip-type"
        type="radio"
        value={value}
        onChange={onSelect}
      />
      <span className={checked ? 'font-semibold' : 'font-normal'}>{label}</span>
    </label>
  );
}

function shiftDate(days: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + days);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function buildPayload(input: {
  origin: string;
  destination: string;
  tripType: TripType;
  departureDate: string;
  returnDate: string;
  travelers: string;
}): FlightSearchPayload {
  const travelers = Number(input.travelers);
  const payload: FlightSearchPayload = {
    origin: input.origin,
    destination: input.destination,
    departureDate: input.departureDate,
    tripType: input.tripType,
    travelers,
  };
  if (input.tripType === 'round_trip') {
    payload.returnDate = input.returnDate;
  }
  return payload;
}

function validate(
  payload: FlightSearchPayload,
  tripType: TripType,
  departureDate: string,
  returnDate: string,
  travelersText: string,
): FieldErrors {
  const errors: FieldErrors = {};
  if (!/^[A-Z]{3}$/.test(payload.origin)) {
    errors.origin = 'Code aéroport à 3 lettres';
  }
  if (!/^[A-Z]{3}$/.test(payload.destination)) {
    errors.destination = 'Code aéroport à 3 lettres';
  } else if (payload.origin === payload.destination) {
    errors.destination = 'La destination doit être différente du départ';
  }
  if (!departureDate) {
    errors.departureDate = 'Date requise';
  } else if (!isCalendarDate(departureDate)) {
    errors.departureDate = 'Date invalide';
  }
  if (tripType === 'round_trip') {
    if (!returnDate) {
      errors.returnDate = 'La date de retour est requise';
    } else if (!isCalendarDate(returnDate)) {
      errors.returnDate = 'Date invalide';
    } else if (isCalendarDate(departureDate) && returnDate < departureDate) {
      errors.returnDate = 'La date de retour doit être le jour du départ ou après';
    }
  }
  if (!/^\d+$/.test(travelersText) || !Number.isInteger(payload.travelers)) {
    errors.travelers = 'Nombre de voyageurs invalide';
  } else if (payload.travelers < 1) {
    errors.travelers = 'Au moins 1 voyageur';
  } else if (payload.travelers > 9) {
    errors.travelers = '9 voyageurs au maximum';
  }
  return errors;
}

function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

async function requestSearch(
  payload: FlightSearchPayload,
  signal: AbortSignal,
): Promise<FlightSearchResponse> {
  let response: Response;
  try {
    response = await fetch(apiUrl('/api/flights/search'), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    if (error instanceof TypeError) {
      throw new SearchFailure('Le serveur est injoignable.');
    }
    throw new SearchFailure('La recherche a échoué.');
  }

  const body = await readJson(response);
  if (response.ok) {
    if (!isFlightSearchResponse(body)) {
      throw new SearchFailure('Réponse inattendue du serveur.');
    }
    return body;
  }

  const raw =
    body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : '';
  const message = explainError(raw, httpFailure(response.status, 'La recherche a échoué.'));
  const fields = readFields(body);
  const warnings = readWarnings(body);
  throw new SearchFailure(message, fields, warnings);
}

class SearchFailure extends Error {
  readonly fields?: FieldErrors;
  readonly warnings: string[];

  constructor(message: string, fields?: FieldErrors, warnings: string[] = []) {
    super(message);
    this.name = 'SearchFailure';
    this.fields = fields;
    this.warnings = warnings;
  }
}

function readFailure(error: unknown): { message: string; fields?: FieldErrors; warnings: string[] } {
  if (error instanceof SearchFailure) {
    return { message: error.message, fields: error.fields, warnings: error.warnings };
  }
  return { message: 'La recherche a échoué.', warnings: [] };
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function readFields(body: unknown): FieldErrors | undefined {
  if (!isRecord(body) || !isRecord(body.fields)) {
    return undefined;
  }
  const fields: FieldErrors = {};
  for (const [key, value] of Object.entries(body.fields)) {
    if (typeof value === 'string') {
      fields[key] = value;
    }
  }
  return Object.keys(fields).length > 0 ? fields : undefined;
}

function readWarnings(body: unknown): string[] {
  if (!isRecord(body) || !Array.isArray(body.warnings)) {
    return [];
  }
  return body.warnings.filter((warning): warning is string => typeof warning === 'string');
}

function isFlightSearchResponse(value: unknown): value is FlightSearchResponse {
  if (!isRecord(value) || !Array.isArray(value.currencyGroups) || !Array.isArray(value.warnings)) {
    return false;
  }
  if (!value.warnings.every((warning) => typeof warning === 'string')) {
    return false;
  }
  return value.currencyGroups.every(isCurrencyGroup);
}

function isCurrencyGroup(value: unknown): boolean {
  return isRecord(value) && typeof value.currency === 'string' && Array.isArray(value.offers) && value.offers.every(isOffer);
}

function isOffer(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.id === 'string' &&
    (value.provider === 'mock' || value.provider === 'duffel') &&
    typeof value.airline === 'string' &&
    typeof value.origin === 'string' &&
    typeof value.destination === 'string' &&
    typeof value.departureAt === 'string' &&
    typeof value.arrivalAt === 'string' &&
    typeof value.durationMinutes === 'number' &&
    typeof value.stops === 'number' &&
    typeof value.priceCents === 'number' &&
    typeof value.currency === 'string' &&
    (value.returnDepartureAt === undefined || typeof value.returnDepartureAt === 'string') &&
    (value.returnArrivalAt === undefined || typeof value.returnArrivalAt === 'string') &&
    (value.returnDurationMinutes === undefined || typeof value.returnDurationMinutes === 'number') &&
    (value.returnStops === undefined || typeof value.returnStops === 'number')
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
