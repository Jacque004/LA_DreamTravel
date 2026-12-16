export type TripType = 'one_way' | 'round_trip';

export type FlightOffer = {
  id: string;
  provider: 'mock' | 'duffel';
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
  priceCents: number;
  currency: string;
  quoteToken?: string;
};

export type CurrencyGroup = {
  currency: string;
  offers: FlightOffer[];
};

export type FlightSearchResponse = {
  currencyGroups: CurrencyGroup[];
  warnings: string[];
};

export type FlightSearchPayload = {
  origin: string;
  destination: string;
  departureDate: string;
  tripType: TripType;
  returnDate?: string;
  travelers: number;
};
