import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { formatPrice } from '../flights/format.ts';
import Alert from '../ui/Alert.tsx';
import { apiUrl } from '../ui/api.ts';
import Loading from '../ui/Loading.tsx';
import StatusBadge from '../ui/StatusBadge.tsx';
import { btnPrimary, btnSecondary, btnText, fieldInput, panel } from '../ui/styles.ts';
import {
  bookingStatusLabel,
  bookingTone,
  explainError,
  formatClock,
  formatWhen,
  httpFailure,
  paymentStatusLabel,
  paymentTone,
  type BookingStatus,
  type PaymentStatus,
} from '../ui/text.ts';

type AgencyBooking = {
  reference: string;
  clientName: string;
  amountCents: number;
  currency: string | null;
  status: BookingStatus;
  createdAt: string;
  paymentStatus: PaymentStatus | null;
};

type AgencyDetail = AgencyBooking & {
  travelers: Array<{ givenName: string; familyName: string; birthDate: string }>;
  payments: Array<{ id: number; amountCents: number; status: PaymentStatus }>;
  history: Array<{ label: string; createdAt: string }>;
};

type Totals = {
  reservedCents: number;
  collectedCents: number;
  remainingCents: number;
};

type Phase = 'boot' | 'ready' | 'error';

const REFRESH_MS = 12_000;
const supabase = createSupabase();

