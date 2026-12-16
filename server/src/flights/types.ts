export type TripType = 'one_way' | 'round_trip';

export type FlightProviderName = 'mock' | 'duffel';

export type FlightSearchQuery = {
  origin: string;
  destination: string;
  departureDate: string;
  tripType: TripType;
  returnDate?: string;
  travelers: number;
};

export type Offer = {
  id: string;
  provider: FlightProviderName;
  airline: string;
  origin: string;
  destination: string;
  departureAt: string;
  arrivalAt: string;
  returnDepartureAt?: string;
  returnArrivalAt?: string;
  durationMinutes: number;
  returnDurationMinutes?: number;
  stops: number;
  returnStops?: number;
  amountCents: number;
  currency: string;
};

export type PricedOffer = Omit<Offer, 'amountCents'> & {
  priceCents: number;
  quoteToken?: string;
};

export type CurrencyGroup = {
  currency: string;
  offers: PricedOffer[];
};

export type FlightSearchResult = {
  currencyGroups: CurrencyGroup[];
  warnings: string[];
};

export type FlightSearchDeps = {
  providers: FlightProvider[];
  marginCents: number;
  timeoutMs: number;
};

export interface FlightProvider {
  readonly name: FlightProviderName;
  search(query: FlightSearchQuery): Promise<Offer[]>;
  getOffer?(id: string, query: FlightSearchQuery): Promise<Offer | null>;
}