export default function Agency() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(() => supabase === null);
  const [seenToken, setSeenToken] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<Phase>('boot');
  const [refreshing, setRefreshing] = useState(false);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [bookings, setBookings] = useState<AgencyBooking[]>([]);
  const [detail, setDetail] = useState<AgencyDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');
  const [refreshError, setRefreshError] = useState('');
  const [changes, setChanges] = useState<string[]>([]);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const refreshRef = useRef<(mode: 'initial' | 'silent' | 'manual') => Promise<void>>(async () => {});
  const bookingsRef = useRef(bookings);
  const detailRef = useRef(detail);
  const openingRef = useRef(false);

  if (token !== seenToken) {
    setSeenToken(token);
    setPhase('boot');
    setTotals(null);
    setBookings([]);
    setDetail(null);
    setLink('');
    setCopied(false);
    setNotice('');
    setRefreshError('');
    setChanges([]);
    setUpdatedAt(null);
  }

  useEffect(() => {
    bookingsRef.current = bookings;
    detailRef.current = detail;
  });

  useEffect(() => {
    if (!supabase) {
      return;
    }
    let stopped = false;
    supabase.auth.getSession().then(({ data }) => {
      if (!stopped) {
        setToken(data.session?.access_token ?? null);
        setReady(true);
      }
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setToken(session?.access_token ?? null);
    });
    return () => {
      stopped = true;
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!token) {
      return;
    }

    let stopped = false;
    let timer = 0;
    let inFlight = false;
    let pendingManual = false;
    let seenDesk = false;
    const currentToken = token;

    async function refresh(mode: 'initial' | 'silent' | 'manual') {
      if (inFlight) {
        pendingManual = mode === 'manual';
        return;
      }
      inFlight = true;
      if (mode === 'manual') {
        setRefreshing(true);
      }
      if (mode === 'initial') {
        setPhase('boot');
      }
      try {
        const desk = await loadDesk(currentToken);
        if (stopped) {
          return;
        }
        const notes = statusChanges(bookingsRef.current, desk.bookings);
        setTotals(desk.totals);
        setBookings(desk.bookings);
        setUpdatedAt(new Date());
        setRefreshError('');
        if (mode === 'initial') {
          setNotice('');
        }
        setPhase('ready');
        seenDesk = true;
        if (mode !== 'initial' && notes.length > 0) {
          setChanges(notes);
        }
        const open = detailRef.current;
        if (open && !openingRef.current) {
          try {
            const next = await loadDetail(currentToken, open.reference);
            if (!stopped && detailRef.current?.reference === open.reference) {
              setDetail(next);
            }
          } catch (error) {
            if (!stopped) {
              setNotice(explainError(error, 'Cette réservation est illisible.'));
            }
          }
        }
      } catch (error) {
        if (stopped) {
          return;
        }
        const message = explainError(error, 'Le bureau agence est illisible.');
        if (!seenDesk) {
          setNotice(message);
          setPhase('error');
        } else {
          setRefreshError(message);
          setPhase('ready');
        }
      } finally {
        inFlight = false;
        if (!stopped) {
          setRefreshing(false);
          if (pendingManual) {
            pendingManual = false;
            void refresh('manual');
          }
        }
      }
    }

    refreshRef.current = refresh;
    void refresh('initial');

    const arm = () => {
      timer = window.setTimeout(() => {
        if (!stopped && document.visibilityState === 'visible') {
          void refresh('silent');
        }
        if (!stopped) {
          arm();
        }
      }, REFRESH_MS);
    };
    arm();

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refresh('silent');
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token]);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setAuthError('');
    if (!supabase) {
      setAuthError("La connexion à l'espace agence n'est pas configurée.");
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) {
      const offline = /fetch|network|failed/i.test(error.message);
      setAuthError(
        offline
          ? "Le serveur d'authentification est injoignable. Vérifiez votre connexion."
          : 'Identifiants refusés.',
      );
    }
  }

  async function signOut() {
    await supabase?.auth.signOut();
    setToken(null);
  }

  async function openBooking(reference: string) {
    if (!token) {
      return;
    }
    openingRef.current = true;
    setDetailLoading(true);
    setNotice('');
    setLink('');
    setCopied(false);
    try {
      setDetail(await loadDetail(token, reference));
    } catch (error) {
      setNotice(explainError(error, 'Cette réservation est illisible.'));
    } finally {
      openingRef.current = false;
      setDetailLoading(false);
    }
  }

  async function createLink() {
    if (!token || !detail) {
      return;
    }
    setBusy(true);
    setNotice('');
    setCopied(false);
    try {
      const checkoutUrl = await requestPaymentLink(token, detail.reference);
      setLink(checkoutUrl);
      await refreshRef.current('silent');
      setDetail(await loadDetail(token, detail.reference));
    } catch (error) {
      setNotice(explainError(error, 'Le lien de paiement est indisponible.'));
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setNotice('Sélectionnez le lien pour le copier.');
    }
  }

  if (!ready || (token !== null && token !== seenToken)) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8">
        <Loading label={token ? 'Chargement des réservations…' : "Ouverture de l'espace agence…"} />
      </div>
    );
  }

  if (!token) {
    return (
      <section className="mx-auto max-w-md px-4 py-8">
        <h2 className="mb-1 text-xl font-bold">Espace agence</h2>
        <p className="mb-4 text-sm text-muted">Réservé aux agents. Les statuts viennent du serveur.</p>
        <form className={`${panel} p-4`} onSubmit={(event) => void signIn(event)}>
          <label className="mb-3 block text-sm font-semibold" htmlFor="agent-email">
            E-mail
            <input
              id="agent-email"
              className={`${fieldInput} mt-1 font-normal`}
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="mb-4 block text-sm font-semibold" htmlFor="agent-password">
            Mot de passe
            <input
              id="agent-password"
              className={`${fieldInput} mt-1 font-normal`}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          {authError && (
            <div className="mb-3">
              <Alert>{authError}</Alert>
            </div>
          )}
          <button className={`${btnPrimary} w-full sm:w-auto`} type="submit" disabled={busy}>
            {busy ? 'Connexion…' : 'Se connecter'}
          </button>
        </form>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-6xl px-4 py-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Agence</h2>
          <p className="text-sm text-muted" role="status">
            {refreshing
              ? 'Actualisation…'
              : updatedAt
                ? `Mis à jour à ${formatClock(updatedAt)}. Actualisation automatique.`
                : 'Actualisation automatique des statuts.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            className={btnSecondary}
            type="button"
            disabled={refreshing || phase === 'boot'}
            onClick={() => void refreshRef.current('manual')}
          >
            Actualiser
          </button>
          <button className={btnText} type="button" onClick={() => void signOut()}>
            Se déconnecter
          </button>
        </div>
      </div>

      {phase === 'boot' && <Loading label="Chargement des réservations…" />}

      {notice && phase === 'error' && (
        <div className="space-y-3">
          <Alert>{notice}</Alert>
          <button className={btnPrimary} type="button" onClick={() => void refreshRef.current('initial')}>
            Réessayer
          </button>
        </div>
      )}

      {phase === 'ready' && (
        <>
          {refreshError && (
            <div className="mb-4">
              <Alert>{refreshError}</Alert>
            </div>
          )}
          {changes.length > 0 && (
            <div className="mb-4">
              <Alert tone="info">
                <p className="font-semibold">Statuts mis à jour</p>
                <ul className="mt-1 space-y-1">
                  {changes.map((change) => (
                    <li key={change}>{change}</li>
                  ))}
                </ul>
              </Alert>
            </div>
          )}
          {notice && (
            <div className="mb-4">
              <Alert>{notice}</Alert>
            </div>
          )}
          {totals && (
            <div className="mb-4 grid gap-3 sm:grid-cols-3">
              <TotalCard label="Réservé" cents={totals.reservedCents} />
              <TotalCard label="Encaissé" cents={totals.collectedCents} />
              <TotalCard label="Restant à encaisser" cents={totals.remainingCents} />
            </div>
          )}
          {bookings.length === 0 ? (
            <p className={`${panel} px-4 py-6 text-sm text-muted`}>Aucune réservation.</p>
          ) : (
            <>
              <ul className="space-y-3 md:hidden">
                {bookings.map((booking) => (
                  <li key={booking.reference}>
                    <BookingCard
                      booking={booking}
                      selected={detail?.reference === booking.reference}
                      onOpen={() => void openBooking(booking.reference)}
                    />
                  </li>
                ))}
              </ul>
              <div className={`${panel} hidden overflow-x-auto md:block`}>
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line bg-page text-muted">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Référence</th>
                      <th className="px-3 py-2 font-semibold">Client</th>
                      <th className="px-3 py-2 font-semibold">Montant</th>
                      <th className="px-3 py-2 font-semibold">Statut</th>
                      <th className="px-3 py-2 font-semibold">Paiement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bookings.map((booking) => (
                      <tr
                        key={booking.reference}
                        className={`border-t border-line ${detail?.reference === booking.reference ? 'bg-navy-soft' : ''}`}
                      >
                        <td className="px-3 py-2">
                          <button className={`${btnText} px-0`} type="button" onClick={() => void openBooking(booking.reference)}>
                            {booking.reference}
                          </button>
                        </td>
                        <td className="px-3 py-2">{booking.clientName}</td>
                        <td className="px-3 py-2 tabular-nums">
                          {formatPrice(booking.amountCents, booking.currency ?? 'EUR')}
                        </td>
                        <td className="px-3 py-2">
                          <StatusBadge tone={bookingTone(booking.status)}>{bookingStatusLabel(booking.status)}</StatusBadge>
                        </td>
                        <td className="px-3 py-2">
                          <StatusBadge tone={paymentTone(booking.paymentStatus)}>
                            {paymentStatusLabel(booking.paymentStatus)}
                          </StatusBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {detailLoading && (
            <div className="mt-4">
              <Loading label="Lecture de la réservation…" />
            </div>
          )}
          {detail && !detailLoading && (
            <article className={`${panel} mt-4 p-4`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h3 className="text-lg font-bold">
                  {detail.reference} · {detail.clientName}
                </h3>
                <p className="text-lg font-bold tabular-nums">
                  {formatPrice(detail.amountCents, detail.currency ?? 'EUR')}
                </p>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <StatusBadge tone={bookingTone(detail.status)}>{bookingStatusLabel(detail.status)}</StatusBadge>
                <StatusBadge tone={paymentTone(detail.paymentStatus)}>
                  {detail.paymentStatus
                    ? `Paiement ${paymentStatusLabel(detail.paymentStatus).toLowerCase()}`
                    : 'Sans paiement'}
                </StatusBadge>
              </div>
              {detail.travelers.length > 0 && (
                <ul className="mt-3 text-sm">
                  {detail.travelers.map((traveler, index) => (
                    <li key={`${traveler.familyName}-${index}`}>
                      {traveler.givenName} {traveler.familyName}
                    </li>
                  ))}
                </ul>
              )}
              {detail.payments.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm">
                  {detail.payments.map((payment) => (
                    <li key={payment.id} className="flex flex-wrap items-center gap-2">
                      <span className="tabular-nums">{formatPrice(payment.amountCents, detail.currency ?? 'EUR')}</span>
                      <StatusBadge tone={paymentTone(payment.status)}>{paymentStatusLabel(payment.status)}</StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
              {detail.history.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm text-muted">
                  {detail.history.map((entry, index) => (
                    <li key={`${entry.label}-${index}`}>
                      {entry.label} · {formatWhen(entry.createdAt)}
                    </li>
                  ))}
                </ul>
              )}
              {detail.status === 'pending' && (
                <button className={`${btnPrimary} mt-4`} type="button" disabled={busy} onClick={() => void createLink()}>
                  {busy ? 'Génération du lien…' : 'Générer un lien de paiement'}
                </button>
              )}
              {link && (
                <div className="mt-3">
                  <label className="block text-sm font-semibold" htmlFor="payment-link">
                    Lien de paiement
                    <input id="payment-link" className={`${fieldInput} mt-1 font-normal`} readOnly value={link} />
                  </label>
                  <button className={`${btnSecondary} mt-2`} type="button" onClick={() => void copyLink()}>
                    {copied ? 'Lien copié' : 'Copier le lien'}
                  </button>
                </div>
              )}
            </article>
          )}
        </>
      )}
    </section>
  );
}

function BookingCard({
  booking,
  onOpen,
  selected,
}: {
  booking: AgencyBooking;
  onOpen: () => void;
  selected: boolean;
}) {
  return (
    <article className={`${panel} p-4 ${selected ? 'ring-2 ring-blue' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <button className={`${btnText} px-0`} type="button" onClick={onOpen}>
          {booking.reference}
        </button>
        <p className="font-bold tabular-nums">{formatPrice(booking.amountCents, booking.currency ?? 'EUR')}</p>
      </div>
      <p className="text-sm">{booking.clientName}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <StatusBadge tone={bookingTone(booking.status)}>{bookingStatusLabel(booking.status)}</StatusBadge>
        <StatusBadge tone={paymentTone(booking.paymentStatus)}>{paymentStatusLabel(booking.paymentStatus)}</StatusBadge>
      </div>
    </article>
  );
}

function TotalCard({ label, cents }: { label: string; cents: number }) {
  return (
    <article className={`${panel} p-4`}>
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums">{formatPrice(cents, 'EUR')}</p>
    </article>
  );
}

function statusChanges(previous: AgencyBooking[], next: AgencyBooking[]): string[] {
  const before = new Map(previous.map((item) => [item.reference, `${item.status}:${item.paymentStatus ?? ''}`]));
  const notes: string[] = [];
  for (const item of next) {
    const key = `${item.status}:${item.paymentStatus ?? ''}`;
    const old = before.get(item.reference);
    if (!old || old === key) {
      continue;
    }
    notes.push(
      `${item.reference} · ${bookingStatusLabel(item.status)} · paiement ${paymentStatusLabel(item.paymentStatus).toLowerCase()}`,
    );
  }
  return notes;
}

function createSupabase(): SupabaseClient | null {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return null;
  }
  return createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
}

async function loadDesk(token: string): Promise<{ totals: Totals; bookings: AgencyBooking[] }> {
  const [totals, bookings] = await Promise.all([
    getJson<Totals>(token, '/api/agent/summary'),
    getJson<{ bookings: AgencyBooking[] }>(token, '/api/agent/bookings'),
  ]);
  return { totals, bookings: bookings.bookings };
}

function loadDetail(token: string, reference: string): Promise<AgencyDetail> {
  return getJson<AgencyDetail>(token, `/api/agent/bookings/${encodeURIComponent(reference)}`);
}

async function requestPaymentLink(token: string, reference: string): Promise<string> {
  const body = await sendJson<{ checkoutUrl?: string }>(
    token,
    `/api/agent/bookings/${encodeURIComponent(reference)}/payment-link`,
  );
  if (!body.checkoutUrl) {
    throw new Error('Le lien de paiement est indisponible.');
  }
  return body.checkoutUrl;
}

async function getJson<T>(token: string, path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error('Le serveur est injoignable. Vérifiez votre connexion.');
  }
  return readBody<T>(response);
}

async function sendJson<T>(token: string, path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: '{}',
    });
  } catch {
    throw new Error('Le serveur est injoignable. Vérifiez votre connexion.');
  }
  return readBody<T>(response);
}

async function readBody<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (response.status === 401 || response.status === 403) {
    await supabase?.auth.signOut();
    throw new Error('Accès réservé aux agents.');
  }
  if (!response.ok) {
    const raw = isRecord(body) && typeof body.error === 'string' ? body.error : '';
    throw new Error(explainError(raw, httpFailure(response.status, 'Opération impossible.')));
  }
  return body as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
